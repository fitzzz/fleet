// What the lead is told mid-run besides a blocked agent and a permission prompt: an agent of the script that failed for
// good (D84), and a usage-limit wait only when it is long or nothing can be waited for (D87; the agent() cap, D85, is in
// fleet.test.mjs). Driven through the fake agent, with a fake lead that logs what is typed into it.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  META, endsIn, engineOf, fakeAccounts, finished, hc, launch, launchClosed, project, promptFor, readState, startLead, turn, typedSoFar, until,
} from './harness.mjs';

const TIMEOUT = { timeout: 180000 };
const lit = (value) => JSON.stringify(value);
const start = [{ status: 'idle' }, { status: 'working' }];
const LOST = 'API Error: Connection lost mid-response.';
// Six API errors in a row with no reply between: the agent fails and agent() gives null (D77).
const broken = [...start, { apiError: 'server_error', text: LOST }, { status: 'done' }];
const failing = promptFor({ fresh: broken, resume: broken }, 'failing');
// Stalls on every attempt: agent() rejects.
const stuck = promptFor([...start, { say: 'working on it' }, { freeze: true }], 'stuck');
const waitingFor = (gate) => promptFor([...start, { waitFile: gate }, { return: 'waited' }, { status: 'done' }], 'waiting');
const count = (path, state) => (existsSync(path) ? readFileSync(path, 'utf8').split(`state="${state}"`).length - 1 : 0);
const attentionTxt = (launched) => join(launched.runDir, 'attention.txt');
const rowState = (launched, index) => readState(launched.runDir)?.agents[index]?.state;

test('an agent that fails for good while the run goes on: the lead is told once each, with the reason, what the script got and what it can do', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const input = p.scratch('lead.log');
  const lead = await startLead(p, [{ logInput: input }, { status: 'idle' }]);
  const gate = p.scratch('gate');
  const launched = await launch(p, `${META()}return await parallel([
  () => agent(${lit(failing)}, { label: 'build:x', stallMs: 10000 }),
  () => agent(${lit(stuck)}, { label: 'stuck', stallMs: 150 }),
  () => agent(${lit(waitingFor(gate))}, { label: 'other', stallMs: 0 }),
]);`, [], { env: { HC_TERMINAL_ID: lead } });
  await until(() => count(input, 'failed') === 2, 'both failed notices');
  const typed = readFileSync(input, 'utf8');
  const notice = (label) => typed.slice(typed.indexOf(`agent="${label}" state="failed"`), typed.indexOf('</fleet:attention>', typed.indexOf(`agent="${label}" state="failed"`)));
  assert.match(typed, new RegExp(`<fleet:attention run="${launched.runId}" agent="build:x" state="failed">\nAgent "build:x" \\(index 0\\) failed, and fleet will not restart it: API Error: Connection lost mid-response\\. \\(still failing after 5 continues in a row\\)\n`));
  assert.match(notice('build:x'), /\nThe script got null for it\. fleet retry does not take a failed agent\. /);
  assert.ok(notice('build:x').includes(`To run it again: fleet stop ${launched.runId}, then fleet resume ${launched.runId}; `), notice('build:x'));
  assert.ok(notice('build:x').endsWith(`What it left: ${join(launched.runDir, 'agents', '0')}\n`), notice('build:x'));
  assert.match(notice('stuck'), /Agent "stuck" \(index 1\) failed, and fleet will not restart it: agent stalled on all 6 attempts/);
  assert.match(notice('stuck'), /\nThe script's agent\(\) call threw with this reason \(a parallel\(\) or pipeline\(\) slot gets null\)\. /);
  writeFileSync(gate, 'go');
  const { result } = await finished(launched);
  assert.deepEqual(result.value, [null, null, 'waited']);
  await until(() => endsIn(input) === 1, 'the end message');
  assert.equal(count(input, 'failed'), 2);
  assert.equal(count(attentionTxt(launched), 'failed'), 2);
  await hc(['kill', lead]);
});

