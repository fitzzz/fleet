// Helpers (D51): an agent asks `fleet helper`, the engine starts a Claude Sonnet agent in a terminal of its own,
// and the answer comes back on the command's stdout. Driven through the fake agent.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { readCatalog } from '../src/models.mjs';
import { newest } from '../src/successors.mjs';
import { META, finished, launch, project, promptFor, readJournal, readLines, readState, returns, rowWhen, turn, until } from './harness.mjs';

const catalog = readCatalog();
const helperModel = newest(catalog, 'claude', 'claude-sonnet-5-5');
const opus = newest(catalog, 'claude', 'claude-opus-5-5');
const TIMEOUT = { timeout: 180000 };
const lit = (value) => JSON.stringify(value);
const ask = (...questions) => ({ askHelpers: questions, returnAnswers: true });
// A question the fake helper answers by following `steps`; the fake asker writes it out as a scenario.
const asking = (steps, more = {}) => ({ steps, ...more });
const question = (answer, tag) => asking(returns(answer), { tag });
const helperRows = (state) => state.agents.filter((a) => a.parent !== undefined);

test('an agent with helpers asks one: a Sonnet agent of its own answers, shown under it', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const launched = await launch(p, `${META()}
const answer = await agent(${lit(promptFor(turn(ask(question('src/a.js holds it')))))}, { label: 'lead-worker', helpers: true });
return { answer, failures: failures() };`);
  const { result, state } = await finished(launched);
  assert.equal(result.status, 'completed');
  assert.equal(result.value.answer, 'src/a.js holds it');
  const [helper] = helperRows(state);
  assert.equal(state.agents.length, 2);
  assert.deepEqual(
    { label: helper.label, parent: helper.parent, depth: helper.depth, runner: helper.runner, model: helper.model, effort: helper.effort, readOnly: helper.readOnly, state: helper.state, phase: helper.phase },
    { label: 'lead-worker/helper-1', parent: 0, depth: 2, runner: 'claude', model: helperModel, effort: 'medium', readOnly: true, state: 'done', phase: state.agents[0].phase },
  );
  assert.equal(state.agents[0].depth, 1);
  assert.equal(state.agents[0].parent, undefined);
  // The asker's brief teaches the command; the helper's says who asked.
  const brief = (i) => readFileSync(join(launched.runDir, 'agents', String(i), 'brief.md'), 'utf8');
  assert.match(brief(0), /fleet helper <<'FLEET_EOF'/);
  assert.match(brief(0), /Without --effort it runs at medium\. Medium suits a plain lookup/);
  assert.match(brief(0), /Up to 4 run at once/);
  assert.match(brief(1), /^The task below was written by another agent in a workflow/);
  assert.doesNotMatch(brief(1), /fleet helper/, 'a helper is as deep as agents go, so it is not told about helpers');
  // The Models line counts it; the end message's usage counts it as an agent.
  assert.match(readFileSync(join(launched.runDir, 'end.txt'), 'utf8'), new RegExp(`Models: .*1 ${helperModel} medium`));
  assert.equal(result.usage.agents, 2);
  // fleet status nests it under its agent.
  const status = await p.run(['status', launched.runId]);
  // Each row names the model that ran (D70: tokens and model in fleet status, as in the panel).
  assert.match(status.stdout, new RegExp(`\n {3}0 done .* lead-worker  ${opus}\n {3}1 {3}done .* lead-worker/helper-1  ${helperModel}\n`));
});

test('effort: the asker\'s --effort, then the script\'s default, then medium; a bad one is refused before anything starts', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const log = p.scratch('asks.log');
  const asks = { ...ask({ ...question('one', 'a'), effort: 'high' }, question('two', 'b'), { ...question('three', 'c'), effort: 'ultra' }), logTo: log };
  const launched = await launch(p, `${META()}
return await parallel([
  () => agent(${lit(promptFor(turn(asks)))}, { label: 'picky', helpers: { max: 3, effort: 'xhigh' } }),
  () => agent(${lit(promptFor(turn(ask(question('four')))))}, { label: 'plain', helpers: 2 }),
]);`);
  const { result, state } = await finished(launched);
  assert.equal(result.value[0], `one\ntwo\nERR fleet: unknown effort "ultra". Use one of low, medium, high, xhigh, max, or leave it out.`);
  assert.equal(result.value[1], 'four');
  const efforts = Object.fromEntries(helperRows(state).map((a) => [a.promptPreview.match(/>> (\w)$/)?.[1] ?? 'plain', a.effort]));
  assert.deepEqual(efforts, { a: 'high', b: 'xhigh', plain: 'medium' });
  assert.equal(readLines(log)[2].code, 1);
});

