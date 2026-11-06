import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { META, engineOf, finished, git, hc, launch, project, promptFor, readState, returns, rowWhen, turn, until } from './harness.mjs';

const TIMEOUT = { timeout: 180000 };
const lit = (value) => JSON.stringify(value);

function repo(p) {
  git(p.work, 'init', '-q', '-b', 'main');
  writeFileSync(join(p.work, 'file.txt'), 'hello\n');
  git(p.work, 'add', 'file.txt');
  git(p.work, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'first');
  return p;
}

// Case 14
test('clean worktree and branch are removed; a changed one is kept and reported', TIMEOUT, async () => {
  const p = repo(project());
  const cleanCwd = p.scratch('clean-cwd');
  const launched = await launch(p, `${META()}
const [clean, dirty, committed] = await parallel([
  () => agentDetail(${lit(promptFor(returns('c', { recordCwd: cleanCwd }), 'clean'))}, { label: 'clean', isolation: 'worktree' }),
  () => agentDetail(${lit(promptFor(returns('d', { writeFile: 'made-by-agent.txt' }), 'dirty'))}, { label: 'dirty', isolation: 'worktree' }),
  () => agentDetail(${lit(promptFor(returns('e', { writeFile: 'committed.txt' }, { commit: 'work' }), 'committed'))}, { label: 'committed', isolation: 'worktree' }),
]);
return { clean, dirty, committed };`);
  const { result, state } = await finished(launched);
  assert.equal(result.status, 'completed', result.error);
  const { clean, dirty, committed } = result.value;

  assert.equal(clean.result, 'c');
  assert.equal(clean.worktree, null);
  assert.equal(clean.branch, null);
  assert.match(readFileSync(cleanCwd, 'utf8'), /\.herdr\/worktrees\/wf_/);
  assert.equal(existsSync(readFileSync(cleanCwd, 'utf8')), false);

  assert.equal(dirty.result, 'd');
  assert.ok(existsSync(join(dirty.worktree, 'made-by-agent.txt')));
  assert.match(dirty.branch, /^swarm\/wf_/);
  assert.match(git(dirty.worktree, 'status', '--porcelain'), /made-by-agent/);
  assert.equal(dirty.attempt, 1);

  assert.ok(existsSync(join(committed.worktree, 'committed.txt')));
  assert.equal(git(committed.worktree, 'status', '--porcelain'), '');

  assert.equal(state.agents.find((a) => a.label === 'clean').worktree, null);
  assert.equal(state.agents.find((a) => a.label === 'dirty').worktree, dirty.worktree);
  assert.ok(state.logs.some((l) => l.message.includes(dirty.worktree)));

  const branches = git(p.work, 'branch', '--list', 'swarm/*').split('\n').map((b) => b.trim().replace(/^[+*] /, '')).sort();
  assert.deepEqual(branches, [committed.branch, dirty.branch].sort());
  const worktrees = git(p.work, 'worktree', 'list');
  assert.ok(worktrees.includes(dirty.worktree));
  assert.equal(worktrees.split('\n').length, 3);
  assert.equal(git(p.work, 'status', '--porcelain'), '', 'worktrees do not dirty the main checkout');

  // A resume answers from the journal and still reports the kept worktree.
  const again = JSON.parse((await p.run(['resume', launched.runId])).stdout);
  const second = await finished(again);
  assert.equal(second.result.value.dirty.worktree, dirty.worktree);
  assert.equal(second.result.value.clean.worktree, null);
  assert.deepEqual(second.state.agents.map((a) => a.state), ['cached', 'cached', 'cached']);
});

test('worktree isolation outside a git repository gives null, with the reason in the row', TIMEOUT, async () => {
  const p = project();
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(returns('x')))}, { isolation: 'worktree', label: 'nogit' });`);
  const { result, state } = await finished(launched);
  assert.equal(result.value, null);
  assert.match(state.agents[0].error, /needs a git repository/);
});

test('opts.cwd below the repo root carries into the worktree', TIMEOUT, async () => {
  const p = repo(project());
  const seen = p.scratch('seen');
  mkdirSync(join(p.work, 'sub'));
  writeFileSync(join(p.work, 'sub', 'tracked.txt'), 'x\n');
  git(p.work, 'add', 'sub');
  git(p.work, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'sub');
  const launched = await launch(p, `${META()}return await agentDetail(${lit(promptFor(returns('x', { recordCwd: seen }, { writeFile: 'x.txt' })))}, { isolation: 'worktree', cwd: 'sub' });`);
  const { result } = await finished(launched);
  assert.equal(result.status, 'completed', result.error);
  assert.equal(readFileSync(seen, 'utf8').replace(/\/$/, ''), join(result.value.worktree, 'sub'));
  assert.ok(existsSync(join(result.value.worktree, 'sub', 'x.txt')));
});

test('a resume takes up the worktree of an agent cut off in flight', TIMEOUT, async () => {
  const p = repo(project());
  const gate = p.scratch('gate');
  const launched = await launch(p, `${META()}return await agentDetail(${lit(promptFor(turn({ writeFile: 'partial.txt' }, { waitFile: gate }, { return: 'wt' })))}, { isolation: 'worktree' });`);
  const row = await rowWhen(launched, 0, 'working');
  await until(() => existsSync(join(row.worktree, 'partial.txt')), 'the partial work');
  await hc(['kill', engineOf(launched)]);
  await until(() => readState(launched.runDir)?.status === 'killed', 'killed');
  writeFileSync(gate, 'go');
  const { result } = await finished(JSON.parse((await p.run(['resume', launched.runId])).stdout));
  assert.equal(result.value.worktree, row.worktree);
  assert.equal(result.value.branch, row.branch);
  assert.ok(existsSync(join(row.worktree, 'partial.txt')));
});

test('a retry keeps its worktree', TIMEOUT, async () => {
  const p = repo(project());
  const attempts = { attempts: { 1: turn({ writeFile: 'partial.txt' }, { sleep: 600000 }), 2: returns('second') } };
  const launched = await launch(p, `${META()}return await agentDetail(${lit(promptFor(attempts))}, { isolation: 'worktree' });`);
  const row = await rowWhen(launched, 0, 'working');
  await until(() => existsSync(join(row.worktree, 'partial.txt')), 'the partial work');
  assert.equal((await p.run(['retry', launched.runId, '0'])).code, 0);
  const { result } = await finished(launched);
  assert.equal(result.value.result, 'second');
  assert.equal(result.value.worktree, row.worktree);
});

test('a skip removes a clean worktree and its branch', TIMEOUT, async () => {
  const p = repo(project());
  const launched = await launch(p, `${META()}return await agentDetail(${lit(promptFor(turn({ sleep: 600000 })))}, { isolation: 'worktree' });`);
  const row = await rowWhen(launched, 0, 'working');
  assert.equal((await p.run(['skip', launched.runId, '0'])).code, 0);
  await finished(launched);
  assert.equal(existsSync(row.worktree), false);
  assert.equal(git(p.work, 'branch', '--list', 'swarm/*'), '');
});