test('a failure the script then ends on reaches the lead only in the end message; attention.txt keeps the notice', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const input = p.scratch('lead.log');
  const lead = await startLead(p, [{ logInput: input }, { status: 'idle' }]);
  const launched = await launch(p, `${META()}return { v: await agent(${lit(failing)}, { label: 'x', stallMs: 10000 }) };`, [], { env: { HC_TERMINAL_ID: lead } });
  const engine = engineOf(launched);
  const { result } = await finished(launched);
  assert.deepEqual(result.value, { v: null });
  await until(() => endsIn(input) === 1, 'the end message');
  await launchClosed(engine);
  await typedSoFar(lead, input);
  assert.equal(count(input, 'failed'), 0, readFileSync(input, 'utf8'));
  assert.equal(count(attentionTxt(launched), 'failed'), 1);
  await hc(['kill', lead]);
});

test('meta.handlesFailures: true leaves failed agents to the script: no notice', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const refused = await p.run(['check', p.script('bad.js', "export const meta = { name: 'x', description: 'y', handlesFailures: 'yes' };\nreturn 1;")]);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /meta\.handlesFailures must be true or false/);
  const gate = p.scratch('gate');
  const launched = await launch(p, `export const meta = { name: 'lanes', description: 'handles its own failures', handlesFailures: true };
return await parallel([
  () => agent(${lit(failing)}, { label: 'x', stallMs: 10000 }),
  () => agent(${lit(waitingFor(gate))}, { label: 'other', stallMs: 0 }),
]);`);
  assert.equal(JSON.parse(readFileSync(join(launched.runDir, 'run.json'), 'utf8')).handlesFailures, true);
  await until(() => rowState(launched, 0) === 'failed', 'the failure');
  writeFileSync(gate, 'go');
  const { result } = await finished(launched);
  assert.deepEqual(result.value, [null, 'waited']);
  assert.equal(count(attentionTxt(launched), 'failed'), 0);
});

