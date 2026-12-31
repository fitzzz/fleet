---
read_when: Read when changing fleet internals or looking for the module that owns a behavior.
paths:
  - "src/**"
checks:
  - test/decisions.test.mjs
  - test/docs.test.mjs
---

# fleet: dynamic workflows for herdr-core, any agent

`fleet` runs a JavaScript workflow script that drives a fleet of real, live terminal agents
(Claude Code, Codex, agy and muse built in, and anything else that runs in a terminal) through herdr-core
(`hc`). It is the equivalent of Claude Code's dynamic workflows, rebuilt on separate processes, and is not tied
to one vendor. A lead on any of the four can steer workers of any other (D70 to D72).

Evidence for how Claude Code 2.1.318 does this:
`~/.local/share/agent-work/herdr-dynamic-workflows-rea/reports/MECHANISM.md`. No code is copied
from it; only behaviour is reproduced.

## Layout

The short map: where each part of fleet lives. Each `src/` file's opening comment says more.

```
bin/fleet              shebang entry, calls src/cli.mjs
bin/swarm              permanent compatibility alias (D146)
bin/fleet-models-refresh  the nightly model refresh's entry, calls src/models-refresh.mjs (D89)
bin/swarm-models-refresh  compatibility alias for existing units (D146)
src/cli.mjs            commands
src/engine.mjs         the run process (one per run, in its own hc terminal)
src/sandbox.mjs        vm context, script compile, API injection
src/keys.mjs           key chain and lanes
src/journal.mjs        journal append, fold, lookup
src/agents.mjs         spawn and the per-agent state machine (Fleet), results, a vendor's own usage reset
src/git.mjs            the git calls of a worktree's cleanup: what counts as a change, marked files included
src/sweep.mjs          a finished run's kept worktrees, removed with their branches once their work is on main (D137)
src/prune.mjs          retention for finished runs and their activity files on this machine
src/config.mjs         what a call's options and the config file resolve to: config.json and its defaults, profiles, runners, efforts, agent()'s options
src/brief.mjs          the agent's side of the contract: the frame around a task, result schemas, helper ids and limits
src/runners/claude.mjs Claude Code's launch: readOnly settings, plugin isolation, outer CLAUDE.md files, its argv
src/runners/read-only.mjs  the lock around a readOnly Claude agent's shell and a readOnly agy agent (D168, D170)
src/runners/codex.mjs  Codex's launch: readOnly profile, skill and MCP inventory and overrides, folder trust, the pool's git grant, the hook review, its argv
src/runners/agy.mjs    agy's launch: the custom agent it runs as, its settings for the session, its argv
src/runners/muse.mjs   muse's launch: the flags every agent gets, its argv
src/runners/index.mjs  what fleet runs for an agent: buildRunnerArgv, which calls the vendor's own file or builds a custom runner's, and hc's run argv
src/accounts.mjs       a run's plan of agent-accounts accounts, choosing from it, and which ones hit a limit (D50, D66, D119)
src/permissions.mjs    a permission prompt an agent stops at: what it asks, and the keys that answer it (D56, D117)
src/platform/index.mjs what fleet asks of the system it runs on: processes, their files, folders held open (D170)
src/platform/linux.mjs those answers on Linux, from /proc
src/platform/macos.mjs those answers on macOS, from ps, lsof and /.vol
src/platform/stand-ins.mjs  npm test -- --as-macos: whether stand-ins answer for macOS's programs
src/progress.mjs       what a running agent writes about itself: transcript growth, tools in flight, tokens, limits, errors
src/hc.mjs             hc wrapper and events stream
src/meta.mjs           meta parser, determinism scan, the agent() call scan and fleet amend's prefix guard (acorn, D147)
src/env.mjs            each setting's two names, FLEET_ and SWARM_ (D146)
src/advice.mjs         fleet check's advice: each kind's picks and the pages a script needs, read from its source (D118)
src/registry.mjs       saved workflows
src/state.mjs          state.json batcher
src/notify.mjs         outbox and delivery to the lead
src/oracle.mjs         a run's start and end in Oracle's turn-inbox/, and its --task binding through ask (D151)
src/lead.mjs           the lead's model and the agent default (D19)
src/models.mjs         the model catalog: runner listings and Claude's local proxy fallback, merged into models/catalog.json (D89)
src/models-refresh.mjs the nightly refresh: finds each CLI's models again and commits a changed catalog (D89)
src/successors.mjs     a newer model of the same line replaces the old one wherever fleet chooses (D132)
src/model-data.mjs     the research rows, the index and the measures (D103, D111)
src/model-guide.mjs    renders and checks the model guide in docs/authoring/models.md (D100), and one kind's picks (D118)
src/model-summary.mjs  the model effectiveness summary, `fleet models --summary` (D97)
src/skill-pages.mjs    the skill's segments, pages and routes; --write generates docs/AUTHORING.md, --check checks it (D118)
src/kinds.mjs          the 11 kinds of work and their flags (D105, D138)
src/docs.mjs           documentation manifest, resolver generation and contract checks
src/decisions.mjs      the decision record; --write generates docs/DECISIONS.md from docs/decisions/, --check checks it
models/                catalog.json, boards.json, measures.json, picks.json, guide.md, data/, research/
skills/fleet/SKILL.md         thin skill pointing at `fleet --skill`
skills/fleet-model-research/  the fleet-model-research skill (D106)
skills/fleet-model-effectiveness-summary/  the fleet-model-effectiveness-summary skill (D97)
docs/authoring/        the skill's text, one file per segment: edit these, then node src/skill-pages.mjs --write (D118)
skills/aliases/       skill redirects for existing Claude Code and Codex invocations
docs/AUTHORING.md      generated: every segment joined, the whole handbook for people; bare `fleet --skill` prints the core (D118)
docs/decisions/        one file per decision, D<n>.md: add one, then node src/decisions.mjs --write
docs/DECISIONS.md      generated: the index of docs/decisions/
docs/RECOVERY.md       how an agent is recovered: stalls, restarts, usage limits and account moves (replaces D8)
workflows/             built-in saved workflows
site/                  the website: npm run site:build writes site/dist/, npm run site:publish puts it online (D166, D169)
src/launch-agent.mjs   the nightly refresh's LaunchAgent on macOS, for install.sh through bin/fleet-launch-agent (D170)
systemd/               the nightly refresh's user service and timer, installed by install.sh (D89)
test/                  node --test, fake agent, isolated core
ui/companion/          the Companion UI: three herdr-app mods and their install script
install.sh             fleet's own setup: PATH link, skill links, Companion
```

Node 22+, ESM. Dependencies: `ajv`, `acorn`. Tests: `node --test`.

### The system fleet runs on (D170)

Fleet runs on Linux and macOS. Everything that differs is behind `src/platform/index.mjs`, which exports the functions of
`linux.mjs` or `macos.mjs`; both export the same names, so a caller never asks which system it is on. A `Look`
(`processes()`) answers one question about parents, children, names, arguments and open files: on Linux each part is read
from `/proc` as it is asked, on macOS one `ps` and at most one `lsof` serve the whole question. `openFilesOf` and
`lockHeld` do not block the run process. A function that cannot see says so, with null or an error, and its caller then
changes nothing.

`npm test -- --as-macos` runs the macOS code on Linux. It puts `test/macos/` in the test root, whose `ps`, `lsof`,
`sandbox-exec` and `caffeinate` answer in macOS's form from `/proc` and bubblewrap. Only a test root can hold that folder,
so nothing else can make fleet or `bin/read-only-run` take it. `/.vol` stays Linux's there.

### Where a vendor's code lives

A runner kind (`claude`, `codex`, `agy`, `muse`) has its own file, `src/runners/<kind>.mjs`: its launch constants
and settings (`CLAUDE_READ_ONLY_TOOLS` and `claudeReadOnlyEnv`, the `CODEX_*` flags and `codexReadOnlyArgs`,
`AGY_*` and `agySettings`, `MUSE_FLAGS` and `museWorkerEnv`), `outerClaudeMd` and Claude's per-launch plugin overrides, Codex's hook-review
helpers (`atHookReview`, `folderHooks`, `onlyHerdrHooks`), and its argv (`claudeArgv`, `codexArgv`, `agyArgv`,
`museArgv`), which `buildRunnerArgv` in `src/runners/index.mjs` calls by kind. The rest of a vendor's code is still
outside that file. This list of where, with the runner file itself, is the checklist for adding a fifth:

- `src/runners/index.mjs`: its line in `buildRunnerArgv`.
- `src/config.mjs`: its efforts in `EFFORTS`, and what tells its models apart (`vendorOfModel`, `AGY_LEVEL`, `TIERS`).
- `src/agents.mjs`, inside `Fleet`: the steps that serve one vendor (`#writerLockFree`, `#answerHookReview`,
  `#typeResumePrompt`, `#codexInventory`, `#codexList`, `#ownLoginReset`), `#locate`, which finds each
  vendor's session file, and in `#spawn` its Codex skill and MCP inventory, its git grant, agy's agent definition and log, and the
  memory switches in its env. At module level, `ownUsageReset` (muse's and agy's own usage).
- `src/permissions.mjs`: its permission prompt, read off the screen, and the keys that answer it.
- `src/progress.mjs`: its transcript's rows (`TranscriptWatch`).
- `src/lead.mjs`: telling it apart as a lead, and the model its agents get under it.
- `src/models.mjs`: reading its model listing, and its own copy of `vendorOfModel`.
- As a lead, also `src/cli.mjs` (`fleet rerun`'s `/fleet` or `$fleet`, a muse lead's warning, a Codex lead's
  sandbox) and `src/accounts.mjs` (`PROVIDERS`: only `claude` and `codex` take accounts).

The [runner capability matrix](capabilities/matrix.md) records parity, verification status and vendor limits.
Update it in the same commit as any change to runner capabilities.

## Decisions

Each decision is its own file, `docs/decisions/D<n>.md`, named by its id, and [DECISIONS.md](DECISIONS.md) lists
them with their titles and sources. A new decision takes the next free id: write `docs/decisions/D<n>.md` in the same
commit as its code, then run `node src/decisions.mjs --write`.

