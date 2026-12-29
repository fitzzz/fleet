export const meta = {
  name: 'implement-and-review',
  description: 'Claude Code writes a change and Codex reviews it',
};

const REVIEW = {
  type: 'object',
  required: ['problems'],
  properties: {
    problems: { type: 'array', items: { type: 'string' } },
  },
};

phase('Implement');
const built = await agentDetail(
  `Implement this and commit it: ${args.task}`,
  {
    label: 'implement',
    runner: 'claude',
    kind: 'implement',
    isolation: 'worktree',
  },
);
if (built.result === null || !built.worktree) {
  return { failed: 'nothing was committed' };
}

phase('Review');
const review = await agent(
  `Review the last commit against this task: ${args.task}
List every real problem you find.`,
  {
    label: 'review',
    runner: 'codex',
    kind: 'review',
    cwd: built.worktree,
    schema: REVIEW,
  },
);
if (review === null) {
  return { branch: built.branch, failed: 'no review' };
}

phase('Fix');
if (review.problems.length > 0) {
  await agent(
    `Fix these problems and commit:
${review.problems.join('\n')}`,
    {
      label: 'fix',
      runner: 'claude',
      kind: 'implement',
      cwd: built.worktree,
    },
  );
}
return { branch: built.branch, problems: review.problems };
