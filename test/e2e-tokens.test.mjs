// Tokens and time on each row and for the run (D51), as Claude Code's workflow view has them, read from the
// fake agent's real-format transcripts.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { META, enginePid, finished, launch, project, promptFor, readJournal, readState, returns, turn, until } from './harness.mjs';

const TIMEOUT = { timeout: 180000 };
const lit = (value) => JSON.stringify(value);

test('each row has its own tokens, an asker\'s without its helper\'s; the run adds them all up, in state, result and end message', TIMEOUT, async () => {
  const p = project({ vendors: true });
  // The fake Claude's replies have 3 input tokens; the fake Codex's count has 9 and adds up its output.
  const helper = { steps: returns('found', { say: 'reading', tokens: 40 }) };
  const launched = await launch(p, `${META()}
return await parallel([
  () => agent(${lit(promptFor(turn({ say: 'asking', tokens: 100 }, { askHelpers: [helper], returnAnswers: true })))}, { profile: 'cl', label: 'asker', helpers: true }),
  // Codex's rollout is found by its process through hc get; one that returns before that lookup has answered
  // still has its count.
  () => agent(${lit(promptFor(returns('x', { say: 'done', tokens: 500 })))}, { profile: 'cx', label: 'cx' }),
]);`);
  const { result, state } = await finished(launched);
  assert.deepEqual(result.value, ['found', 'x']);
  const tokens = Object.fromEntries(state.agents.map((a) => [a.label, a.tokens]));
  assert.deepEqual(tokens, { asker: 103, cx: 509, 'asker/helper-1': 43 });
  assert.equal(state.tokens, 655);
  assert.equal(result.usage.tokens, 655);
  assert.match(readFileSync(join(launched.runDir, 'end.txt'), 'utf8'), /<usage agents="3" helpers="1" done="2" tokens="655" duration_ms="\d+"\/>/);
  for (const a of state.agents) assert.ok(a.firstStartedAt && a.firstStartedAt <= a.startedAt && a.endedAt >= a.startedAt, a.label);
});

test('tokens of an agent that started over add up across its conversations; its time counts from its first start', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const stuck = [{ status: 'idle' }, { status: 'working' }, { say: 'working on it', tokens: 60 }, { freeze: true }];
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor({ attempts: { 1: stuck, 2: returns('second', { say: 'again', tokens: 10 }) } }))}, { profile: 'cl', stallMs: 400 });`);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'second');
  const [row] = state.agents;
  assert.equal(row.attempt, 2);
  assert.equal(row.tokens, 63 + 13);
  assert.ok(row.firstStartedAt < row.startedAt, 'the second attempt started later than the first');
});

test('a row with no transcript has no tokens, and the run none either: blank, never a false zero', TIMEOUT, async () => {
  const p = project();
  const { result, state } = await finished(await launch(p, `${META()}return await agent(${lit(promptFor(returns('plain')))});`));
  assert.equal(state.agents[0].tokens, null);
  assert.equal(state.tokens, null);
  assert.equal(result.usage.tokens, null);
  assert.doesNotMatch(readFileSync(join(p.runsRoot, state.runId, 'end.txt'), 'utf8'), /tokens=/);
});

test('an asker that returns while its helper runs: the helper is skipped, and the run\'s tallies count the script\'s agents only', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const gate = p.scratch('gate');
  const stuck = { steps: [{ status: 'idle' }, { status: 'working' }, { freeze: true }] };
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(turn({ askHelpers: [stuck], noWait: true }, { waitFile: gate }, { return: 'back' })))}, { label: 'asker', helpers: true });`);
  await until(() => readState(launched.runDir)?.agents.find((a) => a.parent === 0 && a.state === 'working'), 'the helper to work');
  writeFileSync(gate, 'go');
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'back');
  assert.deepEqual(state.agents.map((a) => a.state), ['done', 'skipped']);
  assert.equal(state.counts.skipped, 0);
  assert.equal(state.counts.done, 1);
  assert.deepEqual([result.usage.agents, result.usage.helpers, result.usage.done, result.usage.skipped], [2, 1, 1, 0]);
  assert.match(readFileSync(join(launched.runDir, 'end.txt'), 'utf8'), /<usage agents="2" helpers="1" done="1" duration_ms="\d+"\/>/);
});

