// D151: the turn-inbox events and the Task binding, on their own.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { TASK_REF, bindTask, emitTurnEvent, scrubSecrets, turnInboxDir } from '../src/oracle.mjs';
import { tempDir } from './tmp.mjs';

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
    h: pem,
    n: 3,
    z: null,
    plain: 'Fix the phone search on P-14/T-12, see wf_abcdef123456',
  });
  const text = JSON.stringify(out);
  for (const leaked of ['abcdefghijklmnopqrstuvwxyz', 'ABCDEFGHIJKLMNOPQRST', 'ghp_', 'github_pat_', 'xoxb-', 'abc.def', 'AKIA', 'AIza', 'hunter22', 's3cret', 'MIIabc']) assert.ok(!text.includes(leaked), leaked);
  assert.equal(out.g, 'api_key=[redacted] password: [redacted] token is fine');
  assert.equal(out.n, 3);
  assert.equal(out.z, null);
  assert.equal(out.plain, 'Fix the phone search on P-14/T-12, see wf_abcdef123456');
});

test('an event is written whole, 0600 in a 0700 folder, with its envelope, and fast', () => {
  const dir = join(tempDir('oracle-'), 'asks', 'turn-inbox');
  const times = [];
  for (let i = 0; i < 10; i++) {
    const start = process.hrtime.bigint();
    assert.ok(emitTurnEvent(dir, 'fleet_started', { runId: 'wf_abcdef123456', name: 'n', cwd: '/w', lead: 't1', taskRef: 'P-1/T-1', traceId: 'tr', request: 'password=abc123' }));
    times.push(Number(process.hrtime.bigint() - start) / 1e6);
  }
  times.sort((x, y) => x - y);
  assert.ok(times[5] < 30, `median ${times[5]} ms`);
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  const files = readdirSync(dir);
  assert.equal(files.length, 10);
  assert.ok(files.every((f) => f.endsWith('.json')), 'no temporary file is left');
  const path = join(dir, files[0]);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  const event = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(event.schema, 'turn-event.v1');
  assert.equal(event.kind, 'fleet_started');
  assert.equal(`${event.receipt_id}.json`, files[0]);
  assert.equal(event.trace_id, 'tr');
  assert.equal(event.surface, 'fleet');
  assert.deepEqual(event.speaker, { kind: 'machine', verified: true, via: 'fleet' });
  assert.deepEqual(event.actor, { vendor: 'fleet', session_id: 'wf_abcdef123456', terminal: 't1', cwd: '/w', worktree: null });
  assert.ok(!Number.isNaN(Date.parse(event.emitted_at)));
  assert.equal(event.request, 'password=[redacted]');
  assert.equal(new Set(files).size, 10);
});

test('an event that cannot be written returns null and throws nothing', () => {
  const root = tempDir('oracle-');
  const blocker = join(root, 'file');
  writeFileSync(blocker, '');
  assert.equal(emitTurnEvent(join(blocker, 'turn-inbox'), 'fleet_ended', { runId: 'wf_1' }), null);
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
