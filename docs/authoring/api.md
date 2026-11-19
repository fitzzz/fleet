## API

| Call | What it does |
|---|---|
| `agent(prompt, opts)` | Starts an agent. Text without `schema`, a validated object with it. |
| `agentDetail(prompt, opts)` | Same agent, same cache entry. Returns `{result, terminal, worktree, branch, attempt}`. |
| `parallel(thunks)` | Barrier over an array of functions. A thunk that throws gives `null`. Non-functions reject. |
| `pipeline(items, ...stages)` | Each item flows through the stages on its own, no barrier. A stage receives `(prev, originalItem, index)`. A throw or `null` ends that item with `null`. |
| `shuffle(items, seed)` | A new array in an order fixed by `seed` (a number or a string). The same seed always gives the same order, so a resume still hits the cache. Different seeds give different orders. |
| `failures()` | `[{label, reason}]`: what has failed so far, one row per failure, sorted by label. `swarm --skill outcomes` says how to read it. |
| `report(text)` | The script's own words on the outcome, for the panel when no lead writes a summary (a saved workflow started from the popup). The last call wins; it goes to `result.json` as `report`. The value the script returns is unchanged. |
| `phase(title)`, `log(message)` | Progress shown in status and in the UI. `phase()` closes the phase named before it. An agent's `phase` option opens that phase without naming it the current one; such a phase is closed once the script has called `phase()` since it opened and all its agents have finished, else at the run's end (D92). |
| `args` | JSON copy of `--args`. |
| `budget` | `{total:null, spent(){return 0}, remaining(){return Infinity}}`. Inert; present for portability. |
| `workflow()` | Throws: not in this version. |
| `setTimeout`, `clearTimeout`, `console` | Provided. `console` goes to `log`. |

`opts` fields: `label`, `phase`, `schema`, `isolation: 'worktree'`, `profile`, `runner`, `model`,
`effort`, `tier`, `sandbox`, `cwd`, `stallMs`, `toolStallMs`, `permissions`, `readOnly`, `accounts` (ignored on the proxy's
pool, which the config sets on this deployment; see Accounts), `helpers` (see Helpers), `kind`. `kind` names the step's kind of work (`plan`, `implement`, `large-repo`, `review`, `verify`, `research`, `extract`, `judge`, `synthesize`, `browser`, `general`). It is recorded on the agent's row, is not part of the cache key, and makes the run log a `flagged:` line, once per kind, model and effort, when the model and effort are in that kind's "Does not pay" column, when the step runs at `xhigh` or `max` and no pick of that kind names that model at that effort, or when a `browser` step runs above medium; it never refuses the step. Any other value is rejected. Two more `flagged:` lines apply to every step, also never refusals (D138): a step at `xhigh` or `max` with no `kind`, as no pick can be checked against it, once per model and effort; and four or more agents on one model at `xhigh` or `max` started by one `parallel()` or `pipeline()`, once per call with their count. `swarm check` says both where the script writes them out. `stallMs` is how long an agent may write nothing to its
transcript before it is restarted: default 600000, or `SWARM_STALL_MS` when the run was launched, and 0
switches it off. `toolStallMs` is the same for a tool in flight, where nothing has to be happening at all, in the transcript or in
the processes under the agent: default 1800000, or `SWARM_TOOL_STALL_MS`, and 0 switches it off. A build that prints or computes keeps it
open however long it runs, so raise it only for a tool that sits idle on purpose for longer, such as a wait on a remote job. Neither
is part of the cache key. `sandbox` is passed to Codex (`read-only`, `workspace-write`,
`danger-full-access`). On muse, `danger-full-access` turns its sandbox off and the other values have no effect.
On any other runner it has no effect. Wherever it has no effect, the log says so. Any other value is
rejected. It is not how to make an agent read-only: Codex's `read-only` ignores `--add-dir`, so the agent
could not deliver its result. Use `readOnly: true`. Claude Code's `agentType`, `disallowedTools`
and `bashCommandClamp` are accepted, logged and ignored, so its scripts keep running.

