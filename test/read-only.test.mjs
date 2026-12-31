// The lock of a readOnly Claude or agy agent (D168), run for real: what it holds, what it leaves open, and Codex's network.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { pidNamespace } from '../src/platform/index.mjs';
import { codexNetworkArgs } from '../src/runners/codex.mjs';
import { readOnlyEnv, readOnlyProblem, readOnlyStart, READ_ONLY_SHELL } from '../src/runners/read-only.mjs';
import { tempDir } from './tmp.mjs';

const FLEET = fileURLToPath(new URL('../bin/fleet', import.meta.url));
const folders = () => {
  const root = tempDir('read-only-');
  const [work, own, state] = ['work', 'own', 'state'].map((name) => join(root, name));
  for (const dir of [work, own, state]) mkdirSync(dir);
  return { root, work, own, state };
};
const shell = (own, command, options = {}) => spawnSync(READ_ONLY_SHELL, [command], { encoding: 'utf8', ...options, env: { ...process.env, ...readOnlyEnv(own) } });

// macOS's mktemp looks at TMPDIR only when it is given a name to fill in, as a readOnly agent's brief says there.
const MKTEMP = pidNamespace() === 'macos' ? 'mktemp "$TMPDIR/x.XXXXXX"' : 'mktemp';

test('the lock refuses writes everywhere but the agent\'s own folder, even when it works in a folder above its own', () => {
  const { root, work, own } = folders();
  assert.equal(readOnlyProblem(own), null);
  for (const cwd of [work, root]) {
    const out = shell(own, `echo x > made; echo x > ${work}/made; f=$(${MKTEMP}) && echo "$f"; echo kept > ${own}/note`, { cwd });
    assert.match(out.stderr, /Read-only file system|Operation not permitted/i);
    assert.ok(out.stdout.startsWith(own), 'temporary files go in its own folder');
  }
  assert.ok(!existsSync(join(work, 'made')) && !existsSync(join(root, 'made')));
  assert.equal(readFileSync(join(own, 'note'), 'utf8'), 'kept\n');
});

test('a program in the lock reaches a server on this machine, and keeps writing its own state', async (t) => {
  const { work, own, state } = folders();
  const server = createServer((socket) => socket.end('hello from the database\n'));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const [command, ...args] = readOnlyStart(['bash', '-c', `cat < /dev/tcp/127.0.0.1/${server.address().port}; echo s > ${state}/s; echo w > ${work}/w`], { agentDir: own, state });
  const child = spawn(command, args);
  let out = '';
  child.stdout.on('data', (text) => { out += text; });
  await new Promise((done) => child.on('close', done));
  assert.equal(out, 'hello from the database\n');
  assert.ok(existsSync(join(state, 's')) && !existsSync(join(work, 'w')));
});

test('with no folder named the lock runs nothing', () => {
  const { work } = folders();
  const { FLEET_READ_ONLY_DIR, ...env } = process.env;
  const out = spawnSync(READ_ONLY_SHELL, [`echo x > ${work}/x`], { encoding: 'utf8', env });
  assert.notEqual(out.status, 0);
  assert.ok(!existsSync(join(work, 'x')));
});

test('fleet return says when a readOnly agent\'s command ran outside the lock', () => {
  const { root } = folders();
  const own = join(root, 'agents', '0');
  mkdirSync(own, { recursive: true });
  const env = { FLEET_RUN_DIR: root, FLEET_CALL: '0', FLEET_ATTEMPT: '1' };
  const result = () => JSON.parse(readFileSync(join(own, 'result.json'), 'utf8'));
  // As the brief has it: a here-document, which macOS's shells keep in a temporary file.
  const inside = spawnSync(READ_ONLY_SHELL, [`'${FLEET}' return <<'FLEET_EOF'\ndone\nFLEET_EOF`], { encoding: 'utf8', env: { ...process.env, ...env, ...readOnlyEnv(own) } });
  assert.equal(inside.status, 0, inside.stderr);
  assert.deepEqual([result().value, result().unlocked], ['done', undefined]);
  spawnSync(FLEET, ['return'], { input: 'done', env: { ...process.env, ...env, ...readOnlyEnv(own) } });
  assert.equal(result().unlocked, true);
});

test('a writing Codex agent gets the network, unless the person\'s own config turns it off', () => {
  const { root } = folders();
  const on = ['-c', 'sandbox_workspace_write.network_access=true'];
  assert.deepEqual(codexNetworkArgs(root), on, 'a new install has no config.toml');
  const put = (text) => writeFileSync(join(root, 'config.toml'), text);
  put('model = "x"\n[sandbox_workspace_write]\nwritable_roots = ["/a", "/b"]\nnetwork_access = false\n');
  assert.deepEqual(codexNetworkArgs(root), []);
  put('sandbox_workspace_write.network_access = false\n');
  assert.deepEqual(codexNetworkArgs(root), []);
  put('[sandbox_workspace_write]\nexclude_slash_tmp = true\n[other]\nnetwork_access = false\n');
  assert.deepEqual(codexNetworkArgs(root), on, 'another section\'s setting is not this one');
});
