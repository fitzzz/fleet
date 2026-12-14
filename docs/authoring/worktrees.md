**Work that changes files in parallel** needs `isolation: 'worktree'`, otherwise agents overwrite each
other. A worktree goes in `.herdr/worktrees/` in the repository, or in the linked worktree the agent's folder is in.
A Claude agent in it does not load the CLAUDE.md files of the folders around it, only its worktree's own (D95). If the agent left it clean with no
commits, it and its branch are removed; otherwise it is kept and `agentDetail` tells you where. Clean
means no change, no new file (ignored ones included, whatever your git config hides from `git status`),
no change in a checked-out submodule or in a file marked assume-unchanged or skip-worktree, and no
commit on HEAD or on its branch.

A kept worktree goes later, with its branch, once **its work is on main** and **it holds nothing uncommitted** (D137):
at the run's end (an integrate step in the run merged it), at the next `fleet run` or `fleet resume` in that
repository (you merged after the run), when the run is dismissed in the panel, or with `fleet clean` (`--dry-run`
first to see). On main: every commit on its branch and HEAD is an ancestor of main, or main has it as the same patch
after a rebase (`git cherry`); main is the branch origin/HEAD names, else `main`, else `master`, locally or on origin.
A commit main has only in a changed form, such as a rebase with a conflict fixed, keeps it. Nothing uncommitted: no
tracked change, no untracked file and no ignored file, except folders a command makes again (`node_modules`, `.venv`,
`target`, `dist`, `build` and the like, named in the log). So merge, don't copy, the work you want, and commit or move
any notes an agent left in its worktree. A running run, a worktree a live process works in, a locked one and anything
fleet did not make for that run are never touched, and never with `--force`. The row then names no worktree. If you
remove a kept worktree's folder and keep its branch, an agent that runs again gets a new worktree and branch (`-2`),
and yours is left alone:

```js
const { result, worktree, branch } = await agentDetail('Fix the login bug and commit', { kind: 'implement', isolation: 'worktree' });
```

After it starts an engine, `fleet run` prunes finished runs older than 14 days on this machine. Pruning deletes the
run's records and activity marker after the worktree sweep. Worktrees the sweep keeps stay on disk, and prune
reports their paths and reasons. Use `fleet prune --dry-run` to preview or `fleet prune --days N` to set the age for
a manual prune. Add `--json` for a machine-readable result.

