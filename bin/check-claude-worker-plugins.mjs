// Run in the worker's project, from the engine's environment. An optional argv prefix
// selects the worker launcher and account, so its config can differ from the engine's.
import { spawnSync } from 'node:child_process';
import { claudeArgv } from '../src/runners/claude.mjs';

const cwd = process.cwd();
const [command = 'claude', ...prefix] = process.argv.slice(2);
const launch = claudeArgv({
  start: [], resolved: {}, opts: {}, claudeSession: [], fleet: 'fleet',
  cwd, agentDir: cwd, claudeMdExcludes: [], prompt: '',
});
const flags = launch.slice(0, launch.indexOf('--allowedTools'));
const result = spawnSync(command, [...prefix, ...flags, 'plugin', 'list', '--json'], {
  cwd, encoding: 'utf8', timeout: 20000, killSignal: 'SIGKILL',
});
if (result.status !== 0) {
  console.error('flagged: Claude worker plugin inventory failed:', result.error?.message ?? result.signal ?? `exit ${result.status}`);
  process.exit(1);
}
let plugins;
try {
  plugins = JSON.parse(result.stdout);
} catch (error) {
  console.error('flagged: Claude worker plugin inventory was not JSON:', error.message);
  process.exit(1);
}
if (!Array.isArray(plugins)) {
  console.error('flagged: Claude worker plugin inventory was not a list');
  process.exit(1);
}
const enabled = new Set(plugins.filter((plugin) => plugin.enabled).map((plugin) => plugin.id));
for (const id of enabled) {
  if (!id.endsWith('@builtin')) {
    console.error(`flagged: Claude worker plugin enabled: ${id}`);
    process.exitCode = 1;
  }
}
