## Patterns

Pick a shape by the task, compose them freely, and keep the size to what the user asked for: "find any
bugs" wants a few cheap agents, "be thorough" a larger pool and more verifiers. The six below are the
common ones. Each example is cut down from a script a Claude lead wrote and ran with swarm. That run used `haiku` and `gpt-6.1-terra` at `low` for every agent; the examples below use the defaults at medium, and each call names its `kind`. A review step follows the guide's review row instead: Terra 6.1 max on the Codex side, first and in loops, and Opus 5.5 medium on the Claude side (D99). They use:

```js
const CODEX = { runner: 'codex', model: 'gpt-6.1-sol', effort: 'medium' };
const CLAUDE = { model: 'claude-opus-5-5', effort: 'medium' };
const ROUTINE = { runner: 'codex', model: 'gpt-6.1-terra', effort: 'medium', kind: 'general' };
const REVIEW = { runner: 'codex', model: 'gpt-6.1-terra', effort: 'max', kind: 'review' };
const NO_EDIT = 'Do not edit, create or delete any file, and do not commit.';
```

