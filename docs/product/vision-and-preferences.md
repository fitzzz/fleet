---
read_when: Read when changing product behavior or model guidance and determining which choices Fitz has already made.
paths:
  - "docs/decisions/**"
  - "docs/authoring/**"
  - "models/**"
  - "src/cli.mjs"
  - "src/agents.mjs"
  - "ui/companion/**"
checks:
  - "test/decisions.test.mjs"
  - "test/model-guide.test.mjs"
  - "test/skill-pages.test.mjs"
---

# Vision and preferences

## Stated human preferences (locked)

The entries summarize the stated part of each decision. In records marked “stated, inferred,” the record identifies which implementation details were inferred. Follow the linked record for context and the later decision when a choice has changed.

### Workflow and runner behavior

- **Stated.** Rebuild the needed dynamic-workflow behavior with fleet's own code. Support saved named workflows from the first version and allow Claude Code and Codex agents in the same script. [D1](../decisions/D1.md), [D2](../decisions/D2.md), [D3](../decisions/D3.md)
- **Stated.** Support agy and muse as agents and leads, including token reporting for agy. Keep as much feature parity between the four runners as each vendor allows and update the matrix with each capability change (2026-11-12). [D70](../decisions/D70.md), [D71](../decisions/D71.md), [D72](../decisions/D72.md), [Capability matrix](../capabilities/matrix.md)
- **Stated.** Use fleet as the product name and keep existing swarm invocations working. [D146](../decisions/D146.md)
- **Stated.** Make launches visible. Avoid folder-trust interruptions and name terminals for people, using the workflow name or agent label. [D7](../decisions/D7.md), [D28](../decisions/D28.md), [D29](../decisions/D29.md)
- **Stated.** Provide seeded shuffling and let scripts query their agent failures. [D24](../decisions/D24.md), [D25](../decisions/D25.md)
- **Stated.** Let a lead amend the unstarted phases of a running run. After more than ten runs of one workflow from a lead in ten minutes, advise combining them into a workflow with parallel work. Keep the advice non-blocking. [D147](../decisions/D147.md), [D149](../decisions/D149.md)
- **Stated.** Ask the person whether to keep or increase the run's cap when the contemplated simultaneous agent count exceeds it and the person has yet to choose a cap. [D131](../decisions/D131.md)
- **Stated.** Opt in to helpers per agent for cheap reading and searching. Helpers run as regular fleet terminals, appear beneath the asking agent, and use Claude Sonnet with medium as the default effort. Limit the tree to the script's agents and their helpers. [D51](../decisions/D51.md)

### Permission, isolation and recovery

- **Stated.** Support read-only agents on Claude Code and Codex. Keep Codex agents from starting repository-provided MCP servers. Keep network access and Codex Apps available to read-only Codex agents for live web research. [D23](../decisions/D23.md), [D39](../decisions/D39.md), [D143](../decisions/D143.md), [D144](../decisions/D144.md)
- **Stated.** Strip inherited skills, plugins and configured MCP servers from workers. The lead passes each worker its required skills and files explicitly. The preview records the measured limits for each vendor. [D153](../decisions/D153.md)
- **Stated.** Give agents fresh context from the spawning agent, without loading the person's personal rules. Disable Claude agents' auto-memory and leave muse's personal settings intact when choosing the agent's model and effort. [D69](../decisions/D69.md), [D124](../decisions/D124.md), [D145](../decisions/D145.md)
- **Stated.** Use Carbon medium as agy's default, with routine work in Auto and agent-specific settings. Default muse to Wonder medium, let it ask the lead for exceptions. Muse trusts the workspace and can start the folder's MCP servers (D71, still measured in 1.4.28). Give muse's shell network access and retain its classifier's permission prompts. [D70](../decisions/D70.md), [D71](../decisions/D71.md), [D129](../decisions/D129.md)
- **Stated.** Let the lead answer recognized permissions, with five minutes to intervene. Let Claude's optional answering hook ship off by default, with Codex and muse on screen-based handling. Warn muse leads about approvals at the start of the skill. [D56](../decisions/D56.md), [D82](../decisions/D82.md), [D127](../decisions/D127.md)
- **Stated.** Keep investigation of agy and muse command permissions separate from actual edits to Fitz's settings, which require asking him. [D75](../decisions/D75.md)
- **Stated.** Run through the proxy pool by default in Fitz's setup and teach the pool in lead-facing material. Allow a run to opt into named accounts and allow an agent to supply its own account order under that mode. [D50](../decisions/D50.md), [D66](../decisions/D66.md), [D93](../decisions/D93.md), [D119](../decisions/D119.md)
- **Stated.** Recover like Claude Code with account failover as available. Restart stalled tools and keep agents moving through ordinary API errors. Wait one minute for agy's busy servers. Fail at the first OpenAI cybersecurity content flag and fail promptly on an invalid model. [D8](../decisions/D8.md), [D36](../decisions/D36.md), [D76](../decisions/D76.md), [D77](../decisions/D77.md), [D88](../decisions/D88.md), [D148](../decisions/D148.md)
- **Stated.** Measure agy and muse login and API failure handling with cheap isolated runs that leave personal settings alone. For usage limits, test the vendors' actual messages and check their usage commands against real output. [D73](../decisions/D73.md), [D74](../decisions/D74.md)
- **Stated.** Tell the lead immediately when an agent has failed for good or when the script hits the agent cap. Report long usage-limit waits once per provider per wait. Surface an unfamiliar dialog as blocked so someone can intervene. [D84](../decisions/D84.md), [D85](../decisions/D85.md), [D87](../decisions/D87.md), [D95](../decisions/D95.md)
- **Stated.** Sweep retained finished worktrees and their branches after their work is on main and the checkout is clean. [D137](../decisions/D137.md)

