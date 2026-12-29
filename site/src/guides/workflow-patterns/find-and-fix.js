export const meta = {
  name: 'find-and-fix',
  description: 'Find bugs file by file and fix them',
};

const BUGS = {
  type: 'object',
  required: ['bugs'],
  properties: { bugs: { type: 'array', items: { type: 'string' } } },
};

const fixes = await pipeline(
  args.files,
  (file) => agent(`Find bugs in ${file}. Change nothing.`, {
    label: `find:${file}`, kind: 'review', schema: BUGS,
  }),
  ({ bugs }, file) => bugs.length === 0
    ? { result: 'no bugs found' }
    : agentDetail(`Fix these bugs in ${file} and commit:
${bugs.join('\n')}`, {
      label: `fix:${file}`, kind: 'implement', isolation: 'worktree',
    }),
);
const files = args.files.map((file, i) => ({
  file,
  result: fixes[i]?.result ?? null,
  branch: fixes[i]?.branch ?? null,
}));
return { files, failures: failures() };
