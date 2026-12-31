// `npm test` itself, run inside the isolated environment against throwaway cores only.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { coreSocket } from '../src/platform/index.mjs';
import { hcJson, project, sleep, until } from './harness.mjs';

const TIMEOUT = { timeout: 180000 };
const RUN = join(import.meta.dirname, 'run.mjs');

function privateCore(p) {
  const runtime = mkdtempSync(join(p.dir, 'r'));
  const state = join(runtime, 's');
  mkdirSync(state);
  return { HC_SESSION: `hftv${process.pid}`, XDG_RUNTIME_DIR: runtime, XDG_STATE_HOME: state };
}

test('the harness refuses to load with HC_SOCKET set', TIMEOUT, () => {
  const out = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(join(import.meta.dirname, 'harness.mjs'))})`], {
    env: { ...process.env, HC_SOCKET: '/some/other/core.sock' },
    encoding: 'utf8',
  });
  assert.notEqual(out.status, 0);
  assert.match(out.stderr, /HC_SOCKET must be unset/);
});

test('npm test neither reaches nor stops a core named by HC_SOCKET', TIMEOUT, async () => {
  const p = project();
  const core = privateCore(p);
  const { pid } = await hcJson(['server', 'status'], { env: core });
  const socket = coreSocket(core);
  const out = spawnSync(process.execPath, [RUN, 'stub-only-none'], {
    env: { ...process.env, HC_SOCKET: socket, FLEET_TEST_BASE: p.dir },
    encoding: 'utf8',
  });
  assert.match(out.stderr, /no test file matches/);
  const again = spawnSync(process.execPath, [RUN, 'unit'], {
    env: { ...process.env, HC_SOCKET: socket, FLEET_TEST_BASE: p.dir },
    encoding: 'utf8',
  });
  assert.equal(again.status, 0, again.stderr);
  assert.equal((await hcJson(['server', 'status'], { env: core })).pid, pid);
  await hcJson(['server', 'stop'], { env: core });
});

test('SIGHUP to npm test still stops its core and removes its directory', TIMEOUT, async () => {
  const p = project();
  const child = spawn(process.execPath, [RUN, 'e2e-lifecycle'], { env: { ...process.env, FLEET_TEST_BASE: p.dir }, stdio: 'ignore' });
  const ended = new Promise((done) => child.on('close', done));
  const root = await until(() => readdirSync(p.dir).find((f) => f.startsWith('hft')), 'its root');
  const home = coreSocket({ XDG_RUNTIME_DIR: join(p.dir, root, 'r'), XDG_STATE_HOME: join(p.dir, root, 's') });
  await until(() => existsSync(home.slice(0, home.indexOf('/herdr-core/') + 12)), 'its core');
  await sleep(300);
  child.kill('SIGHUP');
  await ended;
  await until(() => !existsSync(join(p.dir, root)), 'its directory to go', 20000);
});
