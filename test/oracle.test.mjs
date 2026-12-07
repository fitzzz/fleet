// D151: the turn-inbox events and the Task binding, on their own.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { TASK_REF, bindTask, emitTurnEvent, scrubSecrets, turnInboxDir } from '../src/oracle.mjs';
import { tempDir } from './tmp.mjs';
import { turnEventErrors } from './turn-event.mjs';

test('the inbox is ask\'s store\'s turn-inbox/, ORACLE_ASKS_DIR first', () => {
  assert.equal(turnInboxDir({ ORACLE_ASKS_DIR: '/x/asks' }), '/x/asks/turn-inbox');
  assert.equal(turnInboxDir({}), join(homedir(), '.local', 'share', 'agent-work', 'oracle-asks', 'turn-inbox'));
});

test('Task references take the forms ask parses', () => {
  for (const ok of ['P-14/T-12', 'P-1/T-1', 'P-3/fix-phone-search', 'P-7/a1']) assert.ok(TASK_REF.test(ok), ok);
  for (const bad of ['T-12', 'P-14', 'P-14/', 'p-14/T-12', 'P-14/T-12 x', 'P-14/Fix', 'P-14/-a', 'P-x/T-1', 'P-14/T-12/1', '$(rm)']) assert.ok(!TASK_REF.test(bad), bad);
});

test('secrets are scrubbed from every string, nested too, and plain text is kept', () => {
  const pem = '-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----';
  const out = scrubSecrets({
    a: 'key sk-ant-api03-abcdefghijklmnopqrstuvwxyz and sk-proj-ABCDEFGHIJKLMNOPQRST',
    b: ['ghp_abcdefghijklmnopqrstuvwxyz0123', 'github_pat_11ABCDEFGHIJKLMNOPQRSTUV_x', 'xoxb-1234567890-abcdef'],
    c: { d: 'Authorization: Bearer abc.def.ghijklmnop', e: 'AKIAABCDEFGHIJKLMNOP', f: `AIza${'x'.repeat(35)}` },
    g: 'api_key=hunter22 password: "s3cret" token is fine',
    o: 'xoxo-1234567890-abcdef ocr1.abcdefgh.0123456789abcdef0123 token=abcdefgh12',
    u: '-----BEGIN PRIVATE KEY-----\nMIIcut',
    h: pem,
    n: 3,
    z: null,
    plain: 'Fix the phone search on P-14/T-12, see wf_abcdef123456',
  });
  const text = JSON.stringify(out);
  for (const leaked of ['abcdefghijklmnopqrstuvwxyz', 'ABCDEFGHIJKLMNOPQRST', 'ghp_', 'github_pat_', 'xoxb-', 'abc.def', 'AKIA', 'AIza', 'hunter22', 's3cret', 'MIIabc']) assert.ok(!text.includes(leaked), leaked);
  assert.equal(out.g, 'api_key=[redacted] password: [redacted] token is fine');
  assert.equal(out.o, '[redacted] [redacted] token=[redacted]');
  assert.equal(out.u, '[redacted]');
  assert.equal(out.n, 3);
  assert.equal(out.z, null);
  assert.equal(out.plain, 'Fix the phone search on P-14/T-12, see wf_abcdef123456');
});

test('an event passes turn-event.v1 strictly, is written whole, 0600 in a 0700 folder, under its evt- name, and fast', () => {
  const dir = join(tempDir('oracle-'), 'asks', 'turn-inbox');
  const times = [];
  for (let i = 0; i < 10; i++) {
    const start = process.hrtime.bigint();
    assert.ok(emitTurnEvent(dir, 'fleet_started', { runId: 'wf_abcdef123456', traceId: 'tr-1', taskRef: 'P-1/T-1', cwd: '/w', lead: 't1', fleet: { name: 'n', description: 'd', request: 'password=abc123' } }));
    times.push(Number(process.hrtime.bigint() - start) / 1e6);
  }
  times.sort((x, y) => x - y);
  assert.ok(times[5] < 30, `median ${times[5]} ms`);
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  const files = readdirSync(dir);
  assert.equal(new Set(files).size, 10);
  for (const name of files) {
    const [, ms, sha8] = name.match(/^evt-(\d{13})-fleet-([0-9a-f]{8})\.json$/) ?? [];
    assert.ok(ms, `${name} is not evt-<ts_ms>-fleet-<sha8>.json (no temporary file is left)`);
    assert.equal(statSync(join(dir, name)).mode & 0o777, 0o600);
    const event = JSON.parse(readFileSync(join(dir, name), 'utf8'));
    assert.deepEqual(turnEventErrors(event), []);
    assert.equal(event.receipt_id, `rcpt_${ms}_${sha8}`);
    assert.equal(event.emitted_at, new Date(Number(ms)).toISOString());
  }
  const event = JSON.parse(readFileSync(join(dir, files[0]), 'utf8'));
  assert.deepEqual(event, {
    schema_version: 1,
    kind: 'fleet_started',
    receipt_id: event.receipt_id,
    trace_id: 'tr-1',
    surface: 'fleet',
    speaker: { kind: 'machine', verified: true, via: 'fleet' },
    actor: { vendor: 'fleet', session_id: 'wf_abcdef123456', terminal: 't1', cwd: '/w' },
    task_ref: 'P-1/T-1',
    emitted_at: event.emitted_at,
    fleet: { run_id: 'wf_abcdef123456', lead: 't1', name: 'n', description: 'd', request: 'password=[redacted]' },
  });
});

