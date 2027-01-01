// A Claude agent whose turn ends while its own background command runs (D59). Claude Code starts a new turn
// when the command ends, so fleet waits for it: no nudge, no failure, and no stall for a quiet transcript.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { META, finished, launch, project, promptFor, readJournal, readState, returns, sleep, until } from './harness.mjs';

const TIMEOUT = { timeout: 180000 };
const lit = (value) => JSON.stringify(value);
const WINDOW = 400;
const SCHEMA = { type: 'object', required: ['x'], properties: { x: { type: 'number' } } };
const start = [{ status: 'idle' }, { status: 'working' }];
// As in run wf_bc26971308cf: a test run in the background, then the turn ends saying it will pick up later.
const waits = (id) => [...start, { background: id }, { say: "The scoped run is still going; I'll pick up when it finishes." }, { status: 'done' }, { status: 'idle' }];
const notice = (id) => `<task-notification>\n<task-id>${id}</task-id>\n<tool-use-id>toolu_${id}</tool-use-id>\n<status>completed</status>\n<summary>Background command "sleep 1000" completed (exit code 0)</summary>\n</task-notification>`;
// As a real agent calls it, in its Bash tool: the timer is off while it runs, as `fleet return --json` with a schema
// takes 220 to 390 ms on a loaded machine (measured), most of this file's window.
const inBash = (step) => [{ toolOpen: 'ret' }, step, { toolClose: 'ret' }];
const nudges = (path) => (existsSync(path) ? readFileSync(path, 'utf8').split('ended your turn').length - 1 : 0);
const logged = (runDir, pattern) => (readState(runDir)?.logs ?? []).some((l) => pattern.test(l.message));

test('a turn that ends while its background command runs is not nudged; the command\'s end wakes it and it returns', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const gate = p.scratch('gate');
  const input = p.scratch('input.log');
  // Claude Code's own wake-up: the notification is queued, a new turn starts, and the notification is its message.
  const steps = [{ logInput: input }, ...waits('bz1yc1r26'), { waitFile: gate }, { taskEnded: 'bz1yc1r26' }, { status: 'working' }, { userSays: notice('bz1yc1r26') }, ...inBash({ return: { x: 1 } }), { status: 'done' }, { status: 'idle' }];
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(steps))}, ${lit({ profile: 'cl', label: 'build', schema: SCHEMA, stallMs: WINDOW })});`);
  const row = await until(() => {
    const seen = readState(launched.runDir)?.agents[0];
    return (seen?.statusMsg === 'waiting on its background command' || nudges(input) || logged(launched.runDir, /nudged/)) && seen;
  }, 'the agent to wait on its command, or a nudge');
  assert.equal(nudges(input), 0, 'no nudge');
  assert.equal(row.state, 'working');
  assert.equal(row.statusMsg, 'waiting on its background command');
  // A quiet transcript for several stall windows is no stall: the command is running, as a tool would be.
  await sleep(WINDOW * 4);
  assert.equal(readState(launched.runDir).agents[0].attempt, 1);
  assert.equal(nudges(input), 0, 'still no nudge');
  writeFileSync(gate, 'go');
  const { result, state } = await finished(launched);
  assert.deepEqual(result.value, { x: 1 });
  assert.equal(state.agents[0].state, 'done');
  assert.equal(state.agents[0].attempt, 1);
  assert.equal(nudges(input), 0);
  assert.ok(!state.logs.some((l) => /nudged|\[stall\]/.test(l.message)), JSON.stringify(state.logs));
});

test('a Monitor counts as a background command too, and a notification without a status does not end it', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const gate = p.scratch('gate');
  const input = p.scratch('input.log');
  const event = '<task-notification>\n<task-id>b11cdl3kl</task-id>\n<summary>Monitor event: "the run finishing"</summary>\n<event>Tests: 432 passed</event>\n</task-notification>';
  const steps = [
    { logInput: input }, ...start, { background: 'b11cdl3kl', monitor: true }, { say: 'Waiting on the scoped run.' }, { status: 'done' }, { status: 'idle' },
    { rawRow: JSON.stringify({ type: 'queue-operation', operation: 'enqueue', content: event }) }, { waitFile: gate },
    { taskEnded: 'b11cdl3kl' }, { status: 'working' }, { return: 'watched' }, { status: 'done' }, { status: 'idle' },
  ];
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(steps))}, ${lit({ profile: 'cl' })});`);
  await until(() => readState(launched.runDir)?.agents[0]?.statusMsg === 'waiting on its background command' || nudges(input), 'the agent to wait, or a nudge');
  await sleep(500);
  assert.equal(nudges(input), 0, 'no nudge after the Monitor event');
  writeFileSync(gate, 'go');
  const { result } = await finished(launched);
  assert.equal(result.value, 'watched');
  assert.equal(nudges(input), 0);
});

test('when its background commands end and no turn follows, the agent gets the nudge then', TIMEOUT, async () => {
  const p = project({ vendors: true, recovery: { backgroundGraceMs: 300 } });
  const gate = p.scratch('gate');
  const input = p.scratch('input.log');
  const steps = [{ logInput: input }, ...waits('b1'), { waitFile: gate }, { taskEnded: 'b1' }, { waitLine: true }, { status: 'working' }, { return: 'nudged' }, { status: 'done' }, { status: 'idle' }];
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(steps))}, ${lit({ profile: 'cl' })});`);
  await until(() => readState(launched.runDir)?.agents[0]?.statusMsg === 'waiting on its background command' || nudges(input), 'the agent to wait, or a nudge');
  await sleep(500);
  assert.equal(nudges(input), 0, 'no nudge while the command runs');
  writeFileSync(gate, 'go');
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'nudged');
  assert.equal(nudges(input), 1);
  assert.ok(state.logs.some((l) => /ended its turn without a return; nudged/.test(l.message)), JSON.stringify(state.logs));
});

test('a background command with nothing going on under it is restarted after toolStallMs, as the same command in the foreground is', TIMEOUT, async () => {
  const p = project({ vendors: true });
  // The second attempt ends a turn with no return: its nudge shows the first attempt's command is not carried over.
  const second = [...start, { say: 'done, I think' }, { status: 'done' }, { status: 'idle' }, { waitLine: true }, { status: 'working' }, { return: 'second' }, { status: 'done' }, { status: 'idle' }];
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor({ attempts: { 1: [...waits('b1'), { freeze: true }], 2: second } }))}, ${lit({ profile: 'cl', label: 'worker', stallMs: 60000, toolStallMs: WINDOW })});`);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'second');
  assert.equal(state.agents[0].attempt, 2);
  const messages = state.logs.map((l) => l.message);
  const stalled = messages.findIndex((m) => /\[stall\] agent "worker" stalled \(no progress for 400ms in a tool[;)]/.test(m));
  assert.ok(stalled >= 0, JSON.stringify(messages));
  assert.deepEqual(messages.flatMap((m, i) => (/nudged/.test(m) ? [i > stalled] : [])), [true], 'one nudge, on the second attempt');
  assert.equal(readJournal(launched.runDir).filter((r) => r.type === 'started').length, 2);
});
