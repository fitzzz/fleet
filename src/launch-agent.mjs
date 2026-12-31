// macOS's schedule for the nightly model refresh (D170): a LaunchAgent of the signed-in person, for install.sh --nightly.
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { PKG_ROOT } from './config.mjs';
import { stateHome } from './state.mjs';

export const LABEL = 'io.github.fitzzz.fleet.models-refresh';
const MARK = '<!-- fleet-managed: written by fleet\'s install.sh; install it again to change it. -->';
const escape = (text) => text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
const string = (text) => `<string>${escape(text)}</string>`;
const agentPath = () => join(homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);

// launchd starts it with the system's PATH only, so it is told where node, fleet and the agent tools are. A login shell adds
// what the person's own profile does. A night the Mac sleeps through runs when it wakes; one it is switched off is skipped.
export function plist({ root = PKG_ROOT, home = homedir(), node = process.execPath, log = join(stateHome(), 'fleet', 'models-refresh.launchd.log') } = {}) {
  const path = [...new Set([dirname(node), join(home, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'])].join(':');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
${MARK}
<plist version="1.0">
<dict>
  <key>Label</key>${string(LABEL)}
  <key>ProgramArguments</key>
  <array>${['/bin/zsh', '-lc', 'exec "$0"', join(root, 'bin', 'fleet-models-refresh')].map(string).join('')}</array>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key>${string(path)}</dict>
  <key>StartCalendarInterval</key>
  <dict><key>Hour</key><integer>0</integer><key>Minute</key><integer>0</integer></dict>
  <key>StandardOutPath</key>${string(log)}
  <key>StandardErrorPath</key>${string(log)}
</dict>
</plist>
`;
}

const ours = (path) => existsSync(path) && lstatSync(path).isFile() && readFileSync(path, 'utf8').includes(MARK);

function launchctl(...args) {
  const { status, stderr, error } = spawnSync('launchctl', args, { encoding: 'utf8' });
  return status === 0 ? null : (error?.message ?? stderr.trim()) || `exit ${status}`;
}

export function launchAgent(action, { path = agentPath(), pause = 500 } = {}) {
  const domain = `gui/${process.getuid()}`;
  if (action === 'path') {
    console.log(path);
    return 0;
  }
  if (action === 'ours') return ours(path) ? 0 : 1;
  if (lstatSync(path, { throwIfNoEntry: false }) && !ours(path)) throw new Error(`refusing: ${path} already exists and belongs to another install`);
  if (action === 'check') return 0;
  if (action === 'remove') {
    launchctl('bootout', `${domain}/${LABEL}`); // It fails when the agent is not loaded, which is what is wanted.
    rmSync(path, { force: true });
    return 0;
  }
  if (action !== 'install') throw new Error('use path, ours, check, install or remove');
  const text = plist();
  mkdirSync(dirname(path), { recursive: true });
  mkdirSync(join(stateHome(), 'fleet'), { recursive: true });
  writeFileSync(`${path}.tmp`, text, { mode: 0o644 });
  renameSync(`${path}.tmp`, path);
  launchctl('bootout', `${domain}/${LABEL}`);
  // bootout returns before launchd is done, and until then bootstrap fails with error 5.
  let problem;
  for (let tries = 0; tries < 3; tries++) {
    if (tries) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pause);
    problem = launchctl('bootstrap', domain, path);
    if (!problem) break;
  }
  if (problem) throw new Error(`launchd did not take ${path}: ${problem}`);
  launchctl('enable', `${domain}/${LABEL}`);
  return 0;
}
