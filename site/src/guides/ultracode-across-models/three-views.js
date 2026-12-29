export const meta = {
  name: 'three-views',
  description: 'Three tools answer, one agent merges the answers',
};

const question = args?.question ?? 'Where could we lose data?';

phase('Ask');
const answers = await parallel(
  ['claude', 'codex', 'agy'].map((runner) => () =>
    agent(question, { label: runner, runner, kind: 'research' })),
);

const given = answers.filter((answer) => answer !== null);
if (given.length === 0) return { failed: 'nobody answered' };

phase('Merge');
const report = await agent(
  `Merge these answers and say where they disagree:
${JSON.stringify(given)}`,
  { label: 'merge', kind: 'synthesize' },
);
return { report, failures: failures() };
