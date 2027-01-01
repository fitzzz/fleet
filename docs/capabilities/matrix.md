---
read_when: Read when changing a runner capability, comparing vendor support, or verifying runner parity.
paths:
  - "src/runners/**"
  - "src/platform/**"
  - "src/agents.mjs"
  - "src/accounts.mjs"
  - "src/config.mjs"
  - "src/lead.mjs"
  - "src/models.mjs"
  - "src/permissions.mjs"
  - "docs/authoring/**"
  - "skills/**"
  - "install.sh"
checks:
  - "test/e2e-recovery.test.mjs"
  - "test/launch-contract.test.mjs"
  - "test/skill-pages.test.mjs"
---

# Runner capability matrix

Fitz's rule (stated, 2026-11-12) is to maintain as much feature parity between the four runners as each vendor allows. Update this matrix in the same commit as a change to a runner kind, efforts, accounts, recovery, helpers, read-only access, lead support or the skill. Close gaps where the vendor allows it and record the reason and decision for gaps that remain.

✅ works, live-tested unless noted. ⚠️ works with a limit. ❌ not possible for that vendor.

The importance scores are the fleet lead’s inferred ranking. Importance ranks the effect on a lead or agent completing a run. Ramp 1 (6–10) covers execution, recovery and workflow authoring. Ramp 2 (4–5) covers setup and repeated use. Ramp 3 (1–3) is for minor capabilities. Every current capability scores at least 4. Scores indicate priority. The runner columns carry the verification status.

## Ramp 1 · Core execution, recovery and workflow authoring

