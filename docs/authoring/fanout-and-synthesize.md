### 2. Fanout and synthesize

When several independent views of one thing are worth more than one. Run them with `parallel`, which is
a barrier, then one agent merges what came back. Give each a distinct angle, and say in the result which
ones are missing.

```js
const ANGLES = [{ angle: 'correctness', ...REVIEW }, { angle: 'input validation', ...REVIEW }, { angle: 'readability', ...CLAUDE }];
const reviews = (await parallel(ANGLES.map(({ angle, ...model }) => () =>
  agent(`Review total.js from one angle only: ${angle}. ${NO_EDIT}`, { label: `review:${angle}`, kind: 'review', schema: FINDINGS, ...model })
    .then((r) => (r ? { angle, findings: r.findings } : null))))).filter((r) => r !== null);
if (reviews.length === 0) return { failed: 'no reviewer returned anything' };
return await agent(`Merge these reviews into at most five bullets, dropping anything the code contradicts:\n${JSON.stringify(reviews)}`,
  { label: 'synthesize', schema: SUMMARY, kind: 'synthesize', ...CLAUDE });
```

