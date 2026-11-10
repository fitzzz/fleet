// Helpers (D51, D54): what happens around an asker that waits on them. A helper with no account left fails at
// once; an asker's timers pause only while its `swarm helper` waits; a retry forgets what its old conversation
// asked; a helper in its asker's slot moves to the first free one; an asker whose end is decided starts no
// helper; and the paths a helper can fail, restart or move by. Driven through the fake agent.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { META, fakeAccounts, finished, git, hcWrapper, launch, project, promptFor, readJournal, readState, returns, turn, until } from './harness.mjs';

const TIMEOUT = { timeout: 180000 };
const lit = (value) => JSON.stringify(value);
const ask = (...questions) => ({ askHelpers: questions, returnAnswers: true });
const asking = (steps, more = {}) => ({ steps, ...more });
const question = (answer, tag) => asking(returns(answer), { tag });
const stuck = (tag) => asking([{ status: 'idle' }, { status: 'working' }, { freeze: true }], { tag });
const start = [{ status: 'idle' }, { status: 'working' }];
const helperRows = (state) => state.agents.filter((a) => a.parent !== undefined);
const helperAt = (launched, label, word) => until(() => {
  const row = readState(launched.runDir)?.agents.find((a) => a.label === label);
  return row?.state === word && row;
}, `${label} ${word}`);
const A = 'claude:a@example.com';
const B = 'claude:b@example.com';
const soon = (ms) => new Date(Date.now() + ms).toISOString();
const spent = (resets_at) => ({ kind: 'weekly', label: '7d', used_percent: 100, resets_at });

test('a helper that finds no Claude account left fails at once: its asker hears why, and when the reset is', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const fake = fakeAccounts(p, [{ id: A, windows: [spent(soon(3600000))] }]);
  const launched = await launch(p, `${META()}
const answer = await agent(${lit(promptFor(turn(ask(asking([...start, { limit: 'model' }])))))}, { profile: 'fake', label: 'asker', helpers: true });
return { answer, failures: failures() };`, ['--accounts', `claude=${A}`], { env: fake.env });
  const { result, state } = await finished(launched);
  assert.match(result.value.answer, /^ERR swarm: no answer, because the helper failed: usage limit: no claude account is left in this run \(the earliest reset is \d{4}-\d\d-\d\dT[\d:.]+Z\), and a helper does not wait\. Do that part yourself\.$/);
  assert.deepEqual(result.value.failures, []);
  const [helper] = helperRows(state);
  assert.equal(helper.state, 'failed');
  assert.ok(!state.agents.some((a) => a.state === 'limit'));
});

test('an asker whose swarm helper was cut off, and which then hung, is stall-restarted while its helper still runs', TIMEOUT, async () => {
  const p = project({ vendors: true, recovery: { helperWaitMs: 2000 } });
  const attempts = { 1: [...start, { say: 'asking' }, { askHelpers: [{ ...stuck(), killAfter: 500 }] }, { freeze: true }], 2: returns('second') };
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor({ attempts }))}, { profile: 'cl', label: 'asker', helpers: true, stallMs: 1500 });`);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'second');
  const [asker] = state.agents;
  assert.equal(asker.attempt, 2);
  assert.ok(state.logs.some((l) => /\[stall\] agent "asker" stalled/.test(l.message)), JSON.stringify(state.logs));
  const [helper] = helperRows(state);
  assert.equal(helper.state, 'skipped', 'it ran until its asker ended');
  assert.ok(helper.endedAt >= asker.startedAt, 'the helper still ran when the asker started over');
});

test('retrying an asker skips its helpers and forgets what did not deliver: the fresh one has its cap, its timers, and can ask again', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const go = p.scratch('go');
  const one = asking(returns('one', { waitFile: go }), { tag: 'one' });
  const attempts = {
    1: [...start, { say: 'a' }, { askHelpers: [one] }, { freeze: true }],
    // Asks nothing and hangs: its stall timer has to run.
    2: [...start, { say: 'b' }, { freeze: true }],
    3: turn(ask(question('two', 'two'), one)),
  };
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor({ attempts }))}, { profile: 'cl', label: 'asker', helpers: 1, stallMs: 1500 });`);
  await helperAt(launched, 'asker/helper-1', 'working');
  const retried = Date.now();
  assert.equal((await p.run(['retry', launched.runId, '0'])).code, 0);
  await helperAt(launched, 'asker/helper-1', 'skipped');
  writeFileSync(go, '');
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'two\none', 'a new helper answered the question the skipped one had');
  const [asker] = state.agents;
  assert.equal(asker.attempt, 3);
  assert.ok(asker.startedAt - retried < 15000, `the second attempt stalled ${asker.startedAt - retried} ms after the retry, so its timer ran`);
  assert.deepEqual(helperRows(state).map((a) => [a.label, a.state]), [['asker/helper-1', 'skipped'], ['asker/helper-2', 'done'], ['asker/helper-3', 'done']]);
});