test('agent(): helpers takes true, a count, or { max, effort }, and nothing else', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const bad = [0, -1, 1.5, 'yes', null, [], { max: 0 }, { effort: 'ultra' }, { effort: 'minimal' }, { max: 2, other: 1 }];
  const launched = await launch(p, `${META()}
const out = [];
for (const helpers of ${lit(bad)}) {
  try { await agent('x', { helpers }); out.push('accepted'); } catch (e) { out.push(e.message); }
}
return out;`);
  const { result, state } = await finished(launched);
  assert.equal(state.agents.length, 0);
  for (const message of result.value) assert.match(message, /^agent\(\): helpers must be true, a number of helpers that may run at once \(1 or more\), or \{ max, effort \}/);
});

test('refused at once: an agent with no helpers, and a helper asking for a helper (depth 2 is the limit)', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const nested = asking(turn(ask(question('too deep'))));
  const launched = await launch(p, `${META()}
return await parallel([
  () => agent(${lit(promptFor(turn(ask(question('never')))))}, { label: 'bare' }),
  () => agent(${lit(promptFor(turn(ask(nested))))}, { label: 'top', helpers: true }),
]);`);
  const { result, state } = await finished(launched);
  assert.match(result.value[0], /^ERR fleet: no helper started: this agent has no helpers: its workflow did not give it any\. Do the work yourself\.$/);
  // The helper's own answer is the refusal it got, passed back up as text.
  assert.match(result.value[1], /^ERR fleet: no helper started: this agent is at depth 2 and fleet allows 2, so a helper cannot start a helper/);
  assert.deepEqual(helperRows(state).map((a) => [a.label, a.depth, a.state]), [['top/helper-1', 2, 'done']]);
});

test('the same question twice gets one helper; asking again after the answer gets it at once', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const q = question('same answer');
  const steps = turn({ askHelpers: [q, q] }, ask(q));
  const { result, state } = await finished(await launch(p, `${META()}return await agent(${lit(promptFor(steps))}, { helpers: true });`));
  assert.equal(result.value, 'same answer');
  assert.equal(helperRows(state).length, 1);
});

test('skipping a helper makes the asker\'s command fail with a clear reason; failures() leaves it out', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const stuck = asking([{ status: 'idle' }, { status: 'working' }, { freeze: true }]);
  const launched = await launch(p, `${META()}
const answer = await agent(${lit(promptFor(turn(ask(stuck))))}, { label: 'asker', helpers: true });
return { answer, failures: failures() };`);
  const helper = await until(() => readState(launched.runDir)?.agents.find((a) => a.parent === 0 && a.state === 'working'), 'the helper to work');
  const skipped = await p.run(['skip', launched.runId, String(helper.index)]);
  assert.equal(skipped.code, 0, skipped.stderr);
  const { result, state } = await finished(launched);
  assert.equal(result.value.answer, 'ERR fleet: no answer, because the helper was skipped: it was skipped, by a person or because the agent that asked ended. Do that part yourself.');
  assert.deepEqual(result.value.failures, []);
  assert.equal(state.agents[helper.index].state, 'skipped');
});

test('skipping the asker ends its running helpers', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const stuck = asking([{ status: 'idle' }, { status: 'working' }, { freeze: true }]);
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(turn(ask(stuck))))}, { label: 'asker', helpers: true });`);
  await until(() => readState(launched.runDir)?.agents.find((a) => a.parent === 0 && a.state === 'working'), 'the helper to work');
  assert.equal((await p.run(['skip', launched.runId, '0'])).code, 0);
  const { result, state } = await finished(launched);
  assert.equal(result.value, null);
  assert.deepEqual(state.agents.map((a) => a.state), ['skipped', 'skipped']);
  assert.ok(state.logs.some((l) => /^asker: ended, so its helper asker\/helper-1 is skipped$/.test(l.message)), JSON.stringify(state.logs));
});

test('with every slot taken, a helper runs in its asker\'s slot; a second waits for it, then a free slot', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const slow = (answer, tag) => asking(returns(answer, { sleep: 300 }), { tag });
  const launched = await launch(p, `${META()}