## Verified facts this design relies on

Observed on this machine, 2026-11-06, hc 0.1.18, claude 2.1.318, codex 0.166.0.

- `hc run --bg --no-notify --name N --label k=v --cwd D -- env A=B claude ... -- "prompt"` starts an
  interactive Claude and works on the prompt. `claude`'s `--allowedTools` is variadic: without `--`
  it swallows the prompt and Claude sits idle at turn 0.
- `codex --no-daemon -c model_reasoning_effort=low --sandbox workspace-write --ask-for-approval never --add-dir DIR "prompt"`
  likewise, and it can write to DIR. Env vars set through `env` reach the agent's shell commands.
- Both report OSC 7501 natively. `hc events --terminal T --json` gives `status` events
  (`data.status.state`, `data.status.msg`) and `turn` events (`data.turn`, `data.state`). A real
  turn end looks like `status done`, then `turn 1 done`.
- `hc wait T` returns immediately on startup idle for a launch without a template (turn 0,
  status idle). Do not use it to detect completion. Use `turn` events.
- Status grammar: `ESC ] 7501 ; state=working:app=x ESC \`, colon-separated fields.
  Words: idle, working, done, blocked (with `kind`), error. `msg` and `title` are base64.
- An isolated core works with `env -u HC_SOCKET -u HC_TERMINAL_ID -u HC_TERMINAL_SOCKET -u HC_SCOPE HC_SESSION=x
  XDG_RUNTIME_DIR=<short path, mode 700> XDG_STATE_HOME=... XDG_DATA_HOME=...`. The socket path must
  be under 107 bytes, so use a short temp dir. `hc server stop` under that env stops only that core.
  HC_SOCKET beats HC_SESSION and XDG_RUNTIME_DIR, so it has to be unset.
- Any `hc` call starts a core that is down, `hc server status` included. Only a look at the socket
  (`HC_TERMINAL_SOCKET`) does not.
- `hc send` tags the sender when `HC_TERMINAL_ID` names a terminal that has reported, finished or not.
  A removed terminal gets no tag. `hc ls` rows are short; `hc get` and the `hc events` snapshot are
  the full record (`reported`, `status`, `turn`, `parent`, `labels`).
- `turn` goes up each time the status leaves `working`, also into `blocked`.
- A terminal started with `--parent` set to a finished terminal stays live; to a removed one, `hc run`
  refuses with `not_found`.
- A scratch app window works, does not take focus, and `herdr-app shot` renders it:
  `hyprctl eval 'hl.exec_cmd("env HC_SESSION=x XDG_STATE_HOME=.. XDG_DATA_HOME=.. HERDR_APP_HOME=.. herdr-app", {workspace="name:fleet-test silent", no_initial_focus=true})'`,
  then `HERDR_APP_HOME=.. herdr-app status|shot|do|check`.

## CLI

```
fleet run <name|path|-> [--request TEXT] [--task P-N/T-M] [--args JSON] [--cwd D] [--concurrency N] [--keep-agents]
          [--accounts P=ID,ID]... [--named-accounts] [--wait] [--json]
fleet resume <runId> [--script path] [--wait] [--json]   keeps the first launch's other options
fleet ls [--all] [--json]              runs for this project (--all: every project)
fleet clean [<runId>] [--all] [--dry-run] [--json]   finished runs' worktrees whose work is on main, removed with their branches (D137)
fleet prune [--days N] [--dry-run] [--json]         finished runs older than N days (default 14)
fleet status <runId> [--json]
fleet watch <runId>                    live text view for a plain terminal
fleet result <runId>
fleet summary <runId> <text> [--launch T] [--json]   the lead's plain answer to the request, shown in the panel
fleet stop <runId> [--json]
fleet rerun <runId> [--json]           the run's request typed into its lead again (D43)
fleet skip <runId> <index>             that agent() returns null
fleet retry <runId> <index>            restart that agent, same key
fleet approve <runId> <index> [--json] answer Yes, once, to its permission prompt (D56)
fleet deny <runId> <index> [reason] [--json]   answer No, with the reason for the agent (D56)
fleet return [--json] [--final]        ONLY from a worker: payload on stdin; --final: a later return is refused (D67)
fleet helper [--effort E]              ONLY from a worker given helpers: question on stdin, answer on stdout (D51)
fleet permission-hook                  ONLY from a Claude agent's PermissionRequest hook (runners.<name>.permissionHook, D127): not in the usage
fleet save <runId> [--name N] [--user|--project] [--force]
fleet saved [--json]                   the registry, without executing anything
fleet check <path> [--all]             meta and determinism scan; advice on stderr, --all for every line (D118)
fleet profiles [--json]                profiles, the step-down map, the fallbacks and the effort default
fleet models [<model id>] [--summary] [--kind K] [--scores] [--row ID] [--gaps] [--runner R] [--all] [--json] [--refresh]
                                       the model catalog (D89), the measured scores (D104), the summary (D97)
fleet paths [--json]                   where runs and the config live, for UIs
fleet --skill [<topic> | models <kind> | all | --help]   the short core (merge 5), one page, one kind's picks, every page, or the topics and kinds (D118)
fleet --version
fleet <command> --help | -h, fleet help <command>   that command's usage and options (D63)
```

One table in `src/cli.mjs`, `SPECS`, holds every command's arguments and options. `args()` parses with it,
and `fleet --help` and each command's help print it, so the help cannot leave an option out. Help is
answered before the command runs: inside Codex's sandbox and with `FLEET_DISABLE` set, it still works.

`--request` is the person's own words, kept in `run.json` for the summary the lead writes at the end and for
`fleet rerun`. `--task` (else `$ORACLE_TASK_REF`) binds the run to an Oracle Task (D151): `run.json` keeps it as
`taskRef`, with `traceId` from `$ORACLE_TRACE_ID` and `turnInbox`, the folder its lifecycle events go to (ask's
store, `$ORACLE_ASKS_DIR`, else `~/.local/share/agent-work/oracle-asks`, then `turn-inbox/`), read at launch since
the engine has herdr-core's environment. Events are oracle-hub's `turn-event.v1` (`evt-<ts_ms>-fleet-<sha8>.json`,
`receipt_id` `rcpt_<ts_ms>_<sha8>`, `trace_id` else the run id, the run's fields in a nested `fleet` object, no nulls).
The launch writes a `fleet_started` event there and starts
`ask task update <ref> --status in_progress --binding-json ...` detached; each launch's `writeOutcome` writes a
`fleet_ended`. Agents get `ORACLE_TASK_REF`, `ORACLE_TRACE_ID` and the label `oracle.task` (`src/oracle.mjs`).
`--accounts` names the accounts per provider (D30). With `"accounts": "pool"` in config.json it is
ignored, with a flagged line, unless `--named-accounts` holds the run to the accounts named (D119).
`run` returns at once: `{"status":"async_launched","runId","terminal","scriptPath","runDir","notify","notice","defaults"}`.
With `--wait` it blocks and prints the result, for humans and shell scripts. `notify` is false when no
end message will be typed anywhere; run from a terminal whose program does not report status, it also
says on stderr how to follow the run.

## Run directory

`$XDG_STATE_HOME/fleet/runs/<runId>/` (default `~/.local/state/fleet/runs`). Fleet falls back to the old `swarm` state directory when the new one is missing. `runId` is
`wf_<12 hex>`.

| File | Writer | Content |
|---|---|---|
| `run.json` | launcher, engine | id, name, description, phases, cwd, lead terminal, engine terminal, script sha256, fleet version, args (old runs may also have `ntfy` and `launch`, which nothing reads) |
| `script.js` | launcher | exact script run, mode 0600 |
| `journal.jsonl` | engine | `launched`, `starting` (just before `hc run`), `started`, `result`, `failed`, `resumed`, `tokens` (an agent's count, D55), `tier` (the tier a Codex agent's rollout says it ran on, for each start, D119), `ended` (the outcome was written; `ms` is what the launch took) |
| `events.jsonl` | engine | append-only progress: `phase`, `log`, `agent` |
| `state.json` | engine | compact snapshot for UIs, atomic rename, batched at most every 150 ms, always under 1 MiB (mods' `readTextFile` limit) |
| `control.jsonl` | CLI, mods | `{"op":"skip"|"retry"|"stop","index":n}`, and the lead's answer to a permission prompt, `{"op":"approve"|"deny","index":n,"id","reply","reason"?}` (D56) |
| `answers/<reply>.json` | engine | the reply to one `fleet approve` or `fleet deny`, which waits for it (D56) |
| `agents/<i>/brief.md` | engine | full prompt |
| `agents/<i>/result.json` | `fleet return` | `{"attempt","kind":"text"|"json","value"}` |
| `agents/<i>/helper-<id>.json` | `fleet helper` | a request for a helper: `{prompt, effort, attempt, at}`; `<id>` is the first 16 hex of sha256(prompt \0 effort) (D51) |
| `agents/<i>/helper-<id>.answer.json` | engine | `{status:"done",value,flagged?}`, or `{status:"failed"|"skipped"|"refused",error}`. Requests and answers an earlier launch left are removed when the agent first starts in a launch |
| `agents/<i>/permission-<id>.json` | `fleet permission-hook` | a request from a Claude agent's permission hook (D127): `{attempt,terminal,at,pid,start,event}`, `<id>` 32 random hex, `pid` and `start` the hook's process (alive while that pid runs with that start), `event` Claude Code's hook input, written new and renamed in without following a link. Read only for a launch given the hook, as untrusted input. It never opens a prompt: it joins the prompt read off the screen whose tool and exact command it names, and the lead's answer to that prompt then goes through the hook. A request older than a closed prompt is retired; one from an earlier launch, or malformed, is removed. The hook removes it when it ends |
| `permission-answers/<i>-<id>.json` | engine | the answer for a hook, `{id,terminal,attempt,tool,command,behavior[,message]}`: `allow`, `deny` with its message, or `retire`. The hook takes it by renaming it to `.taken`, and prints allow or deny only when every field matches its own request and event (the command exactly, or the start of it where the screen cut it); anything else ends it silently. The engine takes back an answer no hook took, by a rename to `.withdrawn`, and records no outcome then. In the run folder, outside the agent's; an unsandboxed agent can still write here (D127's threat model) |
| `permission-answers/<i>-<id>.done` | `fleet permission-hook` | the hook's acknowledgement, `{id,behavior}`, written only after its decision is out on stdout. The lead's outcome counts only with it and the prompt gone from the screen; the engine removes it then, or when the hook ends |
| `agents/<i>/screen.txt` | engine | final `hc read` capture before the terminal is removed: the screen, plus 2000 lines of history for a custom runner with no transcript (D86) |
| `agents/<i>/attempt-<n>/unread-prompt-<k>.txt` | engine | the screen of a permission prompt no reader of fleet's recognised, kept while the agent waits at it, `k` counting from 1 for the agent; the run's log says where, as a `flagged:` line (D122) |
| `result.json` | engine, launcher | final `{status,value,error,report,failures,distinctFailures,usage,phases}`; `report` is the script's `report()` text; `phases` is each phase's `{index,title,state}` as the run ended (D126). A launch that could not start writes `failed`, so the run is finished rather than live forever. So does an engine that exits before it records its terminal in `run.json`: the launcher waits for that record, and reports the engine's own output |
| `summary.json` | `fleet summary` | `{text,at,by,launch}`: the lead's plain answer to the request, which the panel shows as the run's result. `launch` is the engine terminal of the launch it answers: the end message's summary line names it with `--launch`, a summary naming an earlier launch is refused, and `fleet status` shows one only while `launch` is the run's current engine, so a lead still answering the first launch after a resume cannot put that answer on the resumed run (review item N) |
| `attention.txt` | engine | every attention message of the run, one after another, whether or not there is a lead to type them into |
| `end.txt`, `end.sent` | engine, watcher | outbox and delivery claim |
| `lock` | engine, watcher, launcher | pid and start time, there from the moment the file exists; a second engine on one run refuses (D37). The engine lets go of it once the outcome is written, before its end message, and on any exit, so one that throws before its watcher runs leaves none. The watcher of an engine that died without releasing it (SIGKILL) removes it, under the same claim a takeover needs, and so does the launcher for an engine killed before it recorded its terminal, so from another pid namespace the run does not look live |
| `resume.lock` | resume, prune | a resume holds it from its check of `lock` until its engine holds `lock`. Prune holds it through worktree sweep and until the run id is removed |
| `sweep.lock` | clean, launch, resume, prune | held while sweeping the finished run's worktrees (D137), so two sweeps never work on one run at once |
| `sweep-memo.json` | the sweep | each kept worktree's "not on main" verdict, under its tips' and main's commits, reused while they are the same (D137); not written by a dry run |
| `resume.undo/` | `fleet resume` | copies of the files a resume changes, made before it changes any and removed once its engine holds `lock`. A resume killed in between leaves it, with a `run.json` that names no engine; the next `fleet` command to look at the run (status, ls, watch, result, stop, resume) takes `resume.lock` and puts the run back as it was. From another pid namespace it is left alone |

### state.json

```json
{"v":1,"runId":"wf_x","name":"n","description":"d","status":"running|completed|failed|killed",
 "startedAt":0,"endedAt":null,"priorMs":0,"cwd":"/p","lead":"t17","engineTerminal":"t30","accountSource":"pool","scriptPath":"/..",
 "error":null,"resultPreview":null,
 "counts":{"queued":0,"running":0,"blocked":0,"limit":0,"done":0,"failed":0,"skipped":0,"stopped":0,"cached":0},"tokens":null,
 "phases":[{"index":0,"title":"Scan","detail":"..","state":"pending|running|done|skipped"}],
 "agents":[{"index":0,"label":"l","phase":"Scan","state":"queued|starting|working|blocked|error|limit|returned|done|failed|skipped|stopped|cached",
            "terminal":"t31","runner":"codex","runnerKind":"codex","model":"gpt-6.1-sol","effort":"xhigh","tier":"ultrafast",
            "tierApplied":null,"permissions":"default","ranModel":null,"ranEffort":null,"readOnly":false,"kind":null,"attempt":1,
            "queuedAt":0,"startedAt":0,"firstStartedAt":0,"endedAt":null,"lastChangeAt":0,"statusMsg":"","blockedKind":null,
            "worktree":null,"branch":null,"error":null,"account":null,"moves":[],"permission":null,"lastPermission":null,
            "promptPreview":"..","resultPreview":"..","resultKind":null,"depth":1,"tokens":null}],
 "logs":[{"at":0,"message":".."}]}