### Companion and communication

- **Stated.** Choose the UI through the three-way tournament. Fitz selected the Companion on 2026-11-06. Show runs for each machine with a space in the window and route actions to the run's machine. [D4](../decisions/D4.md), [D26](../decisions/D26.md), [Design](../DESIGN.md#ui-companion)
- **Stated.** Use distinct end and attention tags in the lead's terminal. The end message names the models that actually ran. Use ntfy for critical alerts, starting with added or removed catalog models. [D21](../decisions/D21.md), [D22](../decisions/D22.md), [D89](../decisions/D89.md), [D90](../decisions/D90.md), [D108](../decisions/D108.md)
- **Stated.** Keep the launch notice collapsed by default, fix the top run's header above the scrolling area, and let its header fold and unfold the run. Match panel text size to the terminal. Minimize pane resizing. [D31](../decisions/D31.md), [D34](../decisions/D34.md), [D41](../decisions/D41.md), [D42](../decisions/D42.md)
- **Stated.** Write the result card for the person, with the intention first, brief plain prose and real caveats in the sentences. Use a dim status line, a JSON disclosure on that line and soft spacing. Include the end time on completed runs. [D33](../decisions/D33.md), [D62](../decisions/D62.md)
- **Stated.** Provide rerun. Show the lead's location as space and tab, and display the run name in the requested yellow without bold. [D43](../decisions/D43.md), [D44](../decisions/D44.md), [D45](../decisions/D45.md)
- **Stated.** Use the full-color Spark grid in the panel header and its matching mark for the engine in agent lists. Use the OpenAI mark on Codex rows. Fitz chose his Zerg picture for the historical swarm product icon. [D35](../decisions/D35.md), [D40](../decisions/D40.md), [D47](../decisions/D47.md), [D65](../decisions/D65.md)
- **Stated.** Show compact effort bars with the model name beside the vendor mark. Give agent labels more room and show agents newest first within each phase. [D32](../decisions/D32.md), [D48](../decisions/D48.md), [D49](../decisions/D49.md), [D60](../decisions/D60.md), [D94](../decisions/D94.md)
- **Stated.** Keep finished runs visible and stop polling them constantly. Close a phase opened by its agents once the script has moved past it and those agents finish. Fitz also flagged the misleading display of untaken phases during a research run. [D61](../decisions/D61.md), [D92](../decisions/D92.md), [D126](../decisions/D126.md)

### Model guidance and research

