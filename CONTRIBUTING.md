# Contributing to Fleet

Thanks for helping. Bug reports and pull requests are welcome.

## Set up

You need Node.js 22 or later, Git and [herdr-core](https://herdr.dev) (`hc` on your PATH).

```sh
git clone https://github.com/fitzzz/fleet.git
cd fleet
npm ci
npm test
```

## Work on a change

1. Work in a Git worktree or a separate clone. An installed `fleet` command runs from its checkout, so a half-finished
   edit there breaks your live runs.
2. Add a test that fails without your change.
3. Run `npm run verify`. It checks syntax and documentation, then runs every test.
4. Open a pull request that says what was wrong and how you checked the fix.

Fleet runs on Linux and macOS. The installers keep to bash 3.2 and to options both systems have. To test that on Linux, run
`node test/tools/bash32.mjs` once; without it those tests are skipped.

`npm test <word>` runs the test files whose name contains that word.

## Find your way around

| Path | What is there |
|---|---|
| `src/` | The engine, the CLI and one file per agent tool in `src/runners/` |
| `ui/companion/` | The panel and tab-bar mods for the Herdr app |
| `skills/` | The skills that teach Claude Code, Codex, Antigravity CLI and Muse Code to use Fleet |
| `workflows/` | Built-in workflows |
| `site/` | Fleet's website. Its own [README](site/README.md) says how to build and change it |
| `docs/authoring/` | The workflow reference that `fleet --skill` prints. `docs/AUTHORING.md` is generated from it |
| `docs/decisions/` | Why things are the way they are, one file per decision |
| `test/` | Tests, with a fake agent that stands in for every tool |

Start with [docs/DESIGN.md](docs/DESIGN.md). Coding agents should read [AGENTS.md](AGENTS.md).

## How the tests stay safe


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
