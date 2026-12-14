// A finished run's kept worktrees, removed with their branches once their work is on main and nothing in them is
// uncommitted (D137). Run by the engine at a run's end, for its own; by fleet run and fleet resume, for every finished
// run of the same repository; by fleet clean; and by the panel's Dismiss, through fleet clean <runId>.
import { appendFileSync, existsSync, lstatSync, readdirSync, readlinkSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { checkouts, git, gitOk, gitRaw, markedChanged } from './git.mjs';
import { readRows } from './journal.mjs';
import { engineHeld, lockOwner, readJson, releaseLock, runsRoot, serializeState, takeLock, writeJsonAtomic } from './state.mjs';

// Ignored folders a command makes again (an install or a build): they do not keep a worktree, and the log names them.
// Any other ignored file does, so notes an agent left in an ignored path are never lost (D137, inferred).
export const REBUILT = new Set([
  'node_modules', 'bower_components', 'vendor', '.venv', 'venv', '__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.tox', '.phpunit.cache',
  'target', 'dist', 'build', '.next', '.nuxt', '.svelte-kit', '.turbo', '.parcel-cache', '.gradle', 'coverage',
]);

const LOG_KEEP = 200;
const short = (sha) => sha.slice(0, 7);

const realOr = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

// The repository's main branch (D137, inferred): the one origin/HEAD names, else main, else master. Its work counts as
// on main when it is on the local branch or on origin's copy of it, so a merge not yet pushed, or pushed from another
// machine and not yet pulled here, both count.
async function mainOf(top) {
  const head = await git(top, 'symbolic-ref', '-q', 'refs/remotes/origin/HEAD').catch(() => '');
  const names = head ? [head.replace(/^refs\/remotes\/origin\//, '')] : ['main', 'master'];
  for (const name of names) {
    const refs = [];
    for (const ref of [`refs/heads/${name}`, `refs/remotes/origin/${name}`]) if (await gitOk(top, 'show-ref', '--verify', '--quiet', ref)) refs.push(ref);
    // Each ref's commit, as the key of a remembered verdict: a verdict stands only while main has not moved.
    if (refs.length) return { name, refs, at: (await git(top, 'rev-parse', ...refs)).split('\n').join(' ') };
  }
  return null;
}

// Whether every commit a tip has is on main: an ancestor of it, or, for a rebase then fast-forward, a commit main holds
// as the same patch (git cherry). A commit main has only in a changed form is not on main. Says how, or which is not.
async function onMain(top, tip, main) {
  let missing = null;
  for (const ref of main.refs) {
    if (await gitOk(top, 'merge-base', '--is-ancestor', tip, ref)) return { ok: true, how: 'by ancestry' };
    const plus = (await git(top, 'cherry', ref, tip)).split('\n').filter((line) => line.startsWith('+ ')).map((line) => line.slice(2));
    if (!plus.length) return { ok: true, how: 'as the same patches' };
    if (!missing || plus.length < missing.length) missing = plus;
  }
  const subject = await git(top, 'log', '-1', '--format=%s', missing[0]).catch(() => '');
  return { ok: false, why: `${missing.length === 1 ? 'a commit' : `${missing.length} commits`} not on ${main.name} (${short(missing[0])}${subject ? ` "${subject}"` : ''}${missing.length > 1 ? ' and more' : ''}): not merged, or merged in a changed form` };
}

// What would be lost with the folder: the first tracked change, untracked file or ignored file outside REBUILT, in the
// checkout or a submodule checked out in it; and the REBUILT folders that would go with it.
async function leftovers(worktree) {
  const rebuilt = [];
  for (const dir of await checkouts(worktree)) {
    const at = (path) => (dir === worktree ? path : join(dir, path));
    const changed = (await gitRaw(dir, '--no-optional-locks', 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=none')).split('\0').find(Boolean);
    if (changed) return { block: `${changed.startsWith('??') ? 'an untracked file' : 'an uncommitted change'}: ${at(changed.slice(3))}` };
    if (await markedChanged(dir)) return { block: `a change in a file marked assume-unchanged or skip-worktree, in ${dir}` };
    const ignored = (await gitRaw(dir, '--no-optional-locks', 'status', '--porcelain=v1', '-z', '--untracked-files=normal', '--ignored=matching', '--ignore-submodules=none')).split('\0')
      .filter((entry) => entry.startsWith('!! ')).map((entry) => entry.slice(3));
    for (const path of ignored) {
      if (!path.replace(/\/$/, '').split('/').some((part) => REBUILT.has(part))) return { block: `an ignored file that no command makes again: ${at(path)}` };
      rebuilt.push(at(path));
    }
  }
  return { block: null, rebuilt };
}

// Every process whose working folder this user can read: a live terminal, or a shell or editor in it, keeps a worktree.
function workingFolders() {
  const found = [];
  for (const pid of readdirSync('/proc')) {
    if (!/^\d+$/.test(pid) || Number(pid) === process.pid) continue;
    try {
      found.push({ pid: Number(pid), cwd: readlinkSync(`/proc/${pid}/cwd`) });
    } catch {}
  }
  return found;
}

// git worktree list, by real path: each worktree's branch and whether it is locked.
async function worktreesOf(top) {
  const list = new Map();
  let at = null;
  for (const line of (await git(top, 'worktree', 'list', '--porcelain')).split('\n')) {
    if (line.startsWith('worktree ')) list.set((at = realOr(line.slice(9))), { branch: null, head: null, locked: false });
    else if (at && line.startsWith('HEAD ')) list.get(at).head = line.slice(5);
    else if (at && line.startsWith('branch ')) list.get(at).branch = line.slice(7);
    else if (at && (line === 'locked' || line.startsWith('locked '))) list.get(at).locked = true;
  }
  return list;
}

// Include branches from runs launched before the rename.
const runBranches = async (top) => new Map((await git(top, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads/fleet/', 'refs/heads/swarm/')).split('\n').filter(Boolean).map((line) => line.split(' ')));

// One sweep's memo of what does not change between worktrees: main and the worktree list of each repository, and the
// processes' folders.
export class Sweep {
  #main = new Map();
  #lists = new Map();
  #branches = new Map();
  #folders = null;

  constructor({ dryRun = false } = {}) {
    this.dryRun = dryRun;
  }

  #mainOf(top) {
    if (!this.#main.has(top)) this.#main.set(top, mainOf(top));
    return this.#main.get(top);
  }

  #listOf(top) {
    if (!this.#lists.has(top)) this.#lists.set(top, worktreesOf(top));
    return this.#lists.get(top);
  }

  #branchesOf(top) {
    if (!this.#branches.has(top)) this.#branches.set(top, runBranches(top));
    return this.#branches.get(top);
  }

  #busy(worktree) {
    this.#folders ??= workingFolders();
    return this.#folders.find(({ cwd }) => cwd === worktree || cwd.startsWith(`${worktree}/`));
  }

  // One recorded worktree of run runId: { action: 'removed' | 'would remove' | 'kept' | 'gone', reason }. gone: neither
  // its folder nor its branch is there any more, so only the row changes. stillOurs() is asked just before anything is
  // removed: false when the run has started again since. memo: the run's remembered "not on main" verdicts, by
  // worktree, each standing while its tips and main's commits are the same (commits never change); one() updates it.
  async one(runId, { worktree, branch }, stillOurs = () => true, memo = null) {
    const name = basename(worktree);
    const top = dirname(dirname(dirname(worktree)));
    // Only what fleet made for this run: <top>/.herdr/worktrees/<runId>-<index>[-<n>] on fleet/<the same name>.
    if (!worktree.endsWith(`/.herdr/worktrees/${name}`) || !new RegExp(`^${runId}-\\d+(-\\d+)?$`).test(name) || ![`fleet/${name}`, `swarm/${name}`].includes(branch)) {
      return { action: 'kept', reason: 'not a worktree fleet made for this run, so it is not touched' };
    }
    const folder = existsSync(worktree);
    if (!existsSync(top)) return { action: folder ? 'kept' : 'gone', reason: folder ? `its repository ${top} is not there` : 'its repository is gone' };
    const branchRef = `refs/heads/${branch}`;
    const branchTip = (await this.#branchesOf(top)).get(branchRef) ?? null;
    const list = await this.#listOf(top);
    const real = realOr(worktree);
    const listed = list.get(real);
    if (!folder && !branchTip && !listed) return { action: 'gone', reason: 'its folder and branch are gone' };
    if (folder && !listed) return { action: 'kept', reason: `its folder is not a git worktree of ${top}` };
    if (listed?.locked) return { action: 'kept', reason: 'it is locked (git worktree lock)' };
    const elsewhere = [...list].find(([path, w]) => path !== real && w.branch === branchRef);
    if (elsewhere) return { action: 'kept', reason: `its branch is checked out at ${elsewhere[0]}` };
    // The commits first: they are cheap to check and keep most worktrees, where git status reads the whole tree.
    const main = await this.#mainOf(top);
    if (!main) return { action: 'kept', reason: 'the repository has no main branch (origin/HEAD, main or master) to compare with' };
    const tips = [...new Set([folder ? listed.head : null, branchTip].filter(Boolean))];
    const key = `${tips.join(' ')} | ${main.at}`;
    if (memo?.[worktree]?.key === key) return { action: 'kept', reason: memo[worktree].why };
    const hows = new Set();
    for (const tip of tips) {
      const seen = await onMain(top, tip, main);
      if (!seen.ok) {
        if (memo) memo[worktree] = { key, why: seen.why };
        return { action: 'kept', reason: seen.why };
      }
      hows.add(seen.how);
    }
    let rebuilt = [];
    if (folder) {
      const busy = this.#busy(real);
      if (busy) return { action: 'kept', reason: `a live process works in it (pid ${busy.pid})` };
      const left = await leftovers(worktree);
      if (left.block) return { action: 'kept', reason: left.block };
      rebuilt = left.rebuilt;
    }
    const went = rebuilt.length ? `; ${rebuilt.join(', ')} went with it` : '';
    const reason = `its commits are on ${main.name} (${[...hows].join(', ') || 'none of its own'}) and nothing in it was uncommitted${went}`;
    if (this.dryRun) return { action: 'would remove', reason };
    if (!stillOurs()) return { action: 'kept', reason: 'its run started again' };
    try {
      // Never --force: git refuses a worktree that changed since the check, and the folder stays.
      if (listed) await git(top, 'worktree', 'remove', worktree);
      // Only the commit that was checked: one added since keeps the branch.
      if (branchTip) {
        if ((await git(top, 'rev-parse', '--verify', '--quiet', `${branchRef}^{commit}`).catch(() => null)) !== branchTip) return { action: 'kept', reason: 'its branch moved during the sweep' };
        await git(top, 'branch', '-D', branch);
      }
    } catch (e) {
      return { action: 'kept', reason: `git refused: ${e.message.split('\n')[0]}` };
    }
    return { action: 'removed', reason };
  }
}

export const removedLine = (label, { worktree, branch }, reason) => `${label}: worktree ${worktree} and branch ${branch} removed: ${reason} (D137)`;
export const keptLine = (label, { worktree, branch }, reason) => `${label}: worktree kept at ${worktree} on branch ${branch}: ${reason}`;

// The worktrees a run's records still name: its state.json rows, and for an agent with no row there (a state.json the
// engine never wrote, or trimmed rows) the journal's last row.
function recorded(runDir) {
  const state = readJson(join(runDir, 'state.json'));
  const byIndex = new Map((state?.agents ?? []).map((row) => [row.index, row]));
  const entries = [];
  for (const row of byIndex.values()) if (row.worktree && row.branch) entries.push({ index: row.index, label: row.label, worktree: row.worktree, branch: row.branch });
  if (!state || state.agentsTrimmed) {
    const last = new Map();
    for (const row of readRows(join(runDir, 'journal.jsonl'))) if (row.index !== undefined && 'worktree' in row) last.set(row.index, row);
    for (const [index, row] of last) {
      if (!byIndex.has(index) && row.worktree && row.branch) entries.push({ index, label: `#${index}`, worktree: row.worktree, branch: row.branch });
    }
  }
  return entries;
}

const running = (runDir) => engineHeld(runDir) || Boolean(lockOwner(runDir, 'resume.lock'));

async function sweepEntries(runId, entries, sweep, stillOurs, memo) {
  const outcomes = [];
  for (const entry of entries) {
    try {
      outcomes.push({ ...entry, ...(await sweep.one(runId, entry, stillOurs, memo)) });
    } catch (e) {
      outcomes.push({ ...entry, action: 'kept', reason: `could not be checked: ${e.message.split('\n')[0]}` });
    }
  }
  return outcomes;
}

// Prune holds the resume and sweep locks and is about to discard the records.
export function sweepForPrune(runDir, runId, sweep) {
  return sweepEntries(runId, recorded(runDir), sweep, () => !engineHeld(runDir), readJson(join(runDir, 'sweep-memo.json')) ?? {});
}

// The rows of the worktrees removed or gone lose their path, and each line goes into the run's log, unless the run has
// started again (its new engine writes its own state).
function record(runDir, cleared, lines) {
  if (running(runDir)) return;
  const at = Date.now();
  if (lines.length) appendFileSync(join(runDir, 'events.jsonl'), lines.map((message) => `${JSON.stringify({ at, type: 'log', message })}\n`).join(''));
  const state = readJson(join(runDir, 'state.json'));
  if (!state) return;
  for (const row of state.agents ?? []) if (cleared.has(row.index)) Object.assign(row, { worktree: null, branch: null });
  state.logs = [...(state.logs ?? []), ...lines.map((message) => ({ at, message: message.slice(0, 500) }))].slice(-LOG_KEEP);
  writeJsonAtomic(join(runDir, 'state.json'), serializeState({ phases: [], agents: [], ...state }));
}

// A finished run's kept worktrees, by its records. A run that runs (its engine holds the lock, or a resume is starting
// it) is left alone, and so is one another sweep has now. logKept: each kept worktree is logged with its reason too
// (at fleet clean; a launch's sweep logs only removals).
export async function sweepRun(runDir, sweep, { logKept = false } = {}) {
  const runId = basename(runDir);
  if (running(runDir)) return { runId, skipped: 'it is running', outcomes: [] };
  const entries = recorded(runDir);
  if (!entries.length) return { runId, outcomes: [] };
  if (!sweep.dryRun) {
    try {
      takeLock(runDir, 'sweep.lock');
    } catch {
      return { runId, skipped: 'another sweep has it', outcomes: [] };
    }
  }
  const memoPath = join(runDir, 'sweep-memo.json');
  const memo = readJson(memoPath) ?? {};
  const memoBefore = JSON.stringify(memo);
  try {
    const outcomes = await sweepEntries(runId, entries, sweep, () => !running(runDir), memo);
    if (!sweep.dryRun) {
      for (const path of Object.keys(memo)) if (!outcomes.some((o) => o.worktree === path && o.action === 'kept')) delete memo[path];
      if (JSON.stringify(memo) !== memoBefore) writeJsonAtomic(memoPath, memo);
      const cleared = new Set(outcomes.filter((o) => o.action === 'removed' || o.action === 'gone').map((o) => o.index));
      const lines = outcomes.flatMap((o) => (o.action === 'removed' ? [removedLine(o.label, o, o.reason)] : o.action === 'kept' && logKept ? [keptLine(o.label, o, o.reason)] : []));
      if (cleared.size || lines.length) record(runDir, cleared, lines);
    }
    return { runId, outcomes };
  } finally {
    if (!sweep.dryRun) releaseLock(runDir, 'sweep.lock');
  }
}

// The repository a folder is in, as its common git folder, so a linked worktree and its main checkout are one; null
// outside a repository.
export const repoOf = (dir) => git(dir, 'rev-parse', '--path-format=absolute', '--git-common-dir').then(realOr, () => null);

// Every run whose records still name a worktree in that repository (null: every run), oldest first.
export async function sweepRuns({ repo = null, runIds = null, dryRun = false, logKept = false } = {}) {
  const root = runsRoot();
  if (!lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) return [];
  const ids = runIds ?? readdirSync(root).filter((id) => /^wf_[a-z0-9-]{6,}$/.test(id));
  const sweep = new Sweep({ dryRun });
  const repos = new Map();
  const repoOfTop = (top) => {
    if (!repos.has(top)) repos.set(top, existsSync(top) ? repoOf(top) : Promise.resolve(null));
    return repos.get(top);
  };
  const results = [];
  for (const id of ids.sort()) {
    const runDir = join(root, id);
    if (!lstatSync(runDir, { throwIfNoEntry: false })?.isDirectory()) continue;
    if (!existsSync(join(runDir, 'run.json'))) continue;
    const entries = recorded(runDir);
    if (!entries.length) continue;
    if (repo) {
      const tops = [...new Set(entries.map((e) => dirname(dirname(dirname(e.worktree)))))];
      const theirs = await Promise.all(tops.map(repoOfTop));
      if (!theirs.includes(repo)) continue;
    }
    results.push(await sweepRun(runDir, sweep, { logKept }));
  }
  return results;
}

// For a launch (fleet run, fleet resume): quiet, one line on stderr only when something was removed, never a failure.
export async function sweepAtLaunch(cwd) {
  try {
    const repo = await repoOf(cwd);
    if (!repo) return;
    const removed = (await sweepRuns({ repo })).flatMap((r) => r.outcomes.filter((o) => o.action === 'removed'));
    if (removed.length) process.stderr.write(`fleet: removed ${removed.length === 1 ? 'a finished run\'s worktree' : `${removed.length} finished runs' worktrees`} whose work is on main, with ${removed.length === 1 ? 'its branch' : 'their branches'}: ${removed.map((o) => o.worktree).join(', ')} (D137; fleet clean --dry-run lists the rest)\n`);
  } catch {}
}
