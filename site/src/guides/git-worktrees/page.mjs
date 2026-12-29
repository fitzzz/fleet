export const page = {
  name: 'Git worktrees',
  title: 'Run parallel coding agents in Git worktrees | Fleet',
  description: 'Two agents in one checkout overwrite each other\'s files. Give each its own Git worktree, merge the branches in one step, and see when to clean up.',
  heading: 'Run parallel coding agents in Git worktrees',
  summary: 'Several agents, one repository, no overwritten files.',
  related: ['claude-code-and-codex', 'workflow-patterns', 'recovery-and-resume'],
  chart: {
    description: 'Three agents build the API, the page and the docs at the same time, each in its own worktree. A fourth merges the three branches and runs the tests.',
    caption: 'Three branches grow at the same time. One agent merges them.',
    rows: [
      { name: 'build:api', detail: 'worktree 1', bands: [{ tools: ['claude'], from: 0, to: 58 }] },
      { name: 'build:page', detail: 'worktree 2', bands: [{ tools: ['codex'], from: 0, to: 46 }] },
      { name: 'build:docs', detail: 'worktree 3', bands: [{ tools: ['muse'], from: 0, to: 30 }] },
      { name: 'integrate', detail: 'worktree 4', bands: [{ tools: ['claude', 'codex', 'muse'], from: 60, to: 100 }] },
    ],
  },
};
