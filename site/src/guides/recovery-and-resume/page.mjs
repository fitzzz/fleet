export const page = {
  name: 'Recovery and resume',
  title: 'When a coding agent stalls or hits a usage limit | Fleet',
  description: 'What to do when an agent freezes, waits at a permission prompt or runs out of quota, and how to resume a run without repeating the work that is finished.',
  heading: 'When a coding agent stalls or hits a usage limit',
  summary: 'What Fleet does when an agent stops, and what you can do.',
  related: ['workflow-patterns', 'tools', 'git-worktrees'],
  chart: {
    description: 'An agent that freezes is started again. One that asks for permission waits for an answer and goes on. One that reaches a usage limit waits for the reset and goes on.',
    caption: 'Bands are work. Dots are waiting.',
    rows: [
      { name: 'freezes', detail: 'starts again', bands: [{ tools: ['claude'], from: 0, to: 26, stops: true }, { tools: ['claude'], from: 44, to: 100 }], waits: [{ from: 26, to: 43 }] },
      { name: 'asks first', detail: 'gets an answer', bands: [{ tools: ['codex'], from: 0, to: 38 }, { tools: ['codex'], from: 50, to: 92 }], waits: [{ from: 39, to: 49 }] },
      { name: 'hits a limit', detail: 'waits for the reset', bands: [{ tools: ['agy'], from: 0, to: 30 }, { tools: ['agy'], from: 70, to: 100 }], waits: [{ from: 31, to: 69 }] },
    ],
  },
};
