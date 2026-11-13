### 4. Generate and filter

When you want the best few of many ideas. Generators of both vendors propose; one filter scores every
idea against a rubric you state, removes duplicates, keeps the best and says why each other one went.
Number the ideas yourself so the filter can name them, and check that every id came back.

```js
const batches = await parallel([['claude', CLAUDE], ['codex', CODEX]].map(([name, model]) => () =>
  agent(`Propose up to six test cases for total(): input, expected output, the risk it guards. ${NO_EDIT}`, { label: `generate:${name}`, kind: 'general', schema: CASES, ...model })));
const ideas = batches.flatMap((b, g) => (b ? b.cases.map((c, i) => ({ id: `${g}-${i}`, ...c })) : []));
const filtered = await agent(
  `Score each case 0-3: catches a real risk, expected output is right (run it), not a duplicate. Keep the best five; list every other id under dropped with the reason. ${NO_EDIT}\n${JSON.stringify(ideas)}`,
  { label: 'filter', schema: FILTERED, ...ROUTINE });
const seen = filtered ? [...filtered.kept, ...filtered.dropped].map((x) => x.id) : [];
return { filtered, unaccounted: ideas.map((i) => i.id).filter((id) => !seen.includes(id)) };
```