```

Previews are cut at 200 characters, `logs` keeps the last 200. Text a script controls (`name`,
`description`, `error`, phase and row text) is cut at 2000; `result.json` keeps the full error. If it
is still too big it shrinks in steps, and as a last resort drops rows and sets `agentsTrimmed` to how
many. A phase is `pending` until it starts, `running`, then `done`. When the run ends a phase still `running` is `done`
and one still `pending` is `skipped`: the run never took it (D126). While the run lives a pending phase stays pending,
as the script may still reach it; the panel draws one a later phase has passed as skipped, and running if it starts after
all. `stopped` means the run ended first: never journaled, re-run on resume. `limit` is an agent with no
account left, waiting for a usage limit to reset (docs/RECOVERY.md). In `counts`, `running` holds every live
state without a count of its own: `starting`, `working`, `error` and `returned`. Token counts are absent or null,
never a false zero: a row's `tokens` is counted as Claude Code counts an agent's, and the run's `tokens` is their sum (D51),
earlier launches' counts included; `priorMs` is the time earlier launches took, so the run's time is `priorMs` plus
`endedAt` (or now) minus `startedAt` (D55). The outcome counts (`done`, `failed`, `skipped`, `stopped`, `cached`) are
the script's agents only; `queued`, `running`, `blocked` and `limit` count helpers too (D51). `depth` is 1 for a script's agent and 2 for a helper, whose row also has `parent`, the index of the
agent that asked for it (D51). `accountSource` is `"pool"` on a run on the proxy's pool, where an agent's account is
not known to fleet (D66). `ranModel` and `ranEffort` are what the vendor's records say ran (D22), `tierApplied` the tier
a Codex rollout names (D64), `account` and `moves` the account it runs on and its moves (D50), `permission` the prompt it
waits on now and `lastPermission` how the last one ended (D56).

## Script API

Scripts written for Claude Code's Workflow tool should run unchanged where they do not use
`workflow()`. Script must start with `export const meta = {...}`, a pure literal with `name` and
`description`, optional `whenToUse`, `phases: [{title, detail?}]`, `handlesFailures` (D84). Top-level `await` and `return`.

| Call | Behaviour |
|---|---|
| `agent(prompt, opts)` | Text without `schema`, validated object with. opts: `label, phase, schema, isolation:'worktree', profile, runner, model, effort, tier, sandbox, cwd, stallMs, toolStallMs, permissions, readOnly, accounts, helpers, kind` (`toolStallMs`, D36; `readOnly`, D23; `accounts`, D50; `helpers`, D51; `permissions`, D56; `kind`, D105). |
| `agentDetail(prompt, opts)` | Same key and journal, returns `{result, terminal, worktree, branch, attempt}`. New: Claude Code gives scripts no way to find a kept worktree. |
| `parallel(thunks)` | Barrier. Non-function elements reject. A thunk that throws gives `null`. Over-long arrays in results do not lose the other results. |
| `pipeline(items, ...stages)` | No barrier. Stage gets `(prev, originalItem, index)`. Throw or `null` skips the remaining stages and gives `null`. |
| `phase(title)`, `log(message)` | Progress |
| `report(text)` | The script's own words on the outcome, for the panel when no lead writes a summary; the last call wins, kept as `report` in `result.json` |
| `failures()` | `[{label, reason}]`, why each failed agent failed (D25) |
| `shuffle(items, seed)` | The same order for the same seed, so resume keeps it (D24) |
| `args` | JSON copy of `--args` |
| `budget` | `{total:null, spent(){return 0}, remaining(){return Infinity}}`, inert |
| `workflow()` | Throws "not available in fleet v1" |
| `setTimeout`, `clearTimeout`, `console` | Provided; console goes to `log` |

**Kind flags (D105, D138).** `kind` makes the run log a `flagged:` line, once per kind, model and effort, when the step's
model and effort do not pay for that kind, run at xhigh or max with no pick of that kind naming them, or drive a browser
above medium. Two more lines apply to every step: a step at xhigh or max with no `kind` (`src/kinds.mjs` `noKindFlag`),
once per model and effort, as no pick can be checked against it; and four or more agents on one model at xhigh or max in
one `parallel()` or `pipeline()` (`fanOutFlag`): each slot's lane knows its fork (`src/keys.mjs`), the agents count per
fork, model and effort, and at the fourth the line is logged once, after the calls of that turn, with their count.
`fleet check` gives both from the source where it can see them: a literal top effort with no `kind`, and a `parallel()`
or `pipeline()` whose items are written out (an array literal, or a `const` bound to one) around such calls with a
literal or absent model. Flags only: nothing is refused or changed (G48).

Absent: `process`, `require`, `fetch`, `import()`, `eval`, `new Function`, `WebAssembly`, `Temporal`.
`Date.now()`, `Math.random()`, `new Date()`, `Date()`, and `Intl.DateTimeFormat`'s `format` and
`formatToParts` with no date throw "unavailable in workflow scripts (breaks resume)".
Values cross the boundary as JSON.

### `agent()` outcomes

| Outcome | Result |
|---|---|
| Returned through `fleet return`, on any attempt or account | string or validated object |
| Journal hit, or a `result.json` harvested on resume | stored value, state `cached` |
| Skipped | `null`, journal `failed` |
| Terminal API error: status `error` for 30 s, or an API error row at turn end | continued after a wait (D77); `null`, journal `failed`, only at the 6th in a row with no reply between, the 21st in all, or, for a model that does not exist, at once off the pool and at the second in a row while the pool is live (D88) |
| Usage limit or rejected login, no account left, no known reset under 24 h | `null`, logged `[label] failed: <reason>`, journal `failed` |
| Stall, exit without return, failed spawn or `fleet retry` past the budget of 5 restarts | rejects naming the reason on all attempts, journal `failed` |
| Stall after a throttle restart | rejects, journal `failed` |
| Text agent gave no return after the nudge | captured screen text, flagged in the log and the row |
| Run stopped | never resolves |
| Bad opts, unknown sandbox, 1000-call cap, unknown profile or effort, invalid schema | rejects |
| Schema agent: no valid return after 5 invalid returns or after the nudge | rejects, journal `failed` |

### Caps

Concurrency `min(16, max(2, cpus-2))` per run, `--concurrency` or config override 1-256. FIFO queue,
slot held for the whole agent. 1000 `agent()` calls per run, cached included, counted from 0 in each launch; the lead is told at 900 and at the first refused call (D85); helpers apart, 1000 per run (D53). 4096 items in a
`parallel` or `pipeline` call.

## Profiles

`~/.config/fleet/config.json`, merged over built-ins:

```json
{"concurrency":null,
 "keepAwake":true,
 "stepDown":{"claude-fable-5-2":"claude-opus-5-5","gpt-6.2-astra":"gpt-6.2-sol"},
 "profiles":{
   "opus":{"runner":"claude","model":"claude-opus-5-5","effort":"medium"},
   "sol":{"runner":"codex","model":"gpt-6.2-sol","effort":"medium","tier":"ultrafast"}},
 "runners":{
   "claude":{"command":["claude"],"args":[]},
   "codex":{"command":["codex","--no-daemon"],"args":[]},
   "agy":{"command":["agy"],"args":[]},
   "muse":{"command":["muse"],"args":[]}}}
