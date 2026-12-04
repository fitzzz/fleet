## Helpers

A top model should not spend its tokens on reading and searching that a cheaper one can do. `agent(prompt,
{ helpers: true })` lets that agent hand such work to helpers: `true` lets 4 run at once, a number sets that
cap, and `{ max: 4, effort: 'high' }` also sets the effort its helpers get by default. Off unless set.
The call rejects when no helper could start: when `runners.claude` in your config is not the built-in claude
runner, and, unless the agent has `isolation: 'worktree'`, when its working folder holds the run folder (a
script run from your home folder with no `cwd`), since a read-only helper there could not deliver. Helpers
have a cap of their own, 1000 per run; past it a request is refused, saying so.

```js
const plan = await agent(`Plan the migration of ${args.module}.`, { label: 'plan', model: 'claude-fable-5-2', helpers: { max: 3 } });
```

The agent asks from its own shell, and its brief tells it how and when (a lookup, a search, or reading many
files to answer a narrow question):

```sh
fleet helper [--effort high] <<'FLEET_EOF'
Which files call parseConfig, and with what arguments?
FLEET_EOF
```

It waits and prints the helper's answer as text; it exits nonzero, saying why, when the helper failed, was
skipped or could not start. Like `fleet return` it only writes in the agent's own folder, so it works inside
Codex's sandbox and a read-only agent's. The same question at the same effort gets the same helper, with the
default effort named or not, so a command cut off by a shell's time limit loses nothing: run it again. A request
from another attempt of the agent (a terminal kept by `--keep-agents`) is passed over.

- **Model.** Every helper is Claude Sonnet (`claude-sonnet-5-5`), whatever the agent that asks runs on. Its
  effort is the asker's `--effort` (`low`, `medium`, `high`, `xhigh`, `max`), else the script's `helpers.effort`,
  else `medium`. Medium suits a plain lookup; the brief tells the agent to ask for more when the helper has to
  reason about what it reads.
- **What it is.** A fleet agent like any other, in its own terminal: `readOnly`, in the asker's working
  folder (its worktree too), on the pool like any Claude agent, with the same recovery. It knows only the question.
  Neither vendor's own subagents are used: Claude agents have no `Agent` tool, and Codex agents run with
  its `multi_agent` features off. One route is left open: a Claude skill with `context: fork` may still start
  an in-process subagent, since the `Skill` tool stays allowed. It would run outside fleet's rows, caps and
  token counts. This is read in Claude Code's code and has not been exercised. Closing it would take every
  skill away from Claude agents, so it stays open by Fitz's decision (D51).
- **Depth.** Two levels: the script's agents, then their helpers. A helper cannot ask for one; the request is
  refused at once, judged by which agent's folder it came from.
- **Slots.** Helpers take the run's slots and go ahead of the script's queued agents. They have their own cap,
  1000 per run, and do not count in the script's 1000 calls. When every slot is taken, one helper of each agent runs in that agent's slot, since the agent
  waits for it, and moves onto the first slot that frees before anything queued starts. So live agents exceed
  the concurrency by at most one helper per agent, and only while every slot is taken. An agent's stall
  timers do not run while its `fleet helper` waits for a helper that has not ended; a command cut off for 30 s
  no longer pauses them.
- **Limits.** A helper never waits for a usage reset: at a limit it fails at once, and the
  agent's command says why and when the earliest reset is, so the agent does that part itself. A blocked
  helper waits for a person, like any agent.
- **Rows.** Each helper is a row labelled `<label>/helper-<n>`, with `parent` (its agent's index) and `depth`
  2; script agents have `depth` 1. The panel folds helpers under their agent behind "+N helpers". `fleet skip`
  and `fleet retry` work on a helper by its index; ending, skipping or stopping its agent ends its helpers, and
  so does `fleet retry` on the agent, whose new conversation can ask again for anything not delivered. A
  queued helper of an agent that is ending never starts.
- **Results.** A helper's failure goes to the agent that asked, not to `failures()`. The end message's
  `Models:` line, its `agents` and tokens count helpers; its done, failed, skipped, stopped and cached counts do
  not, nor does a phase's `1/2 done`, so a helper ended with its asker is not a skip of the run's. A resume that
  takes the agent from the cache brings its helpers
  back as cached rows, with their tokens. One that runs it again because it was cut off, with nothing before it
  changed, gets what its helpers delivered from the journal, without starting them again; one that runs it again
  because an agent before it failed, changed or was replaced starts its helpers again, since what they read may
  be gone.

