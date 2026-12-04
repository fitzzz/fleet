import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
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
  assert.match(dirty.branch, /^fleet\/wf_/);
  assert.match(git(dirty.worktree, 'status', '--porcelain'), /made-by-agent/);
  assert.equal(dirty.attempt, 1);

  assert.ok(existsSync(join(committed.worktree, 'committed.txt')));
  assert.equal(git(committed.worktree, 'status', '--porcelain'), '');

  assert.equal(state.agents.find((a) => a.label === 'clean').worktree, null);
  assert.equal(state.agents.find((a) => a.label === 'dirty').worktree, dirty.worktree);
  assert.ok(state.logs.some((l) => l.message.includes(dirty.worktree)));

  const branches = git(p.work, 'branch', '--list', 'fleet/*').split('\n').map((b) => b.trim().replace(/^[+*] /, '')).sort();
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
  assert.equal(git(p.work, 'branch', '--list', 'fleet/*'), '');
});

test('new ignored files, and new files the git config hides from status, keep the worktree', TIMEOUT, async () => {
  const p = repo(project());
  writeFileSync(join(p.work, '.gitignore'), 'out/\n');
  git(p.work, 'add', '.gitignore');
  git(p.work, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'ignore');
  git(p.work, 'config', 'status.showUntrackedFiles', 'no');
  const launched = await launch(p, `${META()}
const [ignored, hidden] = await parallel([
  () => agentDetail(${lit(promptFor(returns('i', { writeFile: 'out/build.txt' }), 'ignored'))}, { label: 'ignored', isolation: 'worktree' }),
  () => agentDetail(${lit(promptFor(returns('h', { writeFile: 'new.txt' }), 'hidden'))}, { label: 'hidden', isolation: 'worktree' }),
]);
return { ignored, hidden };`);
  const { result } = await finished(launched);
  assert.equal(result.status, 'completed', result.error);
  const { ignored, hidden } = result.value;
  assert.ok(ignored.worktree && existsSync(join(ignored.worktree, 'out', 'build.txt')));
  assert.ok(hidden.worktree && existsSync(join(hidden.worktree, 'new.txt')));
  assert.match(git(p.work, 'branch', '--list', 'fleet/*'), new RegExp(`${ignored.branch}[\\s\\S]*${hidden.branch}|${hidden.branch}[\\s\\S]*${ignored.branch}`));
});

test('edits git status hides, in a submodule set to ignore them or in files marked unchanged, keep the worktree', TIMEOUT, async () => {
  const p = repo(project());
  const sub = p.scratch('subsrc');
  mkdirSync(sub);
  repo({ work: sub });
  git(p.work, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub, 'sub');
  git(p.work, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'sub');
  // Shared by every worktree of the repository.
  git(p.work, 'config', 'submodule.sub.ignore', 'all');
  const shell = (label, command) => {
    const done = p.scratch(`${label}-done`);
    return lit(promptFor(returns(label, { child: `${command} && touch ${JSON.stringify(done)}` }, { waitFile: done }), label));
  };
  const launched = await launch(p, `${META()}
return await parallel([
  ['submodule', ${shell('submodule', 'git -c protocol.file.allow=always submodule update -q --init && echo changed > sub/file.txt')}],
  ['assumed', ${shell('assumed', 'echo changed > file.txt && git update-index --assume-unchanged file.txt')}],
  ['skipped', ${shell('skipped', 'echo changed > file.txt && git update-index --skip-worktree file.txt')}],
  ['marked', ${shell('marked', 'git update-index --assume-unchanged file.txt')}],
  ['chmodAssumed', ${shell('chmodAssumed', 'chmod +x file.txt && git update-index --assume-unchanged file.txt')}],
  ['chmodSkipped', ${shell('chmodSkipped', 'chmod +x file.txt && git update-index --skip-worktree file.txt')}],
].map(([label, prompt]) => () => agentDetail(prompt, { label, isolation: 'worktree' })));`);
  const { result } = await finished(launched);
  assert.equal(result.status, 'completed', result.error);
  const [submodule, assumed, skipped, marked, chmodAssumed, chmodSkipped] = result.value;
  assert.equal(git(submodule.worktree, 'status', '--porcelain'), '', 'git status shows nothing here');
  assert.equal(readFileSync(join(submodule.worktree, 'sub', 'file.txt'), 'utf8'), 'changed\n');
  for (const kept of [assumed, skipped]) {
    assert.equal(git(kept.worktree, 'status', '--porcelain'), '');
    assert.equal(readFileSync(join(kept.worktree, 'file.txt'), 'utf8'), 'changed\n');
  }
  // A mark alone, with the file as committed, is no change.
  assert.equal(marked.worktree, null);
  // The executable bit is part of what is committed, so a chmod alone is a change.
  for (const kept of [chmodAssumed, chmodSkipped]) {
    assert.ok(kept.worktree, 'a chmod on a marked file keeps the worktree');
    assert.equal(git(kept.worktree, 'status', '--porcelain'), '');
    assert.ok(statSync(join(kept.worktree, 'file.txt')).mode & 0o100);
  }
});

test('commits on the branch are kept when the worktree HEAD has gone back to the base', TIMEOUT, async () => {
  const p = repo(project());
  const back = p.scratch('back');
  const steps = returns('b', { writeFile: 'work.txt' }, { commit: 'work' }, { child: `git checkout -q --detach HEAD~1 && touch ${JSON.stringify(back)}` }, { waitFile: back });
  const launched = await launch(p, `${META()}return await agentDetail(${lit(promptFor(steps))}, { isolation: 'worktree' });`);
  const { result } = await finished(launched);
  assert.equal(result.status, 'completed', result.error);
  assert.ok(result.value.worktree, 'the worktree is kept');
  assert.equal(git(p.work, 'log', '-1', '--format=%s', result.value.branch), 'work');
});

