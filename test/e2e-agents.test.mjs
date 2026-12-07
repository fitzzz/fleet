import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { META, agentTerminals, finished, hc, hcJson, launch, project, promptFor, readLines, readState, returns, sleep, turn, until } from './harness.mjs';
import { turnEventErrors } from './turn-event.mjs';

const TIMEOUT = { timeout: 180000 };
const lit = (value) => JSON.stringify(value);
const SCHEMA = { type: 'object', required: ['x'], properties: { x: { type: 'number' } } };

// Case 5
test('invalid return gets errors and exit 1, then a valid one passes', TIMEOUT, async () => {
  const p = project();
  const log = p.scratch('returns.log');
  const launched = await launch(p, `${META()}
return await agent(${lit(promptFor(turn({ return: { x: 'nope' }, logTo: log }, { raw: 'not json', json: true, logTo: log }, { raw: '{"x":1}', logTo: log }, { return: { x: 7 }, logTo: log })))}, { schema: ${lit(SCHEMA)} });`);
  const { result, state } = await finished(launched);
  assert.deepEqual(result.value, { x: 7 });
  assert.equal(state.agents[0].state, 'done');
  const calls = readLines(log);
  assert.equal(calls[0].code, 1);
  assert.match(calls[0].stderr, /\/x must be number/);
  assert.equal(calls[1].code, 1);
  assert.match(calls[1].stderr, /not JSON/);
  assert.equal(calls[2].code, 1);
  assert.match(calls[2].stderr, /--json/);
  assert.equal(calls[3].code, 0);
  assert.equal(readFileSync(join(launched.runDir, 'agents', '0', 'invalid'), 'utf8').trim().split('\n').length, 3);
});

test('no return gets exactly one nudge, naming the command, then the return is accepted', TIMEOUT, async () => {
  const p = project();
  const input = p.scratch('input.log');
  const steps = [{ logInput: input }, ...turn(), { waitLine: true }, { status: 'working' }, { return: 'after the nudge' }, { status: 'done' }, { status: 'idle' }];
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(steps))});`);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'after the nudge');
  const typed = readFileSync(input, 'utf8');
  assert.equal(typed.split('ended your turn').length - 1, 1);
  assert.match(typed, /bin\/fleet return/);
  assert.ok(state.logs.some((l) => /nudged/.test(l.message)));
  assert.equal(state.agents[0].error, null);
});

test('a schema agent with no valid return rejects after the nudge; journal failed', TIMEOUT, async () => {
  const p = project();
  const input = p.scratch('input.log');
  const steps = [{ logInput: input }, ...turn(), { waitLine: true }, { status: 'working' }, { status: 'done' }, { status: 'idle' }];
  const launched = await launch(p, `${META()}
try {
  await agent(${lit(promptFor(steps))}, { label: 'quiet', schema: ${lit(SCHEMA)} });
  return 'resolved';
} catch (e) {
  return 'rejected: ' + e.message;
}`);
  const { result, state, journal } = await finished(launched);
  assert.match(result.value, /^rejected: quiet: no valid return after the nudge/);
  assert.equal(state.agents[0].state, 'failed');
  assert.ok(journal.some((r) => r.type === 'failed'));
  const typed = readFileSync(input, 'utf8');
  assert.equal(typed.split('ended your turn').length - 1, 1);
  assert.match(typed, /return --json/);
  assert.equal(result.failures[0].label, 'quiet');
});

test('five invalid returns reject without waiting for the turn to end', TIMEOUT, async () => {
  const p = project();
  const log = p.scratch('five.log');
  const bad = Array.from({ length: 6 }, () => ({ return: { x: 'bad' }, logTo: log }));
  const launched = await launch(p, `${META()}
