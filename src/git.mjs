// The git calls a worktree's cleanup needs: at an agent's end (agents.mjs) and when a finished run's kept worktrees are
// swept (sweep.mjs, D137).
import { execFile } from 'node:child_process';
import { existsSync, lstatSync } from 'node:fs';
import { join } from 'node:path';

// stdout as git wrote it: porcelain output starts with a space for a change in the worktree only.
export const gitRaw = (cwd, ...args) =>
  new Promise((done, fail) => {
    execFile('git', ['-C', cwd, ...args], { maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => (err ? fail(new Error(stderr.trim() || err.message)) : done(stdout)));
  });
export const git = (cwd, ...args) => gitRaw(cwd, ...args).then((out) => out.trim());
export const gitOk = (cwd, ...args) => git(cwd, ...args).then(() => true, () => false);

// A checkout and every submodule checked out in it.
export const checkouts = async (top) => [top, ...(await git(top, 'submodule', 'foreach', '--recursive', '--quiet', 'pwd')).split('\n').filter(Boolean)];

// Whether a file marked assume-unchanged or skip-worktree, which git status does not look at, differs from the index,
// in content or in mode (git hash-object reads content only, so a chmod would pass). A skip-worktree file that is not
// there is a sparse checkout's, not a change.
export async function markedChanged(dir) {
  // "<tag> <mode> <object> <stage>\t<path>": a lowercase tag is assume-unchanged, S skip-worktree.
  const marked = (await git(dir, 'ls-files', '-v', '-s', '-z')).split('\0')
    .map((line) => /^(\S) (\d+) (\S+) \d+\t(.*)$/s.exec(line))
    .filter((m) => m && m[2] !== '160000' && (m[1] === 'S' || m[1] !== m[1].toUpperCase()))
    .map(([, tag, mode, object, path]) => ({ mode, object, path, sparse: tag.toUpperCase() === 'S', there: existsSync(join(dir, path)) }));
  if (marked.some((f) => !f.there && !f.sparse)) return true;
  const present = marked.filter((f) => f.there);
  // The mode git would record, as it works it out: with core.fileMode off it keeps the index's bit.
  const fileMode = present.length > 0 && (await git(dir, 'config', '--type=bool', '--default=true', 'core.fileMode')) === 'true';
  const modeNow = (f) => {
    const st = lstatSync(join(dir, f.path));
    if (st.isSymbolicLink()) return '120000';
    if (!st.isFile()) return 'other';
    if (!fileMode) return f.mode === '100755' ? '100755' : '100644';
    return st.mode & 0o100 ? '100755' : '100644';
  };
  if (present.some((f) => modeNow(f) !== f.mode)) return true;
  for (let at = 0; at < present.length; at += 500) {
    const chunk = present.slice(at, at + 500);
    const now = (await git(dir, 'hash-object', '--', ...chunk.map((f) => f.path))).split('\n');
    if (chunk.some((f, i) => now[i] !== f.object)) return true;
  }
  return false;
}

// Whether a checkout, or any submodule checked out in it, holds a change, a new file or a new ignored file, whatever
// the config hides from git status: a submodule's ignore setting, or files marked assume-unchanged or skip-worktree.
export async function hasChanges(top) {
  for (const dir of await checkouts(top)) {
    if (await git(dir, 'status', '--porcelain', '--untracked-files=all', '--ignored', '--ignore-submodules=none')) return true;
    if (await markedChanged(dir)) return true;
  }
  return false;
}
