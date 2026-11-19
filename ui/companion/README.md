# swarm Companion

A workflow run shows up as a small pane under the terminal that started it, in that terminal's tab.
It stays with that tab. The tab bar has one slot where every live run is listed and where you start
a workflow by name.

## Install

The repository's `install.sh` runs this for you. On its own:

```sh
ui/companion/install.sh [--base LAYOUT] [--activate] [--key] [--dry-run] [APP_HOME]   # APP_HOME: $HERDR_APP_HOME, else ~/.config/herdr-app
ui/companion/install.sh --uninstall [--base LAYOUT] [APP_HOME]
```

It copies three mods (`swarm`, `swarm-bar`, `swarm-start`) into `mods/`. The layout that shows the swarm slot
is the **base**, named once and then reused (`docs/decisions/D120.md`):

- **Choosing it:** `--base <layout>` names a layout in `layouts/` by its plain name (no `/`, no `..`, not
  `swarm`; anything else is refused before any write). It must have the slot, a node whose
  `"content": {"mod": "swarm-bar"}` (found by reading the layout's node tree, not by searching its text), or a
  node with id `tabs` to put one beside. It is recorded in `.swarm-companion.base`, and later runs without
  `--base` reuse it. A `--base` that differs from the record replaces it, and says so in one line; nothing else
  changes the record. The base may be a link (such as `bahamut.json` into `~/Bahamut`): it is only read.
- **A base with the slot** is used as it is: no `swarm.json` is written and the layout does not change.
- **A base without it** gets `layouts/swarm.json`: the base with one extra slot at the right end of the tab
  bar. It is first written by `--activate`, and kept current by later runs once it is there; run again after
  the base layout changes, since `swarm.json` is a copy and does not follow it.
- **No base recorded and no `--base`** (a home installed by an earlier version): the mods are updated and
  nothing else. No layout is written or switched, and it prints the `--base` and `--activate` commands to
  choose with.
- **A recorded base that no longer works** (missing, unreadable, not JSON, no `tabs` node, or recorded with
  the slot and since lost it) stops the run before any write, with the repair command `--base <layout>`. It
  never falls back to `main`. The record is `<name> slot` or `<name> wrap`; anything else stops the same way.

**Switching layouts:** only `--activate` switches the window, once: to the base when it has the slot, else
to `swarm`. An install or update without it never changes the window's layout; pick one with ctrl-shift-l.

**An old `swarm.json` when the base has the slot:** it would stay in the ctrl-shift-l cycle as a second whole
layout, so it is retired when the record lists it unchanged (its checksum matches), the window's layout is known
(read once per run) and is not `swarm`, and it is not `--dry-run`. Retiring moves it to
`.swarm-companion-backup/<UTC timestamp>.<random>/layouts/swarm.json` in the app home (a hidden folder, which
the app does not load; a new folder each time, so no earlier backup is overwritten) and drops its line from the
record. A changed or unrecorded `swarm.json`, the one the window shows, or any when the window's layout cannot
be read, stays, with a line saying why and how to remove it by hand.

`--key` also binds ctrl-shift-s (start a workflow) under `global` in `keys.json`, so it works in any layout,
with or without the slot. A key already bound to something else stays as it is, and it says so. It is off by
default because any edit makes `keys.json` the person's for good: the app stops adding new default keys to
an edited file. Without it, "▶ Workflows" in the tab bar does the same.

It also adds a `swarm` entry to `programs.json` (`{"name": "swarm", "icon": "mods/swarm/icon.svg"}`), so
the engine terminal, which reports itself as `app=swarm`, shows the panel's icon in agent lists instead of the
generic agent one. A `swarm` entry of the person's own is left as it is, a `programs.json` that is a link or
lives in `~/Bahamut` is left alone with a note, and `--uninstall` removes the entry only while it is the one
written here.

It refuses to write through a link or into `~/Bahamut` (`$BAHAMUT`), `.swarm-companion.base` and the backup folder included, never writes to or replaces a base layout, and checks each mod with
`herdr-app check`. It keeps a record of the files it wrote, with their checksums, in
`.swarm-companion.sha256`, and replaces or removes only those: if `mods/swarm`, `mods/swarm-bar`,
`mods/swarm-start` or `layouts/swarm.json` has any other file, or one of its files has changed since (a
hand-edited `swarm.json`), it refuses before writing anything, and says which. The files the app writes into
every mod folder it loads (`gpui-kit.d.ts`, `herdr.d.ts`, `jsconfig.json`) do not count. A copy from before
the record existed counts as its own when each mod file is one this repository has had in a commit, and
`swarm.json` is what it would write now. `--uninstall` removes those of the three mod folders and
`layouts/swarm.json` that are its own (it names any it leaves), its records, and its own key if `keys.json`
has it.

**`--uninstall` and the window's layout:** it switches the window only when the window shows the `swarm`
layout that this uninstall deletes (one that is its own). It then switches back to the recorded base, or
`main` in a home with no record. When the window shows any other layout, or `swarm.json` stays because it was
changed or is not its own, or there is no `swarm.json`, it switches nothing. It leaves the
layout's clicks in `layouts/.state/` and the `swarm.runs` entry in `shared.json`; both are the app's own
bookkeeping and harmless.

## What you see

**When nothing is running:** "▶ Workflows" sits at the right end of the tab bar. The layout loses no
height and has no extra panes.

**Starting one by name:** click "▶ Workflows" or press ctrl-shift-s. Type part of the name, then press
Enter or click a row. Each row shows the description and the phases. The workflow runs in the folder
of the pane you were in. If that pane is an agent, "Report back to t1" is ticked. swarm then treats
that agent as the lead and types the result into it when the run ends. Untick it to keep the agent
out of the run.

**When a run starts, whoever started it:** a pane titled `swarm` opens under the terminal that ran
`swarm run`. That is usually your Claude or Codex lead, after its skill started the workflow. Your
keyboard stays where it was. swarm's launch notice (the workflow, the lead, the accounts, and how to
stop it) goes to the lead, and the pane keeps it behind its **Diagnostics** button (**Hide Diagnostics** closes it), closed until you ask
for it (Fitz, 2026-11-06: too much at the top). If you are looking at another tab or space, a
notification also appears: "Workflow started: review-and-fix, t1 started it in my-project › fix
bugs". Clicking it takes you there. There is no dialog.

