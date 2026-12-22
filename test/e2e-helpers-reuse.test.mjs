// Helpers (D51), what D53 settled: when a stored answer is reused, what a request must hold, the caps, and what a
// resume brings back. Driven through the fake agent; helpers need the built-in claude runner, so it stands in there.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { readCatalog } from '../src/models.mjs';
import { newest } from '../src/successors.mjs';
import { HELPER } from '../src/config.mjs';
import { helperId } from '../src/brief.mjs';
import { agentKey, canonicalOpts, helperKey } from '../src/keys.mjs';
import { META, finished, git, launch, project, promptFor, readJournal, readLines, readState, returns, startedSinceResume, turn, until } from './harness.mjs';

const helperModel = newest(readCatalog(), HELPER.runner, HELPER.model);
const TIMEOUT = { timeout: 180000 };
const lit = (value) => JSON.stringify(value);
const ask = (...questions) => ({ askHelpers: questions, returnAnswers: true });
const question = (answer, tag, ...before) => ({ steps: returns(answer, ...before), tag });
// The question as the fake asker sends it to fleet helper.
const questionText = ({ steps, tag }) => `SCENARIO<<${JSON.stringify(steps)}>>${tag ? ` ${tag}` : ''}`;
const helperRows = (state) => state.agents.filter((a) => a.parent !== undefined);
// Askers run on the plain fake runner; their helpers on the fake standing in for the claude runner.
const helpersProject = (config) => project({ vendors: true, config });

async function resume(p, launched) {
  const out = await p.run(['resume', launched.runId]);
  assert.equal(out.code, 0, out.stderr);
  return JSON.parse(out.stdout);
}

test('a resumed asker that runs again because an agent before it failed asks its helpers again, not the journal', TIMEOUT, async () => {
  const p = helpersProject();
  const q = question('read again');
  const source = `${META()}
const fix = await agent(${lit(promptFor([{ status: 'idle' }, { status: 'working' }, { exit: 0 }]))}, { profile: 'fake', label: 'fix' }).catch(() => null);
const review = await agent(${lit(promptFor(turn(ask(q))))}, { profile: 'fake', label: 'review', helpers: true });
return { fix, review };`;
  const launched = await launch(p, source);
  const first = await finished(launched);
  assert.deepEqual(first.result.value, { fix: null, review: 'read again' });
  const second = await finished(await resume(p, launched));
  assert.deepEqual(second.result.value, { fix: null, review: 'read again' });
  assert.deepEqual([...new Set(startedSinceResume(second.journal))].sort(), ['fix', 'review', 'review/helper-1']);
  assert.deepEqual(helperRows(second.state).map((a) => a.state), ['done']);
});

test('a request written by hand with an object for its effort is refused, and the run goes on', TIMEOUT, async () => {
  const p = helpersProject();
  const gate = p.scratch('gate');
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(returns('went on', { waitFile: gate })))}, { profile: 'fake', label: 'asker', helpers: true });`);
  await until(() => readState(launched.runDir)?.agents[0]?.state === 'working', 'the asker to work');
  const dir = join(launched.runDir, 'agents', '0');
  const id = '0123456789abcdef';
  writeFileSync(join(dir, `helper-${id}.json`), JSON.stringify({ prompt: 'q', effort: { toString: 1 }, attempt: 1 }));
  const answer = await until(() => existsSync(join(dir, `helper-${id}.answer.json`)) && JSON.parse(readFileSync(join(dir, `helper-${id}.answer.json`), 'utf8')), 'the refusal');
  assert.equal(answer.status, 'refused');
  writeFileSync(gate, '');
  const { result, state } = await finished(launched);
  assert.equal(result.status, 'completed', result.error);
  assert.equal(result.value, 'went on');
  assert.equal(helperRows(state).length, 0);
});

test('helpers have a cap of their own: past it a request is refused naming it, and the script\'s agent() calls never count them', TIMEOUT, async () => {
  const p = helpersProject({ limits: { calls: 3, helpers: 2 } });
  const launched = await launch(p, `${META()}
const asked = await agent(${lit(promptFor(turn(ask(question('a', 'a'), question('b', 'b'), question('c', 'c')))))}, { profile: 'fake', label: 'asker', helpers: 3 });
const more = [await agent(${lit(promptFor(returns('two')))}, { profile: 'fake' }), await agent(${lit(promptFor(returns('three')))}, { profile: 'fake' })];
let fourth;
try { await agent('four', { profile: 'fake' }); } catch (e) { fourth = e.message; }
return { asked, more, fourth };`);
  const { result, state } = await finished(launched);
  assert.equal(result.status, 'completed', result.error);
  const lines = result.value.asked.split('\n');
  assert.equal(lines.filter((l) => /^ERR fleet: no helper started: this run has started 2 helpers, the most one run may, so no helper can start\. Do the work yourself\.$/.test(l)).length, 1, lines.join('\n'));
  assert.deepEqual(result.value.more, ['two', 'three']);
  assert.equal(result.value.fourth, 'more than 3 agent() calls in one run');
  assert.equal(state.agents.length, 5);
  assert.equal(helperRows(state).length, 2);
});

test('helpers for an agent whose working folder holds the run folder reject at the call', TIMEOUT, async () => {
  const p = helpersProject();
  // The run's folder is under p.dir/st, so a run started from p.dir holds it.
  const launched = await launch(p, `${META()}