return await parallel([
  () => agent(${lit(promptFor(turn(ask(slow('a', 'a'), slow('b', 'b')))))}, { label: 'asker', helpers: 2 }),
  () => agent(${lit(promptFor(returns('queued behind')))}, { label: 'other' }),
]);`, ['--concurrency', '1']);
  const { result, state } = await finished(launched);
  assert.deepEqual(result.value, ['a\nb', 'queued behind']);
  const [first, second] = helperRows(state).sort((x, y) => x.startedAt - y.startedAt);
  assert.ok(second.startedAt >= first.endedAt, 'one slot: the second helper waited for the first');
  const other = state.agents.find((a) => a.label === 'other');
  assert.ok(other.startedAt >= state.agents[0].endedAt, 'the script\'s own agent waited for the asker\'s slot');
});

test('a resume reuses what a helper delivered for the same agent and question', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const q = question('kept');
  const marker = p.scratch('asked');
  const parent = { attempts: { 1: turn({ askHelpers: [q] }, { writeFile: marker }, { freeze: true }), 2: turn(ask(q)) } };
  const source = `${META()}return await agent(${lit(promptFor(parent))}, { label: 'asker', helpers: true });`;
  const launched = await launch(p, source);
  await until(() => existsSync(marker), 'the first answer');
  assert.equal((await p.run(['stop', launched.runId])).code, 0);
  await finished(launched);
  assert.equal((await p.run(['resume', launched.runId])).code, 0);
  await until(() => readState(launched.runDir)?.status === 'completed', 'the resumed run to end');
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'kept');
  assert.deepEqual(helperRows(state).map((a) => a.state), ['cached']);
  const started = readJournal(launched.runDir).filter((r) => r.type === 'started' && r.label === 'asker/helper-1');
  assert.equal(started.length, 1, 'the helper ran once');
});

for (const [vendor, profile] of [['claude', 'cl'], ['codex', 'cx']]) {
  test(`${vendor}: an agent waiting on its helper is not stalled, though its transcript is silent`, TIMEOUT, async () => {
    const p = project({ vendors: true });
    const slow = asking(returns('slow answer', { sleep: 3000 }));
    const steps = [{ status: 'idle' }, { status: 'working' }, { say: 'asking' }, ask(slow), { status: 'done' }, { status: 'idle' }];
    const launched = await launch(p, `${META()}return await agent(${lit(promptFor(steps))}, { profile: '${profile}', helpers: true, stallMs: 1000, label: 'waiter' });`);
    const { result, state, journal } = await finished(launched);
    assert.equal(result.value, 'slow answer');
    assert.equal(journal.filter((r) => r.type === 'started' && r.label === 'waiter').length, 1, JSON.stringify(state.logs));
    assert.ok(!state.logs.some((l) => /\[stall\]/.test(l.message)), JSON.stringify(state.logs));
    assert.equal(helperRows(state)[0].runner, 'claude');
  });
}

test('a Claude agent with helpers may run fleet helper; a Codex agent has Codex\'s own subagents off', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const launched = await launch(p, `${META()}
return await parallel([
  () => agent(${lit(promptFor(turn(ask(question('c')))))}, { profile: 'cl', helpers: true }),
  () => agent(${lit(promptFor(turn(ask(question('x')))))}, { profile: 'cx', helpers: true }),
]);`);
  const { result } = await finished(launched);
  assert.deepEqual(result.value, ['c', 'x']);
  const starts = readLines(join(p.dir, 'argv.jsonl'));
  const claude = starts.find((s) => s.as === 'claude' && !s.argv.includes('--tools'));
  const helper = starts.find((s) => s.as === 'claude' && s.argv.includes('--tools'));
  const codex = starts.find((s) => s.as === 'codex' && !s.argv.includes('mcp'));
  const allowed = (argv) => argv.slice(argv.indexOf('--allowedTools') + 1, argv.indexOf('--disallowedTools'));
  assert.ok(allowed(claude.argv).some((a) => /^Bash\(.*fleet helper:\*\)$/.test(a)), claude.argv.join(' '));
  assert.ok(!allowed(helper.argv).some((a) => /helper/.test(a)), 'a helper is not allowed to ask for one');
  assert.equal(helper.argv[helper.argv.indexOf('--model') + 1], helperModel);
  assert.ok(codex.argv.join(' ').includes('--disable multi_agent --disable multi_agent_v2'), codex.argv.join(' '));
});
