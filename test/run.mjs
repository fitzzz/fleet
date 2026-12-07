#!/usr/bin/env node
// `npm test`: makes an isolated hc core, runs node --test against it, then stops only that core.
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const files = readdirSync(here).filter((f) => f.endsWith('.test.mjs')).map((f) => join(here, f));
const filter = process.argv.slice(2);
const chosen = filter.length ? files.filter((f) => filter.some((word) => f.includes(word))) : files;
// With no file named, node --test would go looking for every test it can find.
if (!chosen.length) {
  console.error(`no test file matches: ${filter.join(' ')}`);
  process.exit(1);
}

// A unix socket path must stay under 107 bytes, so this root has to be short.
const scratch = `/tmp/claude-${process.getuid()}`;
const base = process.env.FLEET_TEST_BASE ?? process.env.SWARM_TEST_BASE ?? (existsSync(scratch) ? scratch : tmpdir());
const root = mkdtempSync(join(base, 'hft'));
chmodSync(root, 0o700);
const session = `hft${process.pid}`;
const dirs = { XDG_RUNTIME_DIR: join(root, 'r'), XDG_STATE_HOME: join(root, 's'), XDG_DATA_HOME: join(root, 'd'), XDG_CONFIG_HOME: join(root, 'c') };
for (const dir of Object.values(dirs)) mkdirSync(dir, { mode: 0o700 });

const env = { ...process.env, ...dirs, HC_SESSION: session };
for (const name of ['CODEX_THREAD_ID', 'HC_SOCKET', 'HC_TERMINAL_ID', 'HC_TERMINAL_SOCKET', 'HC_SCOPE', 'SWARM_CALL', 'SWARM_RUN_DIR', 'SWARM_ATTEMPT', 'SWARM_HC', 'SWARM_STALL_MS', 'SWARM_TOOL_STALL_MS', 'SWARM_NTFY', 'SWARM_AGENT_ACCOUNTS', 'AGENT_ACCOUNTS_ID', 'AGENT_ACCOUNTS_REQUIRED',
  // A Claude or muse fleet worker running npm test has its own memory switches (D69); the fake agents must not inherit them.
  'CLAUDE_CODE_DISABLE_AUTO_MEMORY', 'CLAUDE_CODE_DISABLE_ORG_MEMORY', 'MUSE_EXPERIMENTAL_MEMORY']) delete env[name];
// A run's Oracle events and Task binding (D151) never reach the person's own store: this shell's Task and trace are
// dropped, ask is only ever a test's own fake (ORACLE_ASK_BIN), and the turn-inbox lives in the test root.
for (const name of ['ORACLE_TASK_REF', 'ORACLE_TRACE_ID', 'ORACLE_ASK_BIN', 'ORACLE_ASKS_DIR']) delete env[name];
env.ORACLE_ASKS_DIR = join(root, 'oracle-asks');
// The same settings under fleet's name (D146), which agents are given beside the SWARM_ ones and which win over them.
for (const name of Object.keys(env)) if (name.startsWith('FLEET_')) delete env[name];
env.FLEET_TEST_ROOT = root;
// A run uses agent-accounts by default, found on PATH. Tests never reach the person's real one: this
// stand-in comes first and lists nothing, so runs fall back to the native login. A test that wants
// accounts sets FLEET_AGENT_ACCOUNTS to its own fake.
mkdirSync(join(root, 'bin'));
writeFileSync(join(root, 'bin', 'agent-accounts'), '#!/bin/sh\necho "the real agent-accounts is not used in tests" >&2\nexit 1\n', { mode: 0o755 });
env.PATH = `${join(root, 'bin')}${delimiter}${env.PATH}`;

const started = spawnSync('hc', ['server', 'start', '--json'], { env, encoding: 'utf8' });
if (started.status !== 0) {
  console.error(`could not start the isolated core: ${started.stderr}`);
  rmSync(root, { recursive: true, force: true });
  process.exit(1);
}
const corePid = JSON.parse(started.stdout).pid;

const stopCore = () => {
  // Same env as the start, and only if the core there is still the one this run started.
  const status = spawnSync('hc', ['server', 'status', '--json'], { env, encoding: 'utf8' });
  if (JSON.parse(status.stdout || '{}').pid === corePid) spawnSync('hc', ['server', 'stop'], { env, stdio: 'ignore' });
  else console.error(`the core on ${session} is not the one started here (pid ${corePid}); leaving it alone`);
  rmSync(root, { recursive: true, force: true });
};

const child = spawn(process.execPath, ['--test', '--test-concurrency=4', ...chosen], { env, stdio: 'inherit', cwd: dirname(here) });
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => child.kill(signal));
child.on('close', (code) => {
  stopCore();
  process.exit(code ?? 1);
});