```

Resolution: `opts.profile`, else the agent default below. `opts.model`, `effort`, `tier` override.
Claude Code aliases `fable`, `opus`, `sonnet`, `haiku` as `opts.model` work for the claude runner and select
that runner when `opts.runner` is absent. Unknown effort or tier rejects:
claude `low medium high xhigh max`, codex `minimal low medium high xhigh max`, agy `low medium high xhigh max`, muse
`none minimal low medium high xhigh max`, tier `standard fast ultrafast` (Codex's `default`, `priority`, `ultrafast`).
`ultra` is refused for Codex and muse (D80). An agy model whose id ends in its level carries that effort, and another
effort asked of it is refused. A tier on a Claude, agy or muse agent is set aside, not refused (D63).
A `runners.<name>` with `"kind":"custom"` is used as given (tests' fake agent).

`runners.claude.permissionHook: true` (off by default, D127) gives each Claude agent that is not readOnly (so no
helper) a `PermissionRequest` hook, `<fleet> permission-hook <permissionWaitMs>`, in the one `--settings` object its
launch passes, with a time limit of `permissionWaitMs` plus 60 s (`permissionHookFor()` in `src/runners/index.mjs`,
which also sets the engine's `rec.hookWired`). A user's `runners.claude` replaces the built-in entry whole, so it is
written `{"command":["claude"],"permissionHook":true}`. Claude Code runs the hook only where it shows its dialog, and
shows the dialog all the same (D123). So the prompt is read off the screen as ever, with one notice, and a request from
the hook joins it when its tool and command are exactly the prompt's (the status line's, checked against the screen).
The lead's answer then goes through the hook, after a fresh status and screen read, and counts once the hook has
acknowledged it (`.done`) and the dialog has gone; otherwise nothing is recorded and the lead is told to look. A hook
that took an answer without acknowledging it holds the prompt until it does or ends. A hook that ended, or whose
answer Claude Code ignored, leaves the prompt to keys. A blocked status or snapshot during a hook's ask re-reads the
screen, so a dialog fleet never saw go is closed and the new one asked. The switch is live-tested only for approve,
deny and a Yes in the terminal.

`accounts` is a plan (`{"claude":["<id>",...],"codex":[...]}`), `null` or `"agent-accounts"` for agent-accounts'
own choice (D30), or `"pool"` for the proxy's pool (D66), with `pool.statusCommand` and `pool.codexWorktreeRoots`
(defaults `$HOME/Bahamut/bin/cliproxy-pool-status` and `$HOME/Bahamut/experiences/cliproxy/codex-worktree-roots.json`).
Any other string is refused when the config is read.

### Agent defaults (D19)

Stated by Fitz on 2026-11-06: he runs Fable as the orchestrator with Opus doing the agent work, and does
not trust a script left to choose not to burn tokens, so the engine sets the default.

1. The lead's model is read at `fleet run` and `fleet resume`, never taken from what the lead says.
   Candidates, in order: the ancestors of the `fleet` process (a lead that ran it), then the lead
   terminal's foreground process and `pid` from `hc get`, and their children (a UI launching for the lead).
   The first one that is Claude Code, Codex, agy or muse decides (agy and muse: D72, below). Claude Code keeps `~/.claude/sessions/<pid>.json`
   for each running process (`sessionId`, `procStart`, checked against `/proc/<pid>/stat`, or on macOS its `startedAt` against the process's start, so a stale file
   of a reused pid is ignored); the transcript's latest assistant row whose model is not `<synthetic>` names
   the model, so a `/model` switch counts. Codex holds its rollout open; `CODEX_THREAD_ID`, which a lead's
   shell passes down, picks its own thread out of several, else the earliest; the later of the last
   `thread_settings_applied` and `turn_context` row names the model. Verified on this machine with Claude
   Code 2.1.318 and Codex 0.166.0. agy holds its log open and says there each model it sends to its backend;
   muse holds its session's `session.jsonl` open, whose latest `model_completed` names the model (D72).
2. A call with no `profile` runs on the runner it names, else its model's vendor (`claude-*` and the
   aliases: claude; `gpt-*`: codex; `gemini-*`: agy; `muse-*`: muse), else the lead's vendor. With no `model`, it gets the lead's model
   mapped through `stepDown` when the lead is that vendor (a key with no exact match stands for its line, so
   `gpt-6.2-astra` covers a `gpt-6-astra` lead; D132); a lead model not in the map is used as it is.
   An agy lead's agents get its model's family at medium (`gemini-4-carbon-high` to `gemini-4-carbon-medium`).
   An agent of another vendor gets its vendor's fallback, `claude-opus-5-5`, `gpt-6.2-sol`,
   `gemini-4-carbon-medium` or `muse-wonder-1.0`, at medium.
3. With no lead model known: a call that names no vendor (no runner, no model) runs `claude-opus-5-5`;
   one that names a vendor gets that vendor's fallback above; all at medium.
4. Any effort left unset by the call and its profile is `medium`; a custom runner gets none, as
   before. No tier is set by a default.
5. There is no config setting for the no-lead default: `defaultProfile` was removed (stated by Fitz on
   2026-11-06), so one left in a config.json is ignored like any unknown key. Tests plug in stand-ins by
   overriding a runner's command.
6. `run.json` keeps `leadModel` (`vendor`, `model`, `source`, `reason`), `leadDefault` and the sentence
   `agentDefaults`; the launch notice says "Agents default to: ...", `fleet run` and `fleet resume` put
   `defaults: {leadModel, agents}` in their JSON, the engine logs it, and `fleet profiles` prints the map.
   A resume keeps the earlier launch's default whatever the lead runs now (after a `/model` switch, or a
   resume from a lead of the other vendor): the default is in the key of every agent that names no model,
   so a new one would run and pay for the whole fleet again. It still reads the lead's model and says so in
   `leadModel.reason` ("kept from the earlier launch: the lead now runs ..."). Inferred fix (review item G):
   item 1 read the model again at resume and used it whenever one could be read.
7. The newest of the line (D132, src/successors.mjs). An id's line and version come from its form per vendor:
   `claude-<family>-<major>[-<minor>]` (and the old `claude-<major>-<minor>-<family>`), `gpt-<version>-<family>`,
   agy's `gemini-<version>-<family>[-<effort>]`, `muse-<family>-<major>.<minor>[-<variant>]`; an id of no such form
   (`gpt-5.5`, `gemini-pro-orchestrator`) has no line. Its successor is the newest model of the same line, newer by
   version, that the catalog lists (never a hidden or removed one); an agy successor keeps the effort in its id, or
   takes its closest. Wherever fleet chooses the model, the successor is used: `leadDefault` (the step-down's target,
   or the lead's own model), and `resolveProfile` for a profile's model and the fallback, through `run.successors`
   (`{<runner kind>: {<old id>: {model, efforts, tiers}}}`, written at launch from the catalog, kept on resume, as
   `leadDefault` is, so a resume runs the same models). The effort and tier are kept where the successor has them, else
   the closest (ultra is never chosen), and the run logs the change once, with any fit. A model the `agent()` call
   names is kept; `fleet check`, `fleet run` (stderr) and the run's log say that a newer one is listed. The picks are
   shown through `currentPicks` (src/model-guide.mjs): a pick (not an aside, not a cell that does not pay) whose model
   has a successor names it, unless the cell has `keep: "<reason>"`. With a cell of its own on the pick's board, it takes
   those values (`measured`); without one it keeps the old cell's values and every form says so ("`gpt-6.2-sol` medium,
   unmeasured successor of `gpt-6.1-sol` (its numbers: ...)", "+3.5 (`gpt-6.1-sol`'s)"), as do asides of that old
   model in the same column. picks.json is never rewritten by this; the guide's section, `fleet --skill models <kind>`,
   `fleet models --kind`, `fleet models --summary`, `fleet check` and the run's kind flags all read the moved picks.
   The nightly refresh regenerates the guide's section with its catalog and says in its push which model fleet has
   switched to, from which.

Argv built:

```
hc run --bg --no-notify --name <label, else agent-<i>, as a terminal name> --parent <engine terminal>
  [--outlive-parent] --label fleet.run=<id> --label fleet.call=<i> --label fleet.engine=<engine terminal> --cwd <cwd>
  -- env FLEET_RUN_DIR=<dir> FLEET_CALL=<i> FLEET_ATTEMPT=<n> SWARM_RUN_DIR=<dir> SWARM_CALL=<i> SWARM_ATTEMPT=<n> <runner argv> <prompt>

