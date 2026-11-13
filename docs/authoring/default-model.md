## Which model your agents get

An `agent()` call with no `profile` and no `model` gets a default that swarm enforces:

- **Your own model, stepped down, at `medium`.** swarm reads which model you, the lead, are running when
  you call `swarm run`. A `claude-fable-5-2` lead gets `claude-opus-5-5` agents, a `gpt-6-astra` lead gets
  `gpt-6.1-sol` agents, a `muse-wonder-full-1.0` lead `muse-wonder-1.0` agents, an agy lead its own model's family at
  medium (`gemini-4-carbon-high` gets `gemini-4-carbon-medium`), and any other lead gets its own model. An agy lead on
  one of agy's Claude or GPT models gets the fallback below, since swarm does not run those on agy.
- **An agent of another vendor** than yours (`runner: 'codex'` under a Claude lead, say) gets that
  vendor's fallback: `claude-opus-5-5`, `gpt-6.1-sol`, agy's `gemini-4-carbon-medium` or `muse-wonder-1.0`, at `medium`.
- **No lead model known** (started from a shell, or not detected): an agent gets `claude-opus-5-5`, or
  `gpt-6.1-sol` if it names `runner: 'codex'` (`gemini-4-carbon-medium` for `runner: 'agy'`, `muse-wonder-1.0` for
  `runner: 'muse'`), at `medium`.
- **Effort is `medium`** whenever neither the call nor its profile sets one. No speed tier is set.
- **A profile replaces the default as the base.** A call with `profile` starts from that profile's runner, model,
  effort and tier, and its own `model`, `effort` and `tier` override them (see Profiles). So the default model above is
  for a call with no `profile` and no `model`, and `medium` for one that also sets no `effort`.

`swarm run` says what it applied, in its JSON (`defaults.leadModel`, `defaults.agents`) and in the launch
notice ("Agents default to: ..."); read it before you wait. `swarm resume` keeps the first launch's default
even if you now run another model, since it is part of each such agent's cache key. Override per agent with `model`, `effort`,
`runner` or `profile`, for example `{ model: 'haiku', effort: 'low' }` or
`{ runner: 'codex', model: 'gpt-6.1-terra', effort: 'low' }`. The step-down map is `stepDown` in
`~/.config/swarm/config.json`; `swarm profiles` prints it.

The default above suits most steps: it is the first pick of nearly every kind in the table below. Leave it only as that table says, one level at a time, and for a reason. When you name a model, take its id and efforts from `swarm models` (`--json` for a script); never guess an id from what the person says ("terra 6.1" is `gpt-6.1-terra`: the list's `say:` names map them). `swarm check` and `swarm run` flag a model that is not in it. The default differs from Claude Code's Workflow tool: its agents copy the lead's model, while swarm steps a Fable or Astra lead down and gives an agent of the other vendor that vendor's fallback.

