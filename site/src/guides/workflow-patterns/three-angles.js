export const meta = {
  name: 'three-angles',
  description: 'Review a change from three angles, then merge',
};

const angles = ['correctness', 'security', 'speed'];
const reviews = await parallel(angles.map((angle) => () =>
  agent(`Review the last commit for ${angle}. Change nothing.`, {
    label: angle, kind: 'review',
  })));

const given = reviews.filter((review) => review !== null);
const missing = angles.filter((angle, i) => reviews[i] === null);
if (given.length === 0) return { failed: 'no reviews', missing };

const report = await agent(
  `Merge these reviews. Drop what the code contradicts:
${JSON.stringify(given)}`,
  { label: 'merge', kind: 'synthesize' },
);
return { report, missing };
