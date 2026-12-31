// The lock of a readOnly Claude or agy agent (D168): fleet's own bubblewrap, or macOS's sandbox-exec (D170), around Claude's
// shell commands, and around the whole of agy, whose file tool and shell are not held by its own rules. Codex holds its agents itself (codex.mjs).
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { PKG_ROOT } from '../config.mjs';
import { CONTROL_LIMIT_MS } from '../hc.mjs';
import { lockTest } from '../platform/index.mjs';

const READ_ONLY_RUN = join(PKG_ROOT, 'bin', 'read-only-run');
export const READ_ONLY_SHELL = join(PKG_ROOT, 'bin', 'read-only-shell');
// Temporary files go in the agent's own folder, the one place it can write.
export const readOnlyEnv = (agentDir) => ({ FLEET_READ_ONLY_DIR: agentDir, TMPDIR: agentDir });
// state: the folder the program keeps its login and conversations in, which stays writable.
export const readOnlyStart = (start, { agentDir, state }) => [
  'env', ...Object.entries({ ...readOnlyEnv(agentDir), FLEET_READ_ONLY_STATE: state }).map(([name, value]) => `${name}=${value}`), READ_ONLY_RUN, ...start,
];

// Why the lock cannot run on this machine, or null. It runs the lock itself, so a kernel that refuses bubblewrap counts as
// well as a missing program.
export function readOnlyProblem(dir) {
  const { status, stderr, error } = spawnSync(READ_ONLY_SHELL, [lockTest], { encoding: 'utf8', env: { ...process.env, ...readOnlyEnv(dir) }, timeout: CONTROL_LIMIT_MS });
  return status === 0 ? null : (error?.message ?? stderr.trim()) || `exit ${status}`;
}