try {
  return await agent(${lit(promptFor([{ status: 'idle' }, { status: 'working' }, ...bad, { sleep: 600000 }]))}, { schema: ${lit(SCHEMA)} });
} catch (e) {
  return 'rejected: ' + e.message;
}`);
  const { result, state } = await finished(launched);
  assert.match(result.value, /no valid return after 5 invalid returns/);
  assert.equal(state.agents[0].state, 'failed');
  assert.equal(readFileSync(join(launched.runDir, 'agents', '0', 'invalid'), 'utf8').trim().split('\n').length, 5);
  const sixth = await p.run(['return', '--json'], { input: '{"x":1}', env: { FLEET_RUN_DIR: launched.runDir, FLEET_CALL: '0', FLEET_ATTEMPT: '1' } });
  assert.equal(sixth.code, 1);
  assert.match(sixth.stderr, /5 invalid returns: this agent has been failed/);
});

test('a text agent with no return gives flagged screen text', TIMEOUT, async () => {
  const p = project();
  const steps = [...turn({ print: 'this is on the screen' }), { waitLine: true }, { status: 'working' }, { status: 'done' }, { status: 'idle' }];
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(steps))}, { label: 'talker' });`);
  const { result, state, journal } = await finished(launched);
  assert.match(result.value, /this is on the screen/);
  assert.equal(result.status, 'completed');
  assert.match(state.agents[0].error, /^flagged: no fleet return/);
  assert.ok(state.logs.some((l) => /talker: flagged/.test(l.message)));
  assert.ok(journal.some((r) => r.type === 'result' && r.flagged));
  assert.ok(existsSync(join(launched.runDir, 'agents', '0', 'screen.txt')));
});

test('later valid return overwrites an earlier one until the turn ends', TIMEOUT, async () => {
  const p = project();
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(turn({ return: 'first' }, { return: 'second' })))});`);
  assert.equal((await finished(launched)).result.value, 'second');
});

test('bad opts, invalid schema and an unknown profile reject', TIMEOUT, async () => {
  const p = project();
  const launched = await launch(p, `${META()}
const out = [];
for (const opts of [{ nonsense: 1 }, { isolation: 'remote' }, { schema: { type: 'not-a-type' } }, { profile: 'nope' }, { runner: 'nope' }, { label: 3 }]) {
  try {
    await agent('x', opts);
    out.push('resolved');
  } catch (e) {
    out.push(e.message);
  }
}
return out;`);
  const { result, state } = await finished(launched);
  assert.equal(result.value.length, 6);
  assert.match(result.value[0], /unknown option "nonsense"/);
  assert.match(result.value[1], /isolation may only be/);
  assert.match(result.value[2], /schema|type/);
  assert.match(result.value[3], /unknown profile/);
  assert.match(result.value[4], /unknown runner/);
  assert.match(result.value[5], /label must be a string/);
  assert.equal(state.agents.length, 0);
});

test('the 1000-call cap and the 4096-item pipeline cap reject', TIMEOUT, async () => {
  const p = project();
  const launched = await launch(p, `${META()}
const out = [];
try {
  await pipeline(new Array(4097).fill(0), (x) => x);
} catch (e) {
  out.push(e.message);
}
for (let i = 0; i < 1000; i++) agent(${lit(promptFor(turn({ sleep: 600000 })))} + i);
try {
  await agent('over');
} catch (e) {
  out.push(e.message);
}
return out;`, ['--concurrency', '1']);
  const { result, state } = await finished(launched);
  assert.match(result.value[0], /more than 4096/);
  assert.match(result.value[1], /more than 1000 agent\(\) calls/);
  assert.equal(state.agents.length, 1000);
});

// Case 6
test('terminal dies without a return on every attempt: agent() rejects, and a caught rejection lets the run continue', TIMEOUT, async () => {
  const p = project({ config: { runners: { broken: { kind: 'custom', command: ['/nonexistent/program'] } } } });
  const launched = await launch(p, `${META()}
