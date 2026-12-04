# swarm

Dynamic workflows for herdr-core: a JavaScript script drives a fleet of real,
live terminal agents through `hc`. Each `agent()` call is a separate process, so a Claude lead can
steer Codex, agy (Google's Antigravity CLI) or muse (Meta's Muse Code) workers and the reverse, and a person can attach to any of them.

Every run has one engine process in its own hc terminal; agents are its children and die with it, so
`hc kill <engine>` stops the fleet.

swarm is being renamed **fleet** (D146). `fleet` and `swarm` are the same program, and `swarm` keeps working for
good: every command below runs under either name, and both read `FLEET_*` or `SWARM_*` settings.

## Install

```sh
git clone git@github.com:fitzzz/swarm.git && cd swarm
./install.sh --dry-run        # prints every path it would create or change, and changes nothing
./install.sh                  # [--base LAYOUT] [--activate] [--key] [--no-app | --app-only]
```

What each machine needs depends on what runs there:

| The machine | Install | Needs |
|---|---|---|
| runs leads (Claude Code or Codex sessions that start workflows) | `./install.sh --no-app` | Node 22 or later with npm, git, `hc` on PATH, `claude` and/or `codex` (and `agy` or `muse` for those agents); `bubblewrap` and `socat` for read-only Claude agents; network once, for `npm ci` |
| has a Herdr window whose spaces are on other machines | `./install.sh --app-only` | Node 22 or later, git, `herdr-app` started once on this home |
| both | `./install.sh` | all of the above |

The window side finds swarm on each machine that has a space in the window: it runs `swarm` there through
Herdr, which looks in that machine's `~/.local/bin` (measured: a machine reached by Herdr gets a PATH with
`/usr/local/bin`, `/usr/bin`, mise's shims and `~/.local/bin`). A machine with no swarm stays quiet. Install the
window side before a layout with the `swarm-bar` slot reaches a machine: until the mod is there, that slot
shows "swarm-bar did not load" in red at the right of the tab bar. The rest of the window keeps working.

Checked from a fresh `git clone` with no `node_modules`: on this machine with an empty home, and on another
machine (Node 26, npm 11, hc 0.1.18, herdr-app 0.1.13) with `--no-app` and then `--app-only --key`. `npm ci`
fetches 6 packages (3.7 MB); the scripts keep their executable bits.

This is swarm's own setup. It creates its links and installs the Companion UI:

| Path | What |
|---|---|
| `~/.local/bin/swarm` | link to `bin/swarm` (`$SWARM_BIN_DIR` moves it) |
| `~/.claude/skills/swarm` | link to `skill/`, so Claude Code has `/swarm` (`$CLAUDE_CONFIG_DIR` moves it) |
| `~/.codex/skills/swarm` | link to `skill/`, so Codex has `$swarm` (`$CODEX_HOME` moves it) |
| `~/.gemini/config/skills/swarm` | link to `skill/`, agy's global skills folder, so an agy lead has the swarm skill. muse needs none: it reads `~/.claude/skills` |
| `~/.claude/skills/swarm-model-research` | link to `skill-model-research/`, so a Claude Code lead (and muse) has `/swarm-model-research` (D106) |
| `~/.codex/skills/swarm-model-research` | link to `skill-model-research/`, so Codex has `$swarm-model-research` |
| `~/.gemini/config/skills/swarm-model-research` | link to `skill-model-research/`, for an agy lead |
| `~/.claude/skills/swarm-model-effectiveness-summary` | link to `skill-model-effectiveness-summary/`, so a Claude Code lead (and muse) has `/swarm-model-effectiveness-summary`, which prints `swarm models --summary` with a verdict per model (D97) |
| `~/.codex/skills/swarm-model-effectiveness-summary` | link to `skill-model-effectiveness-summary/`, so Codex has `$swarm-model-effectiveness-summary` |
| `~/.gemini/config/skills/swarm-model-effectiveness-summary` | link to `skill-model-effectiveness-summary/`, for an agy lead |
| `~/.config/herdr-app/mods/swarm`, `swarm-bar`, `swarm-start` | the Companion mods, copied |
| `~/.config/herdr-app/.swarm-companion.base` | the base layout named once with `--base` (D120), reused by later runs; with no base recorded, an update changes only the mods and prints how to choose one |
| `~/.config/herdr-app/layouts/swarm.json` | only for a base without the `swarm-bar` slot, and first written by `--activate`: the base plus the tab-bar slot. A base with the slot is used as it is. Only `--activate` switches the window's layout |
| `~/.config/herdr-app/.swarm-companion.sha256` | its record of the Companion files it wrote, so it replaces and removes only those |
| `~/.config/herdr-app/keys.json` | only with `--key`: ctrl-shift-s under `global`, so it works in any layout |

