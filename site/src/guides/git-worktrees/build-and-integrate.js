export const meta = {
  name: 'build-and-integrate',
  description: 'Build the parts in worktrees, then merge them',
};

phase('Build');
const built = await parallel(args.parts.map((part) => () =>
  agentDetail(`${part.task} Commit your work.`, {
    label: `build:${part.name}`,
    kind: 'implement',
    isolation: 'worktree',
  })));

// no answer, or nothing committed: there is no branch to merge
const branches = built.map((made) => made?.result ? made.branch : null);
const ready = branches.filter((branch) => branch !== null);
const missing = args.parts
  .filter((part, i) => branches[i] === null)
  .map((part) => part.name);
if (ready.length === 0) return { failed: 'nothing was built' };

phase('Integrate');
const whole = await agentDetail(
  `Merge these branches into this worktree, one at a time:
${ready.join('\n')}
Fix any conflicts, run the tests and commit.`,
  { label: 'integrate', kind: 'implement', isolation: 'worktree' },
);
return { branch: whole.branch, report: whole.result, missing };