- **Stated.** Derive unnamed agent defaults from the lead's model stepped down. Update fleet-selected models to newer models of the same line and gather evidence on the successors. Keep Sol 6.1 for large-repo work. [D19](../decisions/D19.md), [D132](../decisions/D132.md), [D134](../decisions/D134.md), [D139](../decisions/D139.md)
- **Stated.** Let Claude requests carry a tier and report when it has no effect. Provide successful help on every command. Refuse ultra for Codex and muse. Keep standard tier free of the tier-guarantee warning. [D63](../decisions/D63.md), [D80](../decisions/D80.md), [D141](../decisions/D141.md)
- **Stated.** Give leads a short core and fetch detail on demand. Fit Fitz's requested rules into the core by raising its cap as needed. Give reviewers and judges the full scope he asked for, without artificial restrictions inferred by the lead. [D118](../decisions/D118.md), [D128](../decisions/D128.md)
- **Stated.** Catalog the model ids each CLI supports, refresh nightly and notify Fitz about additions and removals. Provide a model effectiveness summary and keep the actionable guide in the skill. Keep research rows in the repository, expose a workflow to rerun research, and include speed alongside quality and cost. [D89](../decisions/D89.md), [D97](../decisions/D97.md), [D100](../decisions/D100.md), [D102](../decisions/D102.md), [D103](../decisions/D103.md), [D106](../decisions/D106.md)
- **Stated.** Start at medium and pay for higher effort where the evidence supports it. Decide effort from boards measuring every effort. Use the current guide for fleet's own review work. [D99](../decisions/D99.md), [D111](../decisions/D111.md), [D112](../decisions/D112.md)
- **Stated.** Use Sol 6.2 medium for general and implementation work across leads, with Astra 6.2 medium as the step up. Use Opus 5.5 medium for judging alone and for synthesis, Opus 5.5 high alone for merge checks, and Terra 6.1 medium for browsing and extraction unless speed is requested. Fitz selected Astra 6.2 for the Codex planning step up and kept Fable high for the Claude planning step up at the time. [D130](../decisions/D130.md), [D139](../decisions/D139.md), [D140](../decisions/D140.md)
- **Stated.** Parallelize independent research steps and reconsider model and effort when a step fans out. Take the research workflow's choices from the latest guide. Fitz picked Fable 5.2 medium for the proposer at the time. D140 subsequently tied that role to the plan start after removal of the in-house eval. [D135](../decisions/D135.md), [D136](../decisions/D136.md), [D138](../decisions/D138.md), [D140](../decisions/D140.md)
- **Stated.** Remove the in-house eval altogether. Its earlier opt-in import, parallel execution and the initial approval relying on it are historical. [D125](../decisions/D125.md), [D133](../decisions/D133.md), [D140](../decisions/D140.md)

### Maintainer workflow

- **Stated (2026-11-11).** Protect the live checkout by doing edits and tests in dedicated worktrees. Install Companion changes from merged code.
- **Stated (2026-12-07).** Ship verified changes implementing stated decisions or fixing verified bugs through the lead without a review card for Fitz. Fitz retains new direction, undecided choices, outward-facing actions he has yet to approve, and spending. [D150](../decisions/D150.md), [Loop ledger](../operations/human-in-the-loop.md)

### Earlier stated choices

- **Stated, superseded.** Fitz kept an xhigh council, Opus 5.5 high builders, Astra xhigh review and Fable 5.2 medium cleanup in the research workflow before it moved to the current guide's picks. [D115](../decisions/D115.md), [D138](../decisions/D138.md)
- **Stated, superseded.** The original name was swarm. Agent-accounts was expected to be used before the proxy pool became the lead-facing route. Routine run pushes were requested before ntfy was reserved for critical alerts. [D20](../decisions/D20.md), [D146](../decisions/D146.md), [D30](../decisions/D30.md), [D66](../decisions/D66.md), [D46](../decisions/D46.md), [D90](../decisions/D90.md)
- **Stated, since revised.** Fitz approved Terra 6.1 max for initial review and a Sol 6.1 max large-codebase steering audit with a second Terra 6.1 max pass on the evidence then available. Use the current review row, and preserve the later Sol 6.1 large-repo decision. [D98](../decisions/D98.md), [D99](../decisions/D99.md), [D134](../decisions/D134.md), [D139](../decisions/D139.md)

## Console implementation decision

The console requested that the Companion installer reuse the recorded base layout. [D120](../decisions/D120.md)

## Exploratory ideas

- **Exploratory, retired.** Per-cell Q, E and S scores on 1–10 scales were an idea. The current guidance uses measured ladder comparisons for effort choices. [D101](../decisions/D101.md), [D111](../decisions/D111.md)
- **Exploratory, left undecided in its record.** Switching code defaults to the pool and removing named-account support was a lead recommendation. A later decision explicitly added per-run named accounts. [D93](../decisions/D93.md), [D119](../decisions/D119.md)
- **Exploratory.** Fitz suggested a short cache while describing lag on a tab with hundreds of runs. His stated requirements were responsiveness, current information, and keeping finished runs visible without polling them constantly. [D61](../decisions/D61.md)
