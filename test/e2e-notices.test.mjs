// What the lead is told mid-run besides a blocked agent and a permission prompt: an agent of the script that failed for
// good (D84). Driven through the fake agent, with a fake lead that logs what is typed into it.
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
  const notice = (label) => typed.slice(typed.indexOf(`agent="${label}" state="failed"`), typed.indexOf('</swarm:attention>', typed.indexOf(`agent="${label}" state="failed"`)));
  assert.match(typed, new RegExp(`<swarm:attention run="${launched.runId}" agent="build:x" state="failed">\nAgent "build:x" \\(index 0\\) failed, and swarm will not restart it: API Error: Connection lost mid-response\\. \\(still failing after 5 continues in a row\\)\n`));
  assert.match(notice('build:x'), /\nThe script got null for it\. swarm retry does not take a failed agent\. /);
  assert.ok(notice('build:x').includes(`To run it again: swarm stop ${launched.runId}, then swarm resume ${launched.runId}; `), notice('build:x'));
  assert.ok(notice('build:x').endsWith(`What it left: ${join(launched.runDir, 'agents', '0')}\n`), notice('build:x'));
  assert.match(notice('stuck'), /Agent "stuck" \(index 1\) failed, and swarm will not restart it: agent stalled on all 6 attempts/);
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
  assert.match(result.value, /^ERR swarm: no answer, because the helper failed/);
  assert.equal(state.agents[1].state, 'failed');
  assert.equal(count(attentionTxt(launched), 'failed'), 0);
});
