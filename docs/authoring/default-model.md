## Which model your agents get

An `agent()` call with no `profile` and no `model` gets a default that fleet enforces. The model IDs in
the first three bullets are the base choices. Run `fleet profiles` to see the current defaults.

- **Your own model, stepped down, at `medium`.** fleet reads which model you, the lead, are running when
  you call `fleet run`. A `claude-fable-5-2` lead gets `claude-opus-5-5` agents, a `gpt-6.2-astra` lead (or an older
  Astra) gets `gpt-6.2-sol` agents, a `muse-wonder-full-1.0` lead `muse-wonder-1.0` agents, an agy lead its own model's family at
  medium (`gemini-4-carbon-high` gets `gemini-4-carbon-medium`), and any other lead gets its own model. An agy lead on
  one of agy's Claude or GPT models gets the fallback below, since fleet does not run those on agy.
- **An agent of another vendor** than yours (`runner: 'codex'` under a Claude lead, say) gets that
  vendor's fallback: `claude-opus-5-5`, `gpt-6.2-sol`, agy's `gemini-4-carbon-medium` or `muse-wonder-1.0`, at `medium`.
- **No lead model known** (started from a shell, or not detected): an agent gets `claude-opus-5-5`, or
  `gpt-6.2-sol` if it names `runner: 'codex'` (`gemini-4-carbon-medium` for `runner: 'agy'`, `muse-wonder-1.0` for
  `runner: 'muse'`), at `medium`.
- **Effort is `medium`** whenever neither the call nor its profile sets one. No speed tier is set.
- **The newest of the line.** Wherever fleet chooses the model (these defaults, the step-down, a profile, the picks in
  `fleet --skill models`), a newer version of the same line in the catalog replaces the old one at once:
  `gpt-6.2-sol` over `gpt-6.1-sol`, `gpt-6.2-astra` over `gpt-6-astra`, `claude-opus-5-5` over `claude-opus-5`
  (D132). Its effort and tier are kept, or its closest when it lacks one, and the run's log says so. A model your
  `agent()` call names is kept as named: `fleet check` and `fleet run` say a newer one exists. A moved pick with no
  data of its own reads "unmeasured successor of ..." and shows the old model's numbers as the old model's.

`fleet run` says what it applied, in its JSON (`defaults.leadModel`, `defaults.agents`) and in the launch
notice ("Agents default to: ..."). `fleet resume` keeps the first launch's default and its newest-of-line models
even if you now run another model or the CLI lists a newer one, since it is part of each such agent's cache key. The step-down map is `stepDown` in
`~/.config/fleet/config.json`; `fleet profiles` prints it. In `fleet models` (`--json` for a script) the `say:`
names map a spoken name to its id ("terra 6.1" is `gpt-6.1-terra`); `fleet check` and `fleet run` flag a model
that is not in it.

