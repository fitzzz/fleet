// The per-agent state machine, fed exact event sequences through a stub hc.
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, test as nodeTest } from 'node:test';
import { AccountPool } from '../src/accounts.mjs';
import { Fleet, harvestResults } from '../src/agents.mjs';
import { resolveProfile } from '../src/config.mjs';
import { Journal, fold, readRows } from '../src/journal.mjs';
import { Lanes, agentKey, canonicalOpts } from '../src/keys.mjs';
import { processesUnder } from '../src/progress.mjs';
import { tempDir } from './tmp.mjs';

const test = (name, body) => nodeTest(name, { timeout: 60000 }, body);
process.env.FLEET_HC = join(import.meta.dirname, 'stub-hc.mjs');
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const until = async (check, what) => {
  for (let waited = 0; !check(); waited += 10) {
    assert.ok(waited < 20000, `timed out waiting for ${what}`);
    await sleep(10);
  }
};

// A program in the middle of a turn, so a result file alone does not close the agent.
const BASE = { run: [{ out: { address: 't1' } }], read: [{ out: 'screen' }], get: [{ out: { reported: true, status: { state: 'working' } } }] };

const fleets = [];
afterEach(async () => {
  await Promise.all(fleets.splice(0).map((fleet) => fleet.stopRemaining('test over')));
});

function harness(rules = {}, { config = {}, pool } = {}) {
  const dir = tempDir('fleet-');
  mkdirSync(join(dir, 'agents'));
  const write = (r) => writeFileSync(join(dir, 'rules.json'), JSON.stringify(r));
  write({ ...BASE, ...rules });
  // Per fleet, because tests in this file run one at a time.
  process.env.FLEET_STUB = dir;
  const logs = [];
  const fleet = new Fleet({
    run: { id: 'wf_abcdef123456', cwd: dir },
    runDir: dir,
    config: { profiles: {}, runners: { claude: { kind: 'custom', command: ['stub'] } }, recovery: { errorGraceMs: 30000 }, ...config },
    journal: new Journal(join(dir, 'journal.jsonl')),
    folded: new Map(),
    lanes: new Lanes(),
    concurrency: 4,
    keepAgents: false,
    engineTerminal: 't100',
    pool,
    kept: new Set(),
    hooks: { log: (m) => logs.push(m), currentPhase: () => null, touchPhase() {}, changed() {}, tellLead() {} },
  });
  fleets.push(fleet);
  const calls = (word) => {
    try {
      return readFileSync(join(dir, 'calls.log'), 'utf8').split('\n').filter((l) => l.startsWith(`${word} `));
    } catch {
      return [];
    }
  };
  const status = (state, terminal = 't1') => fleet.onEvent({ terminal, type: 'status', data: { status: { state }, reported: true } });
  const returned = (value = 'v', index = 0, attempt = 1) => {
    mkdirSync(join(dir, 'agents', String(index)), { recursive: true });
    writeFileSync(join(dir, 'agents', String(index), 'result.json'), JSON.stringify({ attempt, kind: 'text', value }));
  };
  const started = async () => until(() => fleet.recs[0]?.terminal, 'the terminal');
  return { dir, fleet, logs, calls, status, returned, started, write };
}

const nameOf = (call) => {
  const argv = JSON.parse(call.slice(call.indexOf(' ') + 1));
  return argv[argv.indexOf('--name') + 1];
};
const snapshotRow = (fields) => ({ address: 't1', state: 'live', reported: true, turn: 0, status: null, ...fields });

test('a status report alone ends a turn', async () => {
  const { fleet, status, returned, started } = harness();
  const value = fleet.call('p', {}, false);
  await started();
  status('working');
  returned('by status');
  status('done');
  assert.equal(await value, 'by status');
});

test('a turn event alone ends a turn', async () => {
  const { fleet, status, returned, started } = harness();
  const value = fleet.call('p', {}, false);
  await started();
  status('working');
  returned('by turn');
  fleet.onEvent({ terminal: 't1', type: 'turn', data: { turn: 1, state: 'done' } });
  assert.equal(await value, 'by turn');
});

test('a removed terminal counts as ended: the agent starts again until the budget is gone', async () => {
  const { fleet, status, started, write, calls } = harness();
  const rules = { ...BASE, run: [1, 2, 3, 4, 5, 6].map((n) => ({ out: { address: `t${n}` } })) };
  write(rules);
  const value = fleet.call('p', {}, false);
  await started();
  status('working');
  for (let attempt = 1; attempt <= 6; attempt++) {
    await until(() => fleet.recs[0].terminal === `t${attempt}`, `terminal ${attempt}`);
    fleet.onEvent({ terminal: `t${attempt}`, type: 'removed', data: {} });
  }
  await assert.rejects(value, /agent exited without returning on all 6 attempts/);
  assert.equal(calls('run').length, 6);
  assert.equal(fleet.recs[0].row.state, 'failed');
});

test('both the status and the turn event of one turn end give one turn end', async () => {
  const { fleet, status, calls, started } = harness();
  fleet.call('p', {}, false);
  await started();
  status('working');
  status('done');
  fleet.onEvent({ terminal: 't1', type: 'turn', data: { turn: 1, state: 'done' } });
  await until(() => calls('send').length === 1, 'the nudge');
  // Events are handled as they are delivered, and a second turn end would start closing right there.
  assert.equal(fleet.recs[0].closing, false);
  assert.equal(calls('send').length, 1);
});

