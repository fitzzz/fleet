---
read_when: Read when investigating an agent stall, retry or recovery behavior.
paths:
  - "src/agents.mjs"
  - "src/permissions.mjs"
checks:
  - test/e2e-recovery.test.mjs
  - test/e2e-stall.test.mjs
---

# Agent recovery

Replaces decision D8 (`docs/decisions/D8.md`). Stated by Fitz on 2026-11-06: recovery mirrors Claude Code's dynamic
workflows, and his general rule G17 on wall-clock limits does not decide product behaviour here.

Source: Claude Code 2.1.318, `MECHANISM.md` section 4.5 and `agent-runner.verified.md` section 11, in
`~/.local/share/agent-work/herdr-dynamic-workflows-rea/reports/`. Code references such as `kd2:2850` point at
`pretty/kd2wbncj.js` in the same folder.

## What Claude Code does (verified by reading the code)

| Failure | Handling | Script sees | Code |
|---|---|---|---|
| Transient API error | Retried inside the CLI's query layer | nothing | `chunk-5xgkngpb` |
| Stall: no progress for 600 s, timer off while any tool runs | Fresh agent, same prompt, no conversation carried over. 5 restarts, 6 attempts | rejects after the last | `kd2:1315,2308-2322,2552,2850-2911` |
| Stream watchdog gave up ("reply lost") | Same as a stall | same | `kd2:2504-2511` |
| Stall after a valid structured result | The held result is returned | value | `kd2:2428-2583` |
| Throttled: no stop reason, under 50 output tokens, longer than `min(window*0.5, 90 s)` | Sleep 45 s, one restart. A stall after that gets no restarts | value, or rejects | `kd2:2814-2849` |
| Terminal API error | Logged `[label] failed: ...` | `null` | `kd2:2914-2921` |
| Usage limit | New starts and re-runs wait, running agents continue. Needs a known reset under 24 h; 2 waits per kind; otherwise declined | waits, or `null` | `kd2:1006-1142,1900` |
| User retry | Same loop, shares the budget of 5 | as above | `kd2:2560,2850` |
| User skip | Attempt aborted | `null` | `kd2:2890-2892` |
| Blocked permission | Tool is in flight, so the timer is off. Dialog appears in the lead's UI | waits | `kd2:2538`, section 10 |
| Lead process dies | Run dies. Orphan notice on session `--resume`; the lead relaunches with the run id | | `nh1pvp1m`, G3 |

The window comes from `opts.stallMs`, else `CLAUDE_ASYNC_AGENT_STALL_TIMEOUT_MS`, else 600000 ms. 0 disables it. Worktrees
are reused as left across attempts. The concurrency slot is held across retries.

## Measurements on this machine

From `reports/gaps.py`, `gaps2.py` and their `.out` files. Runs in the workflow snapshots: 134, with 769 agent rows.

- **Restarts in real use:** every row is attempt 1 and no log has `[stall]`. Each attempt runs inside one process
  there, so this does not predict the failure rate of terminal agents.
- **Claude workflow agents, between tools (796 transcripts):** 62,665 gaps, p99 55 s, max 1130 s, 1 over 600 s.
- **Claude workflow agents, during a tool:** 40,049 gaps, max 603 s, 55 over 600 s. The cluster at 600 s looks like the
  Bash tool's own 10-minute limit (inferred, not checked).
- **Codex rollouts, inside a turn (800 recent sessions):** 617,352 gaps, p99 16 s, max 445 s. Long-command rows were not
  all separated from model time, so this is an upper bound on silence. It is not specific to Sol xhigh.

## Where a terminal differs

Claude Code resets its timer on stream events. A terminal agent's transcript gets a row only when a message is finished.
Measured with real agents on 2026-11-06: two Opus agents writing long essays with no tools went over 10 minutes inside one
reply and were restarted as stalled, twice each, while working normally.

So when the transcript has been quiet for a quarter of the window, fleet also compares the agent's screen every quarter
window, and a change counts as progress (inferred mapping). A reply being written changes the screen; a frozen process
does not. A request that hangs while the vendor's spinner keeps drawing is left to the vendor CLI's own request and
stream timeouts, which is where Claude Code handles it too.

## fleet behaviour

### Mirrored (stated by Fitz; the terminal mapping of each row is inferred)