async function resume(p, launched) {
  const out = await p.run(['resume', launched.runId]);
  assert.equal(out.code, 0, out.stderr);
  return JSON.parse(out.stdout);
}

test('stopped mid-run and resumed: the tokens and time of both launches add up, an agent that re-runs included', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const gate = p.scratch('gate');
  const launched = await launch(p, `${META()}
const a = await agent(${lit(promptFor(returns('A', { say: 'a', tokens: 100 })))}, { profile: 'cl', label: 'a' });
const b = await agent(${lit(promptFor(turn({ say: 'b', tokens: 60 }, { waitFile: gate }, { return: 'B' })))}, { profile: 'cl', label: 'b' });
return [a, b];`);
  await until(() => readState(launched.runDir)?.agents[1]?.tokens === 63, 'b to have its count');
  await new Promise((done) => setTimeout(done, 1000));
  assert.equal((await p.run(['stop', launched.runId])).code, 0);
  const first = await finished(launched);
  assert.equal(first.result.usage.tokens, 166);
  assert.ok(first.journal.some((r) => r.type === 'tokens' && r.index === 1 && r.tokens === 63), 'b\'s count is journaled');
  const firstMs = first.result.usage.duration_ms;
  assert.ok(firstMs >= 1000, String(firstMs));

  writeFileSync(gate, 'go');
  const second = await finished(await resume(p, launched));
  assert.deepEqual(second.result.value, ['A', 'B']);
  const tokens = Object.fromEntries(second.state.agents.map((a) => [a.label, a.tokens]));
  // b's first conversation, then its second.
  assert.deepEqual(tokens, { a: 103, b: 63 + 63 });
  assert.equal(second.state.tokens, 229);
  assert.equal(second.result.usage.tokens, 229);
  assert.ok(second.state.priorMs >= firstMs, `${second.state.priorMs} covers the first launch's ${firstMs}`);
  assert.equal(second.result.usage.duration_ms, second.state.priorMs + second.state.endedAt - second.state.startedAt);
});

test('a fully cached resume: the run\'s time and tokens are the first launch\'s, not a few seconds beside its tokens', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(returns('A', { say: 'a', tokens: 100 }, { sleep: 1000 })))}, { profile: 'cl' });`);
  const first = await finished(launched);
  const second = await finished(await resume(p, launched));
  assert.equal(second.state.agents[0].state, 'cached');
  assert.equal(second.result.usage.tokens, 103);
  assert.ok(second.result.usage.duration_ms >= first.result.usage.duration_ms, `${second.result.usage.duration_ms} < ${first.result.usage.duration_ms}`);
});

test('a result harvested after the engine died keeps the count journaled for it', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const gate = p.scratch('gate');
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(turn({ say: 'h', tokens: 50 }, { waitFile: gate }, { return: 'kept' })))}, { profile: 'cl', stallMs: 0 });`);
  await until(() => readJournal(launched.runDir).some((r) => r.type === 'tokens' && r.tokens === 53), 'the count in the journal');
  const engine = enginePid(launched);
  process.kill(engine, 'SIGSTOP');
  writeFileSync(gate, 'go');
  await until(() => existsSync(join(launched.runDir, 'agents', '0', 'result.json')), 'the return');
  process.kill(engine, 'SIGKILL');
  await until(() => {
    try {
      process.kill(engine, 0);
      return false;
    } catch {
      return true;
    }
  }, 'the engine to die');
  const second = await finished(await resume(p, launched));
  assert.equal(second.result.value, 'kept');
  assert.ok(second.journal.some((r) => r.type === 'result' && r.harvested && r.tokens === 53));
  assert.equal(second.state.agents[0].tokens, 53);
  assert.equal(second.result.usage.tokens, 53);
});

test('the end message for a lost engine has the tokens state.json had', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const gate = p.scratch('gate');
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(turn({ say: 'w', tokens: 70 }, { waitFile: gate }, { return: 'never' })))}, { profile: 'cl' });`);
  await until(() => readState(launched.runDir)?.tokens === 73, 'the count in state.json');
  process.kill(enginePid(launched), 'SIGKILL');
  const end = join(launched.runDir, 'end.txt');
  await until(() => existsSync(end), 'the end message');
  assert.match(readFileSync(end, 'utf8'), /<usage agents="1" stopped="1" tokens="73" duration_ms="\d+"\/>/);
  writeFileSync(gate, 'go');
});