test('a helper in its asker\'s slot moves to the first slot that frees; a queued agent keeps waiting', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const helping = p.scratch('helping');
  const launched = await launch(p, `${META()}
return await parallel([
  () => agent(${lit(promptFor(turn(ask(asking(returns('lent', { writeFile: helping }, { sleep: 3000 }))))))}, { label: 'asker', helpers: true }),
  () => agent(${lit(promptFor(returns('b', { waitFile: helping })))}, { label: 'b' }),
  () => agent(${lit(promptFor(returns('c')))}, { label: 'c' }),
]);`, ['--concurrency', '2']);
  const { result, state } = await finished(launched);
  assert.deepEqual(result.value, ['lent', 'b', 'c']);
  const [helper] = helperRows(state);
  const c = state.agents.find((a) => a.label === 'c');
  assert.ok(c.startedAt >= helper.endedAt, 'the helper took the slot b freed, so c waited for it');
});

test('an asker being skipped starts none of its queued helpers, though a running one ends in the meantime', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const go = p.scratch('go');
  const slow = p.scratch('slow-kill');
  // The asker's terminal takes 3 s to die, so its first helper ends while the asker still holds its slot.
  const wrapper = hcWrapper(p, `if [ "$1" = kill ] && [ -e ${slow} ] && [ "$2" = "$(cat ${slow})" ]; then touch ${slow}.dying; sleep 3; fi`);
  // Both wait: the two requests can arrive in either order, and whichever is helper-1 has to still be running.
  const asks = ask(asking(returns('a', { waitFile: go }), { tag: 'a' }), asking(returns('b', { waitFile: go }), { tag: 'b' }));
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(turn(asks)))}, { label: 'asker', helpers: 1 });`, [], { env: { SWARM_HC: wrapper } });
  await helperAt(launched, 'asker/helper-1', 'working');
  writeFileSync(slow, readState(launched.runDir).agents[0].terminal);
  assert.equal((await p.run(['skip', launched.runId, '0'])).code, 0);
  await until(() => existsSync(`${slow}.dying`), 'the asker\'s terminal to be killed');
  writeFileSync(go, '');
  const { state } = await finished(launched);
  const second = state.agents.find((a) => a.label === 'asker/helper-2');
  assert.equal(second.state, 'skipped');
  assert.equal(readJournal(launched.runDir).filter((r) => r.type === 'started' && r.label === 'asker/helper-2').length, 0, 'it never started');
});

test('a retry reads the transcript once more: tokens written since the last poll count', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const grew = p.scratch('grew');
  const attempts = { 1: [...start, { say: 'first', tokens: 60 }, { sleep: 2500 }, { say: 'more', tokens: 5000 }, { writeFile: grew }, { freeze: true }], 2: returns('second', { say: 'again', tokens: 10 }) };
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor({ attempts }))}, { profile: 'cl' });`);
  await until(() => existsSync(grew), 'the second reply');
  assert.equal((await p.run(['retry', launched.runId, '0'])).code, 0);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'second');
  assert.equal(state.agents[0].tokens, 5003 + 13);
});

test('swarm helper cut off and run again while its helper still runs gets that helper\'s answer', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const q = asking(returns('late', { sleep: 1500 }));
  const { result, state } = await finished(await launch(p, `${META()}return await agent(${lit(promptFor(turn({ askHelpers: [{ ...q, killAfter: 300 }] }, ask(q))))}, { label: 'asker', helpers: true });`));
  assert.equal(result.value, 'late');
  assert.deepEqual(helperRows(state).map((a) => a.state), ['done']);
});

test('an asker\'s stall timer runs again once its helpers have answered', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const attempts = { 1: [...start, { say: 'x' }, { askHelpers: [question('quick')] }, { freeze: true }], 2: returns('second') };
  const { result, state } = await finished(await launch(p, `${META()}return await agent(${lit(promptFor({ attempts }))}, { profile: 'cl', label: 'asker', helpers: true, stallMs: 1500 });`));
  assert.equal(result.value, 'second');
  assert.equal(state.agents[0].attempt, 2);
  assert.deepEqual(helperRows(state).map((a) => a.state), ['done']);
});

