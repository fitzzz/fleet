---
read_when: Read when naming a workflow concept, a CLI command, a state record, or text in the Companion.
paths:
  - "src/**"
  - "docs/authoring/**"
  - "ui/companion/**"
  - "workflows/**"
  - "models/**"
checks:
  - "test/compat-fleet.test.mjs"
  - "test/skill-pages.test.mjs"
  - "test/companion.test.mjs"
---

# Naming

Use the same terms in prompts, commands, state, the Companion and documentation. The product and command are **fleet**. Keep `swarm` in historical decisions, literal compatibility names and the paths that still accept them. Preserve the compatibility entry points described in [D146](../decisions/D146.md).

| Context | Term | Meaning | Avoid synonyms |
|---|---|---|---|
| Authoring | Workflow | A JavaScript script with metadata and a sequence of steps. A saved workflow has a name in the registry. | Job, playbook |
| Execution | Run | One execution of a workflow, with its own id and durable run directory. A resume continues that run. | Workflow instance in user-facing copy, session |
| Execution | Lead | The invoking agent that authors or starts the workflow and receives its results and attention messages. | Supervisor, engine |
| Execution | Engine | The Node process in its own herdr-core terminal that executes one run. | Lead, panel, daemon |
| Execution | Agent | A terminal agent the engine starts for work submitted by the workflow or by another agent. The script's `agent()` is an agent call. | Worker in UI copy, process, runner |
| Execution | Helper | An opt-in, read-only agent launched by the engine on behalf of another agent. | Vendor-native subagent, sidecar |
| Execution | Phase | A named part of a run, declared in metadata and reported in run state. A step is work in the script that may belong to a phase. | Stage (keep for stages of shell commands), batch |
| Execution | Attempt | An agent start within one call's recovery history. A terminal and a vendor session can have different lifetimes. | Run, call |
| Execution | Result | The value delivered by an agent or returned by a workflow. A summary is the short prose the lead writes for the result card. | Report for all result values, transcript |
| Execution | Attention message | A `<fleet:attention>` message for a lead that can act while the run continues. The end message uses `<fleet:end>`. | Push, alert for all messages |
| Execution | Return | The agent action `fleet return` that delivers text or schema-checked JSON. | Complete a run, send a summary |
| Execution | Resume | Continue an existing run using its journal. `fleet rerun` asks the lead to start the workflow again. | Rerun for a resume, retry for a run |
| Isolation | Worktree | A Git checkout used to isolate work at launch. The worktree can be retained with its branch and swept after integration. | Folder, clone, sandbox |
| Runner selection | Runner | The implementation used to launch an agent, built-in or custom. A runner kind identifies its vendor implementation, such as `codex`. | Agent, model |
| Model selection | Kind of work | The work classification carried by an agent call's `kind`, such as `implement` or `review`. | Runner kind, vendor, phase |
| Model selection | Pick | The model and effort recommendation for a kind of work and a column of the guide. | Profile, model default |
| Model selection | Profile | A named configuration preset for an agent call. | Kind, pick, runner kind |
| Model selection | Model, effort, tier | The model id, reasoning effort and service tier are separate options. | Using speed or level for all three |
| Accounts | Pool | The proxy chooses the account per request. A named account is an explicit pin. | Profile, fixed account for a pooled run |
| Terminal adapter | herdr-core | The host that runs the engine and agent terminals. `hc` is its command. | herdr-app, panel |
| UI | Companion | The fleet integration for herdr-app. Its panel displays runs and agents, its bar exposes controls, and its start popup launches saved workflows. | Engine, console, workflow runner |
| UI | Panel row | A visible run, phase or agent entry. A helper appears beneath its requesting agent. | Terminal when referring to the display itself |