try { await agent('x', { profile: 'fake', helpers: true }); return 'accepted'; } catch (e) { return e.message; }`, [], { cwd: p.dir });
  const { result, state } = await finished(launched);
  assert.match(result.value, /^agent\(\): helpers cannot work from .*: it holds the run folder .*, and a helper could not deliver its result\. Set cwd to a folder that does not hold it$/);
  assert.equal(state.agents.length, 0);
});

test('the same question with the default effort left out and named gets one helper, and both commands its answer', TIMEOUT, async () => {
  const p = helpersProject();
  const log = p.scratch('asks.log');
  const q = question('one answer');
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(turn({ askHelpers: [q], logTo: log }, ask({ ...q, effort: 'medium' }))))}, { profile: 'fake', helpers: true });`);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'one answer');
  assert.equal(readLines(log)[0].stdout.trim(), 'one answer');
  assert.equal(helperRows(state).length, 1);
});

test('a resume that takes an asker from the cache brings back its helpers as cached rows, with their tokens', TIMEOUT, async () => {
  const p = helpersProject();
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(turn(ask(question('kept', '', { say: 'reading', tokens: 40 })))))}, { profile: 'fake', label: 'asker', helpers: { max: 2, effort: 'high' } });`);
  const first = await finished(launched);
  assert.equal(first.result.value, 'kept');
  assert.equal(first.state.tokens, 43);
  const second = await finished(await resume(p, launched));
  assert.equal(second.result.value, 'kept');
  assert.deepEqual(startedSinceResume(second.journal), []);
  assert.deepEqual(second.state.agents.map((a) => [a.label, a.state, a.depth, a.parent, a.model, a.effort, a.tokens]), [
    ['asker', 'cached', 1, undefined, null, null, null],
    ['asker/helper-1', 'cached', 2, 0, helperModel, 'high', 43],
  ]);
  assert.equal(second.state.tokens, 43);
  assert.match(helperRows(second.state)[0].promptPreview, /^SCENARIO<</);
});

test('with runners.claude a custom runner, helpers reject at the call: they need the built-in claude runner', TIMEOUT, async () => {
  const p = project();
  const launched = await launch(p, `${META()}
try { await agent('x', { profile: 'fake', helpers: true }); return 'accepted'; } catch (e) { return e.message; }`);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'agent(): helpers need the built-in claude runner, and runners.claude in this config is of kind custom');
  assert.equal(state.agents.length, 0);
});

test('a request that names another attempt starts nothing; the same question from this attempt is served', TIMEOUT, async () => {
  const p = helpersProject();
  const gate = p.scratch('gate');
  const q = question('served');
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(turn({ waitFile: gate }, ask(q))))}, { profile: 'fake', label: 'asker', helpers: true });`);
  await until(() => readState(launched.runDir)?.agents[0]?.state === 'working', 'the asker to work');
  const prompt = questionText(q);
  const id = helperId(prompt, null);
  const dir = join(launched.runDir, 'agents', '0');
  writeFileSync(join(dir, `helper-${id}.json`), JSON.stringify({ prompt, effort: null, attempt: 7, at: 0 }));
  await until(() => readState(launched.runDir)?.logs.some((l) => l.message.startsWith(`asker: passed over helper request ${id}: it names attempt 7`)), 'the request to be passed over');
  assert.equal(existsSync(join(dir, `helper-${id}.answer.json`)), false);
  assert.equal(helperRows(readState(launched.runDir)).length, 0);
  writeFileSync(gate, '');
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'served');
  assert.equal(helperRows(state).length, 1);
});

test('a helper\'s key is in a space of its own: it differs from the script call that would follow its asker', () => {
  const asker = agentKey('', 'plan', canonicalOpts({}, { runner: 'claude', model: 'claude-opus-5-5', effort: 'medium' }));
  const resolved = { runner: HELPER.runner, model: helperModel, effort: 'medium' };
  const next = agentKey(asker, 'where is X?', canonicalOpts({ readOnly: true, cwd: '/work' }, resolved));
  assert.notEqual(helperKey(asker, 'where is X?', '/work', resolved), next);
  assert.match(helperKey(asker, 'where is X?', undefined, resolved), /^h1:[0-9a-f]{64}$/);
});

test('a worktree asker\'s helper is keyed on the asker\'s own cwd option, not its index-named worktree', TIMEOUT, async () => {
  const p = helpersProject();
  git(p.work, 'init', '-q', '-b', 'main');
  writeFileSync(join(p.work, 'file.txt'), 'hello\n');
  git(p.work, 'add', 'file.txt');
  git(p.work, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'first');
  const q = question('in a worktree');
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(turn(ask(q))))}, { profile: 'fake', label: 'asker', isolation: 'worktree', helpers: true });`);
  const { result } = await finished(launched);
  assert.equal(result.value, 'in a worktree');
  const journal = readJournal(launched.runDir);
  const askerKey = journal.find((r) => r.type === 'starting' && r.label === 'asker').key;
  const helperStart = journal.find((r) => r.type === 'starting' && r.label === 'asker/helper-1');
  assert.equal(helperStart.key, helperKey(askerKey, questionText(q), undefined, { runner: HELPER.runner, model: helperModel, effort: 'medium' }));
  assert.equal(helperStart.parentKey, askerKey);
});