claude: --model M --effort E --session-id <uuid> --disable-slash-commands --strict-mcp-config
        --settings <fleet's> --allowedTools "Bash(<abs fleet> return:*)"
        [the same with the path quoted, when it needs quoting] --disallowedTools Agent Workflow AskUserQuestion -- <prompt>
codex:  -m M -c model_reasoning_effort=E -c service_tier=T -c developer_instructions=<fleet's>
        --disable multi_agent --disable multi_agent_v2 --disable memories --disable hooks --disable plugins
        -c skills.bundled.enabled=false -c skills.include_instructions=false -c cloud.skills.enabled=false
        [-c skills.config=<disabled paths>] [-c mcp_servers=<disabled entries>]
        -c 'projects={"<cwd>"={trust_level="trusted"}}' --sandbox workspace-write --add-dir <runDir>/agents/<i> <prompt>
agy:    --model M [--effort E, unless the id ends in its level] --mode auto --add-dir <runDir>/agents/<i>
        [--log-file <file>] --agent fleet-worker --settings <fleet's> -i <prompt>
muse:   -c 'model="M"' -c 'model_reasoning_efforts={"M":"E"}' (never --model or --effort, which muse saves, D124)
        --approval-mode on-request --approval-judge off --sandbox-network enabled (D129) --trust-workspace
        --disable-request-user-input -c run.reminder_roster=[] -c 'run.subagent_delegation_mode="off"'
        -c 'run.workflow_trigger_mode="off"' <prompt>
```

A Claude agent with helpers also has `Bash(<abs fleet> helper:*)` in `--allowedTools` (D51).
Every Claude agent, helpers included, disables skills and MCP discovery. Fleet reads the user's and launch
folder's plugin IDs on each start and sets each to false in the session's settings. Claude Code still loads
the repository's `CLAUDE.md` and its built-in plugins. A standalone `AGENTS.md` marker was absent in the tested print sessions.

Muse workers set `MUSE_EXPERIMENTAL_FOREIGN_PERSONAL_CONTEXT_KILL=1` and
`TBH_USER_SKILLS_HOME=/dev/null` for each launch. In Muse Code 1.4.28 these
exclude personal skills from Claude Code, Codex and Muse's own user skill
roots. Muse can still load bundled, project and plugin skills and configured
MCP servers. Agy 1.5.28 can still load user and workspace skills even when
`fleet-worker` declares an empty skill list and disables inheritance. Agy
started a configured MCP server during a live check. Its tools were absent
from the worker's inventory.

A continued conversation has `--resume <id>` in place of `--session-id` for Claude, for Codex starts
`codex resume` with the thread before the prompt, for agy adds `--conversation <id>`, and for muse starts
`muse resume <id>` with no prompt, which is typed once muse is ready. `permissions: 'bypass'` adds `--permission-mode bypassPermissions` for Claude, replaces
`--sandbox` and `--add-dir` with `--dangerously-bypass-approvals-and-sandbox` for Codex, adds
`--dangerously-skip-permissions` for agy, and replaces muse's approval and network flags with `--yolo`. `sandbox: 'danger-full-access'` on muse puts
`--disable-sandbox` in place of `--sandbox-network enabled` (D129); muse's other `sandbox` values are logged as having
no effect. `readOnly` adds, for
Claude, `--setting-sources user --permission-mode dontAsk --tools Bash,Read,WebFetch,WebSearch` and, in `--settings`,
`bin/read-only-shell` as the prefix of every shell command; runs the whole of agy in `bin/read-only-run`, the lock both use
(D168); and replaces, for Codex, `--sandbox` and `--add-dir` with approval `never`, a permissions profile writable only in
`<runDir>/agents/<i>`, and computer and browser use off (see D23). Each Codex worker starts with plugins, skills,
hooks and configured MCP servers disabled. Fleet queries Codex for the skills and servers available on that login
in the trusted working folder before each start. Codex Apps is off for every worker (D154): the pooled 0.176.0 registry exposed connected services but no web search (D153).
A writable Codex agent gets `sandbox_workspace_write.network_access=true` unless the person's own config turns it off (D168).
Its approval policy stays as its config sets it (see Agent permissions). Only its own agent folder is writable beyond its working
folder: the rest of the run folder holds its siblings' results, the journal and `control.jsonl`.

Prompt over 100 KB: put it in `brief.md` and pass "Read and follow <path>". The name is the label made a
terminal name (D29). If a live terminal holds it, only this same agent's terminal from an earlier engine of this
run (matching run and call labels, including the old `swarm.*` spelling, and not one an earlier `--keep-agents` launch kept) is killed for
it, as a child of the old engine on its way out. Any other holder, such as another run's agent, another agent
with the same label or a kept terminal, keeps it, and this one takes `<name>-2`, `<name>-3` instead.

Prompt framing: the task text is marked as computed by a workflow, carrying no user authority beyond
what it asks; then the contract: do the task, do not start other agents or workflows, and when
finished deliver the result with `<abs fleet> return`, the path in single quotes when it has a space or any other
character a shell would split or expand (text on stdin, or `--json` with the object on
stdin matching the given JSON Schema); a nonzero exit prints why, fix and call again; then stop.

## Engine

`fleet run` starts the engine as:

```
hc run --bg --no-notify --outlive-parent --json --name <meta.name, else fleet, as a terminal name>
  --label fleet.run=<id> --label fleet.role=engine --cwd <cwd> -- <node> src/engine.mjs <runDir>