test('a snapshot does not count a turn end already handled, when its turn event was lost', async () => {
  const { fleet, status, calls, started } = harness();
  fleet.call('p', {}, false);
  await started();
  status('working');
  status('done');
  await until(() => calls('send').length === 1, 'the nudge');
  fleet.onSnapshot([snapshotRow({ turn: 1, status: { state: 'done' } })]);
  assert.equal(fleet.recs[0].closing, false);
  assert.equal(calls('kill').length, 0);
  assert.equal(fleet.recs[0].row.state, 'working');
});

test('blocked counts as leaving working: a later snapshot at that turn is no new turn end', async () => {
  const { fleet, status, calls, started } = harness();
  fleet.call('p', {}, false);
  await started();
  status('working');
  status('blocked');
  fleet.onSnapshot([snapshotRow({ turn: 1, status: { state: 'blocked' } })]);
  assert.equal(fleet.recs[0].row.state, 'blocked');
  status('working');
  status('done');
  await until(() => calls('send').length === 1, 'the nudge');
  fleet.onSnapshot([snapshotRow({ turn: 2, status: { state: 'done' } })]);
  assert.equal(fleet.recs[0].closing, false);
  assert.equal(calls('kill').length, 0);
});

test('a snapshot past the local turn count is a turn end the stream missed', async () => {
  const { fleet, calls, started } = harness();
  fleet.call('p', {}, false);
  await started();
  fleet.onSnapshot([snapshotRow({ turn: 1, status: { state: 'done' } })]);
  await until(() => calls('send').length === 1, 'the nudge');
});

test('turn ends seen only in snapshots are counted once each', async () => {
  const { fleet, status, calls, started } = harness();
  const value = fleet.call('p', {}, false);
  await started();
  status('working');
  fleet.onSnapshot([snapshotRow({ turn: 1, status: { state: 'done' } })]);
  await until(() => calls('send').length === 1, 'the nudge');
  fleet.onSnapshot([snapshotRow({ turn: 1, status: { state: 'done' } })]);
  assert.equal(fleet.recs[0].closing, false);
  fleet.onSnapshot([snapshotRow({ turn: 2, status: { state: 'done' } })]);
  assert.equal(await value, 'screen');
});

test('startup idle in a snapshot at turn 0 is not a turn end', async () => {
  const { fleet, calls, started } = harness();
  fleet.call('p', {}, false);
  await started();
  fleet.onSnapshot([snapshotRow({ status: { state: 'idle' } })]);
  assert.equal(fleet.recs[0].nudged, false);
  assert.equal(fleet.recs[0].closing, false);
  assert.equal(calls('send').length, 0);
});

for (const [what, record] of [
  ['idle at turn 0', { status: { state: 'idle' } }],
  ['a program that never reported', { reported: false }],
  ['an error status', { turn: 1, status: { state: 'error' } }],
]) {
  test(`a snapshot closes a valid result when the program shows ${what}`, async () => {
    const { fleet, returned, started } = harness();
    const value = fleet.call('p', {}, false);
    await started();
    returned('on disk');
    fleet.onSnapshot([snapshotRow(record)]);
    assert.equal(await value, 'on disk');
  });
}

for (const word of ['working', 'blocked']) {
  test(`a valid result stays open while a snapshot shows ${word}`, async () => {
    const { fleet, calls, returned, started } = harness();
    fleet.call('p', {}, false);
    await started();
    returned('on disk');
    fleet.onSnapshot([snapshotRow({ status: { state: word } })]);
    assert.equal(fleet.recs[0].closing, false);
    // The result file's own check asks core, and it says working.
    await until(() => calls('get').length >= 1, 'the check of the result file');
    await sleep(100);
    assert.equal(fleet.recs[0].closing, false);
  });
}

test('a snapshot and events taken while hc run was pending apply when the reply lands', async () => {
  const gate = join(tempDir('gate-'), 'go');
  const { fleet, calls, returned, write } = harness();
  write({ ...BASE, run: [{ out: { address: 't1' }, waitFile: gate }] });
  const value = fleet.call('p', {}, false);
  await until(() => calls('run').length === 1, 'hc run');
  returned('during the gap');
  fleet.onSnapshot([snapshotRow({ turn: 1, status: { state: 'done' } })]);
  writeFileSync(gate, 'go');
  assert.equal(await value, 'during the gap');
});

test('the attempt is journaled before hc run, so a result delivered before it answers can be harvested', async () => {
  const gate = join(tempDir('gate-'), 'go');
  const { dir, fleet, calls, returned, write } = harness();
  write({ ...BASE, run: [{ out: { address: 't1' }, waitFile: gate }] });
  const value = fleet.call('p', {}, false);
  await until(() => calls('run').length === 1, 'hc run');
  returned('before hc run answered');
  // The engine dies here: a resume reads this journal and that result file.
  const rows = readRows(join(dir, 'journal.jsonl'));
  writeFileSync(gate, 'go');
  fleet.onSnapshot([snapshotRow({ turn: 1, status: { state: 'done' } })]);
  assert.equal(await value, 'before hc run answered');
  assert.deepEqual(rows.map((r) => [r.type, r.index, r.attempt]), [['starting', 0, 1]]);
  harvestResults(dir, rows, new Journal(join(dir, 'resumed.jsonl')));
  assert.deepEqual(rows.filter((r) => r.type === 'result').map((r) => [r.attempt, r.value]), [[1, 'before hc run answered']]);
});

