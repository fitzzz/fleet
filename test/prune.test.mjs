import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { takeLock } from '../src/state.mjs';
import { finished, git, META, project } from './harness.mjs';

const DAY_MS = 86_400_000;
const OLD = Date.now() - 21 * DAY_MS;

function fixture(p, name, { status = 'completed', endedAt = OLD, folderTime = Date.now(), agents = [], resultOnly = false } = {}) {
  const id = `wf_${name}`;
  const dir = join(p.runsRoot, id);
  const activity = join(dirname(p.runsRoot), 'activity', id);
  mkdirSync(dir, { recursive: true });
  mkdirSync(dirname(activity), { recursive: true });
  writeFileSync(join(dir, 'run.json'), JSON.stringify({ id }));
  writeFileSync(join(dir, resultOnly ? 'result.json' : 'state.json'), JSON.stringify({ status, endedAt, agents }));
  writeFileSync(activity, '123');
  utimesSync(dir, folderTime / 1000, folderTime / 1000);
  return { id, dir, activity };
}

async function prune(p, ...args) {
  const out = await p.run(['prune', '--json', ...args]);
  assert.equal(out.code, 0, out.stderr || out.stdout);
  return JSON.parse(out.stdout);
}

test('dry run previews finished runs using endedAt or the directory mtime', async () => {
  const p = project();
  const old = fixture(p, 'completed');
  const failed = fixture(p, 'failed', { status: 'failed', resultOnly: true, endedAt: null, folderTime: OLD });
  const killed = fixture(p, 'killed', { status: 'killed' });
  fixture(p, 'recent', { endedAt: Date.now() - DAY_MS, folderTime: OLD });
  const oldTime = lstatSync(old.dir).mtimeMs;
  const preview = await prune(p, '--dry-run');
  assert.equal(preview.days, 14);
  assert.equal(preview.count, 3);
  assert.deepEqual(preview.runs.map((run) => run.runId), [old.id, failed.id, killed.id]);
  assert.ok(preview.bytes > 0);
  assert.equal(lstatSync(old.dir).mtimeMs, oldTime);
  for (const run of [old, failed, killed]) {
    assert.ok(existsSync(run.dir));
    assert.equal(readFileSync(run.activity, 'utf8'), '123');
  }
  assert.equal((await prune(p, '--days', '30', '--dry-run')).count, 0);
  assert.equal((await prune(p, '--days', '0', '--dry-run')).count, 4);
  assert.match((await p.run(['prune', '--days=-1'])).stderr, /non-negative whole number/);
});

test('prune removes the directory and activity marker while preserving live, locked and unfinished runs', async () => {
  const p = project();
  const old = fixture(p, 'finished');
  const recent = fixture(p, 'recent', { endedAt: Date.now() });
  const running = fixture(p, 'running', { status: 'running' });
  const starting = fixture(p, 'starting', { status: 'starting' });
  const locked = ['lock', 'resume.lock', 'sweep.lock'].map((name, i) => {
    const run = fixture(p, `locked${i}`);
    takeLock(run.dir, name);
    return run;
  });
  const external = project();
  const outside = fixture(external, 'outside');
  symlinkSync(outside.dir, join(p.runsRoot, 'wf_linked'), 'dir');
  symlinkSync(outside.dir, join(old.dir, 'nested-link'), 'dir');
  symlinkSync(outside.activity, join(old.dir, 'file-link'));
  const pruned = await prune(p);
  assert.deepEqual(pruned.runs.map((run) => run.runId), [old.id]);
  assert.ok(pruned.bytes > 0);
  assert.equal(existsSync(old.dir), false);
  assert.equal(existsSync(old.activity), false);
  assert.ok(lstatSync(join(p.runsRoot, 'wf_linked')).isSymbolicLink());
  for (const run of [recent, running, starting, ...locked, outside]) {
    assert.ok(existsSync(run.dir));
    assert.equal(readFileSync(run.activity, 'utf8'), '123');
  }
});

test('prune uses the worktree sweep before deleting the run and reports unmerged work', async () => {
  const p = project();
  git(p.work, 'init', '-q', '-b', 'main');
  const commit = (cwd, message, ...flags) => git(cwd, '-c', 'user.name=Test', '-c', 'user.email=test@example.org', 'commit', '-qm', message, ...flags);
  commit(p.work, 'initial', '--allow-empty');
  const runId = 'wf_worktrees';
  const agents = ['merged', 'unmerged'].map((label, index) => {
    const worktree = join(p.work, '.herdr', 'worktrees', `${runId}-${index}`);
    const branch = `fleet/${runId}-${index}`;
    git(p.work, 'worktree', 'add', '-q', '-b', branch, worktree);
    writeFileSync(join(worktree, label), label);
    git(worktree, 'add', label);
    commit(worktree, label);
    return { index, label, worktree, branch };
  });
  git(p.work, 'merge', '-q', '--ff-only', agents[0].branch);
  const run = fixture(p, 'worktrees', { agents });
  const preview = await prune(p, '--dry-run');
  assert.deepEqual(preview.runs[0].worktrees.map((row) => row.action), ['would remove', 'kept']);
  assert.ok(existsSync(agents[0].worktree));
  const result = await prune(p);
  assert.deepEqual(result.runs[0].worktrees.map((row) => row.action), ['removed', 'kept']);
  assert.match(result.runs[0].worktrees[1].reason, /not on main/);
  assert.equal(existsSync(run.dir), false);
  assert.equal(existsSync(agents[0].worktree), false);
  assert.equal(git(p.work, 'branch', '--list', agents[0].branch), '');
  assert.ok(existsSync(agents[1].worktree));
  assert.ok(git(p.work, 'branch', '--list', agents[1].branch));
});

test('fleet run prunes after launch across repositories and reports one stderr line', async () => {
  const p = project();
  const old = fixture(p, 'olderrun');
  const script = p.script('start.js', `${META()}return 'started';`);
  const out = await p.run(['run', script]);
  assert.equal(out.code, 0, out.stderr);
  const launched = JSON.parse(out.stdout);
  assert.match(out.stderr, /^fleet: removed 1 finished run \([\d.]+ GB\)$/m);
  assert.equal(out.stderr.split('\n').filter((line) => line.startsWith('fleet: removed')).length, 1);
  assert.equal(existsSync(old.dir), false);
  assert.equal(existsSync(old.activity), false);
  assert.equal((await finished(launched)).result.value, 'started');
});