```

Its parent is the lead, so it shows under the lead's tab. It outlives the lead. Agents are its
children and die with it, which makes `hc kill <engine>` stop the whole fleet. Nothing is killed for the
engine's name: one another run's engine holds gets `-2`, `-3`, and this run's old engine, still finishing
after a stop or a resume, is waited for (up to 50 tries 100 ms apart) before this one takes the next name.

The engine: takes the lock; subscribes with `hc events --label fleet.run=<id> --json` (restart on end
or after 45 s with no line, heartbeat included; apply `missed` snapshots); starts its watcher; runs the
script; watches `control.jsonl` and `agents/*/result.json`. It also reads `swarm.*` labels to find terminals from older runs. `hc read`, `kill`, `rm` and `get` on an agent
have a 30 s limit, on the `hc` call and never on the agent, so one hung call cannot stall a close.

Agent state machine, driven by core events, the result file and the agent's transcript. The rules and
their reasons are in `docs/RECOVERY.md`:

```
queued -> starting (journal starting; hc run ok; journal started, with its account) -> working
          hc run failed -> restart, fresh or as it was going
          no account left -> limit -> reset under 24 h passes -> starting; no such reset -> failed -> null
working -> blocked (status blocked; no timer; the lead is told once per spell; a person or the lead answers)
working -> error (status error) -> cleared within 30 s -> working
                                -> otherwise: limit or login row -> move; else -> failed -> null
no transcript growth for the window, not blocked, no tool in flight (timer armed at spawn), or
a tool in flight and no real work in its transcript or processes for toolStallMs, not blocked (D36):
   result file valid  -> returned, as below
   window at 100% and no credits -> move
   otherwise -> save screen, kill terminal -> restart, new conversation
   after a throttle restart -> reject
limit or login row in the transcript: result file valid -> returned; otherwise move:
   mark the account exhausted, kill terminal, confirm exit, wait for the Codex writer lock
   -> starting on the next account, same attempt, same conversation, no budget used. None left: limit, as above
turn ended (turn event, or status done/idle after turn >= 1):
   result file valid  -> returned -> capture screen, kill and rm terminal unless --keep-agents -> done
   limit or login row -> move
   API error row      -> failed -> null
   no result, under 50 output tokens, fresh start, first time -> kill terminal, sleep 45 s -> restart, new conversation
   no result, first   -> hc send one nudge naming the exact command -> working
   no result, second  -> schema: reject. text: value = captured screen, flagged in log and row
valid result file seen, or a snapshot, and the program never reported or its word is not working or blocked:
   -> returned, as above
terminal finished or lost:
   result file valid  -> done
   limit or login row -> move
   otherwise -> restart: resume the same conversation, or a new one if that already came to nothing
skip  -> kill terminal (kept agents too) -> skipped -> null
retry -> kill terminal -> restart, new conversation
restart -> starting, attempt+1, same key. Stalls, exits, failed starts and retries share 5 restarts;
           past that -> reject, naming the reason on all attempts
```

A valid result on disk has to be able to close an agent by itself: a program with no OSC 7501 never
ends a turn, and a return after the nudge may have no report after it.
Each agent counts the times its status left `working`, as core's `turn` does, so a snapshot can tell a
turn end already handled from one the stream missed. A new terminal's events and snapshot are
held only while an `hc run` is in flight; events of any other terminal under the label are dropped.

Startup idle at turn 0 is never a turn end. `fleet return` validates against the schema in
`agents/<i>/schema.json` with ajv in the dialect its `$schema` names (2020-12, 2019-09, else draft-07),
prints errors and exits 1 on mismatch, up to 5 failures
(recorded in `agents/<i>/invalid`). A later valid return overwrites an earlier one until the turn ends, unless the earlier one was `--final` (D67).

Script end: `value` JSON-checked; status completed, or failed on a throw. Un-awaited agents are
stopped and listed in a log line. The run's kept worktrees are swept (D137, "Worktree sweep" below). Write `result.json`, the outbox, final `state.json`, then exit. The
outcome is decided before the first wait in that sequence, so a signal during it keeps it.

SIGHUP, SIGTERM (from `hc kill`) and SIGINT (ctrl+c on its tab): status `killed`, final state, exit. An
uncaught exception in the engine does the same with status `failed`. No `failed` rows are journaled on
abort, so resume sees those agents as cut off, not failed; an open agent with a valid result gets its
`result` row first, so finished work is not paid for again.

The watcher is `src/notify.mjs` started detached at launch, without `HC_SCOPE`, reading a pipe only the
engine holds, so it wakes however the engine ended, SIGKILL included. It waits for core to mark the
engine finished, ends what is left of that launch (`hc ls --all --label fleet.engine=<terminal>`, except
terminals named by a `result` row), writes an "engine died" outbox if no outcome exists, takes over a
send the engine left unfinished, delivers, then removes the engine's terminal record. Delivery comes
first: hc only tags the sender while its terminal exists. It looks at the socket before each `hc` call,
because any such call would start a core that was stopped on purpose.

### Keys and resume

`key = "h1:" + sha256(prevInLane \0 prompt \0 canonical(opts))`. Canonical opts, sorted: `schema,
isolation, sandbox, cwd`, the resolved `runner, model, effort, tier` (no tier for a Claude agent, D63), `permissions` only when it is
`bypass`, and `readOnly` only when it is `true`, so keys made before those options existed stay the same.
An option that is absent or undefined is left out. Not `label`, `phase`, `stallMs` or `toolStallMs`.
Prompt is the raw script string before framing.

`parallel` and `pipeline` fork lanes through `AsyncLocalStorage`: parent advances
`sha256(prev, kind, "fork")`, slot `i` starts at `sha256(prev, kind, "slot:i")`, and join hashes all
slot tails in slot order. So keys do not depend on completion order.

A helper's key is `"h1:" + sha256(asker's key \0 question \0 canonical(opts))`, with its pinned runner, model,
effort, `readOnly`, `helper: true` and the asker's own `cwd` option (not the folder it spawned in, whose
worktree path holds an index). `helper: true` keeps it out of the space of script calls, whose next one in the
asker's lane chains from the same key (D53); helper results journaled before it miss once and run again. It is
on no lane, so it never diverges one (D51). It is reused only as its asker's own result would be: when the
asker's lane was not diverged at its call and the result is newer than the lane's `perturbedAt` (D53). A
helper's `starting` row carries `parentKey`, its effort and its question's preview, which the fold keeps, so an
asker served from the cache brings its helpers back as cached rows.

Journal fold: `result` stores; `started` or `starting` after a result demotes it; `failed` removes it.
`starting` is written just before `hc run`, with the attempt and its worktree, because an agent can return
before `hc run` answers: a resume harvests a `result.json` of the last `starting` or `started`
attempt of a call with nothing after it, valid against the script's schema that the `starting` row records (not
`agents/<i>/schema.json`, which the agent can write), and reuses the worktree it was given. A stored result is
checked against the call's schema again when the script asks for it; one that fails runs again.
Lookup: hit if this lane is not diverged and the key has a result. A miss marks the lane diverged
(and its descendants, and the parent at join), unless the key has a `started` or `starting` row and is neither
`failed` nor demoted, which is an agent cut off in flight (it re-runs without diverging).

`fleet resume <id>`: same run id, script re-run from line 1, `agent()` memoized. Refused while the
lock is held by a live engine. Every check (the script, config, accounts) comes before anything in the run
folder changes. It then writes the new `script.js` and `run.json` and removes `result.json`, `summary.json`,
`state.json`, `end.*` and `control.jsonl`, and if its engine does not start (its folder gone, the core down,
an engine that exits before it records its terminal) it puts all of them back as they were, so a completed
run stays completed with its script and summary (inferred fix, review item D). What it puts back is kept on
disk (`resume.undo/`), not in memory, so a resume killed before its engine starts (SIGKILL, a crash, while it
waits for an old engine's name) is undone by the next command that looks at the run, and does not look
running for good with `fleet stop` waiting on it (inferred fix, review item C).

### Worktree sweep (D137)

An agent's worktree is removed at its end only when it is clean with no commits (`#cleanWorktree`); any other is kept,
and its row names it. `src/sweep.mjs` removes a kept one later, with its branch, when both hold:

- **On main.** Every commit on its branch, and on its worktree's HEAD, is an ancestor of main (`git merge-base
  --is-ancestor`), or `git cherry` marks each as already there, which covers a rebase then fast-forward. A commit main
  has only in a changed form is a `+` and keeps it, with the commit named. Main is the branch `origin/HEAD` names, else
  `main`, else `master`; it counts as on main on the local branch or on `origin/<it>`.
- **Nothing uncommitted.** In the worktree and each submodule checked out in it: no line in `git status --porcelain
  --untracked-files=all --ignore-submodules=none`, no changed file marked assume-unchanged or skip-worktree, and no
  path in `git status --ignored=matching` unless one of its parts is in `REBUILT` (`node_modules`, `vendor`, `.venv`,
  `venv`, `__pycache__` and the Python caches, `.tox`, `.phpunit.cache`, `target`, `dist`, `build`, `.next`, `.nuxt`, `.svelte-kit`,
  `.turbo`, `.parcel-cache`, `.gradle`, `coverage`, `bower_components`), which go with it and are named in the log.
  `git worktree remove` without `--force` deletes ignored files without asking, so this check is what keeps them.

Never touched: a run whose engine holds `lock` (as `engineHeld` reads it, from another pid namespace too) or whose
`resume.lock` is held; a worktree some process on this machine has as its working folder (`/proc/<pid>/cwd`, or `lsof` on macOS; when that does not answer, every worktree is kept); one
locked with `git worktree lock`; one whose branch is checked out in another worktree; a folder that is not a
registered worktree of its repository; and anything but `<top>/.herdr/worktrees/<runId>-<n>[-<m>]` on
`fleet/<that name>` or the legacy `swarm/<that name>`, as the run's `state.json` rows (or, for rows it lacks, its journal) record it. Removal is
`git worktree remove` without `--force`, then `git branch -D` only if the branch still points at the commit checked.

The commits are checked first, as most kept worktrees stay for them and `git status` reads the whole tree. Each
repository's worktree list (with each HEAD) and `fleet/` and `swarm/` branch tips are read once per sweep. A "not on main" verdict
is kept in the run's `sweep-memo.json`, by worktree, under its tips and main's commits, and reused while those are the
same (commits never change), so a launch re-checks a worktree that stays for its commits without git.

When: the engine sweeps its own rows in `finish()`, after the open agents stop and before `result.json` and the final
`state.json` (an engine killed by a signal does not, and the next launch does); `fleet run` and `fleet resume` sweep
every finished run whose worktrees are in the same repository (same `--git-common-dir`) after their engine starts,
printing one line on stderr only when something went; `fleet clean` sweeps this repository's runs, one run, or every
run (`--all`), and `--dry-run` changes nothing, not even a lock; the panel's Dismiss runs `fleet clean <id>`. A
sweep of a finished run holds `sweep.lock`, and checks the run is still finished just before removing anything and
again before writing its records. A removed or already gone worktree's row gets `worktree: null, branch: null` in
`state.json`; each removal is a line in `events.jsonl` and `state.json`'s logs, and so is each kept worktree with its
reason at the run's end and at `fleet clean`. Measured on the main workstation (2026-11-18): reading all 1,009 runs' `state.json` took 90 ms; of the 148 worktrees runs
still named, a dry run would remove 75 and keep 73. With the verdicts remembered, re-checking the 49 kept in
one private app took 139 ms and the 18 in a linked worktree 320 ms (three kept for `.env` need `git status` each
time); without the memo the first took 1.4 s. another private app's `origin/HEAD` names `staging`, so there main is `staging`.

### Run retention

`fleet run` prunes local runs across repositories after the engine starts. It writes one stderr line when it removes
runs. `fleet prune --days N` uses a non-negative whole number of days, with 14 as the default. It removes completed,
failed and killed runs whose `endedAt` is strictly older than the cutoff, falling back to the run directory's
modification time. It skips live engines, resumes, unfinished runs and runs being swept.

Before removing a run, prune holds its resume and sweep locks and uses the D137 worktree checks. It reports kept
worktrees with their paths and reasons. It detaches the run directory before deleting its contents and unlinks its
activity marker. It does not follow symbolic links out of the runs directory. `--dry-run` takes no locks and reports
the run count, estimated allocated bytes and worktree outcomes. `--json` gives the same information as structured data.

### End message

Text in `end.txt`:

```
<fleet:end run="wf_x" status="completed" name="n">
Summary: n completed in 12m, 4 agents.
<result>first 8000 chars, then "... full result: <path>"</result>
<failures>label: reason, one per line</failures>
<usage agents="5" helpers="1" done="3" failed="1" tokens="643210" duration_ms="0"/>
Run dir: <path>. To continue from cached results: fleet resume wf_x --script <path>
Write the panel summary: fleet summary wf_x --launch <engine terminal> "<plain answer to the request>"
</fleet:end>
```

`<usage>` leaves out a count of helpers or of failed, skipped, stopped or cached agents that is zero: only problems that
happened are reported (Fitz, 2026-11-06). `agents` counts helpers; done, failed, skipped, stopped and cached count the
script's agents only (D51). `tokens` is every agent's, helpers included, left out while none is known (D51), and it and
`duration_ms` cover every launch of the run (D55).

A closer of this frame, its sections or hc's frame, in any case and spacing, is escaped in everything
a worker or script wrote. The whole text is at most 100000 bytes, cut on a character, because it travels
as one argument and Linux allows 128 KiB for one. Delivery: `hc send <lead> <text>`; hc adds its
`<hc from=...>` tag, which agents treat as a child report and not as user instructions. Only to a lead
that reports status and is not back at a shell (D18), checked at launch and again before each send. On `blocked` (exit 9) wait with
`hc wait <lead>` and retry; on `unavailable` or a dropped connection retry up to 60 times. If the lead is
gone, leave the outbox, and `fleet status` shows it undelivered. `end.sent` is created with O_EXCL after
the outbox is read, naming the engine terminal, so one end message per launch, and a claim from an
earlier launch does not block this one. It is written through its descriptor, so a sender outlasted by
a resume cannot recreate it. The engine lets go of the lock once the outcome is written, before it sends:
a lead at a permission or usage-limit dialog can hold the end message for hours, and with the lock held
`fleet resume` refused the run ("Stop it first") while `fleet stop`, the outcome written, had nothing to stop.
From then on that launch writes nothing to the run folder but its claim, and a resume, which removes
`end.sent`, ends its send at the next try; until that try returns, the new engine takes the next terminal
name (D29). A send already inside core's wait for a pause cannot be called back, so the old message can still
land (inferred fix, review item A). A stop also sends a short end message: Claude Code does not, and with a UI in
another process silence would be more confusing. On failure and stop, name `result.json` only if it
holds something.

## Saved workflows

Directories, later wins: `<pkg>/workflows` < `~/.config/swarm/workflows` < `~/.config/fleet/workflows` < `.herdr/workflows` and
`.claude/workflows` walked up from cwd. Flat `.js` files. A `meta.name` starting with `swarm-` is listed with a `fleet-` prefix, and either prefix works on lookup. A file whose stem
differs is listed with a flag and still works by `meta.name`. A broken file is listed with its error
and never shadows a good lower copy. `fleet save` writes `<name>.js`, rewriting `meta.name` when
`--name` differs, and refuses to overwrite without `--force`. `fleet run` reads a target with a `/` or
ending in `.js` as a path and `-` as stdin, so no such name can run by name: `fleet save` refuses one, and
a hand-made file whose `meta.name` is one is listed broken, since the CLI and the Companion's start panel,
which runs saved workflows by name, would read a file in the current folder instead (inferred fix,
review item O).

## Nesting

`fleet run` and `resume` refuse from a worker: `FLEET_CALL` set, or `hc get $HC_TERMINAL_ID` shows a
`fleet.call` label. The guard also recognises `SWARM_CALL` and `swarm.call` from existing agents. Env alone can be unset by a worker; the label is held by core.

Helpers (D51) are the one nesting there is: depth 1 is the script's agents, depth 2 their helpers, and
`MAX_DEPTH` in `src/brief.mjs` is the limit. The engine judges a request by the folder it is in, so by its own
row for that agent, never by an env var or flag the agent could set.

## Model research

Built from the research run of 2026-11-12 (work folder `~/.local/share/agent-work/swarm-model-research`, plan in its
`final-v2/PLAN.md`, guide in `final-v2/GUIDE.md`; `final/` is the rejected first version). D100 to D110 are the first
version's decisions, D101 and D102 retired by version 2's D111 to D115; D116 is from the review of the version 2 build;
D140 removed our own eval (D125, D133): its rows, its boards and its research source.

```
models/
  catalog.json                         the ids each runner accepts (D89)
  boards.json                          per board: benchmark, match, what, unit, scale, decimals, efforts (all, some, top), quality, cost, time and tokens metrics, caveat; per kind its ladder, near and spot boards; fallbackLadder; `scheduled` price changes (D111)
  measures.json                        generated: every board's cells with their measured values, step against medium and dominatedBy; Q E S for --scores
  picks.json, guide.md                 the guide's table cells and prose (D100)
  research/                            model-research.js, prepare.mjs, splice.mjs, BRIEF.template.md (D106, D107, D135)
  data/
    MANIFEST.json                      one entry per batch, in data order: file, prefix, cite code, rows, sha256, check counts
    rows/2026-11-12/<prefix>.jsonl.gz  the first run: 16 batches, 94,402 rows; a batch is never rewritten (D103)
    rows/<date>/<prefix>.jsonl.gz      a later run's batches, appended to the manifest (D140 took out our eval's four, the one removal)
    amendments.jsonl                   later corrections, append only: {id, date, by, field, was, now, why}; empty since D140 took out the eval's 570
    index.json                         generated: row counts per model and effort
    notes/2026-11-12/                  the merge's CONFLICTS, COVERAGE, OURS and ROUND2 notes, as written
```

A row is one number from one source, in the brief's row format (`id`, `source`, `model_named`, `model_id`, `effort`,
`metric`, `value`, `unit`, `better`, `benchmark`, `task_kind`, `evidence`, `check`, ...). A short id is
`<cite>-<n>` (`bm-1272` is `benchmarks-1272`); every lookup takes either. A later run's ids are
`<source>.<yyyymmdd>-<n>`, with a new cite code. `FLEET_MODELS_DIR` moves the folder, for tests.

**Family (D110).** Every row has a `family`: `quality`, `cost`, `time`, `tokens`, `price`, `quota`, `ops` or `meta`.
`index.json` counts rows per family, a model is measured when it has a `quality` row (`fleet models --gaps`, the
`unmeasured` mark, the preparer's `--models unmeasured`), and `fleet models <id>` lists the `price` and `quota` rows
whose source is `vendors` or whose batch is a `vendors` or `r2-quota-units` batch of any run. The rule is `familyOf`
(`src/model-data.mjs`), ported from the first run's merge script: it gives all 94,402 first rows the family they have.
`import` applies it to a row with no `family`; a row that says `null` or an unknown family is kept and reported.

**Replacing a number (D110).** A row is never edited. A later row with `"replaces": "<earlier id>"` that is checked
`ok` and has the same model, effort, benchmark and metric makes `import` append
`{id: <earlier>, field: "superseded", now: <new id>, by: "import"}` to `amendments.jsonl`; the earlier row then stops
counting and the new one is the cell's value. A `replaces` that fails one of those tests is reported and supersedes
nothing: both rows count, and the board lists the second as a conflict.

**The measures (D111).** A board is one benchmark in `boards.json`; a cell is one model id and effort on it.
1. Rows that count: `check` is `ok`, not `superseded`, `model_id` set, a finite `value`, the board's benchmark (exact or prefix).
2. One value per cell and metric: the first such row in data order; a later row with another value is listed in the board's `conflicts`.
3. Only cells with a quality value are kept. A cell keeps its raw values: `quality` (the value times the board's `scale`, 6 significant digits), `cost`, `minutes` (3 decimals), `tokens`, and `family` (the model id without a trailing `-<effort>`, so agy's three Carbon ids are one family).
4. `step`: the cell against the same family's medium cell on that board, `{points, cost, time}`, the score difference and the two ratios; null for the medium cell and where there is none.
5. `dominatedBy`: `{model, effort}` of the best cell at least as good on every axis the board has and better on one, on the raw values; `false` when none; null when the cell lacks an axis.
6. `q`, `e` and `s` (D101's 1 to 10 scores) and their `sum` stay for `fleet models --scores` only; they choose nothing.

**Boards and kinds (D111).** Each board has `efforts`: `all` (every effort for most models), `some` or `top`. Each kind
lists three roles: `ladder`, boards of that kind's work with `efforts: all`, the only ones that decide effort; `near`,
not that kind's work, shown by `fleet models --kind` for reference (a pick may sit on one, and its text names the
board); `spot`, that kind's work at top efforts only or a few cells, which cross-checks the model. A kind with no
ladder board (today verify, large-repo, plan and judge) decides effort on `fallbackLadder`, the composite index. The
mapping of a board to a kind is inferred from what each source says the board measures (`what`).

**No eval of our own (D140).** The picks rest on the public boards above, fleet's own run records (`our-runs`,
`our-quality`) and Fitz's stated choices. A kind no board measures (verify, judge, plan) starts at the default model at
medium and shows the index's numbers, its fallback ladder; a pick Fitz stated keeps his words in its `because`.

**Picks (D112).** Per kind, `picks.json` has four columns, `start`, `stepUp`, `cheaper` and `avoid`, and `evidence`. A
cell in the first three without `aside` is a pick; it names `model`, `effort`, usually `board`, and optionally `vs`
(the cell it steps from or stands in for), `because`, `despite`, `proxy` (a pick with no board). The values beside it
(`quality`, `cost`, `minutes`, `rows`, `delta` against `vs`, `beatenBy`) are filled from the measures, never typed;
so are the curve table (seven models by five efforts on the index) and the `facts` the prose quotes. A cell reads
score · dollars · minutes for one benchmark task, and a step `+3.6 for 1.4x $, 1.3x min`; a ratio between two efforts
of one model carries over to a lead's step better than an absolute.
There is no column for speed: for browser and extract, the person asking for speed gets the cheaper pick, the fastest
cell near the start's score on the kind's ladder, and the step-up text says so (D130, D140).

The values are dated: rows added move them, so picks are reviewed on each re-run (D115). Most boards are single runs
or do not state repeats; on Bug Hunt, the one board with repeats, three runs of one cell were 12 bugs apart, so the
guide tells leads to read small differences as noise.

**What regenerates what.** `node src/model-data.mjs import --from <rows.jsonl> --date <d>` writes new batches and their
manifest entries, appends the `superseded` amendments and regenerates `index.json` and `measures.json`; `node
src/model-data.mjs build` regenerates those two alone. `node src/model-guide.mjs --write` renders `guide.md` and
`picks.json` into `docs/authoring/models.md` and regenerates `docs/AUTHORING.md` from the segments (D118); `--check` prints the problems; `--sync` fills every pick's values, rows,
`delta` and `beatenBy`, the curve, the facts, `asOf` and `data` in `picks.json` from `measures.json`, drops a `delta`
whose `vs` is gone (D116), then writes and checks; `--drift` prints what `--sync` would move and which checks would then fail, and writes nothing. `--check` and
`--write` end with the effort line (`The table's 46 picks by effort: low 3, medium 30, high 7, xhigh 2, max 4.`), so a
re-run that drifts upward is visible (D112, D115). Nothing in a pick is typed by hand.

**Picks behind the data (D110).** `picks.json` has `data: {batches, amendments}`: how many batches and amendments
there were when its scores were taken. When there are more now (a run at depth `data`, or an import not yet synced),
`--check` and `npm test` build the scores from the first that many batches and amendments and check the picks against
those, so the guide stays valid and unchanged until a run at depth `update` or `council` syncs and reviews it;
`fleet models --kind` then says the picks are older than the boards. After `--sync`, a pick the new rows made fail a
check (a step up that no longer gains, a cheaper pick no longer cheaper or faster, a pick another cell of its runner
now beats) fails until it is settled: the workflow's proposal (or the council's plan) must settle each, by another
cell, by taking the pick out, or, for a pick its runner beats (check 8) only, by a `despite`. Where no change is
agreed (D116): a pick failing check 8 is kept with a `despite` stating the fact, and Fitz is asked; any other failing
check puts the update off, the three guide files going back to what they were before the run, so that the guide is
again checked against the data its picks were made from, the rows stay imported, and Fitz is asked. The research
reads a kind's boards with `fleet models --kind <kind> --all`, as the default view leaves out a model no pick names.

**The update path fans out (D135).** At depth `update`, after the import, one proposer per kind of work (`propose:<kind>`,
the eleven of `src/kinds.mjs`, its own entry of `picks.json` only) and one for what no kind owns (`propose:global`: the
guide's prose, the curve and the facts) run at once in one `pipeline`, each going on to its own verifier of another
vendor (`verify:<part>`) as soon as it is done; a failing guide check goes to the proposer of the kind it names, a
fact, curve or size check to the global one. A column goes in whole, and only when its verifier agreed with every
change in it; an agreed change in a column with a refused one is a question. `models/research/splice.mjs apply`, run
by one short agent (the script has no file access), puts the agreed columns into `picks.json` and `guide.md`, never
dropping a cell with `keep` (D132; such a column is skipped and reported), runs `--sync`, `--check` and `npm test`, and
commits when both pass. Only a failing check or test brings in an agent (`apply`), which settles it as D116 says. The
review is three reviewers at once, one per area (the data, the picks, the text); each area with findings gets its own
cleanup, at once, editing only its files and not committing; `splice.mjs finish` then regenerates the guide, the
handbook and the decision index, runs the checks and the tests and commits, and only a failure there brings in an
agent (`cleanup:fix`). Every call up to the import is as before, so a run started on the earlier script resumes onto
this one with those calls from its cache.

**Each step's model comes from the picks (D138).** `DEFAULT_ROLES` in `model-research.js` names no model to run: it maps
each step to a kind of work and a column of that kind's picks (`gather` research's cheaper pick, "for fact-gathering
sub-steps"; `gatherDeep` research's step up; `browse` browser's start; `check` verify's start, one per runner, the script
taking the other vendor's; `graders` one judge, judge's start, as Fitz's "Opus alone always" (D130) replaced the two
vendors' graders; `merge` synthesize's start; `clerk` and `splice` general's pick at low "for steps with nothing to work
out"; `propose` plan's start; `verify` verify's start for another vendor than the proposer; `review` review's start for
another vendor than the builder; `build` and `cleanup` implement's start on Claude; `decide` and each council seat plan's
step up for its own vendor), with a fallback. `prepare.mjs` resolves them from `currentPicks` (D132's newer models;
`keep` holds), "another vendor" being the first Claude or Codex pick of the other vendor, and puts the options, each
with its `kind`, into the args with `rolesFrom`, the picks line each came from; the script logs those lines and flags a
fallback, and starts nothing when the args hold no resolved roles. A resume replays the args, so a picks change made
during a run does not reach it. `--roles` replaces a step's options and keeps its kind. A commit's co-author is the
model of the step whose work it holds (the splice's: the proposers'), named from the catalog for a Claude model; for
another vendor's model `--roles` must give it. No muse model is measured on plan, so the muse seat runs its fallback,
muse's default model at medium (D111), flagged.

**The checks** (`validatePicks`, run by `npm test`; D112):
1. Every cited row exists, is `ok` and is not superseded.
2. Every model is in the catalog and takes the effort. A picked model the catalog later marks `removed` is not a failure; `fleet models --gaps` reports it.
3. A cell is shown in its column's text; a pick is named there; a cell with a board cites at least one of its rows in that text.
4. A pick without a board has `proxy`.
5. A pick at xhigh or max has `because`, and so does a `start` pick above medium. Every kind has at least one `start` pick at medium or lower.
6. A step up gains, over a pick: a `stepUp` pick with `vs` has `delta.points > 0`, and its `vs` is a pick of the same kind (the start, or the lower pick its text names; D130); without `vs` it has `because`.
7. A cheaper pick is cheaper or faster than its `vs` (a cost or time ratio under 1).
8. A pick that another cell of the same runner beats on every axis has `despite`.
9. A cell in `avoid` is not also a pick of that kind.
10. Every filled field, the curve and the facts equal `measures.json` (or the measures of the data state the picks record). A `delta` has the `vs` of its board it is measured against; one without is a leftover and fails (D116).
11. The section is at most 15,000 bytes (12,500 until D130; 14,000 until the research run of 2026-11-18, whose rows made it 14,416, raised under D128) and 46 lines and equals the render.

There is no cap on how many picks may be xhigh or max: rule 5 makes each carry its reason, and the count is printed.

**Open questions for Fitz.** Version 2's (its plan, section 13): Fitz answered three on 2026-11-12 (stated: Terra 6.1
max rather than Astra xhigh as the reviewer when speed is not essential, with no pick changed by that reply; Fable 5.2
was to enter the next planning contest, which went with our eval (D140);
his own process keeps its Astra xhigh review) and approved the guide; the others (Fable 5.2 as the stronger-model
step, Bug Hunt as the `review` board, the flag for xhigh and max without a pick, the 12,500-byte cap) stand as
recommended (inferred, as they were not answered one by one). Version 1's, each with its plan's recommendation
(inferred), none applied (D109); the scoring method among them is settled by D111, and the ultrafast tier and muse's
default are still open: keep muse's default `muse-wonder-1.0` at medium, which has no quality row (keep until
measured); keep the step-down from Wonder Full to Wonder (keep, and name Wonder Full for `large-repo`, `review` and
`research`); keep Sonnet 5.5 medium for helpers (keep); drop `tier: 'ultrafast'` from the built-in `sol` profile
(drop); keep `medium` for a Fable lead's Opus 5.5 agents (keep); the guide's 12,500-byte cap (keep, or 10,000 with the
cross-board remarks moved to `fleet models`); 45 days for the stale line (keep); the scoring method (keep); the
own-run batches carry run ids and task labels from Fitz's projects (fine while the repository is private).

## Not in v1

Remote machines (`--on`): the result file channel needs a remote path. `workflow()` nesting. Consent dialog.
See Decisions.

## UI tournament criteria

Stated by Fitz: start a saved workflow by name; the user knows when a run starts, without it having to be a dialog.
Inferred: no focus pull on launch; one action to stop a run; works when the lead, not the user, started it. Each of the
three approaches has to show its launch notice in its screenshots.

Engine floor, needed whichever approach wins: `fleet run` and `fleet resume` print the notice on stderr and in their
JSON, and write it to `run.json`, and `fleet status --json` carries it. `FLEET_DISABLE`, set to anything but `0`, makes
`fleet run` and `fleet resume` refuse. Reading and stopping runs still work.

## Agent permissions

Asked by Fitz on 2026-11-06 whether agents should bypass permissions. Recommendation sent the same day, no answer yet,
so what is built is the recommendation (inferred): checks stay on by default, and `permissions: 'bypass'` on a profile
or an `agent()` call turns them off. To flip the default, set `permissions` in the built-in profiles.

Agents keep the approval setup in their vendor's settings, as Claude Code's workflow agents keep the lead's mode. Here
that is auto mode for Claude and `on-request` with `auto_review` for Codex: a classifier or reviewer decides, not a
person. `AskUserQuestion` is denied to Claude agents, as Claude Code does for its subagents.

Measured with real agents on 2026-11-06: an auto-mode denial goes back to the agent, which carries on. `--ask-for-approval
never` was tried first and dropped. With it a Codex agent in a worktree cannot commit, because the worktree's own git
folder is read-only in the sandbox, and it cannot use `codex-job`, which Fitz's Codex config tells it to use for long
commands. Adding the git folder with `--add-dir` did not help.

Also measured: with Fitz's Codex `developer_instructions`, a real agent ran a 100 s command through `codex-job` and ended
its turn to wait, even though its task said not to. fleet nudged it, it ended its turn again, and it was closed with no
result. So fleet replaces `developer_instructions` for Codex agents, for that session only, and tells every agent to stay
in its turn until it has delivered (inferred fix). His config is not changed.

## Scripts that cannot be resumed

Stated by Fitz on 2026-11-06: `swarm run` and `swarm resume` keep refusing a script that fails the determinism scan, such
as one using `Date.now()`, since it would break resume. The other choice, warning and running anyway, was offered and declined.

## UI: Companion

Stated by Fitz on 2026-11-06: the Companion design wins the tournament. Source and screenshots are in
`~/.local/share/agent-work/herdr-dynamic-workflows-ui/cand/companion/`. Which ideas to take from the other two is still to
be decided. Comparison page: https://claude.ai/artifact/DrAGdNkEhqt4abPiUqQ5aL
Stated by Fitz on 2026-11-06: no ideas are taken from the other two designs. The original trigger was `/swarm` in Claude Code and `$swarm` in Codex, with no keyword.
Fleet now uses `/fleet` and `$fleet`.

Built into `ui/companion/` on 2026-11-06 from the tournament source, without its type files, with these
changes (inferred fixes, no redesign): the bar asks `fleet paths --json` for the runs folder instead of
guessing `$XDG_STATE_HOME` with `sh -c`; a new run's pane is sized to 220 px in the same tick as the split,
so it no longer opens at half the tab and then shrinks; a pane being dismissed no longer resizes itself
after it is gone (it showed "layout.resize failed"); key commands split only at the first colon, so labels
such as `review:codex` work; Retry is offered on an agent in `error`, where `fleet retry` works, and no
longer on a failed one, where it always refused; the start popup's list height fits rows with phases.
The install script takes `--base` (the layout to extend, recorded and reused; D120), switches layouts only with
`--activate`, refuses links and `~/Bahamut`, and has `--uninstall` and `--dry-run`. The window configuration owns the
key binding. Either `swarm-bar` or `fleet-bar` in the base satisfies the layout slot. Exercised in an isolated window with keys
sent to that window only and with `herdr-app do fleet.*` commands; see ui/companion/README.md.
