## Patterns

Pick a pattern by the task, compose them freely, and size it to the request: "find any bugs" wants a few
cheap agents, "be thorough" more agents and verifiers. Six common ones have
pages (`fleet --skill patterns`); their examples use the defaults at medium, each call names its `kind`, a review step takes the
guide's review row (Sol 6.2 medium on Codex, Opus 5.5 medium on Claude), and each defines its schemas. They share:

```js
const CODEX = { runner: 'codex', model: 'gpt-6.2-sol', effort: 'medium' };
const CLAUDE = { model: 'claude-opus-5-5', effort: 'medium' };
const ROUTINE = { runner: 'codex', model: 'gpt-6.1-terra', effort: 'medium', kind: 'general' };
const REVIEW = { runner: 'codex', model: 'gpt-6.2-sol', effort: 'medium', kind: 'review' };
const NO_EDIT = 'Do not edit, create or delete any file, and do not commit.';
```