**While it runs:** the header reads `name · running · 3m 12s · started by swarm > some-fix · 4 working · 1 done`. "Started by" names the lead's Herdr space, then its tab when the space has more than one (an unnamed tab reads "tab 2"); a lead no pane shows keeps its terminal id.
Click anywhere on a run's header row to hide what is under it, and again to show it; the row's buttons
(Diagnostics, Agents, Stop, Resume, Re-run, Dismiss) do only their own job. The pane's text is the size of your
terminals' text (Herdr's `font_size`, which zoom scales for both), the run name in regular weight, in the yellow of
Claude Code's "auto mode on" (`#FFC107`), and the buttons' labels a little smaller, in proportion. The pane lists the phases, each with its agents. Click a phase (its chevron shows which way it is
folded) to show or hide its agents. A phase folds by itself to its summary row, such as `✓ Propose 5/5`,
once every agent in it is done, cached, skipped or stopped. A phase with a failed agent stays open, so the
error shows, and its row says `· 1 failed`. A phase you opened or closed by hand stays as you left it, for
that run. One line per agent shows its state, the vendor's icon (Herdr's own Claude icon, the OpenAI mark for
Codex) with the model, the effort as signal bars in a column of their own (one to five lit, coloured calm to hot: green low, blue medium,
purple high, amber xhigh, red max; ultra lights all five, each in its level's colour; hover for the word), and its account: the agent-accounts login in short (`fitimb` for
`claude:fitimb@gmail.com`; hover for the full id), `native` for the vendor's own login, `–` before it
starts. The tier column appears only when a tier was asked for or Codex applied a non-standard one; a
difference shows as "⚑ ultrafast → standard". A finished agent with a text result shows its first line;
one that returned a value (a schema object) shows nothing there (`swarm result` has it). Each flag swarm
logged about the agent (such as "Codex asked to review hooks other than Herdr's; skipped") is a ⚑ at the right end
of its line, one per distinct flag; hover a ⚑ for what it says. A tier flag gets none, since the tier column says it.
Extra lines appear only when something needs explaining:

- an account move, with the reason;
- an error: a failed agent's reason; an agent in `error`, which swarm gives 30 s to clear, also has
  "Retry" to start it again now. A failed agent has no Retry: it has already given the script `null`;
