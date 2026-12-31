---
read_when: Read when changing the run lifecycle, runner integration, persisted state, workflow API, or Companion.
paths:
  - "bin/**"
  - "src/**"
  - "ui/companion/**"
  - "models/**"
  - "test/**"
checks:
  - "test/imports.test.mjs"
  - "test/no-linux-ties.test.mjs"
  - "test/platform-macos.test.mjs"
  - "test/e2e-replay.test.mjs"
  - "test/launch-contract.test.mjs"
  - "test/companion.test.mjs"
  - "test/companion-install.test.mjs"
---

# Architecture rules

## Ownership

| Boundary | Owner | Contract |
|---|---|---|
| CLI | `bin/fleet`, `src/cli.mjs` | Parse and validate commands, prepare launch or resume, expose status and control, and accept agent returns and helper requests. Keep agent handoff paths free of imports of the engine or agent state machine. |
| Run execution | `src/engine.mjs`, `src/sandbox.mjs`, `src/keys.mjs`, `src/journal.mjs`, `src/state.mjs` | One engine per run owns workflow execution, replay, locking, phase changes and durable state. The workflow runs in a JavaScript VM with the supplied API. Host I/O belongs behind that API. |
| Agents and terminal integration | `src/agents.mjs`, `src/hc.mjs`, `src/progress.mjs`, `src/permissions.mjs` | The engine's agent state machine interprets herdr-core events, vendor transcripts and result files, drives recovery, and relays permission prompts. The terminal host is reached through the hc adapter. |
| Vendor configuration | `src/runners/`, `src/config.mjs`, `src/accounts.mjs`, `src/lead.mjs` | Put vendor launch flags and settings in that vendor's runner file. Keep option resolution, account planning and lead defaults in their owning modules. Follow the vendor checklist in the [design](../DESIGN.md#where-a-vendors-code-lives) for transcript, prompt, model and lead support. Update the [capability matrix](../capabilities/matrix.md) in the same commit. |
| The system fleet runs on | `src/platform/` | Processes, their files, working folders, locks, a folder held open and what holds a readOnly agent. `linux.mjs` and `macos.mjs` export the same functions, and `index.mjs` picks one. Nothing else reads `/proc` or runs `ps`, `lsof` or `caffeinate`. See [D170](../decisions/D170.md). |
| Delivery | `src/notify.mjs` | The outbox and watcher deliver to the lead, including after engine death. |
| Companion | `ui/companion/` | Render runs and send CLI commands on each run's machine. Discover the runs directory through `fleet paths --json`. The panel may present a derived visual state. Run outcomes, recovery and durable changes belong to the engine and CLI. |
| Model data and documentation | `models/`, `src/models*.mjs`, `src/model-guide.mjs`, `src/skill-pages.mjs`, `src/decisions.mjs` | Keep model listings, evidence, recommendations, and generated views traceable to their inputs. Edit the skill's segments under `docs/authoring/` and regenerate `docs/AUTHORING.md`. Add each decision under `docs/decisions/` and regenerate its index. |

## Invariants

- The engine outlives the lead. Agent terminals belong to the engine. Its lock, child ownership and watcher prevent overlapping execution and clean up after a stop or crash. The valid result file can settle an agent even with no terminal status reports. Startup idle at turn zero cannot settle one. See [Engine](../DESIGN.md#engine) and [Recovery](../RECOVERY.md).
- A resume replays the workflow against recorded keyed outcomes. Preserve deterministic keys, lane boundaries, accepted result schemas and old run records. `fleet amend` changes future phases under its executed-prefix guard. Maintain the compatibility aliases and precedence in [D146](../decisions/D146.md) and the amendment contract in [D147](../decisions/D147.md).
- `fleet return` validates the agent's result schema before handing it to the engine. Helper requests use the same per-agent directory boundary and share the run's concurrency accounting. Worktree cleanup follows git evidence and preserves work with uncommitted or unmerged changes. See [D51](../decisions/D51.md) and [D137](../decisions/D137.md).
- Keep runner-specific trust, permissions and `readOnly` enforcement in the launch and recovery path. Identify supported prompts using the full command and stage, then answer the current prompt only. Preserve the limits documented in the [capability matrix](../capabilities/matrix.md). See [D39](../decisions/D39.md) and [D117](../decisions/D117.md).
- Read what the system does not say as unknown, never as free, dead or finished: keep the worktree, leave the agent alone, approve nothing. Run `npm test -- --as-macos` after a change to `src/platform/`, the lock or tool-stall handling. See [D170](../decisions/D170.md).
- Keep the implementation under the repository's MIT license. Reproduce only the behavior needed from other tools and use the repository's own implementation. See [D1](../decisions/D1.md).
- Edit, verify and commit in a dedicated worktree. Syntax-check every `.mjs` under `src/`. The lead updates the live checkout by fast-forward of a finished, tested commit. Run the Companion installer from that checkout after merge. The ordinary installer reuses the recorded base and layout switching requires `--activate`. See [D120](../decisions/D120.md) and the [loop ledger](../operations/human-in-the-loop.md).
