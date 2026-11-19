**A workflow of more than one vendor.** The lead can be any vendor: the script does not care who launched it. Here a Claude lead writes a
workflow in which the implementer is Claude, on the `opus` profile, and a Codex reviewer at the guide's review start,
Sol 6.2 medium, checks its work (D99):

```js
export const meta = {
  name: 'implement-and-review',
  description: 'Claude implements a change in a worktree, Codex reviews it, Claude fixes what was confirmed.',
  phases: [{ title: 'Implement' }, { title: 'Review' }, { title: 'Fix' }],
};

const REVIEW = {
  type: 'object',
  required: ['problems'],
  properties: { problems: { type: 'array', items: { type: 'string' } } },
};

phase('Implement');
const built = await agentDetail(`Implement this and commit it: ${args.task}`, {
  label: 'implement',
  kind: 'implement',
  profile: 'opus',
  isolation: 'worktree',
});
// A clean worktree is removed, so no path means nothing was changed or committed.
if (built.result === null || !built.worktree) return { failed: 'the implementer changed nothing', result: built.result };

phase('Review');
const review = await agent(
  `Review the last commit in this worktree against the task "${args.task}". List real problems only.`,
  { label: 'codex-review', kind: 'review', model: 'gpt-6.2-sol', effort: 'medium', cwd: built.worktree, schema: REVIEW },
);

phase('Fix');
if (review?.problems.length) {
  await agent(`Fix these problems and commit:\n${review.problems.join('\n')}`, {
    label: 'fix',
    kind: 'implement',
    profile: 'opus',
    cwd: built.worktree,
  });
}
return { worktree: built.worktree, branch: built.branch, problems: review?.problems ?? null };
```

Started from a Claude session:

```sh
swarm check ./implement-and-review.js
swarm run ./implement-and-review.js --args '{"task":"add rate limiting to /login"}'
```

Then the lead keeps working and reads the `<swarm:end>` when it arrives. A Codex, agy or muse lead runs
the same script with the same commands.