const caught = (e) => e.message;
const dead = await agent(${lit(promptFor([{ status: 'idle' }, { status: 'working' }, { exit: 3 }]))}, { label: 'dead' }).catch(caught);
const deadSchema = await agent(${lit(promptFor([{ status: 'working' }, { exit: 0 }], 'schema'))}, { label: 'dead-schema', schema: { type: 'object' } }).catch(caught);
const missing = await agent('x', { label: 'no-program', runner: 'broken' }).catch(caught);
const next = await agent(${lit(promptFor(returns('still running')))}, { label: 'next' });
return { dead, deadSchema, missing, next };`);
  const done = await finished(launched);
  const reason = 'agent exited without returning on all 6 attempts';
  // A program env cannot find fails at once, naming it (2026-11-30), not after six restarts: the agent gives null, as a
  // failed agent does, and its row and failures() say why.
  assert.deepEqual(done.result.value, { dead: `dead: ${reason}`, deadSchema: `dead-schema: ${reason}`, missing: null, next: 'still running' });
  const missing = done.state.agents.find((a) => a.label === 'no-program');
  assert.match(missing.error, /^the program \/nonexistent\/program was not found on the agent's PATH/);
  assert.equal(missing.attempt, 1);
  assert.equal(done.result.status, 'completed');
  assert.deepEqual(done.state.agents.map((a) => a.state), ['failed', 'failed', 'failed', 'done']);
  assert.equal(done.journal.filter((r) => r.type === 'failed').length, 3);
  assert.equal(done.result.failures.length, 3);
});

test('a killed terminal without a return starts again with the same key', TIMEOUT, async () => {
  const p = project();
  const launched = await launch(p, `${META()}
const again = await agent(${lit(promptFor({ attempts: { 1: turn({ sleep: 600000 }), 2: returns('second') } }))}, { label: 'victim' });
return { again };`);
  const row = await until(() => {
    const a = readState(launched.runDir)?.agents[0];
    return a?.state === 'working' && a;
  }, 'working');
  await hcJson(['kill', row.terminal]);
  const { result, journal } = await finished(launched);
  assert.deepEqual(result.value, { again: 'second' });
  const started = journal.filter((r) => r.type === 'started');
  assert.deepEqual(started.map((r) => r.attempt), [1, 2]);
  assert.equal(started[0].key, started[1].key);
});

test('a return before the terminal exits counts even with no turn end', TIMEOUT, async () => {
  const p = project();
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor([{ status: 'working' }, { return: 'kept' }, { exit: 0 }]))});`);
  assert.equal((await finished(launched)).result.value, 'kept');
});

