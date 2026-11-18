# Working on swarm

## Never edit the main checkout in place (Fitz, 2026-11-11)

`~/Work/Repos/swarm` is the live install. The `swarm` command runs from it on every call: every `swarm status`, every agent's `swarm return` and every lead's `swarm run`, on this machine and on Office.

So a half-written file there breaks every live run at once. On 2026-11-11 an in-progress edit to `src/agents.mjs` made the CLI fail to load (`SyntaxError: Private field '#ownLoginReset' ...`). That stopped `swarm return` for other people's live runs until it was moved out.

- Do all work in your own worktree under `~/.herdr/worktrees/swarm/<job>`:
  ```
  git -C ~/Work/Repos/swarm worktree add ~/.herdr/worktrees/swarm/<job> -b <job>
  ```
  Edit, test (`npm test`, and that worktree's own `bin/swarm`) and commit there.
- The main checkout changes only by a merge or fast-forward of finished, tested commits, done by swarm's lead.
- Never leave it in a state where `node --check` fails on any file under `src/`, subfolders included (`find src -name '*.mjs' -exec node --check {} \;`).
- A mod change reaches herdr-app only through `./ui/companion/install.sh --key`, run from the main checkout after the merge, here and on Office. It reuses the base layout recorded by an earlier `--base` (on Threadripper, `--base bahamut`) and never switches the window's layout without `--activate` (D120).

## The skill's text is docs/authoring/ (D118)

`docs/AUTHORING.md` is generated. To change what `swarm --skill` prints, edit `docs/authoring/<segment>.md` (the order is `SEGMENTS` in `src/skill-pages.mjs`; bare `swarm --skill` prints `core.md`, the core, under 12,000 bytes, and `skill/SKILL.md` is the short bootstrap, under 2,000; D128: a rule Fitz asks for goes in and the cap is raised to fit, never a reason to cut it or hold it back), then run `node src/skill-pages.mjs --write`. The model guide's section in `docs/authoring/models.md` is written by `node src/model-guide.mjs --write`. `npm test` fails while AUTHORING.md differs from the segments.

## Decisions are files: docs/decisions/D<n>.md

A decision is its own file, `docs/decisions/D<n>.md`, the next free id, written in the same commit as its code: `# D<n>: <title>`, a blank line, `Source:` (stated, inferred or measured, as before) and, where known, `Date:` and `Replaces:`, a blank line, then its text. Then run `node src/decisions.mjs --write`, which regenerates `docs/DECISIONS.md`; `npm test` fails while the index differs. `docs/DESIGN.md` holds how swarm works now, not the decisions.

## Runner feature parity (Fitz, 2026-11-12)

The goal is always as much feature parity between the four runners as each vendor allows. An agent that changes a capability set (a runner kind, efforts, accounts, recovery, helpers, read-only, lead support or the skill) updates this table in the same commit. A gap is closed where the vendor allows it; a gap that cannot be closed says why, with its decision.

✅ works, live-tested unless noted. ⚠️ works with a limit. ❌ not possible for that vendor.

| Feature | Claude Code | Codex | agy | muse |
|---|---|---|---|---|
| Built-in runner, default agent model | ✅ `claude-opus-5-5`, medium | ✅ `gpt-6.2-sol` | ✅ `gemini-4-carbon-medium` | ✅ `muse-wonder-1.0`, medium |
| A newer model of the same line the CLI lists replaces the old one wherever swarm chooses (defaults, step-down, profiles, picks); a model a call names is kept and said (D132) | ✅ `claude-<family>-<major>[-<minor>]`; tested on the real catalog, fake catalogs for the switch | ✅ `gpt-<version>-<family>`; `gpt-6.2-sol` and `gpt-6.2-astra` live in the catalog | ✅ `gemini-<version>-<family>-<effort>`, the effort kept or its closest; fake catalogs only | ✅ `muse-<family>-<version>`; fake catalogs only |
| Effort levels | low to max | minimal to max; `ultra` refused (D80) | low to max | none to max; `ultra` refused (D80) |
| Tier (ultrafast etc.) | ⚠️ none exists; noted in the run | ✅ on the pool, not guaranteed | ⚠️ ignored, noted | ⚠️ ignored, noted |
| Accounts: the proxy's pool, which picks the account per request (D66, D93); one run on named accounts with `swarm run --named-accounts` (D119) | ✅ named accounts: fake agent-accounts tests only | ✅ same | ❌ own login only; accounts are refused at the call | ❌ own login only |
| Read-only agents (`readOnly`) | ✅ enforced by its sandbox | ✅ enforced by its sandbox | ✅ enforced by permission rules | ⚠️ by instruction only, flagged in the run |
| Turning the runner's sandbox off for a step (`sandbox: 'danger-full-access'`) | ⚠️ nothing to turn off: swarm puts no sandbox around a Claude agent's commands, except with readOnly, where the sandbox is the guarantee and `sandbox` is refused; otherwise `sandbox` is logged as having no effect | ✅ `--sandbox danger-full-access` (not live-tested) | ⚠️ per command only: its terminal sandbox is always on (no host network, no mise `latest` links), and `enableTerminalSandbox: false` in `--settings` does not turn it off; the agent runs a command outside it with `run_command`'s `BypassSandbox` set to true, which Auto mode clears itself (live-tested, wf_3d02aac552be; D121) | ⚠️ `--disable-sandbox` (D129): only what muse's classifier sees in a command still asks, so a write inside `python3 -c` goes through with no ask, where an `echo >` outside the folder asks (measured, muse 1.4.23) |
| The agent's shell reaches the network, a local database included | ✅ swarm puts no sandbox around its commands (readOnly aside) | ✅ when the person's config sets `sandbox_workspace_write.network_access` (Fitz's does); swarm sets nothing | ❌ its terminal sandbox has no host network and cannot be turned off; a command leaves it with `BypassSandbox`, which asks (D121) | ✅ `--sandbox-network enabled` on every agent but `--yolo`, writes still sandboxed (D129, measured); the narrower `network.local_ports` breaks the shell on 1.4.23 |
| Agent's memory off | ✅ auto and org memory | ✅ memories feature off | has no memory | ✅ |
| Agent's `swarm return` / `swarm helper` work at the first call | ✅ | ✅ | ✅ through node's own path, as agy's shell has no node (D83) | ✅ |
| Permission prompts sent to the lead (approve/deny) | ✅ read off its dialog; with `runners.claude.permissionHook` (off by default) also through a `PermissionRequest` hook that answers it once its request names the dialog's tool and command, keys the fallback (D123, D127; live-tested only for approve, deny and a Yes in the terminal, wf_f0fb1ed7849b and wf_8f84a02e71dc; the rest with the fake agent) | ✅ read off its dialog; no hook: its hook fires before the `auto_review` reviewer, so it would put the lead in front of calls nobody is asked about today (D123, step 2.7 not built) | ✅ read off its dialog; no hook: `PreToolUse` cannot tell which calls agy asks about, and its hooks cannot ride the launch's `--settings` (the Astra council plan's reason, step 2.8; D123) | ✅ shell commands, also one stage at a time (D91); its prompts for network, file, tool and memory access are in its binary, not seen or read; no hook: its hook's allow is ignored, so a hook cannot approve, and its session protocol cannot reach a TUI swarm started (D123, step 2.6 not built) |
| Tokens, and the model that ran, on the agent's row | ✅ | ✅ | ✅ from its log; flagged when agy swaps in its default model | ✅ |
| Stall, stuck-in-a-tool and background-task handling | ✅ | ✅ | ✅ | ✅ |
| A dialog swarm does not know, with no status, reaches the lead as blocked, not restarted (D95) | ✅ fake-agent tests; its external CLAUDE.md imports dialog is answered No, and a worktree agent does not load the outer CLAUDE.md (live) | ✅ same screen check, not seen live | ✅ same, not seen live | ✅ same, not seen live |
| Resume when the terminal dies | ✅ same session | ✅ same thread | ✅ same conversation | ✅ same session |
| Usage limit | ✅ moves account, or waits for the pool's reset | ✅ same | ⚠️ waits for its reset (`agy /usage`); a real limit not seen yet | ⚠️ waits for its reset (`muse usage`); a real limit not seen yet |
| Login failure | ✅ moves to another account | ✅ moves to another account | ⚠️ waits at its sign-in screen and the lead is told; the 1 s sign-in shown at every start is not told (D81) | ⚠️ waits at its sign-in screen and the lead is told |
| API errors are continued, not failed (D77) | ✅ fake-agent tests only | ✅ fake-agent tests, from a live failure | ✅ and busy servers wait 60 s (D76) | ✅ fake-agent tests only |
| A mistyped model | ✅ off the pool, fails at once (D88; fake-agent tests, from its binary's words); on the pool, at the 2nd error while the pool is live | ✅ same (D88; fake-agent tests; on the pool from a live failure) | ⚠️ agy runs its default model instead; flagged | ✅ fails at once (D88; its words seen live) |
| Helpers (Claude Sonnet lookups) | ✅ | ✅ | ✅ (wf_fa62fdab8c9b) | ✅ (wf_fa62fdab8c9b) |
| Model list (`swarm models`): the ids, efforts and tiers each CLI accepts, refreshed nightly (D89) | ✅ read from the model table inside its program (no listing command exists), so it can break on a Claude Code update | ✅ `codex debug models`; its tiers joined with those of `~/.codex/models_cache.json`, every earlier listing and Fitz's sightings, as one listing has only its account's (D132) | ✅ `agy models`; the nightly run needs agy signed in | ⚠️ its model catalog cache, which muse rewrites when a session starts, so it is as fresh as muse's last start (no listing command; `muse model-profile show` accepts any name) |
| Model guide (the core, bare `swarm --skill`, sends a lead to `swarm --skill models <kind>` for each kind it uses; `swarm --skill models`, `swarm --skill models <kind>`, `swarm models --kind`): picks per kind of work, starting at the default model at medium, with a step up, a cheaper cell and what does not pay, each as measured score, dollars and minutes; effort decided only on boards that measured every effort (D100, D103 to D105, D111 to D115) | ✅ measured on most boards; Fable 5.2 has no SWE-Marathon cell, and Mythos 5.2 only one quality cell (Terminal-Bench 4.0 at max, no cost or time) | ✅ Sol 6.1, Terra 6.1 and Astra 6 measured on most boards; Sol 6.2 and Astra 6.2 are picked as unmeasured successors, with 6.1's and 6's numbers labelled as theirs (D132); tier quality is one cell, Sol 6.1 medium on `fast` on our eval's extract files (D130); `ultrafast` is not measured | ⚠️ Carbon is on 3 boards (Bug Hunt, the composite index, SWE-Marathon, which recorded no cost for it), Argon on 8; quota per step is unknown | ⚠️ Wonder and Wonder Full at medium or below have single runs of our eval only (the default, `muse-wonder-1.0` medium, among them; D130), and the public boards measure them at high and above; quota per step is unknown |
| `swarm check`'s advice on stderr, not a gate: each kind's start and step-up from the model guide, a missing kind, unknown or ignored options, and the page for each feature or other vendor's runner the script uses (D118) | ✅ the same for every runner; the lead's runner is found by its program's name among swarm's ancestors only, tested with fake leads, not live | ✅ same | ✅ same | ✅ same |
| **As a lead:** the lead's model detected | ✅ | ✅ | ✅ from its open log | ✅ from its open session |
| Lead step-down (agents get a cheaper model); a key covers its whole line and its target is the newest of its line (D132) | ✅ Fable to Opus | ✅ Astra to Sol (`gpt-6.2-astra` and `gpt-6-astra` leads both get `gpt-6.2-sol`) | ✅ same family at medium; a lead on agy's Claude or GPT models (never run by swarm) gets the default | ✅ wonder-full to wonder |
| `<swarm:end>` / `<swarm:attention>` reach the lead | ✅ | ✅ | ✅ | ✅ |
| `swarm rerun` | ✅ `/swarm` | ✅ `$swarm` | ✅ `/swarm` | ✅ `/swarm`, typed as keys |
| Skill installed by `install.sh` | ✅ `~/.claude/skills` | ✅ `~/.codex/skills` | ✅ `~/.gemini/config/skills` | ✅ reads `~/.claude/skills` |
| Skill pages: a short `SKILL.md` with one line per lead CLI, bare `swarm --skill` the core, `swarm --skill <topic>`, `models <kind>`, `all` (D118), with no herdr-core and no lead detected | ✅ same routes for every runner; the bootstrap tested with each of the four leads' environments (merge 5), not live | ✅ same | ✅ same | ✅ same; muse's warning (D82) first on every page |
| Lead runs `swarm` without being asked each time | ✅ | ✅ | ✅ once `command(swarm)` is in agy's settings (set on Threadripper) | ⚠️ asks until the user picks "Always allow" once per command and folder; `swarm --skill` warns first (D82) |
