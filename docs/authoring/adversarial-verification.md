### 3. Adversarial verification

When a claim or a finding must be right before anyone acts on it. Several verifiers, preferably of both
vendors, each try to refute it, and it survives only if most fail. Claude Code calls this *adversarial
verify*. Carry the verdicts through instead of dropping disputed findings, and a missing one as missing: it
neither refutes nor upholds.

```js
const CLAIM = { type: 'object', required: ['claim', 'input'], properties: { claim: { type: 'string' }, input: { type: 'string' } } };
const VERDICT = { type: 'object', required: ['refuted', 'why'], properties: { refuted: { type: 'boolean' }, why: { type: 'string' } } };
const claim = await agent(`Make one specific, testable claim about total() for one concrete input. ${NO_EDIT}`, { label: 'claim', kind: 'general', schema: CLAIM, ...CLAUDE });
if (claim === null) return { failed: 'no claim' };
const VERIFY = `Try to prove this claim wrong by reading and running the code. Set refuted only if a run contradicts it. ${NO_EDIT}\n${JSON.stringify(claim)}`;
const verdicts = await parallel([CODEX, CODEX, CLAUDE].map((model, i) => () =>
  agent(VERIFY, { label: `verify:${i}`, kind: 'verify', schema: VERDICT, ...model })));
const given = verdicts.filter((v) => v !== null);
const held = given.filter((v) => !v.refuted).length;
const refuted = given.length - held;
// Two of three either way decides; otherwise the missing verdicts leave it open (null), and the result says so.
const survived = held >= 2 ? true : refuted >= 2 ? false : null;
return { claim, verdicts, missing: verdicts.length - given.length, survived };
```

**Perspective-diverse verify** is the same with a different lens per verifier (correctness, security,
performance, does it reproduce) instead of identical refuters, for a finding that can fail in more than
one way. The built-in `review-changes` workflow is a final review: the guide's pair, Fable 5.2 medium and Terra 6.1 max,
review, and each vendor tries to refute the other's findings at medium (Sol 6.1 on Claude's, Opus 5.5 on Codex's).

