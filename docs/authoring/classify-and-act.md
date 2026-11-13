### 1. Classify and act

When the right handling depends on what the input is. One agent with a `schema` whose field is an `enum`
decides; only the matching handler runs, so the others cost nothing.

```js
const CLASS = { type: 'object', required: ['kind', 'reason'],
  properties: { kind: { type: 'string', enum: ['bug', 'feature', 'question'] }, reason: { type: 'string' } } };
const HANDLERS = { bug: 'Explain what is wrong and how to fix it.', feature: 'Say how it would be built and what it raises.', question: 'Answer it directly.' };

const label = await agent(`Classify this request as bug, feature or question: ${JSON.stringify(args.request)}`, { label: 'classify', schema: CLASS, ...ROUTINE });
if (label === null) return { failed: 'the classifier returned nothing' };
const answer = await agent(`${HANDLERS[label.kind]} ${NO_EDIT}\n\nRequest: ${JSON.stringify(args.request)}`, { label: `handle:${label.kind}`, kind: 'general', ...CLAUDE });
return { classification: label, answer };
```

