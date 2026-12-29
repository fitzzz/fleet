export const page = {
  name: 'Claude Code with Codex',
  title: 'Use Claude Code and Codex together in one workflow | Fleet',
  description: 'Claude Code writes the change, Codex reviews it, and Claude Code fixes what Codex found. One script runs all three steps, so you copy nothing by hand.',
  heading: 'Use Claude Code and Codex together',
  summary: 'One writes the change, the other reviews it.',
  related: ['git-worktrees', 'workflow-patterns', 'tools'],
  chart: {
    description: 'Claude Code implements a change, then Codex reviews it, then Claude Code fixes what the review found.',
    caption: 'Each step starts when the one before it has handed over.',
    rows: [
      { name: 'implement', detail: 'Claude Code', bands: [{ tools: ['claude'], from: 0, to: 48 }] },
      { name: 'review', detail: 'Codex', bands: [{ tools: ['codex'], from: 48, to: 74 }] },
      { name: 'fix', detail: 'Claude Code', bands: [{ tools: ['claude'], from: 74, to: 100 }] },
    ],
  },
};
