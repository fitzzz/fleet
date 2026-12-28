---
read_when: Read when operating runs, including end messages, recovery, accounts, run state, configuration and notifications.
paths:
  - "src/config.mjs"
  - "src/notify.mjs"
  - "src/ntfy.mjs"
checks:
  - "test/e2e-recovery.test.mjs"
  - "test/e2e-accounts.test.mjs"
---

# Operating runs

Every run has one engine process in its own hc terminal. Agents are its children and die with it, so
`hc kill <engine>` stops the fleet. Fleet was previously called swarm (D146): the `swarm` command remains an
alias, and both commands read `FLEET_*` settings first and fall back to `SWARM_*`.

The `<fleet:end>` message is typed into the terminal that ran `fleet run` and submitted, so it goes only to a
program that reports status, such as Claude Code or Codex. From a plain shell nothing is typed: use
`--wait`, `fleet status` or `fleet watch`.

Agents recover on their own, as in Claude Code's workflows: one that writes nothing to its transcript
for `stallMs` (default 10 minutes, `agent(prompt, {stallMs})` or `FLEET_STALL_MS`, 0 for off) with no
tool in flight is restarted, and so is one whose tool has done nothing for `toolStallMs` (default 30 minutes,
`FLEET_TOOL_STALL_MS`, 0 for off; a tool that prints or computes keeps it open). One whose terminal ends is resumed. All of it
up to 6 attempts. Claude and Codex agents run on a local proxy's pool of accounts (CLIProxyAPI,
`{"accounts": "pool"}` in `config.json`), which picks the account for each request, and one at a usage limit waits
for the pool's reset (D66). For a run that must be held to accounts you name, such as a model eval, start it with
`fleet run --named-accounts`, naming each account with `--accounts` or in a plan in `config.json` (`fleet help run`):
whatever `config.json` says, its agents start on those accounts, not the pool, `run.json` records
`"accountSource": "named"`, and a resume keeps it. Agents run only on the accounts the run names: `agent()`'s own
`accounts` may name only those, and a custom runner for Claude or Codex is refused. An account named that cannot start,
or whose login the vendor rejects, is refused, at launch, at resume and at each start (where only the account it would
start is asked), never replaced by another; an agent never moves outside its list. One whose list is one account waits for each of that account's known resets ahead,
however many, and fails, never moving, when the reset is more than 24 h away or none is known (a reset is known from the
vendor's message, or from a usage reading under 30 minutes old). A Claude or Codex agent whose provider has no account
named fails at its start. A refusal at the start makes `agent()` throw, and one by the launcher or the vendor's login
makes it return null; `parallel()` and `pipeline()` turn both into null. Each row names its account, a tier follows
that account's plan, and a stored result is reused on resume only for an account the agent may run on now. In every
other way a named run behaves as a run without the pool, Codex's git grant in a worktree
included (D119).
[docs/RECOVERY.md](../RECOVERY.md) has the rules.

Run `fleet --help` for every command, `fleet <command> --help` for one command's options, and [docs/AUTHORING.md](../AUTHORING.md) for the script API,
outcomes and patterns. That file is generated: edit its segments in `docs/authoring/<segment>.md`, then run
`node src/skill-pages.mjs --write`. `workflows/review-changes.js` is a complete built-in example:
`fleet run review-changes`.

Run state lives in `$XDG_STATE_HOME/fleet/runs/<runId>/`; `state.json` there is a compact snapshot for
UIs, always under 1 MiB. Configuration is `~/.config/fleet/config.json`.

Push notifications through [ntfy](https://ntfy.sh) carry critical alerts only, and are off until
`config.json` names a topic:

```json
{"ntfy": {"url": "https://ntfy.sh/<your-topic>"}}
```

Today the one alert is the nightly model refresh's, when models were added or removed. A run sends no push:
not at its start, its phases or its end. `FLEET_NTFY=<url>` overrides the key, and `FLEET_NTFY=` turns pushes
off. A push that fails is never retried; the refresh logs it. See [D90](../decisions/D90.md).

[docs/DESIGN.md](../DESIGN.md) describes how fleet works and its file formats. Each decision is its own file
under `docs/decisions/`, listed in [docs/DECISIONS.md](../DECISIONS.md).
