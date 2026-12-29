export const page = {
  name: 'Workflow patterns',
  title: 'Four workflow patterns for AI coding agents | Fleet',
  description: 'Code you can run for four patterns: a pipeline, reviews merged into one, a check that tries to prove a finding wrong, and a judge who can\'t see the authors.',
  heading: 'Four workflow patterns for coding agents',
  summary: 'Pipeline, merged reviews, refuted findings, blind judge.',
  related: ['ultracode-across-models', 'claude-code-and-codex', 'git-worktrees'],
  chart: {
    description: 'In a pipeline each file moves from find to fix by itself. With parallel, the merge has to wait for the slowest review.',
    caption: 'Above, each file moves on by itself. Below, the merge waits for the slowest review.',
    rows: [
      { name: 'cart.js', detail: 'find, fix', bands: [{ tools: ['codex'], from: 0, to: 20 }, { tools: ['claude'], from: 22, to: 52 }] },
      { name: 'tax.js', detail: 'find, fix', bands: [{ tools: ['codex'], from: 0, to: 44 }, { tools: ['claude'], from: 46, to: 78 }] },
      { name: 'login.js', detail: 'find, fix', bands: [{ tools: ['codex'], from: 0, to: 30 }, { tools: ['claude'], from: 32, to: 58 }] },
      { name: 'security', detail: 'review', bands: [{ tools: ['claude'], from: 0, to: 34 }], waits: [{ from: 36, to: 56 }] },
      { name: 'speed', detail: 'review', bands: [{ tools: ['agy'], from: 0, to: 54 }] },
      { name: 'merge', detail: 'one report', bands: [{ tools: ['claude', 'agy'], from: 58, to: 88 }] },
    ],
  },
};