- an agent that **needs you**. Its line is red and has "Answer in t7 ▸" and "Skip". At a permission prompt swarm
  has read, the line names the command and counts down to when swarm refuses it ("swarm refuses it in 4m 10s
  unless you answer"), or to when Claude Code refuses it itself, if that comes sooner. Any other block says it waits
  for you and that nothing times it out.

The header counts the agents that need you. The pane grows to fit, up to 460 px, and keeps its height while a
run is live; once every run in it has ended it shrinks to fit, once. It resizes at most once every 1.5 s,
because a resize can change the size of a terminal shown in another window (`docs/decisions/D41.md`). In every other tab,
the run's pill in the tab bar shows its current phase, how many agents are done, and "1 needs you"
in red. Clicking the pill takes you to the run's tab.

**Looking at an agent:** click its line. Its live terminal opens over the tab (Herdr's peek). You can
answer it there, or use "↗ keep" to give it a pane.

**Stopping:** click **■ Stop** in the pane header (its text in royal red, `#E23D57`). One click, with no confirmation. A stopped run can
be resumed, so nothing is lost. The pane says what stopping did, and offers **▶ Resume**. A failed run offers it
too: it runs again from its cached agents, and the failed ones start again. A finished run is
looked at again every 9 s, so one resumed from a terminal (`swarm resume`) shows as running again, and its
card then shows that launch's outcome, never the one before.

**When it ends:** a card under the header: one dim status line (`Done in 39s · 3 agents`, naming failed,
skipped or stopped agents only when there are any), then plain prose answering what was asked: the
lead's `swarm summary` once it writes one, else the script's `report()`, else one or two short excerpts of
the returned value (never raw JSON); a stopped or failed run says so in swarm's words, with each failure
once. **JSON ▸** opens the full value
under the card, and **JSON ▾** closes it. A `result.json` over 1 MiB, more than the app reads at once, is read on its machine by a
small `node` program that shortens its strings and lists until it fits; the card then reads as usual, and
the full value says "Shortened to fit here; swarm result <id> has all of it." The agents fold away; "Agents ▸" brings them back directly under the header, above the
card. An older finished run folds to its header row; click the row to open it where it left off (its
phases and agents, then its card) and again to fold it. A finished run opened by its row shows everything:
its agents and every phase expanded, even phases that had folded themselves; a click on a phase row still
folds that phase. "Agents ▸" on a folded run opens it with its agents.
The top run's header stays in place while the pane scrolls. The tab-bar pill stays until you have seen the run in its tab.

**Running it again:** a finished, failed or stopped run that has the person's request (`swarm run --request`)
and a lead terminal has **Re-run** just before Dismiss. It types the original invocation into the lead again
and submits it, `/swarm <request>` to Claude Code or `$swarm <request>` to Codex, so the lead writes and runs
a fresh workflow and follows it up as it did the first time; the old script is not run again. Click it as
often as you like, as a bug-fixing loop. It runs `swarm rerun <id>` on the run's machine, which types nothing
into a lead whose terminal is back at a shell, or runs something other than Claude Code or Codex; its reason
then shows as an error notification, as Stop's and Resume's do. While `swarm rerun` types, the header reads
"re-running…" and a second Re-run (a click or the `rerun` key) does nothing, so two requests cannot interleave.

"Dismiss" removes
the run from the pane. The pane closes when its last run is dismissed. It also runs `swarm clean <id>` on the run's
machine, quietly, so the run's worktrees whose work is on main and that hold nothing uncommitted go with their branches;
the run's log says what went and what stayed, with why (D137). A dismissed or already seen run that is
resumed (`swarm resume`, which keeps its id) comes back as a new run does: its pill, its pane and, when you are
looking elsewhere, a notification. If you close the pane while
a run is live, it stays closed, and the pill brings it back.

## Several machines

A window can show spaces on other machines (`hc machine ls`). The bar watches this computer and every
machine that has a space in the window. A run on another machine shows its pill, its pane opens under that
machine's lead, and Stop, Resume, Re-run, Skip, Retry, Dismiss and peeking at an agent all act on that machine. Its
list is read every 5 s and its progress every 2 s, because another machine's folder cannot be watched. A
run that starts and ends between two reads still gets its pane, its pill and a notification ("Workflow
finished: ..."): every run that was not in the bar's first list of that machine is new to it. A
machine without swarm is asked again every 30 s and shows nothing: no toast, no error. The start popup lists
saved workflows from the focused pane's machine and starts the run there; "Report back" passes that
machine's own terminal id.

Runs are kept in shared `swarm.runs` under their id for this computer and `<machine>/<id>` for another, so
two machines never share a row. Two windows looking at the same machine each keep their own rows; the pane
lives in that machine's layout, so both show it. Tested with an isolated window on omarchy-zenbook showing
spaces on omarchy-threadripper, with fake agents and with a real Opus lead running Haiku low and Terra low
agents.

**When no run gets a pane:** the tab bar's watcher gives up any look at swarm that has not answered in 90 s, and
a run it cannot place is retried on its next look without holding up the others. The last thing that went wrong
is in shared `swarm.bar.error` (`{at, where, message}` in `shared.json`). Before this, one look that never
answered left the watcher idle for good: from 2026-11-18 evening to 2026-11-19 no run got a pane in any tab
until the mod was loaded again (the step that hung is not known).

## Programs it runs

`swarm paths --json` (where the runs are), `swarm ls --all --json`, `swarm status <id> --json`,
`swarm saved --json`, `env [HC_TERMINAL_ID=<t>] swarm run <name>`, `swarm stop|resume|rerun <id>` and
`swarm skip|retry <id> <index>`, each on the run's own machine. It reads `state.json` and `result.json` in
each run's folder. Nothing goes to the network beyond Herdr's own connection to its machines.

## Commands

`herdr-app do swarm.<command>` reaches the pane in the shown tab: `stop`, `resume`, `rerun`, `close`, `notice`,
`agents` (fold or unfold a finished run's agents), `view` (open or close the full result), `dismiss`, and `peek:<label>`, `skip:<label>`, `retry:<label>` (a label may contain colons). The bar takes
`swarm-bar.start`, `swarm-bar.open` and `swarm-bar.refresh`; the popup `swarm-start.pick:<name>`,
`swarm-start.report` and `swarm-start.start`.