// D119 (round 3): on a named account the starting row, journaled before hc run, names the account, so a result delivered
// before hc run answered is harvested with it; a resume whose list no longer holds that account starts it again.
test('named accounts: the starting row names the account before hc run, and a harvested result on it runs again when the list changes', async () => {
  const gate = join(tempDir('gate-'), 'go');
  const named = (id) => ({ planned: () => [id], pick: async () => id, canStart: () => true, stop() {} });
  const { dir, fleet, calls, returned, write } = harness({}, { pool: named('claude:a'), config: claudeRunner(tmpdir()) });
  Object.assign(fleet.run, { accountSource: 'named', accounts: { claude: ['claude:a'] }, agentAccountsPath: '/nowhere/launcher' });
  write({ ...BASE, run: [{ out: { address: 't1' }, waitFile: gate }] });
  const value = fleet.call('p', {}, false);
  await until(() => calls('run').length === 1, 'hc run');
  returned('before hc run answered');
  // The engine dies here: this journal has a starting row with the account and no started row.
  const rows = readRows(join(dir, 'journal.jsonl'));
  // Opened before any check, so a failing one does not leave hc run waiting.
  writeFileSync(gate, 'go');
  assert.deepEqual(rows.map((r) => [r.type, r.account]), [['starting', 'claude:a']]);
  fleet.onSnapshot([snapshotRow({ turn: 1, status: { state: 'done' } })]);
  await value;
  harvestResults(dir, rows, new Journal(join(dir, 'resumed.jsonl')));
  assert.deepEqual(rows.filter((r) => r.type === 'result').map((r) => [r.value, r.account, r.harvested]), [['before hc run answered', 'claude:a', true]]);
  // A resume from that journal with the run's list now [B]: the same call starts again, on B.
  const again = harness({}, { pool: named('claude:b'), config: claudeRunner(tmpdir()) });
  Object.assign(again.fleet.run, { accountSource: 'named', accounts: { claude: ['claude:b'] }, agentAccountsPath: '/nowhere/launcher' });
  again.fleet.folded = fold(rows);
  const rerun = again.fleet.call('p', {}, false);
  await until(() => again.calls('run').length === 1, 'hc run again');
  assert.ok(again.logs.some((l) => /: its stored result ran on claude:a, which is not among its accounts now \(claude:b\), so it runs again$/.test(l)), JSON.stringify(again.logs));
  assert.deepEqual(readRows(join(again.dir, 'journal.jsonl')).filter((r) => r.type === 'starting').map((r) => r.account), ['claude:b']);
  again.returned('on b');
  again.fleet.onSnapshot([snapshotRow({ turn: 1, status: { state: 'done' } })]);
  assert.equal(await rerun, 'on b');
});

test('events of a terminal nobody is starting are not held', async () => {
  const gate = join(tempDir('gate-'), 'go');
  const { fleet, calls, status, write, started } = harness();
  write({ ...BASE, run: [{ out: { address: 't1' }, waitFile: gate }] });
  // A terminal of an earlier launch: this event must not wait around for a later claim on t1.
  status('working');
  status('done');
  fleet.call('p', {}, false);
  await until(() => calls('run').length === 1, 'hc run');
  writeFileSync(gate, 'go');
  await started();
  // What is held is applied the moment the terminal is known, so a held turn end would have nudged by now.
  assert.equal(fleet.recs[0].nudged, false);
  assert.equal(fleet.recs[0].closing, false);
  assert.equal(calls('send').length, 0);
});

test('a nudge is sent again while the agent cannot take text', async () => {
  const { fleet, calls, status, write, started } = harness();
  write({ ...BASE, send: [{ kind: 'blocked', code: 9 }, { out: {} }] });
  fleet.call('p', { schema: { type: 'object' } }, false);
  await started();
  status('working');
  status('done');
  await until(() => calls('send').length === 2, 'the second try');
  assert.match(calls('send')[1], /return --json/);
});

test('a retry before the terminal is known waits for it', async () => {
  const gate = join(tempDir('gate-'), 'go');
  const { fleet, calls, write } = harness();
  write({ ...BASE, run: [{ out: { address: 't1' }, waitFile: gate }, { out: { address: 't2' } }] });
  fleet.call('p', {}, false);
  await until(() => calls('run').length === 1, 'hc run');
  fleet.control({ op: 'retry', index: 0 });
  writeFileSync(gate, 'go');
  await until(() => fleet.recs[0].terminal === 't2', 'the second attempt');
  assert.equal(fleet.recs[0].attempt, 2);
  assert.equal(calls('kill').length, 1);
});