test('startup idle at turn 0 is never taken as a turn end', TIMEOUT, async () => {
  const p = project();
  const input = p.scratch('input.log');
  const gate = p.scratch('gate');
  const steps = [{ logInput: input }, { status: 'idle' }, { status: 'done' }, { status: 'idle' }, { status: 'working', msg: 'past the startup' }, { waitFile: gate }, { return: 'real' }, { status: 'done' }, { status: 'idle' }];
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(steps))});`);
  // Events are handled in order, so the engine has handled the startup ones. A turn end there would log its nudge at once.
  await until(() => readState(launched.runDir)?.agents[0]?.statusMsg === 'past the startup', 'the status after the startup');
  const during = readState(launched.runDir);
  assert.equal(during.status, 'running');
  assert.equal(during.agents[0].state, 'working');
  assert.ok(!during.logs.some((l) => /nudged/.test(l.message)));
  writeFileSync(gate, 'go');
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'real');
  assert.ok(!state.logs.some((l) => /nudged/.test(l.message)));
  assert.equal(existsSync(input) && readFileSync(input, 'utf8').includes('ended your turn'), false);
});

// Case 7
test('blocked agent shows blocked with kind, is not killed, continues after working', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const gate = p.scratch('gate');
  const steps = [{ status: 'idle' }, { status: 'working' }, { status: 'blocked', kind: 'permission', msg: 'may I?' }, { waitFile: gate }, { status: 'working' }, { return: 'unblocked' }, { status: 'done' }, { status: 'idle' }];
  // Frozen with the same window: once this one has been restarted, the window has passed for both.
  const clock = { attempts: { 1: [{ status: 'idle' }, { status: 'working' }, { say: 'x' }, { freeze: true }], 2: returns('clock') } };
  const launched = await launch(p, `${META()}return await parallel([
    () => agent(${lit(promptFor(steps, 'asker'))}, { label: 'asker', stallMs: 400 }),
    () => agent(${lit(promptFor(clock, 'clock'))}, { label: 'clock', stallMs: 400 }),
  ]);`);
  const row = await until(() => {
    const a = readState(launched.runDir)?.agents[0];
    return a?.state === 'blocked' && a;
  }, 'blocked');
  assert.equal(row.blockedKind, 'permission');
  assert.equal(row.statusMsg, 'may I?');
  assert.equal(readState(launched.runDir).counts.blocked, 1);
  await until(() => readState(launched.runDir)?.agents[1].attempt === 2, 'the other agent to restart');
  const stillThere = await hcJson(['get', row.terminal]);
  assert.equal(stillThere.state, 'live');
  assert.equal(readState(launched.runDir).agents[0].state, 'blocked');
  writeFileSync(gate, 'go');
  const { result, events, state } = await finished(launched);
  assert.deepEqual(result.value, ['unblocked', 'clock']);
  assert.equal(state.agents[0].attempt, 1);
  const words = events.filter((e) => e.type === 'agent' && e.index === 0).map((e) => e.state);
  assert.ok(words.indexOf('blocked') < words.lastIndexOf('working'));
});

test('an agent in error state is shown, not ended, and can recover', TIMEOUT, async () => {
  const p = project();
  const gate = p.scratch('gate');
  const steps = [{ status: 'working' }, { status: 'error', msg: 'api down' }, { waitFile: gate }, { status: 'working' }, { return: 'recovered' }, { status: 'done' }];
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(steps))});`);
  await until(() => readState(launched.runDir)?.agents[0]?.state === 'error', 'error');
  assert.equal(readState(launched.runDir).agents[0].statusMsg, 'api down');
  writeFileSync(gate, 'go');
  assert.equal((await finished(launched)).result.value, 'recovered');
});

// Case 8
test('skip gives null; skip of a queued agent too', TIMEOUT, async () => {
  const p = project();
  const launched = await launch(p, `${META()}
const r = await parallel([
  () => agent(${lit(promptFor(turn({ sleep: 600000 }), 'a'))}, { label: 'hung' }),
  () => agent(${lit(promptFor(returns('never'), 'b'))}, { label: 'queued' }),
]);
const after = await agent(${lit(promptFor(returns('after')))}, { label: 'after' });
return { r, after };`, ['--concurrency', '1']);
  await until(() => readState(launched.runDir)?.agents[0]?.state === 'working', 'working');
  assert.equal((await p.run(['skip', launched.runId, '1'])).code, 0);
  await until(() => readState(launched.runDir)?.agents[1]?.state === 'skipped', 'queued one skipped');
  assert.equal((await p.run(['skip', launched.runId, '0'])).code, 0);
  const { result, state, journal } = await finished(launched);
  assert.deepEqual(result.value, { r: [null, null], after: 'after' });
  assert.deepEqual(state.agents.map((a) => a.state), ['skipped', 'skipped', 'done']);
  assert.equal(state.counts.skipped, 2);
  assert.equal(journal.filter((r) => r.type === 'failed').length, 2);
  const refused = await p.run(['skip', launched.runId, '0']);
  assert.equal(refused.code, 1);
});

