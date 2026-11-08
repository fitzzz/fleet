// The per-agent state machine, fed exact event sequences through a stub hc.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, test as nodeTest } from 'node:test';
import { Fleet, harvestResults } from '../src/agents.mjs';
import { Journal, readRows } from '../src/journal.mjs';
import { Lanes } from '../src/keys.mjs';

const test = (name, body) => nodeTest(name, { timeout: 60000 }, body);
process.env.SWARM_HC = join(import.meta.dirname, 'stub-hc.mjs');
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
  const dir = mkdtempSync(join(process.env.SWARM_TEST_ROOT ?? tmpdir(), 'fleet-'));
  mkdirSync(join(dir, 'agents'));
  const write = (r) => writeFileSync(join(dir, 'rules.json'), JSON.stringify(r));
  write({ ...BASE, ...rules });
  // Per fleet, because tests in this file run one at a time.
  process.env.SWARM_STUB = dir;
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
  const gate = join(mkdtempSync(join(process.env.SWARM_TEST_ROOT ?? tmpdir(), 'gate-')), 'go');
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
  const gate = join(mkdtempSync(join(process.env.SWARM_TEST_ROOT ?? tmpdir(), 'gate-')), 'go');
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

test('events of a terminal nobody is starting are not held', async () => {
  const gate = join(mkdtempSync(join(process.env.SWARM_TEST_ROOT ?? tmpdir(), 'gate-')), 'go');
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
  const gate = join(mkdtempSync(join(process.env.SWARM_TEST_ROOT ?? tmpdir(), 'gate-')), 'go');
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
    { out: { address: 't9', state: 'live', labels: { 'swarm.run': 'wf_otherrun0000', 'swarm.call': '0' } } },
    { out: { address: 't10', state: 'live', labels: { 'swarm.run': 'wf_abcdef123456', 'swarm.call': '3' } } },
  ] });
  fleet.call('p', { label: 'propose:opus' }, false);
  await until(() => fleet.recs[0].terminal === 't2', 'the terminal');
  assert.equal(calls('kill').length, 0);
  assert.deepEqual(calls('run').map(nameOf), ['propose-opus', 'propose-opus-2', 'propose-opus-3']);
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