test('a lender that restarts while its slot is lent keeps one slot; one that is skipped hands it to its helper first', TIMEOUT, async () => {
  const p = project({ vendors: true, recovery: { helperWaitMs: 2000 } });
  const q = asking(returns('lent answer', { sleep: 6000 }));
  const attempts = { 1: [...start, { say: 'x' }, { askHelpers: [{ ...q, killAfter: 300 }] }, { freeze: true }], 2: turn(ask(q)) };
  const restarted = await launch(p, `${META()}
return await parallel([
  () => agent(${lit(promptFor({ attempts }))}, { profile: 'cl', label: 'asker', helpers: true, stallMs: 1500 }),
  () => agent(${lit(promptFor(returns('other')))}, { profile: 'fake', label: 'other' }),
]);`, ['--concurrency', '1']);
  const first = await finished(restarted);
  assert.deepEqual(first.result.value, ['lent answer', 'other']);
  assert.equal(first.state.agents[0].attempt, 2);
  assert.equal(helperRows(first.state).length, 1);
  assert.ok(first.state.agents[1].startedAt >= first.state.agents[0].endedAt, 'other waited for the one slot');

  const skipped = await launch(p, `${META()}
return await parallel([
  () => agent(${lit(promptFor(turn(ask(stuck()))))}, { profile: 'fake', label: 'asker', helpers: true }),
  () => agent(${lit(promptFor(returns('other')))}, { profile: 'fake', label: 'other' }),
]);`, ['--concurrency', '1']);
  await helperAt(skipped, 'asker/helper-1', 'working');
  assert.equal((await p.run(['skip', skipped.runId, '0'])).code, 0);
  const second = await finished(skipped);
  assert.deepEqual(second.result.value, [null, 'other']);
  const [helper] = helperRows(second.state);
  assert.equal(helper.state, 'skipped');
  assert.ok(second.state.agents[1].startedAt >= helper.endedAt, 'the helper held the freed slot until it ended');
});

test('a helper that stalls starts over, and one whose terminal ends resumes: both answer', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const stalls = asking({ attempts: { 1: [...start, { say: 'x' }, { freeze: true }], 2: returns('after a stall') } }, { tag: 'stalls' });
  const exits = asking({ fresh: [...start, { say: 'x' }, { exit: 0 }], resume: [{ status: 'working' }, { return: 'after an exit' }, { status: 'done' }] }, { tag: 'exits' });
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(turn(ask(stalls, exits))))}, { profile: 'fake', label: 'asker', helpers: true });`, [], { env: { SWARM_STALL_MS: '1500' } });
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'after a stall\nafter an exit');
  assert.deepEqual(helperRows(state).map((a) => a.state), ['done', 'done']);
});

test('a helper that hits a usage limit moves to the next Claude account and answers', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const fake = fakeAccounts(p, [{ id: A }, { id: B }]);
  const moves = asking({ byAccount: { [A]: [...start, { say: 'x' }, { limit: 'weekly' }], [B]: [{ status: 'working' }, { return: 'moved' }, { status: 'done' }] } });
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(turn(ask(moves))))}, { profile: 'fake', label: 'asker', helpers: true });`, ['--accounts', `claude=${A},${B}`], { env: fake.env });
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'moved');
  const [helper] = helperRows(state);
  assert.deepEqual(helper.moves.map((m) => [m.from, m.to]), [[A, B]]);
});

test('a worktree asker\'s helper works in that worktree', TIMEOUT, async () => {
  const p = project({ vendors: true });
  git(p.work, 'init', '-q', '-b', 'main');
  writeFileSync(join(p.work, 'file.txt'), 'hello\n');
  git(p.work, 'add', 'file.txt');
  git(p.work, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'first');
  const where = p.scratch('helper-cwd');
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(turn(ask(asking(returns('here', { recordCwd: where }))))))}, { label: 'asker', helpers: true, isolation: 'worktree' });`);
  const { result } = await finished(launched);
  assert.equal(result.value, 'here');
  const started = readJournal(launched.runDir).find((r) => r.type === 'started' && r.label === 'asker');
  assert.ok(started.worktree && started.worktree !== p.work, JSON.stringify(started));
  assert.equal(readFileSync(where, 'utf8'), started.worktree);
});