test('isolation from a linked worktree writes the shared exclude file and leaves the checkout clean', TIMEOUT, async () => {
  const p = project();
  const main = p.scratch('main');
  mkdirSync(main);
  repo({ work: main });
  git(main, 'worktree', 'add', '-q', p.work);
  const launched = await launch(p, `${META()}return await agentDetail(${lit(promptFor(returns('l', { writeFile: 'linked.txt' })))}, { isolation: 'worktree' });`);
  const { result } = await finished(launched);
  assert.equal(result.status, 'completed', result.error);
  assert.ok(result.value.worktree.startsWith(join(p.work, '.herdr', 'worktrees')));
  assert.ok(readFileSync(join(main, '.git', 'info', 'exclude'), 'utf8').split('\n').includes('.herdr/worktrees/'));
  assert.equal(git(p.work, 'status', '--porcelain', '--untracked-files=all'), '', 'the linked checkout stays clean');
});

test('a resume re-runs an agent whose worktree folder was removed and whose branch was kept', TIMEOUT, async () => {
  const p = repo(project());
  const gate = p.scratch('gate');
  const launched = await launch(p, `${META()}return await agentDetail(${lit(promptFor(turn({ writeFile: 'partial.txt' }, { waitFile: gate }, { return: 'again' })))}, { isolation: 'worktree' });`);
  const row = await rowWhen(launched, 0, 'working');
  await until(() => existsSync(join(row.worktree, 'partial.txt')), 'the partial work');
  await hc(['kill', engineOf(launched)]);
  await until(() => readState(launched.runDir)?.status === 'killed', 'killed');
  git(p.work, 'worktree', 'remove', '--force', row.worktree);
  writeFileSync(gate, 'go');
  const { result, state } = await finished(JSON.parse((await p.run(['resume', launched.runId])).stdout));
  assert.equal(result.value.result, 'again', String(state.agents[0].error));
  assert.notEqual(result.value.worktree, row.worktree);
  assert.equal(git(p.work, 'branch', '--list', row.branch).replace(/^[+*]?\s*/, ''), row.branch, 'the kept branch is left alone');
});

// D137 (a): a run's kept worktree whose work an integrate step merged into main inside the run goes at the run's end.
test('at its end a run removes its kept worktree once an agent of the run merged it into main', TIMEOUT, async () => {
  const p = repo(project());
  const merge = JSON.stringify(returns('merged', { sh: '@@' }));
  const launched = await launch(p, `${META()}
const work = await agentDetail(${lit(promptFor(returns('w', { writeFile: 'work.txt' }, { commit: 'work' }), 'work'))}, { label: 'work', isolation: 'worktree' });
await agent('SCENARIO<<' + ${lit(merge)}.replace('@@', 'git merge -q --ff-only ' + work.branch) + '>>', { label: 'integrate' });
return work;`);
  const { result, state } = await finished(launched);
  assert.equal(result.status, 'completed', result.error);
  const { worktree, branch } = result.value;
  assert.ok(existsSync(join(p.work, 'work.txt')), 'the work is on main');
  assert.equal(existsSync(worktree), false);
  assert.equal(git(p.work, 'branch', '--list', branch), '');
  assert.equal(state.agents.find((a) => a.label === 'work').worktree, null);
  assert.ok(state.logs.some((l) => l.message.includes(`worktree ${worktree} and branch ${branch} removed`)), JSON.stringify(state.logs));
});

// D137 (b): a lead merges after the run ended; the next launch in the repository removes the worktree, with one line.
test('the next launch removes a finished run\'s worktree the lead merged after it ended', TIMEOUT, async () => {
  const p = repo(project());
  const first = await launch(p, `${META()}return await agentDetail(${lit(promptFor(returns('w', { writeFile: 'work.txt' }, { commit: 'work' })))}, { label: 'work', isolation: 'worktree' });`);
  const { result, state } = await finished(first);
  const { worktree, branch } = result.value;
  assert.equal(state.agents[0].worktree, worktree, 'kept: its commit is not on main yet');
  assert.ok(state.logs.some((l) => l.message.includes(`worktree kept at ${worktree}`) && l.message.includes('not on main')), JSON.stringify(state.logs));

  git(p.work, 'merge', '-q', '--ff-only', branch);
  const second = await p.run(['run', p.script('second.js', `${META()}return await agent(${lit(promptFor(returns('x')))});`)]);
  assert.equal(second.code, 0, second.stderr);
  assert.match(second.stderr, new RegExp(`fleet: removed a finished run's worktree whose work is on main, with its branch: ${worktree}`));
  assert.equal(second.stderr.split('\n').filter((l) => l.includes('removed')).length, 1);
  await finished(JSON.parse(second.stdout));
  assert.equal(existsSync(worktree), false);
  assert.equal(git(p.work, 'branch', '--list', branch), '');
  const after = readState(first.runDir);
  assert.equal(after.agents[0].worktree, null);
  assert.equal(after.agents[0].branch, null);
  assert.ok(after.logs.some((l) => l.message.includes(`worktree ${worktree} and branch ${branch} removed`)));
  const status = await p.run(['status', first.runId]);
  const row = status.stdout.split('\n').find((l) => /^ +0 /.test(l));
  assert.ok(row && !row.includes(worktree), `fleet status no longer names it in the row: ${row}`);
});