test('links an agent plants in its folder are replaced, never written through', async () => {
  const { dir, fleet, write, calls } = harness();
  write({ ...BASE, run: [{ out: { address: 't1' } }, { out: { address: 't2' } }] });
  const outside = tempDir('outside-');
  const victim = (name) => {
    writeFileSync(join(outside, name), 'keep');
    return join(outside, name);
  };
  const agentDir = join(dir, 'agents', '0');
  fleet.call('p', {}, false);
  await until(() => fleet.recs[0]?.terminal === 't1', 'the first terminal');
  linkSync(victim('screen'), join(agentDir, 'screen.txt'));
  rmSync(join(agentDir, 'brief.md'));
  symlinkSync(victim('brief'), join(agentDir, 'brief.md'));
  symlinkSync(outside, join(agentDir, 'attempt-1'));
  // A result.json that names a folder outside its own as its attempt.
  writeFileSync(join(agentDir, 'result.json'), JSON.stringify({ attempt: '../../../../outside', kind: 'text', value: 'x' }));
  fleet.control({ op: 'retry', index: 0 });
  await until(() => fleet.recs[0].terminal === 't2', 'the second attempt');
  assert.equal(calls('kill').length, 1);
  for (const name of ['screen', 'brief']) assert.equal(readFileSync(join(outside, name), 'utf8'), 'keep', name);
  assert.deepEqual(readdirSync(outside).sort(), ['brief', 'screen']);
  assert.ok(lstatSync(join(agentDir, 'attempt-1')).isDirectory());
  assert.equal(readFileSync(join(agentDir, 'attempt-1', 'screen.txt'), 'utf8'), 'screen');
  assert.ok(lstatSync(join(agentDir, 'brief.md')).isFile());
  assert.match(readFileSync(join(agentDir, 'brief.md'), 'utf8'), /<task>/);
  assert.ok(existsSync(join(agentDir, 'attempt-1', 'result.json')), 'the stale result is kept with the attempt before');
});

test('five invalid returns that land before the watcher starts still fail the agent', async () => {
  const gate = join(tempDir('gate-'), 'go');
  const { dir, fleet, write, calls } = harness();
  write({ ...BASE, run: [{ out: { address: 't1' }, waitFile: gate }] });
  const value = fleet.call('p', { schema: { type: 'object' } }, false);
  await until(() => calls('run').length === 1, 'hc run');
  writeFileSync(join(dir, 'agents', '0', 'invalid'), 'nope\n'.repeat(5));
  writeFileSync(gate, 'go');
  await assert.rejects(value, /no valid return after 5 invalid returns/);
  assert.equal(fleet.recs[0].row.state, 'failed');
});

test('stop journals a valid return that had not yet closed, and rows say stopped', async () => {
  const { dir, fleet, returned, started } = harness();
  fleet.call('p', { label: 'paid' }, false);
  fleet.call('q', { label: 'not-done' }, false);
  await started();
  returned('expensive');
  const open = await fleet.stopRemaining('stopped');
  assert.equal(open.length, 2);
  const rows = readRows(join(dir, 'journal.jsonl'));
  const results = rows.filter((r) => r.type === 'result');
  assert.equal(results.length, 1);
  assert.equal(results[0].value, 'expensive');
  assert.equal(fleet.recs[0].row.state, 'done');
  assert.equal(fleet.recs[1].row.state, 'stopped');
  assert.equal(rows.filter((r) => r.type === 'failed').length, 0);
});

test('a stale attempt result is not taken at stop', async () => {
  const { dir, fleet, returned, started } = harness();
  fleet.call('p', {}, false);
  await started();
  returned('old', 0, 99);
  await fleet.stopRemaining('stopped');
  assert.equal(readRows(join(dir, 'journal.jsonl')).filter((r) => r.type === 'result').length, 0);
});

test('a terminal kept by an earlier launch is never killed for its name', async () => {
  const { fleet, calls, write, logs } = harness();
  fleet.kept.add('t50');
  write({ ...BASE, run: [{ kind: 'name_taken' }, { out: { address: 't2' } }], get: [{ out: { address: 't50', state: 'live' } }] });
  fleet.call('p', {}, false);
  await until(() => fleet.recs[0].terminal === 't2', 'the terminal');
  assert.equal(calls('kill').length, 0, logs.join('\n'));
  assert.equal(nameOf(calls('run')[1]), 'agent-0-2');
});

test('a dying child of the previous engine is killed for its name', async () => {
  const { fleet, calls, write } = harness();
  write({ ...BASE, run: [{ kind: 'name_taken' }, { out: { address: 't2' } }], get: [{ out: { address: 't9', state: 'live', labels: { 'swarm.run': 'wf_abcdef123456', 'swarm.call': '0' } } }] });
  fleet.call('p', { label: 'propose:opus' }, false);
  await until(() => fleet.recs[0].terminal === 't2', 'the terminal');
  assert.match(calls('kill')[0], /propose-opus/);
  assert.equal(nameOf(calls('run')[1]), 'propose-opus');
});

test('a name another run or another agent holds is never killed for: the new terminal gets a suffix', async () => {
  const { fleet, calls, write } = harness();
  write({ ...BASE, run: [{ kind: 'name_taken' }, { kind: 'name_taken' }, { out: { address: 't2' } }], get: [
    { out: { address: 't9', state: 'live', labels: { 'fleet.run': 'wf_otherrun0000', 'fleet.call': '0' } } },
    { out: { address: 't10', state: 'live', labels: { 'swarm.run': 'wf_abcdef123456', 'swarm.call': '3' } } },
  ] });
  fleet.call('p', { label: 'propose:opus' }, false);
  await until(() => fleet.recs[0].terminal === 't2', 'the terminal');
  assert.equal(calls('kill').length, 0);
  assert.deepEqual(calls('run').map(nameOf), ['propose-opus', 'propose-opus-2', 'propose-opus-3']);
});

