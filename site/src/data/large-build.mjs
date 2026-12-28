// The Large build: the eight agents around the chip in the hero, and the rows of the timeline under Examples.
// Times are example minutes.
export const largeBuild = {
  request: 'Add live editing to shared notes.',
  level: 'high',
  minutes: 60,
  waves: [
    {
      name: 'Build in parallel',
      agents: [
        { role: 'Builder 1', model: 'Opus 5.6', tool: 'claude', start: 0, end: 20 },
        { role: 'Builder 2', model: 'Opus 5.6', tool: 'claude', start: 0, end: 15 },
        { role: 'Networking', model: 'Neon', tool: 'agy', start: 0, end: 20 },
        { role: 'Docs', model: 'Neon', tool: 'agy', start: 0, end: 10 },
      ],
    },
    {
      name: 'Integrate and review',
      agents: [
        { role: 'Integrate', model: 'Astra 6.3', tool: 'codex', start: 20, end: 30 },
        { role: 'Review', model: 'Fable 5.2', tool: 'claude', start: 30, end: 40 },
      ],
    },
    {
      name: 'Fix and verify',
      agents: [
        { role: 'Fix', model: 'Astra 6.3', tool: 'codex', start: 40, end: 50 },
        { role: 'Verify', model: 'Neon', tool: 'agy', start: 50, end: 60 },
      ],
    },
  ],
  // What the line under the timeline says from each minute on.
  notes: [
    { from: 0, text: 'Four agents build from the same plan.' },
    { from: 20, text: 'Astra combines the editor, networking and docs.' },
    { from: 30, text: 'Fable checks for conflicting edits.' },
    { from: 40, text: 'Astra fixes the merge conflict.' },
    { from: 50, text: 'Neon tests two edits to the same note.' },
    { from: 60, text: 'Both edits appear in the shared note.' },
  ],
};

export const buildAgents = largeBuild.waves.flatMap((wave) => wave.agents);

export const elapsedText = (minute) => `${minute} / ${largeBuild.minutes} min`;
export const sliderText = (minute, note) => `${minute} minutes. ${note}`;
