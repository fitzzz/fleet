---
read_when: Read when installing, updating, migrating or removing Fleet on a machine.
paths:
  - "install.sh"
  - "ui/companion/install.sh"
checks:
  - "test/install-migrate.test.mjs"
  - "test/companion-install.test.mjs"
---

# Install, update and remove

```sh
git clone git@github.com:fitzzz/fleet.git && cd fleet
./install.sh --dry-run        # prints every path it would create or change, and changes nothing
./install.sh                  # [--base LAYOUT] [--activate] [--migrate] [--no-app | --app-only] [--nightly]
```

It is one command on Linux and macOS. What each machine needs depends on what runs there:

| The machine | Install | Needs |
|---|---|---|
| runs leads (Claude Code or Codex sessions that start workflows) | `./install.sh --no-app` | Node 22 or later with npm, git, `hc` on PATH, `claude` and/or `codex` (and `agy` or `muse` for those agents); on Linux, `bubblewrap` for read-only Claude and agy agents (macOS has its own lock); network once, for `npm ci` |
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

On macOS (D170):

- `install.sh` and `ui/companion/install.sh` run in macOS's own bash 3.2 and use only options its tools have.
  `test/installers-macos.test.mjs` checks both from Linux. It needs a bash 3.2, which `node test/tools/bash32.mjs` builds once.
- `~/.local/bin` is often not on a Mac's PATH. The installer prints the line to add to `~/.zprofile`, and edits nobody's file.
- `--nightly` writes a LaunchAgent, and macOS says "Background Items Added". `--migrate` is refused, as there is no older
  install to move.
- The first time an agent works in Documents, Desktop or Downloads, macOS asks whether Herdr may read that folder, and the
  agent waits until someone answers.

This is fleet's own setup. It creates its links and installs the Companion UI:

| Path | What |
|---|---|
| `~/.local/bin/fleet`, `~/.local/bin/swarm` | links to `bin/fleet` and the compatibility alias `bin/swarm` (`$FLEET_BIN_DIR` moves both) |
| `~/.claude/skills/fleet` | link to `skills/fleet/`, so Claude Code has `/fleet` (`$CLAUDE_CONFIG_DIR` moves it) |
| `~/.codex/skills/fleet` | link to `skills/fleet/`, so Codex has `$fleet` (`$CODEX_HOME` moves it) |
| `~/.gemini/config/skills/fleet` | link to `skills/fleet/`, agy's global skills folder, so an agy lead has the fleet skill. muse needs none: it reads `~/.claude/skills` |
| `~/.claude/skills/fleet-model-research` | link to `skills/fleet-model-research/`, so a Claude Code lead (and muse) has `/fleet-model-research` (D106) |
| `~/.codex/skills/fleet-model-research` | link to `skills/fleet-model-research/`, so Codex has `$fleet-model-research` |
| `~/.gemini/config/skills/fleet-model-research` | link to `skills/fleet-model-research/`, for an agy lead |
| `~/.claude/skills/fleet-model-effectiveness-summary` | link to `skills/fleet-model-effectiveness-summary/`, so a Claude Code lead (and muse) has `/fleet-model-effectiveness-summary`, which prints `fleet models --summary` with a verdict per model (D97) |
| `~/.codex/skills/fleet-model-effectiveness-summary` | link to `skills/fleet-model-effectiveness-summary/`, so Codex has `$fleet-model-effectiveness-summary` |
| `~/.gemini/config/skills/fleet-model-effectiveness-summary` | link to `skills/fleet-model-effectiveness-summary/`, for an agy lead |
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
[ui/companion/README.md](../../ui/companion/README.md).

For an existing installation, coordinate the checkout and GitHub renames with the merge. Keep a
`swarm` symlink to the renamed checkout, then migrate in this order.

1. Pause launches and resumes. On every machine with a space in the window ,
   preview with `./install.sh --dry-run --migrate`, then run `./install.sh --migrate`. The bar calls
   `fleet` on each machine. Migration moves state, leaves a compatibility link, and switches the nightly refresh timer. Bahamut owns config and saved workflows. Stow `~/.config/fleet/`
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