test('muse takes sandbox: danger-full-access (--disable-sandbox, D129); its other values are logged as having no effect', () => {
  const { fleet, logs } = harness({}, { config: { runners: { muse: { kind: 'muse', command: ['stub'] } } } });
  fleet.concurrency = 0;
  fleet.call('m1', { runner: 'muse', model: 'muse-ember-1.0', sandbox: 'danger-full-access', label: 'off' }, false);
  assert.ok(!logs.some((m) => /sandbox has no effect/.test(m)), logs.join('\n'));
  fleet.call('m2', { runner: 'muse', model: 'muse-ember-1.0', sandbox: 'read-only', label: 'ro' }, false);
  assert.ok(logs.some((m) => /sandbox has no effect on muse/.test(m)), logs.join('\n'));
});

test('a call over the 1000 cap and an unknown sandbox reject; a sandbox outside codex is logged', async () => {
  const { fleet, logs } = harness();
  assert.throws(() => fleet.call('p', { sandbox: 'bogus' }, false), /unknown sandbox "bogus"/);
  fleet.concurrency = 0;
  fleet.call('p', { sandbox: 'read-only', label: 'quiet' }, false);
  assert.ok(logs.some((m) => /sandbox has no effect on claude/.test(m)), logs.join('\n'));
  for (let i = 1; i < 1000; i++) fleet.call(`p${i}`, {}, false);
  assert.throws(() => fleet.call('over', {}, false), /more than 1000 agent\(\) calls/);
});

test('readOnly: what cannot hold throws at the call, and what it does not cover is flagged in the log', async () => {
  const { fleet, logs } = harness({}, { config: {
    profiles: { wild: { runner: 'claude', permissions: 'bypass' } },
    runners: { claude: { kind: 'claude', command: ['stub'] }, mine: { kind: 'custom', command: ['stub'] } },
    transcripts: { claudeProjects: '/nowhere' },
  } });
  fleet.concurrency = 0;
  assert.throws(() => fleet.call('p', { readOnly: true, permissions: 'bypass' }, false), /readOnly cannot be combined with permissions: 'bypass'/);
  assert.throws(() => fleet.call('p', { readOnly: true, profile: 'wild' }, false), /readOnly cannot be combined with permissions: 'bypass'/);
  assert.throws(() => fleet.call('p', { readOnly: true, sandbox: 'workspace-write' }, false), /readOnly cannot be combined with sandbox: 'workspace-write'/);
  assert.throws(() => fleet.call('p', { readOnly: 'yes' }, false), /readOnly must be true or false/);
  assert.equal(fleet.recs.length, 0);
  // This fleet's cwd is its run folder, the case a deny over the working directory cannot serve.
  assert.throws(() => fleet.call('p', { readOnly: true }, false), /cannot work from .*it holds the run folder/);
  fleet.call('p', { readOnly: true, cwd: '/somewhere/else', label: 'ok' }, false);
  assert.equal(fleet.recs.at(-1).row.readOnly, true);
  // What readOnly cannot cover is the same on every run, so it is documented, not logged.
  assert.ok(!logs.some((m) => /readOnly on claude/.test(m)), logs.join('\n'));
  fleet.call('q', { readOnly: true, runner: 'mine', label: 'mine' }, false);
  assert.ok(logs.some((m) => /flagged: readOnly has no effect on custom runner mine/.test(m)), logs.join('\n'));
});

// Nothing should throw in these paths. When something does, the script must still get an answer.
const claudeRunner = (dir) => ({ runners: { claude: { kind: 'claude', command: ['stub'] } }, transcripts: { claudeProjects: join(dir, 'nowhere') } });

test('a throw while starting an agent settles it as failed and frees its slot', async () => {
  const pool = { planned: () => [], pick: async () => { throw new TypeError('boom at the start'); }, stop() {} };
  const { fleet, dir, write } = harness({}, { pool, config: claudeRunner(tmpdir()) });
  write(BASE);
  fleet.concurrency = 1;
  const first = fleet.call('first', {}, false);
  const second = fleet.call('second', {}, false);
  await assert.rejects(first, /boom at the start/);
  await assert.rejects(second, /boom at the start/);
  assert.equal(fleet.recs[0].row.state, 'failed');
  assert.deepEqual(readRows(join(dir, 'journal.jsonl')).filter((r) => r.type === 'failed').map((r) => r.index), [0, 1]);
});

test('a throw in a closing path settles the agent as failed', async () => {
  let picks = 0;
  const pool = {
    planned: () => [],
    pick: async () => {
      if (picks++) throw new TypeError('boom on the restart');
      return 'claude:native';
    },
    stop() {},
  };
  const { fleet, dir, started, write } = harness({}, { pool, config: claudeRunner(tmpdir()) });
  write(BASE);
  const value = fleet.call('p', { stallMs: 50 }, false);
  await started();
  await assert.rejects(value, /boom on the restart/);
  assert.equal(fleet.recs[0].row.state, 'failed');
  assert.equal(readRows(join(dir, 'journal.jsonl')).filter((r) => r.type === 'failed').length, 1);
});

