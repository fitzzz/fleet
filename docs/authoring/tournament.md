### 5. Tournament

When there are several acceptable answers and you need one winner. Several attempts, then judges compare
them in pairs, and a final judge picks. Show judges the entries as X and Y, not by name or vendor, and
in an order that does not favour either: `shuffle()` with the judge's index as its seed. A missing attempt
gives the other a walkover. Claude Code's *judge panel* is the one-round form: several attempts from different
angles, each judge scoring them in `shuffle(attempts, judgeIndex)` order, the winner improved with the best
of the rest.

```js
const [a, b, c] = await parallel([CLAUDE, CODEX, CLAUDE].map((model, i) => () =>
  agent(`Write a one-line JSDoc summary for total(). ${NO_EDIT}`, { label: `attempt:${'ABC'[i]}`, kind: 'general', schema: SUMMARY, ...model })));
const judge = (pair, label, model, seed) => {
  const [x, y] = shuffle(pair, seed);
  return agent(`Pick the more accurate, then clearer, summary.\nX: ${x.summary}\nY: ${y.summary}`,
    { label, kind: 'judge', schema: VERDICT, readOnly: true, ...model }).then((v) => (v ? (v.winner === 'X' ? x : y) : null));
};
const finalist = a && b ? await judge([a, b], 'judge:semi', CODEX, 0) : a ?? b;
const champion = finalist && c ? await judge([finalist, c], 'judge:final', CLAUDE, 1) : finalist ?? c;
return { attempts: [a, b, c], champion };
```

