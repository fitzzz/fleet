### 5. Tournament

When there are several acceptable answers and you need one winner. Several attempts, then judges compare
them in pairs, and a final judge picks. Show judges the entries as X and Y, not by name or vendor, and
in an order that does not favour either: `shuffle()` with the judge's index as its seed. A missing attempt
gives the other a walkover. Claude Code's *judge panel* is the one-round form: several attempts from different
angles, each judge scoring them in `shuffle(attempts, judgeIndex)` order, the winner improved with the best
of the rest.

```js
const SUMMARY = { type: 'object', required: ['summary'], properties: { summary: { type: 'string' } } };
const PICK = { type: 'object', required: ['winner'], properties: { winner: { type: 'string', enum: ['X', 'Y'] } } };
const attempts = await parallel([CLAUDE, CODEX, CLAUDE].map((model, i) => () =>
  agent(`Write a one-line JSDoc summary for total(). ${NO_EDIT}`, { label: `attempt:${'ABC'[i]}`, kind: 'general', schema: SUMMARY, ...model })));
if (attempts.filter((r) => r !== null).length < 2) return { attempts, champion: null, why: 'under two attempts returned, so no judge compared them' };
const [a, b, c] = attempts;
// A missing entry gives the other a walkover; a judge that returns nothing ends the tournament, saying which.
const match = async (pair, label, model, seed) => {
  if (pair.includes(null)) return { winner: pair[0] ?? pair[1] };
  const [x, y] = shuffle(pair, seed);
  const v = await agent(`Pick the more accurate, then clearer, summary.\nX: ${x.summary}\nY: ${y.summary}`,
    { label, kind: 'judge', schema: PICK, readOnly: true, ...model });
  return v !== null ? { winner: v.winner === 'X' ? x : y } : { winner: null, why: `${label} returned nothing` };
};
const semi = await match([a, b], 'judge:semi', CLAUDE, 0);
if (semi.why) return { attempts, champion: null, why: semi.why };
const final = await match([semi.winner, c], 'judge:final', CLAUDE, 1);
return { attempts, champion: final.winner, why: final.why ?? null };
```

