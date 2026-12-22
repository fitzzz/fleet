# fleet

Dynamic workflows for herdr-core: a JavaScript script drives a fleet of real,
live terminal agents through `hc`. Each `agent()` call is a separate process, so a Claude lead can
steer Codex, agy (Google's Antigravity CLI) or muse (Meta's Muse Code) workers and the reverse, and a person can attach to any of them.

Every run has one engine process in its own hc terminal; agents are its children and die with it, so
`hc kill <engine>` stops the fleet.

Fleet was previously called swarm (D146). The `swarm` command remains an alias. Both commands read
`FLEET_*` settings first and fall back to `SWARM_*`.

## Install

```sh
git clone git@github.com:fitzzz/fleet.git && cd fleet
./install.sh --dry-run        # prints every path it would create or change, and changes nothing
./install.sh                  # [--base LAYOUT] [--activate] [--migrate] [--no-app | --app-only]
```

What each machine needs depends on what runs there:

| The machine | Install | Needs |
|---|---|---|
| runs leads (Claude Code or Codex sessions that start workflows) | `./install.sh --no-app` | Node 22 or later with npm, git, `hc` on PATH, `claude` and/or `codex` (and `agy` or `muse` for those agents); `bubblewrap` and `socat` for read-only Claude agents; network once, for `npm ci` |
| has a Herdr window whose spaces are on other machines | `./install.sh --app-only` | Node 22 or later, git, `herdr-app` started once on this home |
| both | `./install.sh` | all of the above |

The window side finds fleet on each machine that has a space in the window: it runs `fleet` there through
Herdr, which looks in that machine's `~/.local/bin` (measured: a machine reached by Herdr gets a PATH with
`/usr/local/bin`, `/usr/bin`, mise's shims and `~/.local/bin`). A machine with no fleet stays quiet. Install the
window side before a layout with the `fleet-bar` slot reaches a machine: until the mod is there, that slot
shows "fleet-bar did not load" in red at the right of the tab bar. The rest of the window keeps working.

Checked from a fresh `git clone` with no `node_modules`: on this machine with an empty home, and on another
machine (Node 26, npm 11, hc 0.1.18, herdr-app 0.1.13) with `--no-app` and then `--app-only --key`. `npm ci`
fetches 6 packages (3.7 MB); the scripts keep their executable bits.

This is fleet's own setup. It creates its links and installs the Companion UI:

| Path | What |
|---|---|
| `~/.local/bin/fleet`, `~/.local/bin/swarm` | links to `bin/fleet` and the compatibility alias `bin/swarm` (`$FLEET_BIN_DIR` moves both) |
| `~/.claude/skills/fleet` | link to `skill/`, so Claude Code has `/fleet` (`$CLAUDE_CONFIG_DIR` moves it) |
| `~/.codex/skills/fleet` | link to `skill/`, so Codex has `$fleet` (`$CODEX_HOME` moves it) |
| `~/.gemini/config/skills/fleet` | link to `skill/`, agy's global skills folder, so an agy lead has the fleet skill. muse needs none: it reads `~/.claude/skills` |
| `~/.claude/skills/fleet-model-research` | link to `skill-model-research/`, so a Claude Code lead (and muse) has `/fleet-model-research` (D106) |
| `~/.codex/skills/fleet-model-research` | link to `skill-model-research/`, so Codex has `$fleet-model-research` |
| `~/.gemini/config/skills/fleet-model-research` | link to `skill-model-research/`, for an agy lead |
| `~/.claude/skills/fleet-model-effectiveness-summary` | link to `skill-model-effectiveness-summary/`, so a Claude Code lead (and muse) has `/fleet-model-effectiveness-summary`, which prints `fleet models --summary` with a verdict per model (D97) |
| `~/.codex/skills/fleet-model-effectiveness-summary` | link to `skill-model-effectiveness-summary/`, so Codex has `$fleet-model-effectiveness-summary` |
| `~/.gemini/config/skills/fleet-model-effectiveness-summary` | link to `skill-model-effectiveness-summary/`, for an agy lead |
| `~/.claude/skills/swarm*`, `~/.codex/skills/swarm*` | compatibility stubs that point to the matching Fleet skills. In Antigravity, `/swarm` opens the native command and `/fleet` opens the Fleet skill |
| `~/.config/herdr-app/mods/fleet`, `fleet-bar`, `fleet-start` | the Companion mods, copied |
| `~/.config/herdr-app/.fleet-companion.base` | the base layout named once with `--base` (D120), reused by later runs; with no base recorded, an update changes only the mods and prints how to choose one |
| `~/.config/herdr-app/layouts/fleet.json` | the base plus the tab-bar slot when `--activate` is used and the base contains neither `fleet-bar` nor `swarm-bar`. A base with either slot is used as it is |
| `~/.config/herdr-app/.fleet-companion.sha256` | its record of the Companion files it wrote, so it replaces and removes only those |