test('retry restarts with the same key and attempt 2', TIMEOUT, async () => {
  const p = project();
  const attempts = { attempts: { 1: turn({ sleep: 600000 }), 2: returns('second try') } };
  const launched = await launch(p, `${META()}return await agentDetail(${lit(promptFor(attempts))}, { label: 'flaky' });`);
  const first = await until(() => {
    const a = readState(launched.runDir)?.agents[0];
    return a?.state === 'working' && a;
  }, 'working');
  assert.equal(first.attempt, 1);
  assert.equal((await p.run(['retry', launched.runId, '0'])).code, 0);
  const { result, state, journal } = await finished(launched);
  assert.equal(result.value.result, 'second try');
  assert.equal(result.value.attempt, 2);
  assert.equal(state.agents[0].attempt, 2);
  const started = journal.filter((r) => r.type === 'started');
  assert.equal(started.length, 2);
  assert.equal(started[0].key, started[1].key);
  assert.deepEqual(started.map((r) => r.attempt), [1, 2]);
  assert.notEqual(started[0].terminal, started[1].terminal);
  assert.equal(journal.filter((r) => r.type === 'failed').length, 0);
  assert.equal(journal.find((r) => r.type === 'result').attempt, 2);
});

test('a stale attempt\'s result file is not accepted after a retry', TIMEOUT, async () => {
  const p = project();
  const attempts = { attempts: { 1: turn({ return: 'stale' }, { sleep: 600000 }), 2: returns('fresh') } };
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(attempts))});`);
  await until(() => existsSync(join(launched.runDir, 'agents', '0', 'result.json')), 'first return');
  assert.equal((await p.run(['retry', launched.runId, '0'])).code, 0);
  assert.equal((await finished(launched)).result.value, 'fresh');
});

test('a late write from an older attempt is ignored while the current attempt runs', TIMEOUT, async () => {
  const p = project();
  const gate = p.scratch('gate');
  const second = [{ status: 'working' }, { waitFile: gate }, { status: 'done' }, { waitLine: true }, { status: 'working' }, { return: 'fresh' }, { status: 'done' }];
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor({ attempts: { 1: turn({ sleep: 600000 }), 2: second } }))});`);
  await until(() => readState(launched.runDir)?.agents[0]?.state === 'working', 'working');
  assert.equal((await p.run(['retry', launched.runId, '0'])).code, 0);
  await until(() => {
    const row = readState(launched.runDir)?.agents[0];
    return row?.attempt === 2 && row.state === 'working';
  }, 'attempt 2');
  writeFileSync(join(launched.runDir, 'agents', '0', 'result.json'), JSON.stringify({ attempt: 1, kind: 'text', value: 'stale' }));
  writeFileSync(gate, 'go');
  assert.equal((await finished(launched)).result.value, 'fresh');
});

// D151: a run bound to an Oracle Task, and the lifecycle events Oracle's Task Monitor reads.
const inboxEvents = (asks) => {
  const dir = join(asks, 'turn-inbox');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => ({ path: join(dir, f), ...JSON.parse(readFileSync(join(dir, f), 'utf8')) }));
};

function fakeAsk(p) {
  const log = p.scratch('ask.argv');
  const bin = p.scratch('ask');
  writeFileSync(bin, `#!/bin/sh\nprintf '%s\\n' "$@" > ${JSON.stringify(`${log}.tmp`)} && mv ${JSON.stringify(`${log}.tmp`)} ${JSON.stringify(log)}\n`, { mode: 0o755 });
  return { bin, log };
}

