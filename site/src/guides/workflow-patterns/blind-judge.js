export const meta = {
  name: 'blind-judge',
  description: 'Two tools answer, a judge picks without names',
};

const PICK = {
  type: 'object',
  required: ['best', 'why'],
  properties: {
    best: { type: 'string', enum: ['X', 'Y'] },
    why: { type: 'string' },
  },
};

const tools = ['claude', 'codex'];
const texts = await parallel(tools.map((runner) => () =>
  agent(args.task, { label: runner, runner, kind: 'general' })));
if (texts.includes(null)) return { failed: 'an entry is missing' };

const entries = tools.map((tool, i) => ({ tool, text: texts[i] }));
const [x, y] = shuffle(entries, args.task);
const pick = await agent(
  `Which answer does this task better? ${args.task}
X: ${x.text}
Y: ${y.text}`,
  { label: 'judge', kind: 'judge', schema: PICK },
);
if (pick === null) return { failed: 'no verdict', entries };
return { winner: pick.best === 'X' ? x : y, why: pick.why };