`$HERDR_APP_HOME` moves the Companion paths. Set the key binding to `mod.open:fleet-start` in your window configuration. It checks every path before writing anything, refuses a path
that exists and is not its own, and never writes inside `~/Bahamut`. A Companion folder or layout is its own
only when every file in it is one it wrote and has not changed since (a hand-edited `fleet.json`, or a
same-named mod someone else made, is refused on install and left on `--uninstall`). Codex 0.166 reads user skills from
`$CODEX_HOME/skills` and `~/.agents/skills`, and project skills from `.codex/skills` and `.agents/skills`
between the working folder and the repository root (checked with its app server's `skills/list`).
Claude Code reads `~/.claude/skills` and a project's `.claude/skills`. The Companion's own notes are in
[ui/companion/README.md](ui/companion/README.md).

For an existing installation, coordinate the checkout and GitHub renames with the merge. Keep a
`swarm` symlink to the renamed checkout, then migrate in this order.

1. Pause launches and resumes. On every machine with a space in the window (including Office),
   preview with `./install.sh --dry-run --migrate`, then run `./install.sh --migrate`. The bar calls
   `fleet` on each machine. Migration moves state, leaves a compatibility link, and switches the
   Threadripper refresh timer. Bahamut owns config and saved workflows. Stow `~/.config/fleet/`
   and keep `~/.config/swarm/config.json` or a link to the new file while old runs can resume.
2. Update existing command permissions for the same commands and folders. Add `command(fleet)`
   alongside `command(swarm)` in agy's `~/.gemini/antigravity-cli/settings.json`, and add matching
   `fleet` rules for any Codex rules naming `swarm`. In muse, choose “Always allow” again for
   `fleet run` and `fleet summary` in each folder where you previously allowed them.
3. Reload the skills in lead sessions opened before cutover, or restart those sessions. Before
   using `fleet rerun`, confirm the recorded lead recognizes `$fleet` (Codex) or `/fleet` (other leads).
4. After all machines have Fleet, the console changes the Bahamut layout block id and `content.mod`
   to `fleet-bar`, updates the shortcut in `keys.json` to `mod.open:fleet-start`, and loads the layout.
   Verify one panel and the Fleet icon on a test run. Then run `ui/companion/install.sh --retire-legacy`
   per updated app home. The saved-pane alias stays available.

To restore on another machine: clone this repository and run `./install.sh` again; it is idempotent.
To update the UI after a pull, run it again. To remove everything it made:

```sh
./install.sh --uninstall      # removes only links pointing into this checkout, and the Companion's files
```

Run state in `~/.local/state/fleet` and any `~/.config/fleet/config.json` are left for you to delete.

## Model catalog

`fleet models` lists the model ids each runner accepts (`models/catalog.json`, D89). A nightly job keeps it current:
`bin/fleet-models-refresh`, run at 00:00 by the systemd user timer `fleet-models-refresh.timer`, which `./install.sh`
writes into `~/.config/systemd/user` and enables only when `hostname` is `omarchy-threadripper`. It writes the catalog
and regenerates the model guide in `~/.herdr/worktrees/fleet/models-nightly` (or an existing nightly worktree under
`~/.herdr/worktrees/swarm`). It runs `npm run verify` there before committing or moving main. It records the result in
`~/.local/state/fleet/models-refresh.log`. When a verified refresh commits added or removed models it sends one ntfy push
(`FLEET_NTFY`, or `ntfy.url` in `~/.config/fleet/config.json`; see below).

If Claude Code has no model table, both `fleet models --refresh` and the nightly refresh ask the local CLIProxyAPI
for newer versions of known Claude model lines. New entries are marked with their source and inherit the prior
version's efforts. Existing Claude IDs stay in the catalog. An unavailable proxy or client key leaves the Claude
entries as they were and is reported in the refresh notes.

To restore on Threadripper: clone this repository and run `./install.sh`; `systemctl --user list-timers fleet-models-refresh`
shows it. To run it now: `systemctl --user start fleet-models-refresh.service`. `./install.sh --uninstall` removes the units.

## Model research

Which model and effort to give each step comes from measured data, not from the model's name. `fleet --skill models`
prints a generated guide, "Choosing the model and effort for each step": a table of what each effort buys on general work,
and per kind of work (`implement`, `review`, `research` and eight more) where to start (the default model at medium),
a step up when a miss is costly (one level, with what it gains and what it multiplies the dollars and minutes by), a
cheaper cell for routine or bulk steps, and what does not pay. Effort is decided only on boards that measured every
effort; xhigh and max carry a written reason, and the guide counts its picks per effort (D100, D111, D112). A script
names the step's kind with `agent(prompt, { kind: 'review', ... })`, and the run log flags a step at xhigh or max
that no pick names, or one the table says does not pay (D105, D114). `fleet --skill models <kind>` prints one kind's
row as a short page.

What a lead reads before it writes a workflow is short (D118): the skill (`skill/SKILL.md`, about 1.7 KB) tells it to
run `fleet --skill`, with one line for its own CLI, and bare `fleet --skill` prints the core, under 12,000 bytes: when to start
a workflow, how to choose the steps, how to write, check, run and report one, and which topic to read for anything
more. `fleet --skill <topic>` prints one page (`fleet --skill --help` lists the topics and kinds), `fleet --skill
models <kind>` one kind's picks, and `fleet --skill all` every page.

`fleet models --kind <kind>` lists every measured cell of that kind, each effort against the same model's medium,
with its evidence rows, `fleet models <model id>` one model's effort ladder, price and quota, `fleet models --row
<id>` one evidence row, `fleet models --gaps` what has no data, and `fleet models --summary` two tables of the latest
results: each kind's picks, and each model's score, dollars and minutes with the kinds that pick it. The data is in `models/`: 94,402 rows from
benchmarks, vendors and fleet's own runs, gathered and checked on 2026-11-12, kept whole in `models/data/` (D103).

To gather data for new models, run `/fleet-model-research` (`$fleet-model-research` in Codex) in a lead. It works out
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

fleet check hello.js
fleet run hello.js --wait        # blocks and prints the result
fleet run hello.js               # returns at once; an agent lead gets a <fleet:end> message at the end
fleet ls
fleet status <runId>
fleet watch <runId>
fleet stop <runId>
fleet resume <runId> --script hello.js
fleet script <runId> --edit-copy  # a copy of the running script to edit, for:
fleet amend <runId> --script <copy>  # edit phases not yet started; nothing running is ended (D147)
fleet rerun <runId>              # types the run's request into its lead again: /fleet or $fleet <request>
fleet clean --dry-run            # finished runs' worktrees: which would go (work on main, nothing uncommitted) and which stay, with why
```

A finished run's kept worktree goes, with its branch, once its work is on main and it holds nothing uncommitted: at the
run's end, at the next `fleet run` or `fleet resume` in that repository, when you dismiss the run in the panel, or with
`fleet clean` (D137, `fleet help clean`).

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
[docs/RECOVERY.md](docs/RECOVERY.md) has the rules.

Run `fleet --help` for every command, `fleet <command> --help` for one command's options, and [docs/AUTHORING.md](docs/AUTHORING.md) for the script API,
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
off. A push that fails is never retried; the refresh logs it. See [D90](docs/decisions/D90.md).

[docs/DESIGN.md](docs/DESIGN.md) describes how fleet works and its file formats. Each decision is its own file
under `docs/decisions/`, listed in [docs/DECISIONS.md](docs/DECISIONS.md).

## Tests

Run `npm run verify` before shipping to check source syntax, documentation and the full test suite.
Run `npm run docs:build` after editing resolver sources to regenerate `AGENTS.md` and the path and check index.

```sh
npm test
```

This starts its own isolated `hc` core under a short temporary directory, runs `node --test` against
it with a fake agent (`test/fake-agent.mjs`) that speaks OSC 7501 and can stand in for Claude, Codex, agy and muse
with their real command lines and transcript formats, plus a stand-in for the account command, and stops only that
core. Nothing real is started, and nothing is written under `~/.claude`, `~/.codex`, `~/.gemini` or muse's data home. The test harness
refuses to run outside that environment, so do not call `node --test` directly. `npm test worktree` runs
the test files whose name contains that word.
