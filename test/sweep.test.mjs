// D137: a finished run's kept worktrees are removed, with their branches, once their work is on main and nothing in
// them is uncommitted. Real git repositories and hand-made run records; no core is needed.
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { processStart } from '../src/state.mjs';
import { tempDir } from './tmp.mjs';

const SWARM = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'swarm');
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const commit = (cwd, message) => git(cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', message);
const write = (path, text = 'x\n') => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

let serial = 0;
// A repository on main with node_modules/ and notes/ ignored, and a state home of its own, read by sweep.mjs at each call.
async function setup() {
  const root = tempDir('sweep-');
  process.env.XDG_STATE_HOME = join(root, 'st');
  const sweep = await import('../src/sweep.mjs');
  const repo = join(root, 'repo');
  mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  write(join(repo, 'file.txt'), 'one\n');
  write(join(repo, '.gitignore'), 'node_modules/\nnotes/\n');
  git(repo, 'add', '.');
  commit(repo, 'first');
  const runId = `wf_${String(serial++).padStart(12, '0')}`;
  const runDir = join(root, 'st', 'swarm', 'runs', runId);
  mkdirSync(runDir, { recursive: true });
  writeFileSync(join(runDir, 'run.json'), JSON.stringify({ id: runId, cwd: repo }));
  const agents = [];
  // A worktree as swarm makes one for agent i, with its row in the run's state.json.
  const worktree = (i, prefix = 'fleet') => {
    const path = join(repo, '.herdr', 'worktrees', `${runId}-${i}`);
    const branch = `${prefix}/${runId}-${i}`;
    git(repo, 'worktree', 'add', '-q', '-b', branch, path, 'HEAD');
    agents.push({ index: i, label: `agent${i}`, state: 'done', worktree: path, branch });
    writeFileSync(join(runDir, 'state.json'), JSON.stringify({ v: 1, runId, status: 'completed', phases: [], agents, logs: [] }));
    return { path, branch };
  };
  const state = () => JSON.parse(readFileSync(join(runDir, 'state.json'), 'utf8'));
  const events = () => (existsSync(join(runDir, 'events.jsonl')) ? readFileSync(join(runDir, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  const run = (opts = {}) => sweep.sweepRun(runDir, new sweep.Sweep(opts), { logKept: true });
  const branches = () => git(repo, 'branch', '--list', 'fleet/*', 'swarm/*').split('\n').map((b) => b.replace(/^[*+ ]+/, '')).filter(Boolean);
  return { root, repo, runId, runDir, worktree, state, events, run, branches, sweep };
}

const outcome = (result, i) => result.outcomes.find((o) => o.index === i);

test('merged by ancestry: removed with its branch, node_modules does not keep it, the row and the log say so', async () => {
  const s = await setup();
  const w = s.worktree(0);
  write(join(w.path, 'work.txt'));
  git(w.path, 'add', 'work.txt');
  commit(w.path, 'work');
  write(join(w.path, 'node_modules', 'dep', 'index.js'));
  write(join(w.path, 'pkg', 'node_modules', 'x', 'y.js'));
  git(s.repo, 'merge', '-q', '--ff-only', w.branch);
  const result = await s.run();
  assert.equal(outcome(result, 0).action, 'removed', outcome(result, 0).reason);
  assert.match(outcome(result, 0).reason, /on main \(by ancestry\)/);
  assert.match(outcome(result, 0).reason, /node_modules\/, pkg\/node_modules\/ went with it/);
  assert.equal(existsSync(w.path), false);
  assert.deepEqual(s.branches(), []);
  const row = s.state().agents[0];
  assert.equal(row.worktree, null);
  assert.equal(row.branch, null);
  assert.ok(s.state().logs.some((l) => l.message.includes(`worktree ${w.path} and branch ${w.branch} removed`)));
  assert.equal(s.events().filter((e) => e.type === 'log').length, 1);
});

test('a legacy worktree branch merged by a rebase with the same patches is removed', async () => {
  const s = await setup();
  const w = s.worktree(0, 'swarm');
  write(join(w.path, 'a.txt'));
  git(w.path, 'add', 'a.txt');
  commit(w.path, 'a');
  write(join(w.path, 'b.txt'));
  git(w.path, 'add', 'b.txt');
  commit(w.path, 'b');
  // main moved on, then took the branch's commits as new commits: the branch is not an ancestor of main.
  write(join(s.repo, 'other.txt'));
  git(s.repo, 'add', 'other.txt');
  commit(s.repo, 'other');
  git(s.repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'cherry-pick', `${w.branch}~1`, w.branch);
  assert.throws(() => git(s.repo, 'merge-base', '--is-ancestor', w.branch, 'main'));
  const result = await s.run();
  assert.equal(outcome(result, 0).action, 'removed', outcome(result, 0).reason);
  assert.match(outcome(result, 0).reason, /as the same patches/);
  assert.equal(existsSync(w.path), false);
  assert.deepEqual(s.branches(), []);
});

test('kept: a commit main does not have, and one main has only in a changed form', async () => {
  const s = await setup();
  const fresh = s.worktree(0);
  write(join(fresh.path, 'new.txt'));
  git(fresh.path, 'add', 'new.txt');
  commit(fresh.path, 'unmerged work');
  const changed = s.worktree(1);
  write(join(changed.path, 'file.txt'), 'one\nagent\n');
  git(changed.path, 'add', 'file.txt');
  commit(changed.path, 'agent edit');
  // main took the same change with a conflict fixed in it: a different patch.
  write(join(s.repo, 'file.txt'), 'one\nagent, fixed\n');
  git(s.repo, 'add', 'file.txt');
  commit(s.repo, 'agent edit, fixed');
  const result = await s.run();
  for (const [i, w] of [[0, fresh], [1, changed]]) {
    assert.equal(outcome(result, i).action, 'kept');
    assert.match(outcome(result, i).reason, /not on main/);
    assert.ok(existsSync(w.path));
  }
  assert.match(outcome(result, 0).reason, /"unmerged work"/);
  assert.equal(s.branches().length, 2);
  assert.equal(s.state().agents[0].worktree, fresh.path);
  assert.equal(s.events().length, 2, 'each kept worktree is logged with why');
  assert.match(s.events()[0].message, /worktree kept at .* on branch .*: a commit not on main/);
});

test('kept: a tracked change, an untracked file, an ignored file that is not a dependency folder', async () => {
  const s = await setup();
  const tracked = s.worktree(0);
  write(join(tracked.path, 'file.txt'), 'edited\n');
  const untracked = s.worktree(1);
  write(join(untracked.path, 'draft.txt'));
  const ignored = s.worktree(2);
  write(join(ignored.path, 'notes', 'plan.md'));
  write(join(ignored.path, 'node_modules', 'dep.js'));
  const result = await s.run();
  assert.match(outcome(result, 0).reason, /an uncommitted change: file\.txt/);
  assert.match(outcome(result, 1).reason, /an untracked file: draft\.txt/);
  assert.match(outcome(result, 2).reason, /an ignored file that no command makes again: notes\//);
  for (const w of [tracked, untracked, ignored]) assert.ok(existsSync(w.path));
  assert.ok(existsSync(join(ignored.path, 'notes', 'plan.md')));
  assert.equal(s.branches().length, 3);
});

test('kept: a running run is not touched at all', async () => {
  const s = await setup();
  const w = s.worktree(0);
  // Its engine's lock: this live process.
  writeFileSync(join(s.runDir, 'lock'), JSON.stringify({ pid: process.pid, start: processStart(process.pid), at: Date.now() }));
  const result = await s.run();
  assert.equal(result.skipped, 'it is running');
  assert.ok(existsSync(w.path));
  assert.equal(s.events().length, 0);
});

test('kept: a live process working in it; untouched: a worktree the run did not make', async () => {
  const s = await setup();
  const busy = s.worktree(0);
  const child = spawn('sleep', ['30'], { cwd: join(busy.path), stdio: 'ignore' });
  try {
    await new Promise((done) => child.once('spawn', done));
    // Someone else's worktree, under the run's row: a name not of this run.
    const other = join(s.repo, '.herdr', 'worktrees', 'mine');
    git(s.repo, 'worktree', 'add', '-q', '-b', 'mine', other, 'HEAD');
    const st = s.state();
    st.agents.push({ index: 1, label: 'agent1', worktree: other, branch: 'mine' });
    writeFileSync(join(s.runDir, 'state.json'), JSON.stringify(st));
    const result = await s.run();
    assert.match(outcome(result, 0).reason, new RegExp(`a live process works in it \\(pid ${child.pid}\\)`));
    assert.match(outcome(result, 1).reason, /not a worktree swarm made for this run/);
    assert.ok(existsSync(busy.path));
    assert.ok(existsSync(other));
  } finally {
    child.kill();
  }
});

test('a row whose worktree and branch are already gone loses its path, without a log line', async () => {
  const s = await setup();
  const w = s.worktree(0);
  git(s.repo, 'worktree', 'remove', w.path);
  git(s.repo, 'branch', '-D', w.branch);
  const result = await s.run();
  assert.equal(outcome(result, 0).action, 'gone');
  assert.equal(s.state().agents[0].worktree, null);
  assert.equal(s.events().length, 0);
});

test('a launch sweeps only runs of its own repository', async () => {
  const s = await setup();
  const w = s.worktree(0);
  const elsewhere = join(s.root, 'elsewhere');
  mkdirSync(elsewhere);
  git(elsewhere, 'init', '-q', '-b', 'main');
  assert.deepEqual(await s.sweep.sweepRuns({ repo: await s.sweep.repoOf(elsewhere) }), []);
  assert.ok(existsSync(w.path));
  const mine = await s.sweep.sweepRuns({ repo: await s.sweep.repoOf(w.path) });
  assert.equal(mine.length, 1, 'found from a linked worktree of the same repository too');
  assert.equal(mine[0].outcomes[0].action, 'removed');
});

const swarm = (args, env, cwd) => new Promise((done) => execFile(SWARM, args, { env: { ...process.env, ...env }, cwd }, (err, stdout, stderr) => done({ code: err ? err.code : 0, stdout, stderr })));

test('swarm clean --dry-run changes nothing; swarm clean then removes and prints what it kept', async () => {
  const s = await setup();
  const merged = s.worktree(0);
  write(join(merged.path, 'w.txt'));
  git(merged.path, 'add', 'w.txt');
  commit(merged.path, 'w');
  git(s.repo, 'merge', '-q', '--ff-only', merged.branch);
  const dirty = s.worktree(1);
  write(join(dirty.path, 'draft.txt'));
  const before = readFileSync(join(s.runDir, 'state.json'), 'utf8');
  const env = { XDG_STATE_HOME: process.env.XDG_STATE_HOME };

  const dry = await swarm(['clean', '--dry-run', '--json'], env, s.repo);
  assert.equal(dry.code, 0, dry.stderr);
  const plan = JSON.parse(dry.stdout);
  assert.equal(plan.dryRun, true);
  assert.deepEqual(plan.removed.map((r) => [r.index, r.action]), [[0, 'would remove']]);
  assert.deepEqual(plan.kept.map((r) => r.index), [1]);
  assert.ok(existsSync(merged.path));
  assert.equal(s.branches().length, 2);
  assert.equal(readFileSync(join(s.runDir, 'state.json'), 'utf8'), before);
  assert.equal(existsSync(join(s.runDir, 'events.jsonl')), false);
  assert.equal(existsSync(join(s.runDir, 'sweep.lock')), false);

  const text = await swarm(['clean'], env, s.repo);
  assert.equal(text.code, 0, text.stderr);
  assert.match(text.stdout, new RegExp(`^removed +${s.runId} agent0 +${merged.path}`, 'm'));
  assert.match(text.stdout, new RegExp(`^kept +${s.runId} agent1 .*an untracked file: draft\\.txt`, 'm'));
  assert.equal(existsSync(merged.path), false);
  assert.deepEqual(s.branches(), [dirty.branch]);

  const again = await swarm(['clean', s.runId], env, s.root);
  assert.match(again.stdout, /^kept .*agent1/m);
  const outside = await swarm(['clean'], env, s.root);
  assert.equal(outside.code, 1);
  assert.match(outside.stderr, /not in a git repository; name a run, or use --all/);
});

test('a remembered "not on main" verdict stands only until main or the branch moves', async () => {
  const s = await setup();
  const w = s.worktree(0);
  write(join(w.path, 'w.txt'));
  git(w.path, 'add', 'w.txt');
  commit(w.path, 'w');
  assert.equal(outcome(await s.run(), 0).action, 'kept');
  const memo = JSON.parse(readFileSync(join(s.runDir, 'sweep-memo.json'), 'utf8'));
  assert.match(memo[w.path].why, /not on main/);
  // The same commits: the verdict is reused, word for word.
  assert.equal(outcome(await s.run(), 0).reason, memo[w.path].why);
  git(s.repo, 'merge', '-q', '--ff-only', w.branch);
  assert.equal(outcome(await s.run(), 0).action, 'removed');
  assert.deepEqual(JSON.parse(readFileSync(join(s.runDir, 'sweep-memo.json'), 'utf8')), {}, 'a removed worktree leaves the memo');
});