// A Codex start inventories MCP servers and skills. A listing that never answers must not hold the agent.
function hungCodex() {
  const bin = tempDir('codex-');
  const codex = join(bin, 'codex');
  writeFileSync(codex, `#!/bin/sh\necho $$ >> ${JSON.stringify(join(bin, 'listings'))}\nexec sleep 600\n`, { mode: 0o755 });
  const listings = () => (existsSync(join(bin, 'listings')) ? readFileSync(join(bin, 'listings'), 'utf8').split('\n').filter(Boolean).map(Number) : []);
  const alive = (pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  const pool = { planned: () => [], pick: async () => 'codex:native', stop() {} };
  return { listings, alive, pool, config: (listLimitMs) => ({ runners: { codex: { kind: 'codex', command: [codex] } }, recovery: { errorGraceMs: 30000, listLimitMs } }) };
}

test('a skip ends a Codex start whose inventories hang, along with both listings', async () => {
  const codex = hungCodex();
  const { fleet, calls } = harness({}, { pool: codex.pool, config: codex.config(600000) });
  const value = fleet.call('p', { runner: 'codex' }, false);
  await until(() => codex.listings().length === 2, 'the two listings');
  fleet.control({ op: 'skip', index: 0 });
  assert.equal(await value, null);
  assert.equal(fleet.recs[0].row.state, 'skipped');
  assert.equal(calls('run').length, 0);
  await until(() => codex.listings().every((pid) => !codex.alive(pid)), 'both listings to end');
});

test('a retry during hung Codex inventories starts both again, with none of the budget', async () => {
  const codex = hungCodex();
  const { fleet } = harness({}, { pool: codex.pool, config: codex.config(600000) });
  fleet.call('p', { runner: 'codex' }, false);
  await until(() => codex.listings().length === 2, 'the two listings');
  fleet.control({ op: 'retry', index: 0 });
  await until(() => codex.listings().length === 4, 'both listings of the next start');
  await until(() => codex.listings().slice(0, 2).every((pid) => !codex.alive(pid)), 'both original listings to end');
  assert.equal(fleet.recs[0].restarts, 0);
  assert.equal(fleet.recs[0].row.state, 'starting');
  await fleet.stopRemaining('stopped');
});

test('a stop does not wait for a hung MCP listing', async () => {
  const codex = hungCodex();
  const { fleet } = harness({}, { pool: codex.pool, config: codex.config(600000) });
  fleet.call('p', { runner: 'codex' }, false);
  await until(() => codex.listings().length === 2, 'the two listings');
  const asked = Date.now();
  await fleet.stopRemaining('stopped');
  assert.ok(Date.now() - asked < 5000, `the stop took ${Date.now() - asked} ms`);
  await until(() => codex.listings().every((pid) => !codex.alive(pid)), 'both listings to end');
});

test('a Codex inventory that never answers fails the start after its limit, and the start is retried', async () => {
  const codex = hungCodex();
  const { fleet, logs } = harness({}, { pool: codex.pool, config: codex.config(300) });
  fleet.call('p', { runner: 'codex' }, false);
  await until(() => logs.some((m) => /could not start: could not list Codex's (MCP servers|skills): no answer within 300 ms/.test(m)), 'the failed start');
  await until(() => fleet.recs[0].attempt === 2, 'the second attempt');
});

// The agent's folder is the one folder every agent may write, so what it holds is never the schema.
test('a harvested result is checked against the schema the journal recorded, not the agent\'s schema.json', () => {
  const dir = tempDir('harvest-');
  const schema = { type: 'object', required: ['answer'] };
  const cases = [
    // A weakened schema.json does not let a value through that the script's schema refuses.
    { file: {}, value: { other: 1 }, harvested: false },
    // A schema.json that is not a schema at all neither crashes the resume nor stops a valid value.
    { file: { type: 12 }, value: { answer: 1 }, harvested: true },
  ];
  const rows = cases.map((c, index) => {
    mkdirSync(join(dir, 'agents', String(index)), { recursive: true });
    writeFileSync(join(dir, 'agents', String(index), 'schema.json'), JSON.stringify(c.file));
    writeFileSync(join(dir, 'agents', String(index), 'result.json'), JSON.stringify({ attempt: 1, kind: 'json', value: c.value }));
    return { type: 'starting', key: `k${index}`, index, attempt: 1, schema };
  });
  harvestResults(dir, rows, new Journal(join(dir, 'journal.jsonl')));
  assert.deepEqual(rows.filter((r) => r.type === 'result').map((r) => r.index), cases.flatMap((c, i) => (c.harvested ? [i] : [])));
});

test('a stored result that does not match the call\'s schema is not used: the call runs again', async () => {
  const { fleet, logs, started } = harness();
  const schema = { type: 'object', required: ['answer'] };
  const keyOf = (prompt) => agentKey('', prompt, canonicalOpts({ schema }, resolveProfile({ schema }, fleet.config)));
  fleet.folded = fold([
    { type: 'starting', key: keyOf('p'), index: 0, attempt: 1 },
    { type: 'result', key: keyOf('p'), index: 0, attempt: 1, value: { other: 1 }, harvested: true },
  ]);
  fleet.call('p', { schema, label: 'checked' }, false);
  await started();
  assert.equal(fleet.recs[0].row.state, 'starting');
  assert.ok(logs.some((m) => /checked: its stored result does not match its schema, so it runs again/.test(m)), logs.join('\n'));
});

test('a stored result that matches the call\'s schema is used', async () => {
  const { fleet } = harness();
  const schema = { type: 'object', required: ['answer'] };
  const key = agentKey('', 'p', canonicalOpts({ schema }, resolveProfile({ schema }, fleet.config)));
  fleet.folded = fold([{ type: 'starting', key, index: 0, attempt: 1 }, { type: 'result', key, index: 0, attempt: 1, value: { answer: 1 } }]);
  assert.deepEqual(await fleet.call('p', { schema }, false), { answer: 1 });
  assert.equal(fleet.recs[0].row.state, 'cached');
});

// A cached row ended when its result was journaled, so the panel's "done" hover gives that time, not the resume's.
test('a stored result keeps the time it was journaled as the row\'s end', async () => {
  const { fleet } = harness();
  const key = agentKey('', 'p', canonicalOpts({}, resolveProfile({}, fleet.config)));
  fleet.folded = fold([{ type: 'starting', key, index: 0, attempt: 1, at: 1000 }, { type: 'result', key, index: 0, attempt: 1, value: 'x', at: 5000 }]);
  await fleet.call('p', {}, false);
  assert.equal(fleet.recs[0].row.state, 'cached');
  assert.equal(fleet.recs[0].row.endedAt, 5000);
});

// An agent's process can end between the look at its children and the listing of its threads.
test('looking for work under a process that is ending never throws', async () => {
  for (let n = 0; n < 60; n++) {
    // Its parent is a shell, which reaps it while this loop runs, as Herdr reaps an agent.
    const outer = spawn('sh', ['-c', 'sleep 0.02 & echo $!; wait'], { stdio: ['ignore', 'pipe', 'ignore'] });
    const pid = Number(await new Promise((done) => outer.stdout.once('data', done)));
    while (processesUnder(pid) !== null);
    await new Promise((done) => outer.on('exit', done));
  }
});

// Run wf_a96b62d5bdb9 (portal-v2): an agent journaled its result, and its row said 'returned' while its terminal was
// being ended; a stop then came, the engine ended before that teardown did, and the row was left 'stopped'. Its result
// stands and a resume reuses it, so it is done.
test('a stop during a returned agent\'s teardown leaves it done, not stopped: its result is journaled', async () => {
  const { dir, fleet, status, returned, started, write } = harness();
  const hold = join(dir, 'kill-may-answer');
  write({ ...BASE, kill: [{ out: {}, waitFile: hold }] });
  const value = fleet.call('p', {}, false);
  await started();
  status('working');
  returned('kept');
  status('done');
  await until(() => fleet.recs[0].row.state === 'returned', 'the agent to return');
  assert.ok(readRows(join(dir, 'journal.jsonl')).some((r) => r.type === 'result' && r.value === 'kept'));
  fleet.markStopped('stopped by the lead');
  assert.equal(fleet.recs[0].row.state, 'done');
  assert.equal(fleet.recs[0].row.error ?? null, null);
  writeFileSync(hold, '');
  assert.equal(await value, 'kept');
  assert.equal(fleet.recs[0].row.state, 'done');
});

// Run wf_c27ca1d429f4 (r5-flake) met the cap and failed 404 calls over 32 minutes with nobody told (D85): the lead hears
// once at 90% of it and once at the first call refused for it, and never again in that launch.
test('the agent() cap: the lead is told once at 90% and once at the first refused call', async () => {
  const { fleet } = harness({}, { config: { limits: { calls: 10 } } });
  const told = [];
  fleet.hooks.tellLead = (text) => told.push(text);
  fleet.concurrency = 0;
  for (let i = 1; i <= 8; i++) fleet.call(`p${i}`, {}, false);
  assert.deepEqual(told, []);
  fleet.call('p9', {}, false);
  assert.equal(told.length, 1);
  assert.equal(told[0], `<fleet:attention run="wf_abcdef123456" state="agent-cap">
This run has made 9 of the 10 agent() calls one launch may make, cached ones included. Every call past 10 fails at once: agent() throws "more than 10 agent() calls in one run", and a parallel() or pipeline() slot gets null.
A resume does not reset the count: it runs the script from the start, and every cached call counts again. Work past the cap needs a new run (fleet run) for what is left.
</fleet:attention>`);
  fleet.call('p10', {}, false);
  assert.equal(told.length, 1);
  assert.throws(() => fleet.call('p11', {}, false), /more than 10 agent\(\) calls/);
  assert.equal(told.length, 2);
  assert.match(told[1], /^<fleet:attention run="wf_abcdef123456" state="agent-cap">\nThis run has made all 10 agent\(\) calls one launch may make, cached ones included, and refused the next\. Every agent\(\) call from now on fails at once: .* The agents already started carry on\.\nA resume does not reset the count/);
  assert.throws(() => fleet.call('p12', {}, false), /more than 10 agent\(\) calls/);
  assert.equal(told.length, 2);
});

// The flaky e2e-pool test, made certain (merge of 1761a61): on the pool a limit that keeps coming back is waited on at
// most twice. Each limit's status says an account can serve, so the pool marks it briefly (now + limitMarginMs); that
// wait is ahead by when the limit was seen, however long the teardown before the wait is asked for. Every other reset
// is judged when the wait is asked for (Terra's P2 on 1761a61). The test controls the clock for every teardown: the 1st
// (a brief mark) and the 3rd (a real reset, 400 ms ahead) are held while it adds 2 s, so they are past at their asks,
// and from before the 2nd and 4th limits until their waits are asked for it stands still, so those brief marks are
// ahead at their asks whatever the machine's speed (Terra's P3 on 1e88d3a). Limits: 1 brief, slow (ahead by when it
// was seen: wait); 2 brief (wait); 3 a real reset, slow (past at its ask: wait); 4 brief (ahead, none left: the agent
// fails). Judged at the ask instead (main e7c41a8, or the Fleet not recording or passing seenAt) the four are past,
// ahead, past, ahead, all waited for; on 1761a61 the 3rd is ahead by when it was seen and declined. The pool's margin
// is 50 ms, not 0, so a timer that fires 1 ms early does not wake the agent before the brief mark it waited for
// (Fable's P3 on 1e88d3a); the classification does not use it.
test('pool: a brief mark is ahead by when its limit was seen, through a slow teardown; any other reset by its own ask', async () => {
  const projects = tempDir('projects-');
  mkdirSync(join(projects, 'p'));
  const recovery = { throttleSleepMs: 45000, busyWaitMs: 60000, errorWaitMs: 30000, authSettleMs: 5000, errorGraceMs: 30000, limitMarginMs: 1000, listLimitMs: 30000, listMemoMs: 30000, helperStartMs: 500, helperWaitMs: 30000, rolloutFlagMs: 120000, promptLookMs: 15000, permissionWaitMs: 300000, backgroundGraceMs: 10000, limitNoticeMs: 1800000 };
  const pool = new AccountPool({ marginMs: 50 });
  const provider = (over) => ({ accounts_total: 2, accounts_usable: 2, exhausted: false, earliest_reset: null, reason: 'available', ...over });
  const usable = () => ({ schema_version: 1, live: true, providers: { claude: provider({}) }, models: {} });
  const usedUp = () => ({ schema_version: 1, live: true, providers: { claude: provider({ accounts_usable: 0, exhausted: true, earliest_reset: new Date(Date.now() + 400).toISOString(), reason: 'quota' }) }, models: {} });
  const statuses = [usable, usable, usedUp, usable, usable, usable];
  let reads = 0;
  pool.poolStatus = async () => statuses[reads++]();
  const { dir, fleet, logs, calls, write } = harness({}, { pool, config: { runners: { claude: { kind: 'claude', command: ['stub'] } }, transcripts: { claudeProjects: projects }, recovery } });
  fleet.run.accountSource = 'pool';
  const held = (n) => join(dir, `kill-${n}`);
  write({
    ...BASE,
    run: [1, 2, 3, 4, 5, 6].map((n) => ({ out: { address: `t${n}` } })),
    kill: [{ waitFile: held(1), out: {} }, { out: {} }, { waitFile: held(3), out: {} }, { out: {} }],
    get: [{ out: { state: 'finished', reported: true, status: { state: 'working' } } }],
  });
  const real = Date.now;
  let added = 0;
  let frozen = null;
  Date.now = () => frozen ?? real() + added;
  const waits = () => logs.filter((l) => /^\[p\] the claude pool is at a usage limit; waiting until /.test(l)).length;
  try {
    const value = fleet.call('p', { label: 'p', model: 'claude-haiku-4-5', stallMs: 5000 }, false);
    const rec = () => fleet.recs[0];
    const limitRow = () => `${JSON.stringify({ type: 'assistant', uuid: `u${Math.random()}`, sessionId: rec().conversation?.id ?? rec().sessionId, isApiErrorMessage: true, error: 'rate_limit', apiErrorStatus: 429, message: { id: 'm', type: 'message', role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text: 'All credentials for model claude-haiku-4-5 are cooling down' }], stop_reason: 'stop_sequence', usage: { input_tokens: 3, output_tokens: 0 } } })}\n`;
    let settled = false;
    value.finally(() => (settled = true)).catch(() => {});
    for (let n = 1; !settled; n++) {
      await until(() => settled || rec().terminal === `t${n}`, `terminal t${n}`);
      if (settled) break;
      const still = n === 2 || n === 4;
      if (still) frozen = Date.now();
      appendFileSync(join(projects, 'p', `${rec().conversation?.id ?? rec().sessionId}.jsonl`), limitRow());
      if (n === 1 || n === 3) {
        await until(() => calls('kill').length >= n, `teardown ${n}`);
        added += 2000;
        writeFileSync(held(n), '');
      }
      // The clock goes on from real time again, never back, so the wait's timer cannot end before its mark.
      if (still) {
        await until(() => settled || waits() >= n, `wait ${n} asked for`);
        frozen = null;
      }
      await until(() => settled || calls('run').length > n, `start ${n + 1}`);
    }
    assert.equal(await value, null);
  } finally {
    Date.now = real;
    frozen = null;
    for (const n of [1, 3]) writeFileSync(held(n), '');
  }
  const lines = (pattern) => logs.filter((l) => pattern.test(l));
  assert.equal(lines(/^\[p\] the pool status says 2 of 2 claude accounts can serve claude-haiku-4-5; trying again at /).length, 3, logs.join('\n'));
  assert.equal(lines(/^\[p\] the pool status says its claude accounts are used up until /).length, 1, logs.join('\n'));
  assert.equal(waits(), 3, 'two waits for brief marks, ahead, and one for the reset past at its ask');
  assert.equal(calls('run').length, 4, 'four starts: the first and one after each wait');
  assert.equal(fleet.recs[0].row.state, 'failed');
  assert.match(fleet.recs[0].row.error ?? JSON.stringify(fleet.recs[0].row), /usage limit: no account left and this run already waited for 2 resets/);
});