test('a helper that fails is its asker\'s to handle: no notice to the lead', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const A = 'claude:a@example.com';
  const fake = fakeAccounts(p, [{ id: A, windows: [{ kind: 'weekly', label: '7d', used_percent: 100, resets_at: new Date(Date.now() + 3600000).toISOString() }] }]);
  const ask = { askHelpers: [{ steps: [...start, { limit: 'model' }] }], returnAnswers: true };
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(turn(ask)))}, { profile: 'fake', label: 'asker', helpers: true });`, ['--accounts', `claude=${A}`], { env: fake.env });
  const { result, state } = await finished(launched);
  assert.match(result.value, /^ERR fleet: no answer, because the helper failed/);
  assert.equal(state.agents[1].state, 'failed');
  assert.equal(count(attentionTxt(launched), 'failed'), 0);
});

// Usage limits (D87), through a fake agent-accounts.
const A = 'claude:a@example.com';
const soon = (ms) => new Date(Date.now() + ms).toISOString();
const spentUntil = (resets_at) => ({ kind: 'weekly', label: '7d', used_percent: 100, resets_at });
const limited = (tag, resumes) => promptFor({ fresh: [...start, { limit: 'model' }], resumes }, tag);
const carriesOn = (tag) => [{ status: 'working' }, { return: `after ${tag}` }, { status: 'done' }];

test('a long usage-limit wait is told once per provider, however many models wait and however often it is extended', TIMEOUT, async () => {
  const p = project({ vendors: true, recovery: { limitNoticeMs: 1000 } });
  const fake = fakeAccounts(p, [{ id: A, windows: [spentUntil(soon(2500))] }]);
  const input = p.scratch('lead.log');
  const lead = await startLead(p, [{ logInput: input }, { status: 'idle' }]);
  // "one" meets the limit again as soon as its wait ends, which extends the wait; "two" waits on another model.
  const one = limited('one', [[{ status: 'working' }, { limit: 'model' }], carriesOn('one')]);
  const two = limited('two', [carriesOn('two')]);
  const launched = await launch(p, `${META()}return await parallel([
  () => agent(${lit(one)}, { label: 'one', stallMs: 10000 }),
  () => agent(${lit(two)}, { label: 'two', model: 'claude-fable-5-1', stallMs: 10000 }),
]);`, ['--accounts', `claude=${A}`], { env: { ...fake.env, HC_TERMINAL_ID: lead } });
  const { result, state } = await finished(launched);
  assert.deepEqual(result.value, ['after one', 'after two']);
  // Three waits: one's, two's on its own model, and one's again once its first ended.
  const waits = state.logs.filter((l) => / no claude account left; waiting until /.test(l.message)).map((l) => l.message);
  assert.equal(waits.length, 3, waits.join('\n'));
  await until(() => endsIn(input) === 1, 'the end message');
  const typed = readFileSync(input, 'utf8');
  assert.equal(count(input, 'limit'), 1, typed);
  assert.match(typed, new RegExp(`<fleet:attention run="${launched.runId}" state="limit" provider="claude">\nNo claude account is left in this run, so its agents wait until \\S+Z, \\d+ s in all, and then carry on\\. Agent "(one|two)" was the first\\. To drop one: fleet skip ${launched.runId} <index>\\.\n</fleet:attention>`));
  assert.equal(count(attentionTxt(launched), 'limit'), 1);
  await hc(['kill', lead]);
});

test('no account left and nothing to wait for: the lead is told once per provider, and the agents failed of it get no notice each', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const fake = fakeAccounts(p, [{ id: A }]);
  const input = p.scratch('lead.log');
  const lead = await startLead(p, [{ logInput: input }, { status: 'idle' }]);
  const gate = p.scratch('gate');
  const launched = await launch(p, `${META()}return await parallel([
  () => agent(${lit(limited('one', [carriesOn('one')]))}, { label: 'one', stallMs: 10000 }),
  () => agent(${lit(limited('two', [carriesOn('two')]))}, { label: 'two', stallMs: 10000 }),
  () => agent(${lit(waitingFor(gate))}, { profile: 'fake', label: 'other', stallMs: 0 }),
]);`, ['--accounts', `claude=${A}`], { env: { ...fake.env, HC_TERMINAL_ID: lead } });
  await until(() => rowState(launched, 0) === 'failed' && rowState(launched, 1) === 'failed', 'both to fail');
  await until(() => count(input, 'limit') === 1, 'the limit notice');
  writeFileSync(gate, 'go');
  const { result } = await finished(launched);
  assert.deepEqual(result.value, [null, null, 'waited']);
  await until(() => endsIn(input) === 1, 'the end message');
  const typed = readFileSync(input, 'utf8');
  assert.equal(count(input, 'limit'), 1, typed);
  assert.equal(count(input, 'failed'), 0, typed);
  assert.match(typed, new RegExp(`state="limit" provider="claude">\nNo claude account is left in this run, and fleet will not wait for it: no account left and no known reset\\. Agent "(one|two)" \\(index [01]\\) failed for it and the script got null, as does any other claude agent that finds no account to start on\\. Tell the user; once one can start, fleet stop ${launched.runId} and then fleet resume ${launched.runId} run the failed agents again\\.\n</fleet:attention>`));
  await hc(['kill', lead]);
});

test('nothing to wait for is told even when the script handles its failures', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const fake = fakeAccounts(p, [{ id: A }]);
  const launched = await launch(p, `export const meta = { name: 'lanes', description: 'handles its own failures', handlesFailures: true };
return { v: await agent(${lit(limited('one', [carriesOn('one')]))}, { label: 'one', stallMs: 10000 }) };`, ['--accounts', `claude=${A}`], { env: fake.env });
  const { result } = await finished(launched);
  assert.deepEqual(result.value, { v: null });
  assert.equal(count(attentionTxt(launched), 'limit'), 1);
  assert.equal(count(attentionTxt(launched), 'failed'), 0);
});
