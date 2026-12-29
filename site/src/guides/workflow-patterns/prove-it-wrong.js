export const meta = {
  name: 'prove-it-wrong',
  description: 'Three agents try to refute one claim',
};

const VERDICT = {
  type: 'object',
  required: ['refuted', 'why'],
  properties: {
    refuted: { type: 'boolean' },
    why: { type: 'string' },
  },
};

const verdicts = await parallel(['claude', 'codex', 'codex'].map(
  (runner, i) => () => agent(
    `Try to prove this wrong by reading and running the code.
Say refuted only if a run contradicts it. Change nothing.
${args.claim}`,
    {
      label: `check:${i + 1}`, runner, kind: 'verify', schema: VERDICT,
    },
  )));

const given = verdicts.filter((verdict) => verdict !== null);
const refuted = given.filter((verdict) => verdict.refuted).length;
const holds = refuted >= 2 ? 'no'
  : given.length < verdicts.length ? 'not settled' : 'yes';
return { claim: args.claim, holds, verdicts };
