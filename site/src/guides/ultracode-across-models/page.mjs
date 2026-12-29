export const page = {
  name: 'Ultracode across models',
  title: 'Ultracode-style workflows for Codex and Claude Code | Fleet',
  description: 'Claude Code\'s Ultracode has your agent write a workflow for a team of agents. In Fleet, that team can include Codex, Antigravity CLI and Muse Code.',
  heading: 'Ultracode-style workflows across four agent tools',
  summary: 'The same kind of workflow, with Codex and others in it.',
  related: ['claude-code-and-codex', 'workflow-patterns', 'tools'],
  chart: {
    description: 'Claude Code, Codex and Antigravity CLI answer at the same time. When the last one is done, one agent merges the answers.',
    caption: 'Three tools answer at once. The merge starts when the last answer is in.',
    rows: [
      { name: 'Claude Code', detail: 'answers', bands: [{ tools: ['claude'], from: 0, to: 54 }] },
      { name: 'Codex', detail: 'answers', bands: [{ tools: ['codex'], from: 0, to: 38 }] },
      { name: 'Antigravity CLI', detail: 'answers', bands: [{ tools: ['agy'], from: 0, to: 62 }] },
      { name: 'merge', detail: 'one report', bands: [{ tools: ['claude', 'codex', 'agy'], from: 64, to: 100 }] },
    ],
  },
};
