## Profiles: mixing vendors

A profile names a runner plus model, effort and tier. Two are built in, and `~/.config/fleet/config.json`
merges over them:

```json
{"stepDown": {"claude-fable-5-2": "claude-opus-5-5", "gpt-6.2-astra": "gpt-6.2-sol"},
 "profiles": {
   "opus": {"runner": "claude", "model": "claude-opus-5-5", "effort": "medium"},
   "sol": {"runner": "codex", "model": "gpt-6.2-sol", "effort": "medium", "tier": "ultrafast"}}}
```

A step-down key stands for its whole line (`gpt-6.2-astra` covers a `gpt-6-astra` lead too), and a profile's or the
step-down's model runs as the newest of its line the CLI lists (D132): a profile naming `gpt-6.1-sol` runs
`gpt-6.2-sol`, and `fleet profiles` shows it. A model an `agent()` call names itself is kept.

An `agent()` call resolves in this order: `opts.profile`, else the default above (its runner is
`opts.runner`, else the vendor of `opts.model`, else yours). `opts.model`, `opts.effort` and `opts.tier`
override on top. `model: 'opus'`, `'sonnet'` or `'haiku'` with no runner selects Claude. An effort the vendor does not have is rejected instead of ignored:
Claude takes `low medium high xhigh max`, Codex `minimal low medium high xhigh max`, agy `low medium high xhigh max`, muse `none minimal low medium high xhigh max`. Codex's and muse's `ultra` is refused: Codex's may start agents of its own, outside fleet's control (D80). Tier is `standard`,
`fast` or `ultrafast`. Which tiers a model offers depends on the account's plan: ultrafast on Sol
needs a `promax` account (measured on `gpt-6.1-sol`), and a `pro` account drops it with only a startup warning. Each row has `tierApplied`, what
the agent actually got, and the log flags a difference. On the pool a tier is asked
for, not guaranteed: the proxy picks the account for each request with no regard to its plan, so a `pro` account can serve an ultrafast request as default, and Codex's rollout
still names the tier asked. The run logs it once (`<label>: flagged: tier ultrafast asked, not guaranteed: …`), the
agents run as usual, and the panel's tier column reads `⚑ ultrafast, not guaranteed`, or `⚑ ultrafast → <tier>` when the
rollout names another.
Tier is for Codex only. Claude Code has no tier flag, nor have agy and muse, so such an agent given one, by its call or
its profile, runs without it. The run logs it once, as `<label>: tier fast has no effect on Claude agents; ignored`, and
the agent's row, the `Models:` line and its cache key hold no tier.

The built-in `sol` profile asks for `ultrafast`, which draws 8x the included Codex quota of a standard request (`fleet models --row ve-548`) with no measured gain in quality. Set `tier: 'standard'` on the call, or override the profile in the config, when quota matters more than minutes.

