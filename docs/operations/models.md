---
read_when: Read when refreshing the model catalog, scheduling the nightly refresh or gathering model data.
paths:
  - "bin/fleet-models-refresh"
  - "models/**"
  - "src/models-refresh.mjs"
checks:
  - "test/models.test.mjs"
  - "test/model-research.test.mjs"
---

# Model catalog and research

## Model catalog

`fleet models` lists the model ids each runner accepts (`models/catalog.json`, D89). A nightly job keeps it current:
`bin/fleet-models-refresh`, run at 00:00. `./install.sh --nightly` sets that up and later installs keep it current: on Linux
the systemd user timer `fleet-models-refresh.timer` in `~/.config/systemd/user`, on macOS the LaunchAgent
`io.github.fitzzz.fleet.models-refresh` in `~/Library/LaunchAgents`. It writes the catalog
and regenerates the model guide in `~/.herdr/worktrees/fleet/models-nightly` (or an existing nightly worktree under
`~/.herdr/worktrees/swarm`). It runs `npm run verify` there before committing or moving main. It records the result in
`~/.local/state/fleet/models-refresh.log`. The log also names
the models a refresh added or removed.

If Claude Code has no model table, both `fleet models --refresh` and the nightly refresh ask the local CLIProxyAPI
for newer versions of known Claude model lines. New entries are marked with their source and inherit the prior
version's efforts. Existing Claude IDs stay in the catalog. An unavailable proxy or client key leaves the Claude
entries as they were and is reported in the refresh notes.

To set it up on a machine, clone this repository and run `./install.sh --nightly`; `systemctl --user list-timers fleet-models-refresh`
shows it. To run it now: `systemctl --user start fleet-models-refresh.service`. `./install.sh --uninstall` removes the units.

On macOS, `launchctl print gui/$(id -u)/io.github.fitzzz.fleet.models-refresh` shows it and `launchctl kickstart` with the
same name runs it now. What it prints goes to `~/.local/state/fleet/models-refresh.launchd.log`. A Mac asleep at midnight
runs it on waking. One that was switched off skips that night, where Linux catches up.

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

What a lead reads before it writes a workflow is short (D118): the skill (`skills/fleet/SKILL.md`, about 1.7 KB) tells it to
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
log says so for a new model (D108). [docs/DESIGN.md](../DESIGN.md), section "Model research", has the method and
the checks.
