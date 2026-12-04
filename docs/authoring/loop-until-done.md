### 6. Loop until done

For discovery of unknown size (bugs, edge cases, missing tests). Run a finder, keep what is new, and run
another with the updated list while a round finds anything; stop on a dry round or at a cap you choose.
Claude Code calls it *loop-until-dry*. Dedupe in plain code, against everything seen, or rejected items
come back every round. Do not drive the loop from `budget`: it is inert in fleet, so a loop that waits
for it to run out never ends.

```js
const FOUND = { type: 'object', required: ['items'], properties: { items: { type: 'array', items: { type: 'object',
  required: ['input', 'why'], properties: { input: { type: 'string' }, why: { type: 'string' } } } } } };
const known = [];
let stopReason = 'reached the limit of 4 rounds';
for (let round = 1; round <= 4; round++) {
  const found = await agent(`List inputs total() mishandles that are not in this list (run each one). ${NO_EDIT}\n${JSON.stringify(known)}`,
    { label: `find:${round}`, kind: 'review', schema: FOUND, ...(round % 2 ? CLAUDE : REVIEW) });
  if (found === null) { stopReason = `round ${round} returned nothing`; break; }
  const fresh = found.items.filter((f) => !known.some((k) => k.input === f.input));
  if (fresh.length === 0) { stopReason = `round ${round} found nothing new`; break; }
  known.push(...fresh);
}
return { stopReason, known };
```