test('fleet run --task gives agents ORACLE_TASK_REF and the oracle.task label, binds the Task in progress and writes fleet_started and fleet_ended', TIMEOUT, async () => {
  const p = project();
  const asks = p.scratch('asks');
  const ask = fakeAsk(p);
  const dump = p.scratch('env');
  const source = `${META()}return await agent(${lit(promptFor(returns('built', { sh: `env | grep -E '^ORACLE_(TASK_REF|TRACE_ID)=' | sort > ${dump}` })))}, { label: 'a' });`;
  const env = { ORACLE_ASKS_DIR: asks, ORACLE_ASK_BIN: ask.bin, ORACLE_TRACE_ID: 'trace-77' };
  const secret = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123';
  const launched = await launch(p, source, ['--task', 'P-14/T-12', '--keep-agents', '--request', `ship it, the key is ${secret}`], { env });
  const run = JSON.parse(readFileSync(join(launched.runDir, 'run.json'), 'utf8'));
  assert.equal(run.taskRef, 'P-14/T-12');
  assert.equal(run.traceId, 'trace-77');
  assert.equal(run.turnInbox, join(asks, 'turn-inbox'));
  const { result } = await finished(launched);
  assert.equal(result.value, 'built');
  assert.deepEqual(readFileSync(dump, 'utf8').trim().split('\n'), ['ORACLE_TASK_REF=P-14/T-12', 'ORACLE_TRACE_ID=trace-77']);
  const terminals = await agentTerminals(launched.runId, true);
  assert.ok(terminals.length >= 1);
  for (const { address } of terminals) {
    const t = await hcJson(['get', address]);
    assert.equal(t.labels['oracle.task'], 'P-14/T-12');
    assert.equal(t.labels['fleet.run'], launched.runId);
    await hc(['kill', address]);
  }
  // The binding call: in progress and bound to the run, never done.
  const argv = await until(() => existsSync(ask.log) && readFileSync(ask.log, 'utf8').trim().split('\n'), 'the ask binding call', 10000);
  assert.deepEqual(argv.slice(0, 5), ['task', 'update', 'P-14/T-12', '--status', 'in_progress']);
  assert.equal(argv[5], '--binding-json');
  assert.deepEqual(JSON.parse(argv[6]), { fleet_runs: [launched.runId], agent_work_dirs: [p.work] });
  assert.ok(!argv.includes('done'));
  const events = inboxEvents(asks);
  assert.deepEqual(events.map((e) => e.kind).sort(), ['fleet_ended', 'fleet_started']);
  for (const { path, ...e } of events) {
    assert.deepEqual(turnEventErrors(e), [], path);
    const [, ms, sha8] = basename(path).match(/^evt-(\d+)-fleet-([0-9a-f]{8})\.json$/);
    assert.equal(e.receipt_id, `rcpt_${ms}_${sha8}`);
    assert.equal(statSync(path).mode & 0o777, 0o600);
    assert.equal(e.surface, 'fleet');
    assert.deepEqual(e.speaker, { kind: 'machine', verified: true, via: 'fleet' });
    assert.deepEqual(e.actor, { vendor: 'fleet', session_id: launched.runId, cwd: p.work });
    assert.equal(e.task_ref, 'P-14/T-12');
    assert.equal(e.trace_id, 'trace-77');
    assert.equal(e.fleet.run_id, launched.runId);
    assert.equal(e.fleet.name, 'test');
    assert.equal(e.fleet.description, 'a test workflow');
    assert.ok(!JSON.stringify(e).includes(secret));
  }
  assert.equal(statSync(join(asks, 'turn-inbox')).mode & 0o777, 0o700);
  const started = events.find((e) => e.kind === 'fleet_started');
  assert.equal(started.fleet.request, 'ship it, the key is [redacted]');
  const ended = events.find((e) => e.kind === 'fleet_ended');
  assert.deepEqual(ended.fleet, { run_id: launched.runId, name: 'test', description: 'a test workflow', status: 'completed', report: 'built', result_path: join(launched.runDir, 'result.json') });
});