test('with no trace, Task, lead or text, the event still passes: trace_id is the run id and nothing is null', () => {
  const dir = join(tempDir('oracle-'), 'turn-inbox');
  const path = emitTurnEvent(dir, 'fleet_ended', { runId: 'wf_abcdef123456', traceId: null, taskRef: null, cwd: '/w', lead: null, fleet: { name: 'n', description: '', status: 'failed', report: null, result_path: '/r/result.json' } });
  const event = JSON.parse(readFileSync(path, 'utf8'));
  assert.deepEqual(turnEventErrors(event), []);
  assert.equal(event.trace_id, 'wf_abcdef123456');
  assert.equal('task_ref' in event, false);
  assert.deepEqual(event.actor, { vendor: 'fleet', session_id: 'wf_abcdef123456', cwd: '/w' });
  assert.deepEqual(event.fleet, { run_id: 'wf_abcdef123456', name: 'n', status: 'failed', result_path: '/r/result.json' });
  assert.ok(!JSON.stringify(event).includes('null'));
  // Beyond the schema's lengths: left out (cwd, lead) or replaced by the run id (trace), never written invalid.
  const long = JSON.parse(readFileSync(emitTurnEvent(dir, 'fleet_started', { runId: 'wf_abcdef123456', traceId: 'x'.repeat(121), cwd: `/${'c'.repeat(1000)}`, lead: 't'.repeat(121), fleet: {} }), 'utf8'));
  assert.deepEqual(turnEventErrors(long), []);
  assert.equal(long.trace_id, 'wf_abcdef123456');
  assert.deepEqual(long.actor, { vendor: 'fleet', session_id: 'wf_abcdef123456' });
});

test('the schema check itself refuses what the old envelope had', () => {
  const ok = { schema_version: 1, kind: 'fleet_ended', receipt_id: 'rcpt_1765000000000_0123abcd', trace_id: 'wf_1', surface: 'fleet', speaker: { kind: 'machine', verified: true, via: 'fleet' }, emitted_at: '2026-12-07T10:00:00.000Z', fleet: { run_id: 'wf_1' } };
  assert.deepEqual(turnEventErrors(ok), []);
  assert.notDeepEqual(turnEventErrors({ ...ok, schema: 'turn-event.v1' }), []);
  assert.notDeepEqual(turnEventErrors({ ...ok, trace_id: null }), []);
  assert.notDeepEqual(turnEventErrors({ ...ok, receipt_id: 'fleet_ended-wf_1-x' }), []);
  assert.notDeepEqual(turnEventErrors({ ...ok, fleet: { run_id: 'wf_1', resultPath: '/r' } }), []);
  assert.notDeepEqual(turnEventErrors({ ...ok, fleet: undefined }), []);
  assert.notDeepEqual(turnEventErrors({ ...ok, actor: { vendor: 'fleet', terminal: null } }), []);
  assert.notDeepEqual(turnEventErrors({ ...ok, emitted_at: 'yesterday' }), []);
});

test('an event that cannot be written returns null and throws nothing', () => {
  const root = tempDir('oracle-');
  const blocker = join(root, 'file');
  writeFileSync(blocker, '');
  assert.equal(emitTurnEvent(join(blocker, 'turn-inbox'), 'fleet_ended', { runId: 'wf_1' }), null);
  assert.equal(readdirSync(root).length, 1);
  assert.equal(emitTurnEvent(null, 'fleet_ended', { runId: 'wf_1' }), null);
  assert.equal(emitTurnEvent(undefined, 'fleet_ended', { runId: 'wf_1' }), null);
});

test('the binding is skipped with no Task, with no ask, and under npm test unless a test names its ask', async () => {
  assert.equal(bindTask({ taskRef: null, runId: 'wf_1', cwd: '/w' }, { ORACLE_ASK_BIN: '/bin/true' }), null);
  assert.equal(bindTask({ taskRef: 'P-1/T-1', runId: 'wf_1', cwd: '/w' }, { FLEET_TEST_ROOT: '/t', PATH: '/usr/bin:/bin' }), null);
  // A path that does not exist: started and failed in the background, never thrown.
  assert.ok(bindTask({ taskRef: 'P-1/T-1', runId: 'wf_1', cwd: '/w' }, { ORACLE_ASK_BIN: '/no/such/ask' }));
  const root = tempDir('oracle-');
  const log = join(root, 'argv');
  const ask = join(root, 'ask');
  writeFileSync(ask, `#!/bin/sh\nprintf '%s\\n' "$@" > ${log}.tmp && mv ${log}.tmp ${log}\n`, { mode: 0o755 });
  const argv = bindTask({ taskRef: 'P-14/T-12', runId: 'wf_abcdef123456', cwd: '/w' }, { ORACLE_ASK_BIN: ask, PATH: process.env.PATH });
  assert.deepEqual(argv, ['task', 'update', 'P-14/T-12', '--status', 'in_progress', '--binding-json', '{"fleet_runs":["wf_abcdef123456"],"agent_work_dirs":["/w"]}']);
  for (let i = 0; i < 200 && !existsSync(log); i++) await new Promise((done) => setTimeout(done, 25));
  assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n'), argv);
});