`$HERDR_APP_HOME` moves the last five. It checks every path before writing anything, refuses a path
that exists and is not its own, and never writes inside `~/Bahamut`. A Companion folder or layout is its own
only when every file in it is one it wrote and has not changed since (a hand-edited `swarm.json`, or a
same-named mod someone else made, is refused on install and left on `--uninstall`). Codex 0.166 reads user skills from
`$CODEX_HOME/skills` and `~/.agents/skills`, and project skills from `.codex/skills` and `.agents/skills`
between the working folder and the repository root (checked with its app server's `skills/list`).
Claude Code reads `~/.claude/skills` and a project's `.claude/skills`. The Companion's own notes are in
[ui/companion/README.md](ui/companion/README.md).

To restore on another machine: clone this repository and run `./install.sh` again; it is idempotent.
To update the UI after a pull, run it again. To remove everything it made:

```sh
./install.sh --uninstall      # removes only links pointing into this checkout, and the Companion's files
```

Run state in `~/.local/state/swarm` and any `~/.config/swarm/config.json` are left for you to delete.

## Model catalog

`swarm models` lists the model ids each runner accepts (`models/catalog.json`, D89). A nightly job keeps it current:
`bin/swarm-models-refresh`, run at 00:00 by the systemd user timer `swarm-models-refresh.timer`, which `./install.sh`
writes into `~/.config/systemd/user` and enables only when `hostname` is `omarchy-threadripper`. It commits only the
catalog, from its own worktree `~/.herdr/worktrees/swarm/models-nightly`, and logs to `~/.local/state/swarm/models-refresh.log`. When models were added or removed it also sends one ntfy push
(`SWARM_NTFY`, or `ntfy.url` in `~/.config/swarm/config.json`; see below).
To restore on Threadripper: clone this repository and run `./install.sh`; `systemctl --user list-timers swarm-models-refresh`
shows it. To run it now: `systemctl --user start swarm-models-refresh.service`. `./install.sh --uninstall` removes the units.

## Model research

Which model and effort to give each step comes from measured data, not from the model's name. `swarm --skill models`
prints a generated guide, "Choosing the model and effort for each step": a table of what each effort buys on general work,
and per kind of work (`implement`, `review`, `research` and eight more) where to start (the default model at medium),
a step up when a miss is costly (one level, with what it gains and what it multiplies the dollars and minutes by), a
cheaper cell for routine or bulk steps, and what does not pay. Effort is decided only on boards that measured every
effort; xhigh and max carry a written reason, and the guide counts its picks per effort (D100, D111, D112). A script
names the step's kind with `agent(prompt, { kind: 'review', ... })`, and the run log flags a step at xhigh or max
that no pick names, or one the table says does not pay (D105, D114). `swarm --skill models <kind>` prints one kind's
row as a short page.

What a lead reads before it writes a workflow is short (D118): the skill (`skill/SKILL.md`, about 1.7 KB) tells it to
run `swarm --skill`, with one line for its own CLI, and bare `swarm --skill` prints the core, under 8 KB: when to start
a workflow, how to choose the steps, how to write, check, run and report one, and which topic to read for anything
more. `swarm --skill <topic>` prints one page (`swarm --skill --help` lists the topics and kinds), `swarm --skill
models <kind>` one kind's picks, and `swarm --skill all` every page.

`swarm models --kind <kind>` lists every measured cell of that kind, each effort against the same model's medium,
with its evidence rows, `swarm models <model id>` one model's effort ladder, price and quota, `swarm models --row
<id>` one evidence row, `swarm models --gaps` what has no data, and `swarm models --summary` two tables of the latest
results: each kind's picks, and each model's score, dollars and minutes with the kinds that pick it. The data is in `models/`: 94,402 rows from
benchmarks, vendors and swarm's own runs, gathered and checked on 2026-11-12, kept whole in `models/data/` (D103).

To gather data for new models, run `/swarm-model-research` (`$swarm-model-research` in Codex) in a lead. It works out
what changed first and starts nothing when nothing did, proposes picks by the same method, reports the picks per
effort before and after, and ends on a branch for review; it never merges (D106, D115). The nightly model refresh's
push about a new model says so (D108). [docs/DESIGN.md](docs/DESIGN.md), section "Model research", has the method and
the checks.

## Use

```sh
cat > hello.js <<'EOF'
export const meta = { name: 'hello', description: 'Two vendors answer one question' };
const answers = await parallel([
  () => agent('Name one risk in this repository.', { label: 'claude', profile: 'opus' }),
  () => agent('Name one risk in this repository.', { label: 'codex', profile: 'sol' }),
]);
return answers;
EOF

swarm check hello.js
swarm run hello.js --wait        # blocks and prints the result
swarm run hello.js               # returns at once; an agent lead gets a <swarm:end> message at the end
swarm ls
swarm status <runId>
swarm watch <runId>
swarm stop <runId>
swarm resume <runId> --script hello.js
swarm script <runId> --edit-copy  # a copy of the running script to edit, for:
swarm amend <runId> --script <copy>  # edit phases not yet started; nothing running is ended (D147)
swarm rerun <runId>              # types the run's request into its lead again: /swarm or $swarm <request>
swarm clean --dry-run            # finished runs' worktrees: which would go (work on main, nothing uncommitted) and which stay, with why
```

A finished run's kept worktree goes, with its branch, once its work is on main and it holds nothing uncommitted: at the
run's end, at the next `swarm run` or `swarm resume` in that repository, when you dismiss the run in the panel, or with
`swarm clean` (D137, `swarm help clean`).

The `<swarm:end>` message is typed into the terminal that ran `swarm run` and submitted, so it goes only to a
program that reports status, such as Claude Code or Codex. From a plain shell nothing is typed: use
`--wait`, `swarm status` or `swarm watch`.

Agents recover on their own, as in Claude Code's workflows: one that writes nothing to its transcript
for `stallMs` (default 10 minutes, `agent(prompt, {stallMs})` or `SWARM_STALL_MS`, 0 for off) with no
tool in flight is restarted, and so is one whose tool has done nothing for `toolStallMs` (default 30 minutes,
`SWARM_TOOL_STALL_MS`, 0 for off; a tool that prints or computes keeps it open). One whose terminal ends is resumed. All of it
up to 6 attempts. Claude and Codex agents run on a local proxy's pool of accounts (CLIProxyAPI,
`{"accounts": "pool"}` in `config.json`), which picks the account for each request, and one at a usage limit waits
for the pool's reset (D66). For a run that must be held to accounts you name, such as a model eval, start it with
`swarm run --named-accounts`, naming each account with `--accounts` or in a plan in `config.json` (`swarm help run`):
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
[docs/RECOVERY.md](docs/RECOVERY.md) has the rules.

Run `swarm --help` for every command, `swarm <command> --help` for one command's options, and [docs/AUTHORING.md](docs/AUTHORING.md) for the script API,
outcomes and patterns. That file is generated: edit its segments in `docs/authoring/<segment>.md`, then run
`node src/skill-pages.mjs --write`. `workflows/review-changes.js` is a complete built-in example:
`swarm run review-changes`.

Run state lives in `$XDG_STATE_HOME/swarm/runs/<runId>/`; `state.json` there is a compact snapshot for
UIs, always under 1 MiB. Configuration is `~/.config/swarm/config.json`.

Push notifications through [ntfy](https://ntfy.sh) carry critical alerts only, and are off until
`config.json` names a topic:

```json
{"ntfy": {"url": "https://ntfy.sh/<your-topic>"}}
```

Today the one alert is the nightly model refresh's, when models were added or removed. A run sends no push:
not at its start, its phases or its end. `SWARM_NTFY=<url>` overrides the key, and `SWARM_NTFY=` turns pushes
off. A push that fails is never retried; the refresh logs it. See [D90](docs/decisions/D90.md).

[docs/DESIGN.md](docs/DESIGN.md) describes how swarm works and its file formats. Each decision is its own file
under `docs/decisions/`, listed in [docs/DECISIONS.md](docs/DECISIONS.md).

## Tests

```sh
npm test
```

This starts its own isolated `hc` core under a short temporary directory, runs `node --test` against
it with a fake agent (`test/fake-agent.mjs`) that speaks OSC 7501 and can stand in for Claude, Codex, agy and muse
with their real command lines and transcript formats, plus a stand-in for the account command, and stops only that
core. Nothing real is started, and nothing is written under `~/.claude`, `~/.codex`, `~/.gemini` or muse's data home. The test harness
refuses to run outside that environment, so do not call `node --test` directly. `npm test worktree` runs
the test files whose name contains that word.
