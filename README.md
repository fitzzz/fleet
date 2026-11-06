# swarm

Dynamic workflows for herdr-core: a JavaScript script drives a fleet of real,
live terminal agents through `hc`. Each `agent()` call is a separate process, so a Claude lead can
steer Codex workers and the reverse, and a person can attach to any of them.

`swarm` is a plain `hc` program with no core patch. Every run has one engine process in its own hc
terminal; agents are its children and die with it, so `hc kill <engine>` stops the fleet.

## Install

Needs Node 22 or later, `hc` on PATH, and for the UI a Herdr app started once.

```sh
./install.sh --dry-run        # prints every path it would create or change, and changes nothing
./install.sh                  # [--base LAYOUT] [--key] [--no-app]
```

This is swarm's own setup. It creates three links and installs the Companion UI:

| Path | What |
|---|---|
| `~/.local/bin/swarm` | link to `bin/swarm` (`$SWARM_BIN_DIR` moves it) |
| `~/.claude/skills/swarm` | link to `skill/`, so Claude Code has `/swarm` (`$CLAUDE_CONFIG_DIR` moves it) |
| `~/.codex/skills/swarm` | link to `skill/`, so Codex has `$swarm` (`$CODEX_HOME` moves it) |
| `~/.config/herdr-app/mods/swarm`, `swarm-bar`, `swarm-start` | the Companion mods, copied |
| `~/.config/herdr-app/layouts/swarm.json` | the base layout (`--base`, default `main`) plus the tab-bar slot |
| `~/.config/herdr-app/keys.json` | only with `--key`: ctrl-shift-r under `layout:swarm` |

`$HERDR_APP_HOME` moves the last three. It checks every path before writing anything, refuses a path
that exists and is not its own, and never writes inside `~/Bahamut`. Codex 0.166 reads user skills from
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
swarm run hello.js --accounts claude=claude:a@x.com,claude:b@x.com --accounts codex=codex:c@x.com
swarm ls
swarm status <runId>
swarm watch <runId>
swarm stop <runId>
swarm resume <runId> --script hello.js
```

The `<swarm:end>` message is typed into the terminal that ran `swarm run` and submitted, so it goes only to a
program that reports status, such as Claude Code or Codex. From a plain shell nothing is typed: use
`--wait`, `swarm status` or `swarm watch`.

Agents recover on their own, as in Claude Code's workflows: one that writes nothing to its transcript
for `stallMs` (default 10 minutes, `agent(prompt, {stallMs})` or `SWARM_STALL_MS`, 0 for off) with no
tool in flight is restarted, one whose terminal ends is resumed, up to 6 attempts. With `--accounts`, one
that hits a usage limit is resumed on the next account in the plan, without the script seeing it.
[docs/RECOVERY.md](docs/RECOVERY.md) has the rules.

Run `swarm --help` for every command and [docs/AUTHORING.md](docs/AUTHORING.md) for the script API,
outcomes and patterns. `workflows/review-changes.js` is a complete built-in example:
`swarm run review-changes`.

Run state lives in `$XDG_STATE_HOME/swarm/runs/<runId>/`; `state.json` there is a compact snapshot for
UIs, always under 1 MiB. Configuration is `~/.config/swarm/config.json`.

[docs/DESIGN.md](docs/DESIGN.md) records the decisions and the file formats.

## Tests

```sh
npm test
```

This starts its own isolated `hc` core under a short temporary directory, runs `node --test` against
it with a fake agent (`test/fake-agent.mjs`) that speaks OSC 7501 and can stand in for Claude and Codex
with their real command lines and transcript formats, plus a fake `agent-accounts`, and stops only that
core. Nothing real is started, and nothing is written under `~/.claude` or `~/.codex`. The test harness
refuses to run outside that environment, so do not call `node --test` directly. `npm test worktree` runs
the test files whose name contains that word.
