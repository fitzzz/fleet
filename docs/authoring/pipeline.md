**Pipeline by default.** With several items and several steps, use `pipeline`, so that one item never
waits for another, and a failed item drops out on its own. Use `parallel` only when you truly need every
answer before going on, for example to merge them.

```js
const FINDINGS = { type: 'object', required: ['findings'], properties: { findings: { type: 'array', items: { type: 'string' } } } };
const files = args.files;
const results = await pipeline(files,
  (file) => agent(`Find bugs in ${file}`, { label: `find:${file}`, schema: FINDINGS, ...REVIEW }),
  (found, file) => found.findings.length ? agent(`Fix these in ${file}: ${JSON.stringify(found)}`, { label: `fix:${file}`, kind: 'implement', isolation: 'worktree' }) : null,
);
return results.filter((r) => r !== null);
```

