**Work that changes files in parallel** needs `isolation: 'worktree'`, otherwise agents overwrite each
other. A worktree goes in `.herdr/worktrees/` in the repository, or in the linked worktree the agent's folder is in.
A Claude agent in it does not load the CLAUDE.md files of the folders around it, only its worktree's own (D95). If the agent left it clean with no
commits, it and its branch are removed; otherwise it is kept and `agentDetail` tells you where. Clean
means no change, no new file (ignored ones included, whatever your git config hides from `git status`),
no change in a checked-out submodule or in a file marked assume-unchanged or skip-worktree, and no
commit on HEAD or on its branch. If you remove a kept worktree's folder and keep its branch, an agent
that runs again gets a new worktree and branch (`-2`), and yours is left alone:

```js
const { result, worktree, branch } = await agentDetail('Fix the login bug and commit', { kind: 'implement', isolation: 'worktree' });
```