| Case | Detected by | Action | `agent()` |
|---|---|---|---|
| Stall | No transcript growth and no screen change for the window, no tool in flight | Save screen, kill terminal, new terminal, same prompt, attempt+1, same key | rejects after 6 attempts |
| Valid `fleet return` before a stall | `result.json` | Finish normally | value |
| Throttled turn | Turn ended, no return, under 50 output tokens | Sleep 45 s, one restart, no stall restarts after | value, or rejects |
| Terminal API error | Status `error`, or an API error row in the transcript at turn end | Log `[label] failed: ...` | `null` |
| Usage limit, or login rejected | See Account failover below | Move to the next account. Only when none is left: wait for a reset under 24 h, as Claude Code does, otherwise decline | value, waits, or `null` |
| `fleet retry` | Control file | Shares the budget of 5 | as above |
| `fleet skip` | Control file | Kill terminal | `null` |
| Blocked on a permission prompt | Status `blocked`, kind `permission`, and a screen fleet recognises as Claude Code's or Codex's own prompt | Timer off. Tell the lead the command and the reason, and the two commands that answer it: `fleet approve` (Yes, once) and `fleet deny` (No, and the lead's words go to the agent). With no answer, Claude Code refuses its own prompt at about 2 minutes; fleet refuses any other at `recovery.permissionWaitMs` (5 minutes) and never approves. The agent carries on without the command, and the lead gets a plain notice. See "Permission prompts" | waits, then value |
| Blocked, anything else | Status `blocked` | Timer off. Tell the lead which agent and how to answer | waits |

Options: `agent(prompt, {stallMs})`, `FLEET_STALL_MS`, default 600000, 0 disables. Not part of the key. Each attempt's
screen and transcript path are kept in `agents/<i>/attempt-<n>/`. A tool in flight has a window of its own: see "A tool that hangs".

### Permission prompts (D56)

Stated by Fitz on 2026-11-09: agents should be able to finish their work, and the lead (the agent that invoked
fleet) should be able to intervene when it sees the command is not a problem. A prompt nobody answers waits 5
minutes, in case the lead does not intervene. Inferred (the lead's reading of what he meant): at the end of that
wait fleet refuses, never approves, tells the agent to do the job without that command and carry on, logs it, and
the lead gets a plain notice. In Claude Code the lead's window is shorter: its own refusal at about 2 minutes cannot
be moved (D56 has why), so fleet's wait decides only where Claude Code's does not, such as Codex's prompts.

| Vendor | Prompt (measured) | `fleet approve` presses | `fleet deny` presses | Then |
|---|---|---|---|---|
| Claude Code 2.1.321 | "Do you want to proceed? 1. Yes 2. No", its reason above, "Esc to cancel · Tab to amend" | `1` | the arrows to No, Tab, then pastes the reason into "No, and tell Claude what to do differently" and presses Enter | the agent carries on in the same turn |
| Codex 0.167.0 (approvals to a person) | "Would you like to run the following command?", "Reason: ...", "$ <command>", "1. Yes, proceed (y) ... 3. No, and tell Codex what to do differently (esc)" | `y` | `3`, which ends the turn, then the reason as the next message | the agent carries on in a new turn, with no nudge |

`2` or Esc at Claude Code's prompt ends the turn ("Interrupted · What should Claude do instead?"), so fleet never
uses them. Before any key fleet reads the screen again and answers only the same prompt it told the lead about; after
the keys it checks that the agent is no longer blocked. Each step's failure is reported to the lead's command with
nothing more pressed. A prompt that ends without fleet (Claude Code's own refusal, a person at the terminal) ends
it on the row as well, so a later `fleet approve` or `fleet deny` fails saying what happened.

### Added, because fleet agents are separate processes (inferred)

Claude Code's agents cannot die on their own, so these have no original.

| Case | Action |
|---|---|
| Terminal finished or lost with no return | Resume the same conversation in a new terminal, sharing the budget of 5. Falls back to a fresh start if the resume fails. Was: `null` at once |
| `hc run` fails to start an agent | Restart, sharing the budget |
| Engine killed | Children die with it. The lead hears from core that its child ended, to be confirmed by test. `fleet resume` replays |
| Agent returned, engine died before journaling | Resume takes the valid `result.json` instead of paying again. Was: deleted at attempt start |
| Core restarts | Resubscribe, apply `missed`, treat the rest as lost |

### Rules for the edges (inferred, from review on 2026-11-06)

- **Timer:** it runs on a monotonic clock, so a suspend does not count. A gap between polls of 5 intervals or more means
  the engine or machine was frozen, and the window starts again. A status of `idle` or `done` after `blocked` or `error`,
  with no turn begun, ends the wait and the timer runs again.
- **Teardown:** a valid return that lands while a terminal is being closed is taken, and no new attempt starts. This goes
  for a stall, an exit, a throttle and a move, not for `fleet retry`. A skip or retry that arrives then is held and honoured
  before anything new starts. The lock wait and the exit check end early for a stop or a held skip or retry, since none of
  them resumes that conversation.
- **Throttle:** only on the first attempt, as `kd2:2814-2849` evaluates it once. A low turn on a later attempt gets the nudge.
- **Tools:** only a `tool_result` or a turn end closes a tool. A plain user row does not: real transcripts have task
  notifications and typed messages with a tool still running. A valid return alongside a tool that never ends finishes
  once the transcript has been silent for the window.
- **Background commands (D59):** a Claude agent's turn end while its own background commands still run is not a turn
  end without a return, since Claude Code starts a new turn when one ends. A background command is a Bash call with
  `run_in_background` or a Monitor; it runs from its call's answer until a task notification with a `<status>` names
  it, its Monitor expires, or a TaskStop stops it (which sends no notification). A Monitor's other events do not end
  it. Until then there is no nudge and no failure: the row stays
  `working`, "waiting on its background command", and the next working status takes it on as usual. Timers treat it as
  the same command in the foreground: the stall timer is off and the tool timer runs, watching the processes under
  the agent. When they have all ended and no turn has begun within `recovery.backgroundGraceMs` (10 s), the turn end
  is handled as any other: the nudge, or the outcome after it. A new attempt or a move starts with none. Codex has no
  such tasks: it never starts a turn when a command ends.
- **Unexpected throw in a closing path:** the agent fails and `agent()` rejects with the error, so its slot is freed. This has
  no original.
- **Trouble in one agent's transcript** (unreadable file, a row that is not an object) is no growth or a skipped row. It does
  not end the run.
- **Attempt numbers** go on across `fleet resume`, by agent index, so each launch keeps its own `attempt-<n>/`.
- **An agent waiting on its helpers (D51, D54):** its stall and tool-stall timers pause only while a helper it asked for
  has not ended and its `fleet helper` is still waiting, which the command shows by touching `helper-<id>.wait` in the
  agent's folder every second; a mark older than 30 s (`recovery.helperWaitMs`) does not count. So an agent whose command
  was cut off by its shell's limit, or killed, and which then hangs, is restarted as usual while its helper runs on. Once
  every helper has ended, or the marks are stale, the window starts afresh. A helper with no Claude account left does not
  wait in `limit`: it fails at once with the earliest reset in its reason. `fleet retry` on the agent skips its unsettled
  helpers and forgets every answer that was not delivered; delivered ones are kept. A retry, a skip and a stop read the
  transcript once more before the terminal goes, so tokens written since the last poll count.
- **Attention messages to the lead:** one sender per run. A message is dropped if it no longer holds when the lead can take text, what
  remains goes as one message, and the sender stops when the run ends. `attention.txt` keeps them all, with no lead too. A send already inside
  core's wait for a pause cannot be called back, so one can still land just after the run.

### A tool that hangs: the one case that does not mirror Claude Code

Stated by Fitz on 2026-11-07: this hole is closed, which overrides "recovery mirrors Claude Code" for this one gap. It used to
be mirrored on purpose: the stall timer is off in a tool, so a hung tool made an unattended run wait forever. The rest of this
section is measured or inferred, as marked.

`agent(prompt, {toolStallMs})`, `FLEET_TOOL_STALL_MS`, default 1800000 (30 minutes, stated by Fitz on 2026-11-07; the reasoning below is inferred), 0 switches it off. Not
part of the key. If nothing has happened for that long while a tool is in flight, the agent goes the way of a stall: save the
screen, kill the terminal, new terminal, same prompt, attempt+1, same budget of 5. The log says `[stall] agent "x" stalled (no
progress for <n>ms in a tool)`, and after 6 attempts `agent()` rejects naming it. A valid return is taken instead. A tool
waiting on a `blocked` or `error` status has its window start again when that ends, and so does a frozen engine.

What counts as something happening, and why (measured with real Haiku and Terra agents on 2026-11-07, `agent-work/swarm-three-fixes/probe/`):

- **Not the screen.** The check that keeps long replies alive would keep every hung tool alive too. Both vendors redraw an elapsed
  time over a running tool: every screen sampled over 200 s changed, for a silent `sleep` as much as for a loop that printed. Neither
  shows the output as it comes: Claude shows a count of lines, Codex nothing.
- **A row of real work in the transcript.** A real Claude Bash tool writes no row between its call and its result (201 s measured).
- **Work by the processes under the agent**, from `/proc` (on macOS `ps` and `lsof`), looked at every quarter window and once more before giving up: CPU
  time, children it has waited for included; bytes read or written; a process appearing or ending. That covers a build that prints, a
  silent one that computes, and one that keeps starting others. A tool's output goes to a pipe, so printing shows as a write.
  macOS counts no bytes. There a tool's place in each file it has open stands in for them, and a tool that only waits on a pipe
  or a socket, spends no CPU and starts nothing for the whole window is restarted. Its log line says so (D170, not tested on a Mac yet).
- **An agent's own helpers**, such as MCP servers, count only above 1% of a core between looks. An idle `rea mcp` used 0.06% of a
  core and read and wrote all the time, and would otherwise keep every hung tool alive. A long MCP call that really computes still
  counts. A helper is what started by 0.5 s after the agent's first transcript row: in 11 real agents the MCP servers started between 1.4 s
  before and 0.04 s after that row, and the first tool's row came 1.4 to 3.6 s after it (inferred line, between the two). A tool's own row is
  no use as the line: a real Claude started a command 0.4 s before the time on that command's row. A helper that starts later counts as
  a tool, which at worst leaves a hung tool alive. A first command that starts earlier counts as a helper, so only its CPU would show.
  macOS gives a start in whole seconds, so there a helper is what started in the second of the first row or before it.
- **The agent itself does not count**, nor does Codex's own `codex-code-mode-host`, which works whenever Codex asks about a command.
- If `/proc` or the agent's process cannot be read, or macOS's `ps` or `lsof` does not answer, the agent is left alone. Killing a healthy agent is the worse mistake.

**Codex polls its commands, so it needed more.** Given a command that never ends, a real Terra agent asked about it for the whole 10
minutes the probe ran, with no sign of stopping: `exec` with `tools.write_stdin` and no characters, then `wait` every 30 to 60 s, then a
sentence saying it was still running. Each of those is a model call and new rows, so neither window could ever fire, and it would have gone on
spending. So a call that only waits does not count as a row of real work, and neither does anything Codex writes until its next
real call: `wait`, `sleep`, `write_stdin` with nothing to type, an `exec` whose only tool is that. Those forms were read from 400 real rollouts,
and another form counts as real work, which leaves the hole open rather than killing anything. A real call, a message from outside or the end
of the turn ends the waiting. This reads Codex's internal rollout shape and may need updating with Codex.

**The default.** Since a tool doing anything keeps its window open, the window only ever sees a tool with nothing at all going on under it
(inferred from the signals above). Gaps during a tool topped out at 603 s in real use (see Measurements), which is Bash's own limit. Thirty
minutes is three stall windows, and leaves room for a wait on something remote with no local traffic. A tool that really hangs costs
up to 6 x 30 minutes before `agent()` rejects (inferred trade-off).

**What it does not catch or gets wrong (inferred from how it works).** A tool spinning its CPU forever looks like work. An idle wait longer than the window,
such as `sleep 3600` or an ssh session to a silent remote build, is restarted: raise `toolStallMs` for that agent. Work in a
process that has left the agent's tree cannot be seen: the agent then needs a row of real work inside the window.

## Account failover

Stated by Fitz on 2026-11-06: before a run he names a primary and fallback agent-accounts account per provider, and
agents that hit a limit are closed and resumed on another account by the engine, not by the orchestrator. Everything
below that is not marked verified is inferred.

### Verified with real agents (`agent-work/herdr-dynamic-workflows-realtest/probe_accounts.py`)

Each agent was told a word on account A, killed, resumed on account B, and asked for the word. Both gave it.

```text
agent-accounts run claude --account B -- <flags> --resume <uuid> -- "<prompt>"          5 s
agent-accounts run codex  --account B -- resume --no-daemon <flags> <thread> "<prompt>"  8 s
```

Both were started with env `AGENT_ACCOUNTS_ID=B AGENT_ACCOUNTS_REQUIRED=1` (the same id as `--account`), which refuses
rather than falling back to another login. The process env showed account B's credentials folder (Claude) or home
(Codex). Codex's status line read "weekly 86% left", matching that account's 14% used.

Hazards handled by `~/Bahamut/experiences/agent-accounts/agent_accounts/rotation.py`, which fleet must also handle:
confirm the old process exited; wait for the Codex lock at `<CODEX_SQLITE_HOME>/thread-writer-locks/<thread>.lock` to be
free in `/proc/locks`, or open in no process on macOS; a Codex home new to the session hook may show a "needs review" prompt (not seen in the probe).

### Limit signals, read from real transcripts on this machine

| Vendor | Signal | Evidence |
|---|---|---|
| Claude | Row with `isApiErrorMessage: true`, `error: "rate_limit"`, `apiErrorStatus: 429`; the text carries the reset | About 280 real rows: session, weekly, spend, credit and model limits |
| Claude | Same row with `error: "authentication_failed"` ("Login expired", "Not logged in"). Also move | 81 real rows |
| Codex | `event_msg` `token_count` with `payload.rate_limits.rate_limit_reached_type` set | 17 real rows, all `workspace_owner_credits_depleted`. **An ordinary weekly limit has not been seen** |
| Codex | `rate_limits.primary` or `secondary` `used_percent` of 100 or more | Inferred |
| Both | `agent-accounts list --json`: `spawnable`, `login`, `usage.windows[].used_percent` and `resets_at`. Cached, never contacts a provider, refreshed about every 30 min | Read from `SCHEMA.md` and the live list |

Codex wrote no `error` rows in 3000 rollouts, so a Codex limit that sets none of these would look like a stall or an
empty turn. The real test has to cover that.

### Behaviour

- **Plan:** `fleet run x.js --accounts claude=<id>,<id> --accounts codex=<id>,<id>`. The first id is the primary, the
  rest are fallbacks in order. Default from `accounts` in `config.json`. Stored in `run.json`, so a resume keeps it.
  Ids are full agent-accounts ids such as `claude:me@example.com`.
- **At launch:** read `agent-accounts list --json`. An unknown id, the wrong provider, or a `:main` alias is an error.
  `spawnable: false` or `login: needs_reauth` is skipped with a log line and is an error only if that leaves a provider
  in use with no account. A provider that the script reaches but the plan does not name uses the native login.
- **At each start:** first account in plan order that is not marked exhausted in this run and is below 95% in every
  window that applies (rotation's threshold). A window with a `model_label` applies only to that model. Stale usage
  counts as below. If all are over 95% the first one not exhausted is used anyway, since cached numbers can be old.
- **On a limit or login signal in a running agent:** mark the account exhausted for this run until its reset, kill the
  terminal, confirm exit, wait for the Codex lock, start a new terminal on the next account with the resume argv
  above. Prompt: "Your session moved to another account because of a usage limit. Continue where you left off, and deliver your
  result with the same command." Same attempt number, so `fleet return` still matches, and no use of the budget of 5.
  Log `[label] moved from <a> to <b>: <reason>`. An agent never returns to an account it has left in this attempt.
- **Marks on an account:** a later row never shortens a known reset, and a row with no reset replaces nothing that still
  stands, since agents can hit different limits on one account. A known reset replaces not knowing. A rejected login stays
  marked for the run (inferred). A limit that is one model's marks the account for that model only, and agents on other
  models still start there: Claude names it in the row ("You've reached your Fable limit", seen in 22 real rows) and it
  is that model's when the name is part of the model's id; a row that names no limit is the model's when every window
  in the list that holds the account at its limit for that model has `models` or a `model_label`. Its reset is then
  read from those windows only. A model's row with no reset, like any row with none, leaves a mark on the whole account
  that still stands as the one to wait for. Agents of one model wait for that model's earliest reset (inferred).
- **Codex reset:** the latest reset of a window at 100% in the row. With none at 100%, as in every real
  `workspace_owner_credits_depleted` row (no windows at all), the row gives no reset: a window that did not stop the
  agent says nothing about when it can go on. The list's reset is used if it has one (inferred).
- **A start that ends with a nonzero exit before the agent reports `working` or writes a row:** treated as refused by
  agent-accounts. The account is left for this attempt only, and the start moves on through the plan with none of the
  budget. If nothing is left and it was a resume, a fresh start gets its turn, sharing the budget, since the resume may be what
  failed. The reason, logged as `[label] launch on <account> exited <code>: <reason>`, is whole lines of its screen: from
  the last one naming an error to the end, else the last few, cut at the end to 200 characters, without hc's own
  `[hc] ...` notes. When every account that can start ended its launch early, it fails at once with `could not start on
  any account (<a>, <b>): exited <code>: <reason>` (each account's own reason when they differ), not the `no account
  left` wording, which stays for accounts used up by a limit or a rejected login (D57). The real refusal has not been seen; this comes from the required
  mode in the command form above (inferred).
- **Other running agents on that account** continue until they hit the limit themselves. New starts skip it.
- **No account left:** Claude Code's rule. Wait with state `limit` for the earliest reset under 24 h among accounts that can
  still start, tell the lead once, and retry from the plan's start after the reset. No known reset under 24 h: log
  `[label] failed:` and return `null`.
- **Row fields:** add `account` and `moves` to each agent row in `state.json`, and `accounts` to `run.json`.
- **Resume argv:** every flag the agent started with, except a Claude `--session-id`, which becomes `--resume`.
- **The lead is never moved** (stated by Fitz, 2026-11-06). It is not fleet's child. Its end message waits in the outbox as it does for any lead that
  cannot take text.

- **The list:** every read has a limit of 30 s. At launch a failed read refuses the run. The launch's list goes to the engine
  in `run.json`, and during a run a failed read keeps the last list and logs it. A stop kills a read in progress, and a
  skip, retry or stop does not wait for one (inferred).
- **Writer lock:** free means 10 clean reads of `/proc/locks` in a row, about 1 s, because one read can miss a held lock.
  A line counts when its inode is the file's and its device, printed in hex, is the file's own or that of the mount
  that holds it (from `/proc/self/mountinfo`): on btrfs `/proc/locks` shows the filesystem's device (measured here:
  `00:1d`, the mount's `0:29`) and `stat` a subvolume's (`0:52`). The same inode on another filesystem does not
  count. With the mounts unreadable the inode alone decides, which errs toward held. An unreadable `/proc/locks` is flagged and the move goes on (inferred).
  On macOS free means that two looks with `lsof` in a row show the file open in no other process, and an `lsof` that does not
  list fleet itself is flagged the same way (D170). A lock still held after
  30 s, or an old terminal still alive after its exit deadline, is flagged too, and the move resumes the same
  conversation anyway (stated by Fitz, 2026-11-09). Starting a fresh conversation instead would avoid two writers but lose
  the agent's context, and a clash needs Codex to hang for 30 s during a failover.
- **Hook review:** only a line that starts with the count and the word "hook" counts, and not one quoted in the agent's own
  prompt. A phrase anywhere on the screen would match task text. The real prompt, captured on 2026-11-06 with a folder's
  own hook: "Hooks need review / 1 hook is new or changed." with "1. Review hooks 2. Trust all and continue 3. Continue
  without trusting", "esc skip". Herdr's own hook alone, in an account's home, is approved; anything else is skipped with
  Esc, so it does not run, and logged as flagged. Measured: Esc skipped it, the hook did not run, and Codex's config was
  unchanged (D28).
- **Custom runners** stay on their own login under a plan, with one log line, since `agent-accounts run` starts the vendor's
  program (inferred).

Automatic rotation was disabled by Fitz on 2026-10-28 for the refresh service (`~/Bahamut/AGENTS.md`). fleet moves
only its own agents, and only under a plan given for that run. Bahamut needs no change: fleet only calls the CLI.
`fleet` finds it at `FLEET_AGENT_ACCOUNTS`, else `agent-accounts` on `PATH`.

## On the proxy's pool (D66)

With `"accounts": "pool"` agents run as the bare vendor program, which reaches CLIProxyAPI through its own settings,
and each provider's pool counts as one account (`<provider>:native` inside fleet). Evidence:
`~/.local/share/agent-work/bahamut-cliproxy-migration-plan-20261110/swarm-evidence/` (real sessions through the
proxy, and fixtures through an isolated proxy with two fake API-key upstreams, not live OAuth quota).

Only new runs take the config's source. A run keeps the source it began on for its whole life, resumes included: one begun
on agent-accounts (any run.json with no `accountSource`) resumes on agent-accounts after the switch, and one begun on the
pool stays on it if the config goes back (Fitz, 2026-11-10).

### What a limit looks like through the proxy

| Vendor | Seen | Not seen, so inferred or unknown |
|---|---|---|
| Proxy, HTTP | First 429 forwards the last upstream's body (Claude `rate_limit_error`; Codex `usage_limit_reached` with `resets_at`). While every account cools: Claude `rate_limit_error` "All credentials for model M are cooling down (...) (reset after 2m8s)", Codex `code: model_cooldown`, `reset_seconds`. `Retry-After` 128 and 120, not always the upstream's own | Live OAuth quota through the proxy |
| Claude session `.jsonl` | Each 429 retry is a `system`/`api_error` row: `error.status: 429`, the body in `error.message`, `rateLimits: null`, `retryAttempt` of `maxRetries: 10`; delays 31 s, 20 s, so `Retry-After` is not honoured. These rows are transcript growth, so no stall | The row after the tenth retry. Native limit rows are `isApiErrorMessage`, `error: "rate_limit"`, `apiErrorStatus: 429` (all ~280 real ones); fleet takes that row as the limit, and on the pool also one with `apiErrorStatus: 429` or the proxy's "cooling down" words, whatever its `error`. Its text is unknown, so a reset is read from "reset after", else from the last retry row's |
| Codex rollout | Normal turns: every `rate_limits` field null (no rate-limit headers through the proxy), so neither `rate_limit_reached_type` nor a window at 100% ever fires. Natively, a usage limit ends the turn with `task_complete.error` `{message: "You’ve hit your usage limit. ... try again at Nov 4th, 2026 7:56 PM.", codex_error_info: "usage_limit_exceeded"}` (18 real rows); `codex exec` through the proxy printed the same message for the forwarded `usage_limit_reached` body | No rollout through the proxy was kept (the fixture ran `--ephemeral`). What Codex writes for `model_cooldown`, a 429 that is not `usage_limit_reached`, is unknown: fleet also takes a turn error with `http_status_code` 429 in its `codex_error_info`, "429 Too Many Requests" or the proxy's words in its message, as a limit |

Model, tokens and tool tracking read the real proxy sessions (`claude-normal.jsonl`, `codex-normal.jsonl`) the same
as native ones: model, output and context tokens, tool calls opened and closed. One difference: the proxy session's
`thread_settings_applied` has no `service_tier` (native ones always do), so a Codex agent asking for a tier shows
`T → ?` until Codex reports one. Whether Codex sends a tier to a custom provider at all is not known.

These pool-only readings are switched on only for a run on the pool, so a run on agent-accounts reads transcripts
exactly as before.

### Waiting

On a limit fleet runs the status command (default `~/Bahamut/bin/cliproxy-pool-status --json`, schema 1), once per
limit, with no `--model`: `providers` then counts only what stops a whole account, and `models[<id>]` adds a
model's own cooldowns. With `--model` its `models` is empty. The model is the one the transcript says ran, since the
status keys full ids and an agent may ask for `haiku`.

1. Live and that provider used up: wait until its `earliest_reset`, for every agent of the provider.
2. Live and only this model used up: wait until the model's `earliest_reset`, for agents of that model only.
3. Live and an account usable: wait the margin (30 s), or the transcript's reset, and try again.
4. Not live (`error: pool_status_unavailable`, or reachable with stale quota readings), or used up with no reset,
   or the command failed (nonzero exit, not JSON, another schema, no answer in 30 s): the transcript's reset; else,
   when the status was not live, its `retry_after_seconds`; else nothing is known and the agent gives `null`
   (`usage limit: no account left and no known reset`), logged with why.

Every wait goes through the same rule as accounts: under 24 h, at most two waits of each kind per provider and
model, shared by the agents that wait, state `limit`; the lead is told once per provider per wait, only of a long one (D87). Then the same conversation resumes with
"Your session stopped at a usage limit and waited for it to reset. ..."; same attempt, none of the budget. A login
rejected on the pool (`authentication_failed`) is not waited for, as before.

## Sol ultrafast: settled

Stated by Fitz on 2026-11-06: ultrafast needs a `promax` Codex account, such as `codex:pro-a@example.com`. So a plan for
agents that want it names `promax` accounts. Probed on 2026-11-06 with one small turn per account,
through `agent-accounts run` (`realtest/probe_tier6.py`): `codex:pro-a@example.com` and `codex:pro-b@example.com`
(`promax`) got `ultrafast`. `codex:me@example.com`, `codex:work@example.com` and `codex:work-b@example.com+personal` (`pro`) got
`default`, and each one's `models_cache.json` lists only `fast`. Codex warns at startup that the tier "will be omitted
from requests" and carries on. `admin@example.com` (`promax`) and the other accounts were not probed.

The launcher and flag spelling are not at fault. fleet reads `thread_settings_applied` from the rollout, sets `tierApplied`
on the row, and flags a difference. A move from a `promax` account to a `pro` one drops the tier the same way, and is
flagged the same way. Nothing holds an agent back for it. The flag names the transcript and the tier it reports, not a cause, and says the transcript may
not be the agent's when its model or effort differs from what was asked too (D64): in wf_74b4ff9f1957 the tier was read from
another agent's rollout.

## Tests required

On an isolated core with the fake agent: stall then success on attempt 2; stall on all 6 attempts; `stallMs: 0`; long
tool with no restart; a stuck tool restarted, though its screen changes; a tool's printing, CPU or new processes as progress; an older process
ticking over as no progress; Codex asking about a hung command as no progress; `toolStallMs: 0`; blocked with no restart and the lead told; return just before the window; exit without return;
lost terminal; throttled turn; status `error`; retry sharing the budget; worktree reused across attempts; engine SIGKILL
then resume with no repeat of returned agents. Accounts, through a fake `agent-accounts`: limit moves to the fallback with
the same conversation and no budget used; login rejected moves; two agents on one account, new starts skip it once it is
exhausted; plan exhausted waits for a reset; no reset declines; bad id refused at launch; `spawnable: false` skipped; a
resume keeps the plan; no plan runs on the native login.

## Real-agent results, 2026-11-06

Scripts and outputs are in `~/.local/share/agent-work/herdr-dynamic-workflows-realtest/rec/`.

| Test | Result |
|---|---|
| Claude runs a 100 s command, window 45 s | No restart, attempt 1, value returned |
| Codex runs the same command | No restart, attempt 1, value returned. Codex polls the command and writes a row about every 30 s, so its silence never reached the window, and the timer-off rule was not what kept it alive |
| Claude and Codex frozen with `SIGSTOP`, window 45 s | Each restarted once and returned on attempt 2 |
| Codex moves accounts and resumes | Passed: it kept its word and `--add-dir` worked on resume (Codex 0.180.0 refuses it; a resume now goes without it, D162). The signal was a limit row forged into that agent's own rollout, so a real Codex limit remains unseen. That test has been removed |
| Real Claude usage limit, on `claude:work@example.com` with Fitz's go-ahead | Three Opus agents writing for 20 minutes hit "You've hit your weekly limit · resets Nov 8, 10am". Claude showed its own limit dialog, which reports as blocked. swarm read the transcript row, moved each agent to `claude:me@example.com` with `--resume`, and each carried on and returned the word it was given plus its last round (27, 28, 37). Attempt 1 for all, no budget used. Forging a limit row into a Claude transcript was refused earlier by the auto-mode classifier as transcript tampering, rightly; this real run replaces that test |
| Long replies, before the screen check | Two Opus agents were restarted as stalled twice each while writing replies longer than 10 minutes. After the fix, the same 20-minute run had no restarts |
| Auto mode refuses a Claude agent's command | The refusal goes back to the agent, which reported it and returned, in 33 s, with nobody watching. One case |
| Codex runs `curl \| bash` on a closed port | It ran, with no reviewer involved: sandboxed commands are not reviewed. `auto_review` decides only what asks to leave the sandbox |
| Codex commits from a worktree | Passed once it could ask: `auto_review` allowed the request and the commit landed |
| Sol at xhigh and ultrafast on `codex:pro-a@example.com` | `tierApplied: ultrafast` |

Still open with real agents: a real Codex limit, and the Codex hook review prompt.

## Real-agent results, 2026-11-07: a tool that hangs

Haiku and Terra at low effort on an isolated core, `toolStallMs: 60000`, one run of six agents. Scripts and outputs are in
`~/.local/share/agent-work/swarm-three-fixes/probe/` (`m3.js`, `m6.*`). No hung process was left behind.

| Agent's command, in the foreground | Claude | Codex |
|---|---|---|
| Python sleeping for 100000 s | Restarted at 70 s, attempt 2 returned | Restarted at 72 s, attempt 2 returned |
| One Python process printing a line every 5 s for 160 s | No restart, attempt 1 | No restart, attempt 1 |
| Python spinning silently for 160 s | No restart, attempt 1 | No restart, attempt 1 |

Two earlier versions of this failed against real agents, which is why the rules above read as they do. With a tool's own row as the line between
helpers and tools, a real Claude's printing command counted as a helper, since it started before its row, and was restarted. With
the agent's first row as the line, a `rea mcp` that started 0.04 s after it counted as a tool, and its idle reads held off a restart until 284 s.
