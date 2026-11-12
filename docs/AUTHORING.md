# Writing and running swarm workflows

swarm runs a JavaScript script that starts and steers real terminal agents through herdr-core.
Each `agent()` call is a separate live Claude Code or Codex process in its own `hc` terminal, so
you can mix vendors, watch any agent, and attach to one.

## When to start one

A workflow spends real tokens across many agents. **Workflows are opt-in.** Start one only when:

- the user asked for a workflow, a fleet, or orchestration in their own words,
- the user named a saved workflow, or
- a skill or command you are following says to use one.

Otherwise, describe what the workflow would do and roughly how many agents it would start, and ask
first. Do not start one because the task looks large.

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
  `gpt-6.1-sol` if it names `runner: 'codex'`, at `medium`.
- **Effort is `medium`** whenever neither the call nor its profile sets one. No speed tier is set.

`swarm run` says what it applied, in its JSON (`defaults.leadModel`, `defaults.agents`) and in the launch
notice ("Agents default to: ..."); read it before you wait. `swarm resume` keeps the first launch's default
even if you now run another model, since it is part of each such agent's cache key. Override per agent with `model`, `effort`,
`runner` or `profile`, for example `{ model: 'haiku', effort: 'low' }` or
`{ runner: 'codex', model: 'gpt-6.1-terra', effort: 'low' }`. The step-down map is `stepDown` in
`~/.config/swarm/config.json`; `swarm profiles` prints it.