| Importance | Feature | Claude Code | Codex | agy | muse |
|---:|---|---|---|---|---|
| 10 | Built-in runner, default agent model | ✅ `claude-opus-5-5`, medium | ✅ `gpt-6.2-sol` | ✅ `gemini-4-carbon-medium` | ✅ `muse-wonder-1.0`, medium |
| 10 | Agent's `fleet return` / `fleet helper` work at the first call | ✅ | ✅ | ✅ through node's own path, as agy's shell has no node (D83) | ✅ |
| 10 | Permission prompts sent to the lead (approve/deny) | ✅ read off its dialog; with `runners.claude.permissionHook` (off by default) also through a `PermissionRequest` hook that answers it once its request names the dialog's tool and command, keys the fallback (D123, D127; live-tested only for approve, deny and a Yes in the terminal, wf_f0fb1ed7849b and wf_8f84a02e71dc; the rest with the fake agent) | ✅ read off its dialog; no hook: its hook fires before the `auto_review` reviewer, so it would put the lead in front of calls nobody is asked about today (D123, step 2.7 not built) | ✅ read off its dialog; no hook: `PreToolUse` cannot tell which calls agy asks about, and its hooks cannot ride the launch's `--settings` (the Astra council plan's reason, step 2.8; D123) | ✅ shell commands, also one stage at a time (D91); its prompts for network, file, tool and memory access are in its binary, not seen or read; no hook: its hook's allow is ignored, so a hook cannot approve, and its session protocol cannot reach a TUI fleet started (D123, step 2.6 not built) |
| 10 | **As a lead:** `<fleet:end>` / `<fleet:attention>` reach the lead | ✅ | ✅ | ✅ | ✅ |
| 9 | Stall, stuck-in-a-tool and background-task handling | ✅ | ✅ | ✅ | ✅ |
| 9 | A dialog fleet does not know, with no status, reaches the lead as blocked, not restarted (D95) | ✅ fake-agent tests; its external CLAUDE.md imports dialog is answered No, and a worktree agent does not load the outer CLAUDE.md (live) | ✅ same screen check, not seen live | ✅ same, not seen live | ✅ same, not seen live |
| 9 | Resume when the terminal dies | ✅ same session | ✅ same thread | ✅ same conversation | ✅ same session |
| 9 | API errors are continued, not failed (D77) | ✅ fake-agent tests only | ✅ fake-agent tests, from a live failure | ✅ and busy servers wait 60 s (D76) | ✅ fake-agent tests only |
| 9 | Read-only agents (`readOnly`) | ✅ enforced by fleet's lock around its shell (D168) | ✅ enforced by its sandbox | ✅ enforced by fleet's lock around the whole program (D168); its own rules did not hold its shell on 1.6.3 (measured) | ⚠️ by instruction only, flagged in the run |
| 9 | Workers start without inherited skills, plugins or configured MCP servers | ✅ off for all workers, helpers included. Claude's built-in plugins remain, including `AGENTS.md` integration | ⚠️ skills, installed plugins and configured MCP servers off. Codex Apps off too (D154). Shell network stays; no web-search tool on the pool (0.176.0, 2026-12-10). Use Claude or agy for search. Built-in `codex_worktrees` remains available | ⚠️ user and workspace skills visible in 1.5.28. A configured MCP process started with no exposed tools | ⚠️ personal skill discovery off in 1.4.28. Bundled, project and plugin skills and configured MCP servers can still load. See `fleet --skill muse` |
| 8 | Accounts: the proxy's pool, which picks the account per request (D66, D93); one run on named accounts with `fleet run --named-accounts` (D119) | ✅ named accounts: fake agent-accounts tests only | ✅ same | ✅ the pool, through the account bridge the console pinned (D155); no named accounts: they are refused at the call | ❌ own login only |
| 8 | Usage limit | ✅ moves account, or waits for the pool's reset | ✅ same | ✅ on the pool its "Individual quota reached" waits for the pool's antigravity reset (D155; fake-agent tests, from a live message); off the pool it waits for its reset (`agy /usage`) | ⚠️ waits for its reset (`muse usage`); a real limit not seen yet |
| 8 | Login failure | ✅ moves to another account | ✅ moves to another account | ⚠️ waits at its sign-in screen and the lead is told; the 1 s sign-in shown at every start is not told (D81) | ⚠️ waits at its sign-in screen and the lead is told |
| 8 | A mistyped model | ✅ off the pool, fails at once (D88; fake-agent tests, from its binary's words); on the pool, at the 2nd error while the pool is live | ✅ same (D88; fake-agent tests; on the pool from a live failure) | ⚠️ agy runs its default model instead; flagged | ✅ fails at once (D88; its words seen live) |
| 8 | A newer model of the same line the CLI lists replaces the old one wherever fleet chooses (defaults, step-down, profiles, picks); a model a call names is kept and said (D132) | ✅ `claude-<family>-<major>[-<minor>]`; tested on the real catalog, fake catalogs for the switch | ✅ `gpt-<version>-<family>`; `gpt-6.2-sol` and `gpt-6.2-astra` live in the catalog | ✅ `gemini-<version>-<family>-<effort>`, the effort kept or its closest; fake catalogs only | ✅ `muse-<family>-<version>`; fake catalogs only |
| 8 | Effort levels | low to max | minimal to max; `ultra` refused (D80) | low to max | none to max; `ultra` refused (D80) |
| 8 | Turning the runner's sandbox off for a step (`sandbox: 'danger-full-access'`) | ⚠️ nothing to turn off: fleet puts no sandbox around a Claude agent's commands, except with readOnly, where fleet's lock is the guarantee and `sandbox` is refused; otherwise `sandbox` is logged as having no effect | ✅ `--sandbox danger-full-access` (not live-tested) | ⚠️ per command only: its terminal sandbox is always on (no host network, no mise `latest` links), and `enableTerminalSandbox: false` in `--settings` does not turn it off; the agent runs a command outside it with `run_command`'s `BypassSandbox` set to true, which Auto mode clears itself (live-tested, wf_3d02aac552be; D121) | ⚠️ `--disable-sandbox` (D129): only what muse's classifier sees in a command still asks, so a write inside `python3 -c` goes through with no ask, where an `echo >` outside the folder asks (measured, muse 1.4.23) |
| 8 | The agent's shell reaches the network, a local database included | ✅ readOnly included (D168, measured on an empty settings folder) | ✅ readOnly included; fleet turns `sandbox_workspace_write.network_access` on unless the person's config turns it off (D168, measured on an empty settings folder) | ✅ 1.6.3 reached both, with empty settings too, and readOnly included (D168). On 1.5.x its terminal sandbox has no host network and cannot be turned off; a command leaves it with `BypassSandbox`, which asks (D121) | ✅ `--sandbox-network enabled` on every agent but `--yolo`, writes still sandboxed (D129, measured); the narrower `network.local_ports` breaks the shell on 1.4.23 |
| 8 | Agent's memory off | ✅ auto and org memory | ✅ memories feature off | has no memory | ✅ |
| 7 | Helpers (Claude Sonnet lookups) | ✅ | ✅ | ✅ (wf_fa62fdab8c9b) | ✅ (wf_fa62fdab8c9b) |
| 7 | Tokens, and the model that ran, on the agent's row | ✅ | ✅ | ✅ from its log; flagged when agy swaps in its default model | ✅ |
| 7 | Model guide (the core, bare `fleet --skill`, sends a lead to `fleet --skill models <kind>` for each kind it uses; `fleet --skill models`, `fleet --skill models <kind>`, `fleet models --kind`): picks per kind of work, starting at medium on the model each row names (the default model, unless the row names one for every lead: `general` and `implement` start every lead on `gpt-6.2-sol`, D139), with a step up, a cheaper cell and what does not pay, each as measured score, dollars and minutes; effort decided only on boards that measured every effort (D100, D103 to D105, D111 to D115); a kind no board measures (verify, judge, plan) starts at the default at medium, with the composite index's numbers (D140) | ✅ measured on most boards; Fable 5.2 has no SWE-Marathon cell, and Mythos 5.2 only one quality cell (Terminal-Bench 4.0 at max, no cost or time) | ✅ Sol 6.1, Terra 6.1 and Astra 6 measured on most boards; Sol 6.2 and Astra 6.2 are measured too since the research run of 2026-11-18 (the composite index, Terminal-Bench 4.0, FrontierCode, Bug Hunt, Briefcase and GDP.pdf), and their picks carry their own numbers; neither is on GDPval, on Terminal-Bench 4.0, FrontierCode, Briefcase and GDP.pdf their time is measured at max only, and `large-repo` keeps Sol 6.1 (D134, kept by Fitz after the investigation of D139); a later successor with no cell of its own is still picked as unmeasured, with its predecessor's numbers labelled as theirs (D132); quality on `fast` and `ultrafast` is not measured (D140) | ⚠️ Carbon is on 3 boards (Bug Hunt, the composite index, SWE-Marathon, which recorded no cost for it), Argon on 8; quota per step is unknown | ⚠️ Wonder and Wonder Full at medium or below are not measured (the default, `muse-wonder-1.0` medium, among them; D140): the public boards measure them at high and above; quota per step is unknown |
| 7 | `fleet check`'s advice on stderr, not a gate: each kind's start and step-up from the model guide, a missing kind, unknown or ignored options, and the page for each feature or other vendor's runner the script uses (D118); a step at xhigh or max with no kind, and four or more agents on one model at xhigh or max in one `parallel()`/`pipeline()` (D138); since D161 none of this is written in the run's log | ✅ the same for every runner; the lead's runner is found by its program's name among fleet's ancestors only, tested with fake leads, not live | ✅ same | ✅ same | ✅ same |
| 7 | **As a lead:** Skill pages: a short `SKILL.md` with one line per lead CLI, bare `fleet --skill` the core, `fleet --skill <topic>`, `models <kind>`, `all` (D118), with no herdr-core and no lead detected | ✅ same routes for every runner; the bootstrap tested with each of the four leads' environments (merge 5), not live | ✅ same | ✅ same | ✅ same; muse's warning (D82) first on every page |
| 7 | Finished run retention (`fleet prune` and after `fleet run` starts the engine), documented in `fleet --skill worktrees` | ✅ same local retention for every runner | ✅ same | ✅ same | ✅ same |
| 6 | Model list (`fleet models`): the ids, efforts and tiers each CLI accepts, refreshed nightly (D89) | ✅ read from the binary's model table when present. Otherwise the local CLIProxyAPI listing adds newer same-line IDs with inherited efforts and retains existing IDs. | ✅ `codex debug models`; its tiers joined with those of `~/.codex/models_cache.json`, every earlier listing and Fitz's sightings, as one listing has only its account's (D132) | ✅ `agy models`; the nightly run needs agy signed in | ⚠️ its model catalog cache, which muse rewrites when a session starts, so it is as fresh as muse's last start (no listing command; `muse model-profile show` accepts any name) |
| 6 | **As a lead:** the lead's model detected | ✅ | ✅ | ✅ from its open log | ✅ from its open session |
| 6 | **As a lead:** Lead step-down (agents get a cheaper model); a key covers its whole line and its target is the newest of its line (D132) | ✅ Fable to Opus | ✅ Astra to Sol (`gpt-6.2-astra` and `gpt-6-astra` leads both get `gpt-6.2-sol`) | ✅ same family at medium; a lead on agy's Claude or GPT models (never run by fleet) gets the default | ✅ wonder-full to wonder |
| 6 | Tier (ultrafast etc.) | ⚠️ none exists; noted in the run | ✅ on the pool, not guaranteed | ⚠️ ignored, noted | ⚠️ ignored, noted |

## On macOS

The rows above were tested on Linux. macOS runs the same features through its own programs (D170), tested on macOS 26.6 with real Claude Code agents, and with real agy agents outside a run. What differs there:

| Feature | On macOS |
|---|---|
| Read-only agents | `sandbox-exec` holds Claude Code's shell and the whole of agy. agy runs outside Auto mode, as its own sandbox cannot start in the lock. Codex holds its agents with its own sandbox. |
| Stuck-in-a-tool handling | CPU time, children and positions in open files. macOS shows no network bytes, so a tool that only waits on a socket for the whole window is restarted. |
| The agent's shell reaches the network | Claude Code, and agy with `readOnly`: yes. A writing agy agent is in Google's sandbox, which reached a web address (agy 1.6.4); a local database from there is not tested. |
| Accounts | A Codex thread's lock counts as held while another process has its file open. |
| Codex and Muse Code | Not tested on macOS. |

## Ramp 2 · Setup and repeated use

| Importance | Feature | Claude Code | Codex | agy | muse |
|---:|---|---|---|---|---|
| 5 | **As a lead:** Fleet skill installed by `install.sh` | ✅ `~/.claude/skills` | ✅ `~/.codex/skills` | ✅ `~/.gemini/config/skills` | ✅ reads `~/.claude/skills` |
| 5 | **As a lead:** Lead runs `fleet` without being asked each time | ✅ | ✅ | ✅ once `command(fleet)` is in agy's settings (configured per machine) | ⚠️ asks until the user picks "Always allow" once per command and folder; `fleet --skill` warns first (D82) |
| 4 | **As a lead:** `fleet rerun` | ✅ `/fleet` | ✅ `$fleet` | ✅ `/fleet` | ✅ `/fleet`, typed as keys |