test('ORACLE_TASK_REF stands in for --task; without either an agent gets no Task, and ask is not called', TIMEOUT, async () => {
  const p = project();
  const asks = p.scratch('asks');
  const ask = fakeAsk(p);
  const dump = p.scratch('env');
  const source = `${META()}return await agent(${lit(promptFor(returns('ok', { sh: `env | grep -E '^ORACLE_(TASK_REF|TRACE_ID)=' > ${dump}; true` })))}, { label: 'a' });`;
  const inherited = await launch(p, source, [], { env: { ORACLE_ASKS_DIR: asks, ORACLE_ASK_BIN: ask.bin, ORACLE_TASK_REF: 'P-3/fix-phone-search' } });
  assert.equal(JSON.parse(readFileSync(join(inherited.runDir, 'run.json'), 'utf8')).taskRef, 'P-3/fix-phone-search');
  await finished(inherited);
  assert.equal(readFileSync(dump, 'utf8').trim(), 'ORACLE_TASK_REF=P-3/fix-phone-search');
  await until(() => existsSync(ask.log), 'the ask binding call', 10000);
  rmSync(ask.log);

  const none = await launch(p, `${source}\n// none`, [], { env: { ORACLE_ASKS_DIR: asks, ORACLE_ASK_BIN: ask.bin } });
  const { result } = await finished(none);
  assert.equal(result.value, 'ok');
  assert.equal(readFileSync(dump, 'utf8').trim(), '');
  const run = JSON.parse(readFileSync(join(none.runDir, 'run.json'), 'utf8'));
  assert.equal(run.taskRef, null);
  assert.equal(run.traceId, null);
  const events = inboxEvents(asks).filter((e) => e.fleet.run_id === none.runId);
  assert.deepEqual(events.map((e) => e.kind).sort(), ['fleet_ended', 'fleet_started']);
  for (const { path, ...e } of events) assert.deepEqual(turnEventErrors(e), [], path);
  assert.ok(events.every((e) => !('task_ref' in e) && e.trace_id === none.runId));
  await sleep(300);
  assert.equal(existsSync(ask.log), false);
});

test('a mistyped --task is refused before a run is made; a mistyped ORACLE_TASK_REF is only noted', TIMEOUT, async () => {
  const p = project();
  const asks = p.scratch('asks');
  const path = p.script('t.js', `${META()}return await agent(${lit(promptFor(returns('ok')))});`);
  const refused = await p.run(['run', path, '--task', 'T-12'], { env: { ORACLE_ASKS_DIR: asks } });
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /--task "T-12": a Task reference looks like P-14\/T-12/);
  assert.ok(!existsSync(p.runsRoot) || readdirSync(p.runsRoot).length === 0);
  assert.deepEqual(inboxEvents(asks), []);
  const noted = await p.run(['run', path], { env: { ORACLE_ASKS_DIR: asks, ORACLE_TASK_REF: 'whatever', ORACLE_TRACE_ID: 'x'.repeat(121) } });
  assert.equal(noted.code, 0, noted.stderr);
  assert.match(noted.stderr, /ORACLE_TASK_REF "whatever" is not used/);
  assert.match(noted.stderr, /ORACLE_TRACE_ID is not used: it is 121 characters, and an Oracle trace is at most 120/);
  const launched = JSON.parse(noted.stdout);
  const run = JSON.parse(readFileSync(join(launched.runDir, 'run.json'), 'utf8'));
  assert.equal(run.taskRef, null);
  assert.equal(run.traceId, null);
  assert.equal((await finished(launched)).result.value, 'ok');
});

test('an inbox that cannot be written and an ask that cannot start never hold up or fail a run', TIMEOUT, async () => {
  const p = project();
  // A folder under a plain file cannot be made.
  const blocker = p.scratch('blocker');
  writeFileSync(blocker, '');
  const asks = join(blocker, 'asks');
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(returns('fine')))});`, ['--task', 'P-1/T-1'], { env: { ORACLE_ASKS_DIR: asks, ORACLE_ASK_BIN: p.scratch('no-such-ask') } });
  const { result } = await finished(launched);
  assert.equal(result.status, 'completed');
  assert.equal(result.value, 'fine');
  assert.equal(readFileSync(blocker, 'utf8'), '');
});