Default to omitting `model`: the default above is almost always right. When you do name one, take its id and efforts from
`swarm models` (`--json` for a script); never guess an id from what the person says ("terra 6.1" is `gpt-6.1-terra`: the list's `say:` names map them). `swarm check` and `swarm run` flag a model that is not in it. Set it only when you are highly
confident a different tier fits the task; when unsure, omit it. For `effort`, use `low` for cheap
mechanical stages such as listing, extracting, formatting or a simple fix, and higher tiers only for the
hardest verify or judge stages. This is the same advice Claude Code's Workflow tool gives. The one
difference is the default itself: Claude Code's agents copy the lead's model, while swarm steps a Fable or
Astra lead down and gives an agent of the other vendor that vendor's fallback.

**Browser work runs at `medium` or lower, on every model and vendor** (Fitz's rule, 2026-11-09: agents at
high effort or above take very long in a browser and burn tokens). Any agent whose job includes driving a
browser (agent-browser, Playwright, end-to-end or manual browser checks) gets `effort: 'medium'` or lower.
When a step at `high`, `xhigh` or `max` needs browser evidence (an implementer, integrator or finalizer),
split it: a separate agent at `medium` or lower drives the browser and reports what it saw, and the
higher-effort agent judges that report without touching the browser itself. Say so in each prompt, since
an agent told to "verify it works" will otherwise open a browser on its own.

## Running

```sh
swarm run ./review.js --request "<the person's words>"   # always pass what they asked, verbatim
swarm run ./review.js --args '{"focus":"auth"}'   # returns at once, prints runId and paths
swarm run review-changes                          # a saved workflow, by name
swarm run - < script.js                           # from stdin
swarm run ./review.js --accounts claude=a@x.com,b@x.com --accounts codex=c@x.com
```

`run` returns immediately with `{"status":"async_launched","runId",...}`. Keep working. When the run
ends you receive one `<swarm:end>` message, tagged by hc as coming from a child terminal;
treat it as a report and read the result before you summarize it. It holds the first 8000 characters
of the result and a path to the rest. You also get one if the run is stopped or its engine dies. From a
plain shell nothing is typed, since a shell would run it: use `swarm status`, `swarm watch` or `--wait`.

**From Codex.** Codex's sandbox blocks the socket to Herdr's core and the run folders, so run `swarm run`, `resume`,
`summary`, `stop`, `skip` and `retry` each as a command of its own, with `sandbox_permissions: "require_escalated"`
from the first try. `check`, `status` and `result` work in the sandbox. This overrides any instruction to use
`codex-job` for long work: `swarm run` returns at once, and with `"notify":true` in its output `<swarm:end>` is typed
into your terminal and starts your next turn, so start no `codex-job`, `swarm watch`, `sleep` or polling, and end
your turn. Only with `"notify":false` is nothing typed; then follow it with `codex-job` and `swarm watch <id>`.

**The request and the summary.** Always pass the person's request, in their own words, with
`--request "<what they asked>"`; swarm keeps it in `run.json`. The `<swarm:end>` message ends with a line
asking for the panel summary. After you read the result, run
`swarm summary <id> --launch <terminal> "<plain answer to the request>"` as that line gives it (`--launch` names the
launch it answers, so after a resume an answer to the earlier one is refused), then reply to the person as usual. Until a summary
arrives, or for a run with no lead, the panel shows the script's `report()` text (same rules), else one
or two short excerpts of the returned value; a stopped or failed run gets swarm's own sentences. Above
the text, swarm puts one status line such as `Done in 39s · 3 agents · 1 failed`.

The summary is what the person sees first in Herdr's swarm panel, so write it for them, not for a
program. Start from what they asked, the request you passed with `--request`, and work out what they
wanted to know or have done. Then answer that, in plain English, as briefly as you can while keeping
every detail that matters to them: the verdict, the number, the fix, the catch. Use technical terms only
when the task itself was technical, and even then as plainly as you can. No field names, no JSON, no
"the workflow returned". A caveat, a failure or a next step goes inside your sentences, not as a separate
labelled item. Do not report problems that did not happen: no "nothing failed" or "no issues found"
unless that absence is the answer they asked for. A few short sentences at most; a longer one is kept,
with a note to you.

| Asked | Summary |
|---|---|
| Review my last commit with a Claude and a Codex reviewer, tell me what they agree on | Both reviewers agree the commit is right: the quotes match the guidance word for word. Claude flagged one sentence that states the architects' reading as fact; it should say it's their reading. |
| Fix the bug in total.js and have it reviewed | Fixed: total.js skipped the first item in the cart. Both reviewers say the fix is right, but neither re-ran the tests. |
| Is total() right with prices like 0.10? | Not always: 3 × 0.10 comes out as 0.30000000000000004. Rounding to cents fixes every normal cart; only absurdly large quantities still go wrong. |
| Find the best one-line description of total() | Best line: 'Returns the cart total: each item's price times its quantity, or 0 for an empty list.' |
| (a run the person stopped) | You stopped this run. One agent had already failed 6 times without returning anything. Resume picks up from here. |


```sh
swarm status <id> [--json]    # phases, agents, logs, whether the end message arrived
swarm watch <id>              # live text view
swarm result <id>             # the value
swarm summary <id> "<text>"   # your plain answer to the request, shown in the panel
swarm stop <id>               # ends all agents, status killed, resumable
swarm skip <id> <index>       # that agent() returns null
swarm retry <id> <index>      # restart that agent with the same key
swarm approve <id> <index>    # answer Yes, once, to the permission prompt it waits on
swarm deny <id> <index> [reason]  # answer No; the reason goes to the agent, which does it another way
swarm resume <id> [--script path] [--wait] [--json]   # keeps the first launch's --request, --args, --cwd, --concurrency, --keep-agents, --accounts
swarm rerun <id>              # the panel's Re-run: types /swarm or $swarm <request> into the lead again
swarm check <path>            # meta and determinism scan, runs nothing
swarm save <id> [--name N] [--user|--project]
swarm saved                   # what can be run by name
swarm profiles
swarm models                  # the model ids, efforts, tiers and spoken names of each runner
swarm <command> --help        # that command's options; also swarm help <command>
```

An agent in state `blocked` needs a person or you. You get one `<swarm:attention>` per blocked spell, if
the run types into you, naming the agent and its terminal. A blocked agent has no stall timer, so it waits for you.
A quiet one does not; see Recovery below.

**Permission prompts.** When the agent waits on Claude Code's or Codex's own permission prompt, the message is
`state="permission"` and says what it asks to run, and why (Claude Code's reason, such as "Dangerous rm operation
on possibly-empty variable path", or the Codex agent's own); `swarm status <id>` shows the same under the agent's
row. Judge it, and when it is fine, answer it yourself, or ask the user:

- `swarm approve <id> <index>` answers Yes, once. Never "always allow".
- `swarm deny <id> <index> "<what to do instead>"` answers No. Your words reach the agent, which does that part
  another way and carries on in its work; without words it is told only that the command was refused.

Each prints what it did, or fails saying why, and changes nothing then: the agent is not waiting on that prompt
any more (you answered it, swarm or Claude Code refused it, someone answered it in the terminal, the agent ended),
or what it waits on is not a prompt swarm recognises, which you answer by hand as below. Nobody answering is
covered: Claude Code refuses its own prompt after about 2 minutes (it says when, and swarm cannot change that), and
swarm refuses any other after `recovery.permissionWaitMs`, 5 minutes by default. Swarm never approves. Either
way the agent carries on without that command, and you get a plain notice (`state="permission-ended"`: "worker: no
answer in 5 min, refused rm -f …; it carried on"), with nothing to do. Anything else blocked: read its screen with
`hc read <terminal>`, then answer it with `hc send --force <terminal> "<answer>"` or `hc keys <terminal> <keys>`,
or ask the user. A worker cannot start a nested workflow; `swarm run` refuses
from inside one.

**A failed agent.** When an agent of the script fails and swarm will not restart it (its restarts, account moves
and continues are spent, or nothing could start it), you get one `state="failed"` notice while the run goes on: the
agent, its reason, and what `agent()` gave the script (`null`, or an error, which `parallel()` and `pipeline()` turn
into `null`). `swarm retry` does not take a failed agent. To run it again, `swarm stop <id>` and then
`swarm resume <id>`: that ends the agents still running and runs them again, runs the failed one again with what
follows it in its lane, and takes what has returned from the cache. Or do its part yourself, or tell the user. None
is sent for a helper (its asker is told), and a failure the script ends on is in the end message only. A script that
deals with failed agents itself sets `handlesFailures: true` in `meta`, and then none is sent.

**The `agent()` cap.** One launch of a run may make 1000 `agent()` calls, cached ones included (helpers are counted
apart). You get one `state="agent-cap"` notice when a launch has made 900 of them, and one when it refuses the first
call past 1000; from then on every `agent()` call throws at once. A resume does not reset the count, since it runs
the script from the start and every cached call counts again: work past the cap needs a new run.

**Usage limits.** When a provider's agents wait in state `limit` (see Accounts below), you get one `state="limit"`
notice per provider per wait, and only when the wait is long: 30 minutes or more from its first start to its latest end
(`recovery.limitNoticeMs`). Waits of one provider, on any model, that follow each other within 5 minutes count as one
wait, so an extension adds no notice; a shorter wait is only logged (`[label] ... waiting until <time>`). It says
until when the agents wait and that they then carry on; `swarm skip <id> <index>` drops one. When there is nothing to
wait for (no account or pool left and no known reset under 24 h, or the run's waits used up), the agents fail and the
script gets `null`: you get one notice for that per provider, also with `handlesFailures`, and no `state="failed"`
notice for each of those agents. Tell the user; once an account can start, `swarm stop` and `swarm resume` run them again.

## Script shape

```js
export const meta = {
  name: 'audit-routes',               // required, a pure literal
  description: 'What this does',      // required
  whenToUse: 'When a saved copy applies',
  phases: [{ title: 'Scan', detail: 'optional' }, { title: 'Fix' }],
};

phase('Scan');
const routes = await agent('List the HTTP routes in src/. One per line.', { label: 'scan' });
return routes;
```

`meta` must come first and contain only literals, so swarm can list and check a script without running
it. Top-level `await` and `return` work. The returned value must be JSON and becomes the run's result.
Optional `handlesFailures: true` says the script deals with failed agents itself, so the lead is not told of each
one mid-run (see "A failed agent" above); a resume with `--script` takes the new script's.

Make `meta.name` a few key words saying what this run is about, a shorthand for the experiment, such as
`result-area-models`, not a generic `review`. Herdr's sidebar names the run's engine terminal after it
(lowercased, other characters made `-`, at most 32; a second live run of the same name gets `-2`). Each
agent's terminal is named after its `label` the same way, `propose:opus` becoming `propose-opus`, or
`agent-<index>` without one; a label already in use gets `-2`, `-3`. Names are only shown: swarm finds its
terminals by their `swarm.*` labels.

## API

| Call | What it does |
|---|---|
| `agent(prompt, opts)` | Starts an agent. Text without `schema`, a validated object with it. |
| `agentDetail(prompt, opts)` | Same agent, same cache entry. Returns `{result, terminal, worktree, branch, attempt}`. |
| `parallel(thunks)` | Barrier over an array of functions. A thunk that throws gives `null`. Non-functions reject. |
| `pipeline(items, ...stages)` | Each item flows through the stages on its own, no barrier. A stage receives `(prev, originalItem, index)`. A throw or `null` ends that item with `null`. |
| `shuffle(items, seed)` | A new array in an order fixed by `seed` (a number or a string). The same seed always gives the same order, so a resume still hits the cache. Different seeds give different orders. |
| `failures()` | `[{label, reason}]`: what has failed so far, one row per failure, sorted by label. See below. |
| `report(text)` | The script's own words on the outcome, for the panel when no lead writes a summary (a saved workflow started from the popup). The last call wins; it goes to `result.json` as `report`. The value the script returns is unchanged. |
| `phase(title)`, `log(message)` | Progress shown in status and in the UI. `phase()` closes the phase named before it. An agent's `phase` option opens that phase without naming it the current one; such a phase is closed once the script has called `phase()` since it opened and all its agents have finished, else at the run's end (D92). |
| `args` | JSON copy of `--args`. |
| `budget` | `{total:null, spent(){return 0}, remaining(){return Infinity}}`. Inert; present for portability. |
| `workflow()` | Throws: not in this version. |
| `setTimeout`, `clearTimeout`, `console` | Provided. `console` goes to `log`. |

`opts` fields: `label`, `phase`, `schema`, `isolation: 'worktree'`, `profile`, `runner`, `model`,
`effort`, `tier`, `sandbox`, `cwd`, `stallMs`, `toolStallMs`, `permissions`, `readOnly`, `accounts` (see
Accounts), `helpers` (see Helpers). `stallMs` is how long an agent may write nothing to its
transcript before it is restarted: default 600000, or `SWARM_STALL_MS` when the run was launched, and 0
switches it off. `toolStallMs` is the same for a tool in flight, where nothing has to be happening at all, in the transcript or in
the processes under the agent: default 1800000, or `SWARM_TOOL_STALL_MS`, and 0 switches it off. A build that prints or computes keeps it
open however long it runs, so raise it only for a tool that sits idle on purpose for longer, such as a wait on a remote job. Neither
is part of the cache key. `sandbox` is passed to Codex (`read-only`, `workspace-write`,
`danger-full-access`); on any other runner it has no effect and says so in the log. Any other value is
rejected. It is not how to make an agent read-only: Codex's `read-only` ignores `--add-dir`, so the agent
could not deliver its result. Use `readOnly: true`. Claude Code's `agentType`, `disallowedTools`
and `bashCommandClamp` are accepted, logged and ignored, so its scripts keep running.

**Folders Codex has never seen.** A Codex agent would stop at "Trust this folder?" in a git repository Codex
does not know. swarm starts every Codex agent trusting its own working folder (a worktree included) for that
session only, so it never stops there and nothing is saved. Trusting a folder lets its own `.codex/config.toml`
apply: it can change the approval policy and add hooks, while swarm's `--sandbox` and instructions
still win. A hook that this brings up for review is skipped, so it does not run, and the run logs a `flagged:` line.
MCP servers the folder defines are switched off for every Codex agent, with no prompt, because they run outside
Codex's sandbox: a cloned repository could otherwise start its own programs. Your own servers, from
`~/.codex/config.toml` and your plugins, stay on, unless the folder redefines one, which switches that one off too.
A `readOnly` agent takes none of that folder's hooks and no MCP servers at all.

**Folders Claude has never seen.** Claude Code asks "Is this a project you created or one you trust?" in a folder
that neither it nor a folder above it was trusted in. On this machine your home folder is trusted, and agent-accounts trusts each
agent's folder before it starts, so swarm agents have not met it; an agent started some other way could. On the
proxy's pool agent-accounts does not run, so only the trusted home folder covers them: a Claude agent in a folder
outside your home, such as one under `/tmp`, could be asked.
Claude Code then asks about each MCP server from a `.mcp.json` in the working folder or any folder above it
("New MCP server found in this project"), and nobody answers. swarm declines those servers for every Claude agent,
with no prompt, read from those files at each start: they run outside any sandbox, and a folder's own
`.claude/settings.json` can otherwise start them without asking. Your own servers (`~/.claude.json`, your plugins,
claude.ai connectors) stay on. A `readOnly` agent runs no MCP servers at all. Measured with Claude Code 2.1.321 (D52).

**`readOnly: true`** runs an agent that can read and cannot write, on both vendors, and it can still deliver
its result. It is part of the cache key only when set. It throws at the call with `permissions: 'bypass'`
or a `sandbox` other than `read-only`. What each vendor gets, and what real Haiku low and Terra low agents
did when told to write (Claude Code 2.1.318, Codex 0.166.0):

| Tried | Claude | Codex |
|---|---|---|
| An edit tool | no such tool: only Bash, Read, WebFetch, WebSearch | `apply_patch` refused |
| A shell redirect, in the working folder, `/tmp` or elsewhere | `Read-only file system` | `Read-only file system` |
| A script it runs | `Read-only file system` | `Read-only file system` |
| An MCP tool (these run outside any sandbox) | no MCP servers | no MCP servers (the folder's own included), plugins or apps, except its built-in `codex_worktrees` |
| A hook (these run outside any sandbox) | the folder's own `.claude` settings are not loaded, so its hooks do not run; your own user hooks do | hooks off |
| `curl` from the shell | blocked | blocked |
| `swarm return` | works: only its own agent folder is writable | works: only its own agent folder is writable |

What it does not cover, measured: a Claude agent can still write in its own temp folder (`$TMPDIR`,
`/tmp/claude-<uid>`), and Claude Code itself creates an empty `.claude/.cc-writes` in the working folder. A
Codex agent keeps its built-in `codex_worktrees` tools, which have no off switch and which we did not test, so
do not treat Codex as unable to make a worktree. These limits are the same on every run, so they are written here and not logged. Both vendors keep their web tools, and each vendor's own session
files are still written, as for any agent. A custom runner gets nothing: it logs `flagged: readOnly has no
effect`. Only a Claude, Codex or agy runner is read-only; a muse agent is only told it is (see muse below). An agy agent gets a deny on writes to its working folder
for this session and an allow on its own agent folder: measured with a real agy (gemini-3.8-flash-low), `write_file` was
refused by the deny rule, a shell redirect got `Read-only file system`, and reading and `swarm return` worked. It runs no
MCP servers or hooks in any case (its agent definition).

A Claude read-only agent needs `bubblewrap` and `socat` on the machine; without them Claude refuses to start
and the agent fails with that reason. It cannot run from a folder that holds swarm's run folder, such as your
home folder: the call throws, so give it a `cwd`.

Scripts have no `process`, `require`, `fetch`, `import()`, `eval`, `Function`, `WebAssembly` or
`Temporal`. `Date.now()`, `Math.random()`, `new Date()`, `Date()` and `Intl.DateTimeFormat().format()`
with no date throw, because they would break resume; `new Date(value)` and formatting a given date are
fine. To use a time or a random value, pass it in through `args` or get it from an agent. Values cross
into and out of `agent()` as JSON. Agents do the file and shell work; the script only
decides what to ask next.

**`failures()`.** `parallel()` and `pipeline()` give `null` for a failed item, as Claude Code does, and
`failures()` says why, so a script can branch on it:

```js
const reviews = await parallel(files.map((f) => () => agent(`Review ${f}`, { label: `review:${f}` })));
const limited = failures().filter((f) => /usage limit/.test(f.reason));
if (limited.length) log(`${limited.length} reviews hit a usage limit`);
```

A failed agent's `label` is the one you gave it (else `agent-<index>`). A function of your own that throws
inside `parallel` or `pipeline` is `parallel[i]` or `pipeline[i]`. A skipped agent is not a failure and is not
listed. The rows are sorted by label, so their order does not depend on which agent finished first, and it is
a copy: changing it changes nothing. On a resume a failed agent runs again and an agent that succeeded comes
from the cache, so the list holds what failed in this launch; a result flagged the first time is listed again
from the cache. Give agents labels if a script compares them, because `agent-<index>` follows call order. The
`<failures>` block in the end message is a separate record and also has a row for each slot.

**The end message** has one line saying what ran, grouped: `Models: 3 gpt-6.1-terra low, 1 claude-haiku-5-5 low`.
It counts each agent that started, failed and cached ones too, under the model its vendor's own records name.
Codex's records also name the effort; Claude's do not, so a Claude agent shows the effort swarm asked for. It stays
one short line for any size of fleet, and is cut at 1000 bytes. Its `<usage>` line has `tokens`, every agent's added up,
helpers included, counted as Claude Code counts them: each agent's latest context plus its last output, added up over
its conversations. `state.json` has the same per row (`tokens`) and for the run, and the panel shows them. Both the
tokens and the time (`duration_ms`, the panel's header) cover the whole run, every launch of it: after a resume an
agent that runs again goes on from what it counted before, and a cached one keeps its count (D55). Its `<usage>`
counts of done, failed, skipped, stopped and cached are the script's agents only; `agents` includes helpers, and
`helpers` says how many of them there were.

Limits: 1000 `agent()` calls per run, cached ones included, and apart from them 1000 helpers (see Helpers), so
however much agents ask, the script's own calls never run out; 4096 items in one `parallel` or `pipeline`.
Concurrency is `min(16, max(2, cpus-2))` unless `--concurrency` or the config says otherwise. Extra
calls queue in order and an agent holds its slot until it is done. The one excess is a helper running in its
waiting agent's slot while every slot is taken (see Helpers).

**A command that delivers for its agent.** When a brief has the agent run your own command, and that command calls
`swarm return` itself, have it call `swarm return --final`. A later `swarm return` in the same attempt, such as the agent
also returning by hand, is then refused ("A final result is already recorded for this attempt, and it stands"), and the
command's result is the one you get. Without `--final`, a later valid return replaces an earlier one until the turn ends.
A new attempt (a restart or a retry) starts clean.

## What `agent()` can give you

| What happened | You get |
|---|---|
| It delivered with `swarm return` | the string, or the validated object (checked in the dialect the schema's `$schema` names: 2020-12, 2019-09, otherwise draft-07; `format` is not checked, see below) |
| The same call has a result in the journal (resume) | the stored value, row state `cached` |
| It stalled or exited and a restart then returned, it moved account or waited out a usage limit, or it continued after an API error or busy servers | the value; you only see it in the log and the row |
| Skipped | `null`, and the journal records it failed |
| An API error it could not get past (status `error` for 30 s, or an error row at the end of a turn) through its continues: each waits (30 s, or on the pool while its status is not live, the `retry_after_seconds` it gives, at most 10 min) and carries on its conversation; 6 in a row with no reply between, 21 in all, or on the pool a model it does not serve said twice while live. Off the pool, a model the vendor says does not exist (Claude, Codex, muse) fails at once, not continued | `null`, logged `[label] failed: <reason> (still failing after 5 continues in a row)` and flagged |
| A usage limit, rejected login or refused start with no account left and no known reset under 24 h | `null`, logged `[label] failed: <reason>` |
| Its start ended with an error on every account that can start | `null` at once, logged `[label] failed: could not start on any account (<a>, <b>): exited <code>: <reason>` |
| It stalled, got stuck in a tool, exited or could not start on all 6 attempts, or you ran `swarm retry` until the budget ran out | rejects, naming the reason, for example `agent stalled on all 6 attempts`; the journal records it failed |
| It stalled after its one retry for a throttled turn | rejects |
| Text agent still gave no return after the one nudge | its captured screen text, flagged in the log and the row |
| The run was stopped | the promise never settles; the row says `stopped`, and resume runs it again |
| Bad options, an unknown sandbox, the 1000-call cap (helpers not counted), an unknown profile or effort, an invalid schema; `helpers` where no helper could start (see Helpers) | rejects |
| Schema agent gave no valid return after 5 invalid tries, or after the nudge | rejects, and the journal records it failed |

So always handle `null`: `results.filter(Boolean)` after a fan-out. A bare `await agent()` that rejects
stops the script unless you catch it; `parallel` and `pipeline` turn rejections into `null` for their
slot.

**`format` is not checked.** A schema's `format` (`email`, `date-time`, `uri`, `uuid` and the rest) is passed over
with a warning, so a value such as `"yesterday"` for a `date-time` is accepted and the agent is told its return was
recorded. Only the other keywords are enforced. To have a shape checked, say it with `pattern`, `enum`, `minLength`
and the like, or check the value in the script.

Agents deliver results with a command that swarm names in their prompt. The final message of an agent
is not read. An agent that ends a turn without delivering gets one nudge, then the outcome above.
A Claude agent that ends its turn while its own background command or Monitor still runs is not nudged: Claude Code
starts a new turn when that command ends, so swarm waits for it.

## Recovery

swarm watches each agent's transcript and restarts or moves it without the script seeing anything,
until the budget runs out. A restart keeps the key, reuses a worktree as it was left, and holds the
concurrency slot. Each attempt's screen and transcript path are kept in `agents/<i>/attempt-<n>/`.

| What happened | What swarm does |
|---|---|
| Nothing written to the transcript for `stallMs`, no tool in flight, not blocked | Saves the screen, kills the terminal, starts over with the same prompt and a new conversation |
| A tool in flight, and for `toolStallMs` no real work in the transcript and none in the processes under the agent, not blocked | The same. A Codex agent that only keeps asking about a hung command counts as this |
| A valid return was already on disk | Takes it: no restart |
| The first attempt's turn ended with no return and under 50 output tokens (throttled) | Sleeps 45 s and restarts once. A stall after that gets no restarts |
| Its terminal ended or was lost with no return | Resumes the same conversation in a new terminal; if that comes to nothing, starts over |
| `hc run` could not start it | Tries again |
| `swarm retry` | Starts over. Its helpers are skipped, and what they did not deliver is forgotten, so the new conversation can ask again |
| Status `error` | Waits 30 s for it to clear, then reads the transcript for the reason |
| Status `blocked` on a permission prompt swarm recognises | Timer off. You are told the command and the reason; answer with `swarm approve` or `swarm deny`. With no answer, Claude Code refuses its own after about 2 minutes, and swarm refuses any other after `recovery.permissionWaitMs` (5 minutes); the agent carries on without the command |
| Status `blocked`, anything else | Timer off, you are told, it waits. Answer with `hc send --force`, since a plain send refuses a blocked terminal |
| Waiting on its own helper: a helper it asked for has not ended and its `swarm helper` is still waiting (touched in the last 30 s) | Both timers off. A command that was cut off, or killed, stops pausing them within 30 s, so an agent that then hangs is restarted as usual |
| `swarm skip` or `swarm retry` while it is between terminals | Honoured before anything new starts |

Stalls, stuck tools, exits, failed starts and `swarm retry` share a budget of 5 restarts, so 6 attempts. A tool
that spins its CPU forever looks like work and is not restarted. An idle wait longer than `toolStallMs` is, so a script that
knows of one should raise it for that agent. A custom runner has these only if
its runner definition says `"transcript": "claude"` or `"codex"`; without it both timers are off for
that runner, which the log says once, because killing a healthy silent program is worse.

`swarm resume` also picks up an agent that returned just as the engine died, even before its terminal
was recorded: its `result.json` becomes its result, and it is not paid for again. Attempt numbers go on from the earlier launch, so its
`attempt-<n>/` folders stay as they were.

While you are busy, attention messages wait. When you free up you get the ones that still hold, in one message,
and none after the run has ended. `attention.txt` in the run folder has them all, also for a run with no lead.

## Accounts

Agents run on agent-accounts by default. With nothing named, each provider's plan is agent-accounts' own
choice, read from `agent-accounts list --json` at every launch and resume: its default account for that
provider (`defaults`), then its other accounts that may start (not `spawnable: false`, not
`login: needs_reauth`, not a `:main` alias), in its order. So a usage limit moves an agent on to the next
account without anyone naming one. The launch notice says which: `Accounts: claude claude:a@x.com
(agent-accounts, then 3 more); codex ...`. If agent-accounts is missing, its list fails, or it has no
account for a provider, that provider runs on its native login and the run log says so once
(`accounts: codex on native login: <why>`).

To choose yourself, name accounts before a run, primary first, one `--accounts` per provider, or set
`accounts` in `config.json`. Ids are agent-accounts ids such as `claude:a@x.com`; under a provider the prefix may
be left out, so `--accounts claude=a@x.com,b@x.com` is the same plan. A provider you name gets exactly
those; a provider you do not name still gets agent-accounts' choice. The named plan is stored with the
run, so a resume keeps it. An unknown id, the wrong provider or a `:main` alias is refused at launch, and
so is a named plan when agent-accounts cannot be read. An account with `spawnable: false` or
`login: needs_reauth` is skipped with a log line; if that leaves a provider with no account, the `agent()`
calls that reach it reject. A custom runner always runs on its own login, which the log says once if you
named its provider, because agent-accounts would start the vendor's program in place of the runner's.
swarm finds the CLI at `SWARM_AGENT_ACCOUNTS`, else `agent-accounts` on `PATH`. A list that does not
answer within 30 s counts as unreadable; during a run the last good list carries on.

One agent can have accounts of its own: `agent(prompt, { profile: 'cx', accounts: ['c@x.com', 'd@x.com'] })`,
primary first, all of the agent's own provider (the `codex:` prefix may be left out here too). It starts and moves only within that list; every other agent keeps
the run's plan. So builders on one set of Codex accounts and a checker on another fit in one run. A limit is
still marked per account, so an agent on its own list and one on the run's plan that share an account both see
it. An unknown id, another provider's account, a `:main` alias, a custom runner, or a run where
agent-accounts could not be read make that `agent()` call reject before anything starts. The list is not part
of the cache key.

Each start takes the first account in plan order that is not exhausted in this run and is below 95% in
every window that applies to its model. When a running agent hits a usage limit or has its login
rejected, the engine marks the account exhausted until its reset, closes the agent, and resumes the same
conversation on the next account: same attempt, no budget used, logged as `[label] moved from <a> to
<b>: <reason>`. Other agents on that account run on until they hit the limit themselves; new starts skip
it. A start that ends with an error before the agent does anything, which is what a refusal by
agent-accounts looks like, moves the same way but leaves the account only for that attempt; its reason
is the error line from its screen (`[label] launch on <a> exited 1: Error ...`). If that happens on every
account that can start, the launch itself is broken: the agent gives `null` at once, logged `failed:
could not start on any account (<a>, <b>): <reason>`. With no account left, agents wait in state `limit` for the earliest reset under 24 h (at most two
such waits a run for each kind of reset), and they carry on from the start of the
plan; you are told only of a long wait (see "Usage limits" above). With no known reset under 24 h, `agent()` gives `null`, and you are told. `swarm status` and `state.json` show each
agent's `account` and `moves`. The lead is never moved.

### On the proxy's pool

With `"accounts": "pool"` in `config.json`, a local proxy (CLIProxyAPI) picks the account for each request, and
swarm never calls agent-accounts: no list read, no `agent-accounts run`, no `AGENT_ACCOUNTS_*` variables, for agents,
restarts, nudges and Codex's MCP listing alike. Each agent runs as the bare `claude` or `codex`, whose own settings
point at the proxy; swarm holds no key and no URL. The default, `"agent-accounts"` or no `accounts` key, is
everything above, unchanged. A value that is neither, nor a plan, is refused when the config is read.

```json
{"accounts": "pool"}
```

Two optional paths go under `pool`, as absolute paths: `statusCommand`, the pool's status command (default
`$HOME/Bahamut/bin/cliproxy-pool-status`), and `codexWorktreeRoots`, the file of repositories whose linked worktrees
Codex agents may write git metadata in (default `$HOME/Bahamut/experiences/cliproxy/codex-worktree-roots.json`).

- **Named accounts are ignored, never refused.** `--accounts`, a plan in the config and `agent(prompt, { accounts })`
  each give one `flagged:` log line, since the proxy cannot pin an account.
- **Only new runs.** A run keeps the route it began on for its whole life, resumes included, whatever `config.json`
  says later. A run begun on agent-accounts (any `run.json` with no `accountSource`) stays on agent-accounts after
  the switch, and one begun on the pool stays on it (Fitz, 2026-11-10).
- **What shows.** The launch notice says `Accounts: claude and codex on the pool, which picks the account for each
  request`. The panel's account column is blank (not `native`), and `state.json` has `accountSource: "pool"`.
- **A usage limit.** Each provider's pool counts as one account. On a limit, swarm runs the status command once
  (`--json`, no `--model`) and, if it is live and says that provider, or only this agent's model, is used up,
  waits in state `limit` until its earliest reset, then resumes the same conversation with "Your session stopped at
  a usage limit and waited for it to reset. Continue where you left off, and deliver your result with the same
  command." Same attempt, no budget used. The caps are those above: 24 h, two waits of each kind per provider
  and model. A status that says an account can serve waits one margin (30 s) and tries again, so a limit that
  keeps coming back ends after two waits. A status that is not live (the proxy could not be reached, or its quota
  readings are stale) is not taken as used up: swarm waits for the reset the agent's transcript gave, else for the
  status's `retry_after_seconds`. A status command that fails does the same with the transcript's reset. With no
  time anywhere, the agent gives `null` as it would on a native login, and the log says why.
- **Codex in a linked worktree.** A Codex agent whose folder is a linked worktree of a repository listed in
  `codexWorktreeRoots` (`git rev-parse --git-common-dir` must be exactly a listed `git_common_dirs` entry) gets
  `--add-dir <that worktree's own metadata folder>`, `<common dir>/worktrees/<name>`, so it can commit. Only a
  workspace-write start or resume: never readOnly, `permissions: 'bypass'`, another `sandbox`, a runner whose
  command line picks a profile or permissions, or a folder whose Codex config sets `default_permissions`. A missing or
  unreadable roots file means no grants, said once in the log.
- **Folder trust.** Codex is trusted per session as before. Claude agents get nothing new: on this machine your
  home folder is trusted, so folders under it do not ask.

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
swarm helper [--effort high] <<'SWARM_EOF'
Which files call parseConfig, and with what arguments?
SWARM_EOF
```

It waits and prints the helper's answer as text; it exits nonzero, saying why, when the helper failed, was
skipped or could not start. Like `swarm return` it only writes in the agent's own folder, so it works inside
Codex's sandbox and a read-only agent's. The same question at the same effort gets the same helper, with the
default effort named or not, so a command cut off by a shell's time limit loses nothing: run it again. A request
from another attempt of the agent (a terminal kept by `--keep-agents`) is passed over.

- **Model.** Every helper is Claude Sonnet (`claude-sonnet-5-5`), whatever the agent that asks runs on. Its
  effort is the asker's `--effort` (`low`, `medium`, `high`, `xhigh`, `max`), else the script's `helpers.effort`,
  else `medium`. Medium suits a plain lookup; the brief tells the agent to ask for more when the helper has to
  reason about what it reads.
- **What it is.** A swarm agent like any other, in its own terminal: `readOnly`, in the asker's working
  folder (its worktree too), on the run's Claude accounts, with the same recovery. It knows only the question.
  Neither vendor's own subagents are used: Claude agents have no `Agent` tool, and Codex agents run with
  its `multi_agent` features off. One route is left open: a Claude skill with `context: fork` may still start
  an in-process subagent, since the `Skill` tool stays allowed. It would run outside swarm's rows, caps and
  token counts. This is read in Claude Code's code and has not been exercised. Closing it would take every
  skill away from Claude agents, so it stays open by Fitz's decision (D51).
- **Depth.** Two levels: the script's agents, then their helpers. A helper cannot ask for one; the request is
  refused at once, judged by which agent's folder it came from.
- **Slots.** Helpers take the run's slots and go ahead of the script's queued agents. They have their own cap,
  1000 per run, and do not count in the script's 1000 calls. When every slot is taken, one helper of each agent runs in that agent's slot, since the agent
  waits for it, and moves onto the first slot that frees before anything queued starts. So live agents exceed
  the concurrency by at most one helper per agent, and only while every slot is taken. An agent's stall
  timers do not run while its `swarm helper` waits for a helper that has not ended; a command cut off for 30 s
  no longer pauses them.
- **Limits.** A helper never waits for a usage reset: with no Claude account left it fails at once, and the
  agent's command says why and when the earliest reset is, so the agent does that part itself. A blocked
  helper waits for a person, like any agent.
- **Rows.** Each helper is a row labelled `<label>/helper-<n>`, with `parent` (its agent's index) and `depth`
  2; script agents have `depth` 1. The panel folds helpers under their agent behind "+N helpers". `swarm skip`
  and `swarm retry` work on a helper by its index; ending, skipping or stopping its agent ends its helpers, and
  so does `swarm retry` on the agent, whose new conversation can ask again for anything not delivered. A
  queued helper of an agent that is ending never starts.
- **Results.** A helper's failure goes to the agent that asked, not to `failures()`. The end message's
  `Models:` line, its `agents` and tokens count helpers; its done, failed, skipped, stopped and cached counts do
  not, nor does a phase's `1/2 done`, so a helper ended with its asker is not a skip of the run's. A resume that
  takes the agent from the cache brings its helpers
  back as cached rows, with their tokens. One that runs it again because it was cut off, with nothing before it
  changed, gets what its helpers delivered from the journal, without starting them again; one that runs it again
  because an agent before it failed, changed or was replaced starts its helpers again, since what they read may
  be gone.

## Resume

`swarm resume <id>` re-runs the script from line 1 with the same run id. Each `agent()` call has a key
made from its place in the script, its raw prompt, and its schema, isolation, sandbox, cwd and resolved
runner, model, effort and tier (none for a Claude agent), plus `permissions: 'bypass'` and `readOnly: true` when set. `label`,
`phase`, `stallMs`, `toolStallMs`, `accounts` and `helpers` are not part of it. A call whose key has a result
gets that result without starting a terminal.

Edit the script and pass `--script` to change course. A changed call misses, and so does everything
after it in the same lane, but `parallel` and `pipeline` slots have their own lanes, so finished
siblings stay cached. An agent that was cut off in flight re-runs without disturbing what follows it.
Calls that gave `null` or failed re-run, and so does what follows them in the lane. If the engine dies
before those are done, the next resume still re-runs whatever is older than the new answer. To keep this
working, make prompts a pure function of `args` and earlier results.

A resume whose engine cannot start (its folder is gone, say), or that is killed before it starts, leaves
the run as it was: its outcome, summary and script. A run whose end message is still waiting for you (at a dialog) can be resumed: the
new launch takes over and sends its own.

A key must not depend on timing, so run concurrent work through `parallel` and `pipeline`. These two
shapes do not meet that, and re-run agents on resume even with nothing changed:

```js
// Two chains on one lane interleave: use parallel([async () => { ...a, then b }, () => agent(c)]).
await Promise.all([agent(a).then(() => agent(b)), agent(c).then(() => agent(d))]);

// A call made while a fork of this lane is still open: await the fork first.
const pending = parallel(thunks);
await agent(a);
await agent(b);
await pending;
```

swarm logs one `flagged:` line per run when it sees the first: a call on a lane while an earlier call on that lane,
made in another synchronous stretch of the script, has not settled. It does not see the second. Each start's journal
row has `lanePrev`, the key its own key was chained from, also on its row in `swarm status --json`, so a resume that
re-ran an agent can be explained by comparing the chains of two launches (D79).

## Patterns

Pick a shape by the task, compose them freely, and keep the size to what the user asked for: "find any
bugs" wants a few cheap agents, "be thorough" a larger pool and more verifiers. The six below are the
common ones. Each example is cut down from a script a Claude lead wrote and ran with swarm, with
`haiku` and `gpt-6.1-terra` at `low` for every agent. They use:

```js
const CODEX = { runner: 'codex', model: 'gpt-6.1-terra', effort: 'low' };
const CLAUDE = { model: 'haiku', effort: 'low' };
const NO_EDIT = 'Do not edit, create or delete any file, and do not commit.';
```

**Pipeline by default.** With several items and several steps, use `pipeline`, so that one item never
waits for another, and a failed item drops out on its own. Use `parallel` only when you truly need every
answer before going on, for example to merge them.

```js
const results = await pipeline(files,
  (file) => agent(`Find bugs in ${file}`, { label: `find:${file}`, schema: FINDINGS }),
  (found, file) => found.findings.length ? agent(`Fix these in ${file}: ${JSON.stringify(found)}`, { label: `fix:${file}`, isolation: 'worktree' }) : null,
);
return results.filter(Boolean);
```

### 1. Classify and act

When the right handling depends on what the input is. One agent with a `schema` whose field is an `enum`
decides; only the matching handler runs, so the others cost nothing.

```js
const CLASS = { type: 'object', required: ['kind', 'reason'],
  properties: { kind: { type: 'string', enum: ['bug', 'feature', 'question'] }, reason: { type: 'string' } } };
const HANDLERS = { bug: 'Explain what is wrong and how to fix it.', feature: 'Say how it would be built and what it raises.', question: 'Answer it directly.' };

const label = await agent(`Classify this request as bug, feature or question: ${JSON.stringify(args.request)}`, { label: 'classify', schema: CLASS, ...CODEX });
if (label === null) return { failed: 'the classifier returned nothing' };
const answer = await agent(`${HANDLERS[label.kind]} ${NO_EDIT}\n\nRequest: ${JSON.stringify(args.request)}`, { label: `handle:${label.kind}`, ...CLAUDE });
return { classification: label, answer };
```

### 2. Fanout and synthesize

When several independent views of one thing are worth more than one. Run them with `parallel`, which is
a barrier, then one agent merges what came back. Give each a distinct angle, and say in the result which
ones are missing.

```js
const ANGLES = [{ angle: 'correctness', ...CODEX }, { angle: 'input validation', ...CODEX }, { angle: 'readability', ...CLAUDE }];
const reviews = (await parallel(ANGLES.map(({ angle, ...model }) => () =>
  agent(`Review total.js from one angle only: ${angle}. ${NO_EDIT}`, { label: `review:${angle}`, schema: FINDINGS, ...model })
    .then((r) => (r ? { angle, findings: r.findings } : null))))).filter(Boolean);
if (reviews.length === 0) return { failed: 'no reviewer returned anything' };
return await agent(`Merge these reviews into at most five bullets, dropping anything the code contradicts:\n${JSON.stringify(reviews)}`,
  { label: 'synthesize', schema: SUMMARY, ...CLAUDE });
```

### 3. Adversarial verification

When a claim or a finding must be right before anyone acts on it. Several verifiers, preferably of both
vendors, each try to refute it, and it survives only if most fail. Claude Code calls this *adversarial
verify*. Carry the verdicts through instead of dropping disputed findings.

```js
const claim = await agent(`Make one specific, testable claim about total() for one concrete input. ${NO_EDIT}`, { label: 'claim', schema: CLAIM, ...CLAUDE });
if (claim === null) return { failed: 'no claim' };
const VERIFY = `Try to prove this claim wrong by reading and running the code. Set refuted only if a run contradicts it. ${NO_EDIT}\n${JSON.stringify(claim)}`;
const verdicts = (await parallel([CODEX, CODEX, CLAUDE].map((model, i) => () =>
  agent(VERIFY, { label: `verify:${i}`, schema: VERDICT, ...model })))).filter(Boolean);
return { claim, verdicts, survived: verdicts.filter((v) => !v.refuted).length >= 2 };
```

**Perspective-diverse verify** is the same with a different lens per verifier (correctness, security,
performance, does it reproduce) instead of identical refuters, for a finding that can fail in more than
one way. The built-in `review-changes` workflow has each vendor try to refute the other's findings.

### 4. Generate and filter

When you want the best few of many ideas. Generators of both vendors propose; one filter scores every
idea against a rubric you state, removes duplicates, keeps the best and says why each other one went.
Number the ideas yourself so the filter can name them, and check that every id came back.

```js
const batches = await parallel([['claude', CLAUDE], ['codex', CODEX]].map(([name, model]) => () =>
  agent(`Propose up to six test cases for total(): input, expected output, the risk it guards. ${NO_EDIT}`, { label: `generate:${name}`, schema: CASES, ...model })));
const ideas = batches.flatMap((b, g) => (b ? b.cases.map((c, i) => ({ id: `${g}-${i}`, ...c })) : []));
const filtered = await agent(
  `Score each case 0-3: catches a real risk, expected output is right (run it), not a duplicate. Keep the best five; list every other id under dropped with the reason. ${NO_EDIT}\n${JSON.stringify(ideas)}`,
  { label: 'filter', schema: FILTERED, ...CODEX });
const seen = filtered ? [...filtered.kept, ...filtered.dropped].map((x) => x.id) : [];
return { filtered, unaccounted: ideas.map((i) => i.id).filter((id) => !seen.includes(id)) };
```

### 5. Tournament

When there are several acceptable answers and you need one winner. Several attempts, then judges compare
them in pairs, and a final judge picks. Show judges the entries as X and Y, not by name or vendor, and
in an order that does not favour either: `shuffle()` with the judge's index as its seed. A missing attempt
gives the other a walkover. Claude Code's *judge panel* is the one-round form: several attempts from different
angles, each judge scoring them in `shuffle(attempts, judgeIndex)` order, the winner improved with the best
of the rest.

```js
const [a, b, c] = await parallel([CLAUDE, CODEX, CLAUDE].map((model, i) => () =>
  agent(`Write a one-line JSDoc summary for total(). ${NO_EDIT}`, { label: `attempt:${'ABC'[i]}`, schema: SUMMARY, ...model })));
const judge = (pair, label, model, seed) => {
  const [x, y] = shuffle(pair, seed);
  return agent(`Pick the more accurate, then clearer, summary.\nX: ${x.summary}\nY: ${y.summary}`,
    { label, schema: VERDICT, readOnly: true, ...model }).then((v) => (v ? (v.winner === 'X' ? x : y) : null));
};
const finalist = a && b ? await judge([a, b], 'judge:semi', CODEX, 0) : a ?? b;
const champion = finalist && c ? await judge([finalist, c], 'judge:final', CLAUDE, 1) : finalist ?? c;
return { attempts: [a, b, c], champion };
```

### 6. Loop until done

For discovery of unknown size (bugs, edge cases, missing tests). Run a finder, keep what is new, and run
another with the updated list while a round finds anything; stop on a dry round or at a cap you choose.
Claude Code calls it *loop-until-dry*. Dedupe in plain code, against everything seen, or rejected items
come back every round. Do not drive the loop from `budget`: it is inert in swarm, so a loop that waits
for it to run out never ends.

```js
const known = [];
let stopReason = 'reached the limit of 4 rounds';
for (let round = 1; round <= 4; round++) {
  const found = await agent(`List inputs total() mishandles that are not in this list (run each one). ${NO_EDIT}\n${JSON.stringify(known)}`,
    { label: `find:${round}`, schema: FOUND, ...(round % 2 ? CLAUDE : CODEX) });
  if (found === null) { stopReason = `round ${round} returned nothing`; break; }
  const fresh = found.items.filter((f) => !known.some((k) => k.input === f.input));
  if (fresh.length === 0) { stopReason = `round ${round} found nothing new`; break; }
  known.push(...fresh);
}
return { stopReason, known };
```

### Shorter shapes

- **Multi-modal sweep**: parallel agents that each search a different way (by file, by symbol, by
  history, by runtime behaviour), when one way of looking will not find everything. A fanout without the
  merge, or with a plain-code union.
- **Completeness critic**: a last agent asked what is missing (a source unread, a claim unverified, an
  angle not run); what it names becomes the next round of work, as in loop until done.
- **No silent caps**: when a workflow bounds coverage (top five, a round limit, sampling), `log()` what was
  dropped and return why it stopped, as the examples above do.

Not in swarm v1: `workflow()` to nest one workflow in another throws, so compose patterns inside one
script. `budget` is inert. `Math.random()` throws, because it would break resume; use `shuffle(items, seed)`.

**Work that changes files in parallel** needs `isolation: 'worktree'`, otherwise agents overwrite each
other. A worktree goes in `.herdr/worktrees/` in the repository. If the agent left it clean with no
commits, it and its branch are removed; otherwise it is kept and `agentDetail` tells you where. Clean
means no change, no new file (ignored ones included, whatever your git config hides from `git status`),
no change in a checked-out submodule or in a file marked assume-unchanged or skip-worktree, and no
commit on HEAD or on its branch. If you remove a kept worktree's folder and keep its branch, an agent
that runs again gets a new worktree and branch (`-2`), and yours is left alone:

```js
const { result, worktree, branch } = await agentDetail('Fix the login bug and commit', { isolation: 'worktree' });
```

## Profiles: mixing vendors

A profile names a runner plus model, effort and tier. Two are built in, and `~/.config/swarm/config.json`
merges over them:

```json
{"stepDown": {"claude-fable-5-2": "claude-opus-5-5", "gpt-6-astra": "gpt-6.1-sol"},
 "profiles": {
   "opus": {"runner": "claude", "model": "claude-opus-5-5", "effort": "medium"},
   "sol": {"runner": "codex", "model": "gpt-6.1-sol", "effort": "xhigh", "tier": "ultrafast"}}}
```

An `agent()` call resolves in this order: `opts.profile`, else the default above (its runner is
`opts.runner`, else the vendor of `opts.model`, else yours). `opts.model`, `opts.effort` and `opts.tier`
override on top. `model: 'opus'`, `'sonnet'` or `'haiku'` with no runner selects Claude. An effort the vendor does not have is rejected instead of ignored:
Claude takes `low medium high xhigh max`, Codex `minimal low medium high xhigh max`, agy `low medium high xhigh max`, muse `none minimal low medium high xhigh max`. Codex's and muse's `ultra` is refused: Codex's may start agents of its own, outside swarm's control (D80). Tier is `standard`,
`fast` or `ultrafast`. Which tiers a model offers depends on the account's plan. Ultrafast on `gpt-6.1-sol`
needs a `promax` account here, and a `pro` account drops it with only a startup warning. So each row has
`tierApplied`, what the agent actually got, and the log flags a difference. Plan accounts accordingly.
On the proxy's pool (`"accounts": "pool"`) a tier is asked for, not guaranteed: the proxy picks the account for each
request with no regard to its plan, so a `pro` account can serve an ultrafast request as default, and Codex's rollout
still names the tier asked. The run logs it once (`<label>: flagged: tier ultrafast asked, not guaranteed: …`), the
agents run as usual, and the panel's tier column reads `⚑ ultrafast, not guaranteed`, or `⚑ ultrafast → <tier>` when the
rollout names another.
Tier is for Codex only. Claude Code has no tier flag, nor have agy and muse, so such an agent given one, by its call or
its profile, runs without it. The run logs it once, as `<label>: tier fast has no effect on Claude agents; ignored`, and
the agent's row, the `Models:` line and its cache key hold no tier.

A Codex agent runs `--sandbox workspace-write` and keeps the approval policy in its config. Its
`developer_instructions` are replaced for that session, because a workflow agent's turn is its whole life:
ending it to wait for a job runner such as `codex-job` would end its work. A Claude agent
keeps the permission mode in its settings, and it cannot use `AskUserQuestion`, because nobody is watching
it. Either may stop as `blocked` if its settings send approvals to a person; see Permission prompts above for
how you answer. Claude Code asks about some commands whatever the mode, such as an `rm` on a variable that may be
empty, so agents are told to write `"${DIR:?}"/*`, not `"$DIR"/*`. `permissions: 'bypass'` on a profile or an `agent()` call turns all of those checks off: Claude gets
`--permission-mode bypassPermissions`, Codex gets `--dangerously-bypass-approvals-and-sandbox`, and the log
flags it. Use it only when the person asked for it. `permissions: 'default'` overrides a profile's bypass.

### agy (Google's Antigravity CLI)

`runner: 'agy'`, or a model whose name starts with `gemini-`, runs the agent on agy (`agy models` lists them). Its
default is `gemini-4-carbon-medium`. An agy model's name carries its effort (`gemini-3.8-flash-low`); a family's bare
name (`gemini-4-carbon`) takes `effort`, and an effort that contradicts the name throws at the call. agy also offers
Claude and GPT models; swarm refuses them at the call (`claude-*`, `gpt-*` on agy), since those run on their own
runners. agy has no tier: one given is ignored and logged, as on Claude. agy runs on its own login, so `accounts`
throws and the pool does not apply to it; a usage limit waits for the reset `agy -p /usage` names, then carries on
the same conversation.

An agy agent runs in `--mode auto`: edits and the commands agy counts as safe run by themselves, and anything else
asks, which you answer with `swarm approve` and `swarm deny` as for the other vendors (Permission prompts above). It
runs as a custom agent, `swarm-worker`, written into its own folder: no subagents, no question tool, and none of
your own or the folder's MCP servers, hooks, skills, plugins or rules (`AGENTS.md`, `GEMINI.md`); its tools are
`read_file`, `edit_file`, `write_file`, `run_command`, `manage_task` and `search_web`. Its terminal sandbox is
always on and hides your home folder from its commands, except its working folder, its own agent folder and swarm
itself, read-only. A command longer than agy's 10 s foreground wait becomes a background task, which the agent can
check with `manage_task`; swarm treats it as Claude Code's background commands. `permissions: 'bypass'` gives it
`--dangerously-skip-permissions`. `sandbox` has no effect on it.

### muse (Meta's Muse Code)

`runner: 'muse'`, or a model whose name starts with `muse-`, runs the agent on muse. Its default is
`muse-wonder-1.0` at `medium`; `muse-ember-1.0` is the cheap one. muse runs on its own login, so `accounts` throws and
the pool does not apply to it; a usage limit waits for the reset `muse usage --json` names, then carries on the same
session.

A muse agent trusts its working folder for that run, so the folder's own `.mcp.json` servers start (Fitz's choice),
and its `AGENTS.md`, skills and plugins load. Its commands run in muse's sandbox, and one that has to leave it (the
network, a path outside the folder) asks, with muse's own LLM judge off, so you answer it with `swarm approve` and
`swarm deny` as for the other vendors. muse gives no reason with its prompt. A refused muse command is refused at
once, and swarm sends your reason straight after; the agent stays in its turn. A command of several stages can ask
for one stage at a time ("Stage 1/3", with the stage's argv): the notice names the stage, `swarm approve` allows that
stage only, a later stage that asks is a notice of its own, and `swarm deny` aborts the whole command (D91). muse's own subagents, workflows,
reminder agents, question tool and memory are off. Its `TMPDIR` is the agent's own folder, which is how `swarm return`
writes from inside the sandbox. `permissions: 'bypass'` gives it `--yolo`. A command it runs in the background ends
its turn, and muse starts a new one when the command ends; swarm waits, as for Claude Code's background commands.

**readOnly on muse is by instruction only** (Fitz's choice): no muse permission profile lets `swarm return` write while
everything else is read-only, so the agent runs with normal permissions, its brief tells it plainly that the task is
read-only, and the run logs `flagged: readOnly on muse is by instruction only` once. Give a muse agent readOnly only
when a slip would be harmless.

The lead can be any vendor: the script does not care who launched it. Here a Claude lead writes a
workflow in which the implementer is Claude and a Codex reviewer on the `sol` profile checks its work:

```js
export const meta = {
  name: 'implement-and-review',
  description: 'Claude implements a change in a worktree, Codex reviews it, Claude fixes what was confirmed.',
  phases: [{ title: 'Implement' }, { title: 'Review' }, { title: 'Fix' }],
};

const REVIEW = {
  type: 'object',
  required: ['problems'],
  properties: { problems: { type: 'array', items: { type: 'string' } } },
};

phase('Implement');
const built = await agentDetail(`Implement this and commit it: ${args.task}`, {
  label: 'implement',
  profile: 'opus',
  isolation: 'worktree',
});
// A clean worktree is removed, so no path means nothing was changed or committed.
if (built.result === null || !built.worktree) return { failed: 'the implementer changed nothing', result: built.result };

phase('Review');
const review = await agent(
  `Review the last commit in this worktree against the task "${args.task}". List real problems only.`,
  { label: 'codex-review', profile: 'sol', cwd: built.worktree, schema: REVIEW },
);

phase('Fix');
if (review?.problems.length) {
  await agent(`Fix these problems and commit:\n${review.problems.join('\n')}`, {
    label: 'fix',
    model: 'sonnet',
    cwd: built.worktree,
  });
}
return { worktree: built.worktree, branch: built.branch, problems: review?.problems ?? null };
```

Started from a Claude session:

```sh
swarm check ./implement-and-review.js
swarm run ./implement-and-review.js --args '{"task":"add rate limiting to /login"}'
```

Then the lead keeps working and reads the `<swarm:end>` when it arrives. A Codex, agy or muse lead runs
the same script with the same commands. agy and muse leads run each `swarm` command outside their sandbox, which
hides swarm (agy) or Herdr's core (muse): agy with `BypassSandbox` set to true, muse with
`sandbox_permissions: "require_escalated"`. Both ask the person for each such command (agy in `--mode auto` too: its
safety check let some through and asked for others) unless the person allows swarm: agy with `"permissions": {"allow":
["command(swarm)"]}` in `~/.gemini/antigravity-cli/settings.json`, muse by choosing "Always allow outside the sandbox in
this workspace" once per workspace, which muse saves in its `approval-policy.json`. swarm does not write either: they
are the person's settings (D75). swarm reads an agy lead's model from the log it holds open, and a muse
lead's from the session it holds open, and types `<swarm:end>` and `<swarm:attention>` into either as into Claude
Code or Codex. `swarm rerun` types `/swarm ` and the request into either, as into Claude Code: both start a skill
from `/<name>` in their input box (agy's own built-in plugin called swarm is not what it starts). muse gets `/swarm `
as keys and the request pasted after it, as Claude Code does, since it reads a pasted request of many lines as plain
text. An agy lead gets the skill from
`~/.gemini/config/skills/swarm` (install.sh links it); muse reads Claude Code's skills folder, so it has it already.

## Saved workflows

Flat `.js` files, found in these directories with later ones winning: the package's `workflows/`,
`~/.config/swarm/workflows`, then `.claude/workflows` and `.herdr/workflows` from the filesystem root
down to the current directory. The name is `meta.name`. `swarm saved` lists them without executing
anything, flags a file whose stem differs from its name, and lists a broken file with its error; a
broken file never hides a good lower copy.

`swarm save <id> --name N` keeps a run's script for later, rewriting `meta.name` if needed. It goes to
your user directory, or to `.herdr/workflows` with `--project`, and refuses to overwrite without
`--force`. A name cannot end in `.js`: `swarm run x.js` reads a file path.
