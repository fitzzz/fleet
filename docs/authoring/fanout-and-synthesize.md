### 2. Fanout and synthesize

When several independent views of one thing are worth more than one. Run them with `parallel`, which is
a barrier, then one agent merges what came back. Give each a distinct angle, and say in the result which
ones are missing. The angles and the five-bullet cap below are this example's: in a real run, the angles cover
everything the person asked about, and only the person sets a cap ("Do not narrow reviewers and judges" in the core).

```js
const FINDINGS = { type: 'object', required: ['findings'], properties: { findings: { type: 'array', items: { type: 'string' } } } };
const MERGED = { type: 'object', required: ['bullets'], properties: { bullets: { type: 'array', items: { type: 'string' } } } };
const ANGLES = [{ angle: 'correctness', ...REVIEW }, { angle: 'input validation', ...REVIEW }, { angle: 'readability', ...CLAUDE }];
const got = await parallel(ANGLES.map(({ angle, ...model }) => () =>
  agent(`Review total.js from one angle only: ${angle}. ${NO_EDIT}`, { label: `review:${angle}`, kind: 'review', schema: FINDINGS, ...model })
    .then((r) => (r !== null ? { angle, findings: r.findings } : null))));
const reviews = got.filter((r) => r !== null);
const missing = ANGLES.filter((a, i) => got[i] === null).map((a) => a.angle);
if (reviews.length === 0) return { failed: 'no reviewer returned anything', missing };
const merged = await agent(`Merge these reviews into at most five bullets, dropping anything the code contradicts:\n${JSON.stringify(reviews)}`,
  { label: 'synthesize', schema: MERGED, kind: 'synthesize', ...CLAUDE });
if (merged === null) return { failed: 'the merge returned nothing', reviews, missing };
return { merged, missing };
```

