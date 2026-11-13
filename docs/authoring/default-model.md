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

`swarm run` says what it applied, in its JSON (`defaults.leadModel`, `defaults.agents`) and in the launch
notice ("Agents default to: ..."). `swarm resume` keeps the first launch's default even if you now run another
model, since it is part of each such agent's cache key. The step-down map is `stepDown` in
`~/.config/swarm/config.json`; `swarm profiles` prints it. In `swarm models` (`--json` for a script) the `say:`
names map a spoken name to its id ("terra 6.1" is `gpt-6.1-terra`); `swarm check` and `swarm run` flag a model
that is not in it.

