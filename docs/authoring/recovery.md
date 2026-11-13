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
| No status, and its screen sits unchanged on a dialog swarm does not know (an option list with one selected, numbered or with a hint to confirm), looked at every 15 s until the agent says it is working, then every quarter `stallMs` | Blocked as above, with `blockedKind: "prompt"` and the dialog's question; you are told, it is not restarted. Answer it with `hc keys <terminal> ...`; it carries on when its screen or status moves (D95). Claude Code's "Allow external CLAUDE.md file imports?" is answered No instead, logged as flagged |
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

