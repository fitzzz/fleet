---
name: swarm
description: Run a JavaScript workflow script that drives a fleet of live terminal agents of any vendor (Claude Code, Codex) through herdr-core, with the `swarm` command. Use only when the user asks for a workflow, a fleet, or multi-agent orchestration, invokes this skill (/swarm, $swarm), or a skill says to use one. Otherwise describe what a workflow would do and ask first.
---

# swarm

This skill drives the `swarm` command. Run `swarm --skill` and follow what it prints before you write a
script. It is the full reference: when a workflow is appropriate, the script API, outcomes, recovery
(`stallMs`, restarts), account failover (`--accounts`), and how to mix vendors.

A user who invoked this skill with a task has asked for a workflow: write the script, `swarm check` it,
`swarm run` it, tell them it started, and keep working until its `<swarm:end>` arrives.

**Models.** An `agent()` with no `model` or `profile` gets a default that swarm enforces. A
`claude-fable-5-1` lead gets `claude-opus-5-5` agents, a `gpt-6-astra` lead gets `gpt-6.1-sol`, any other
lead gets its own model, all at `medium` effort. An agent of the other vendor gets `claude-opus-5-5` or
`gpt-6.1-sol` at medium. With no lead model known, an agent gets `claude-opus-5-5`, or `gpt-6.1-sol` if it names
`runner: 'codex'`, at medium. Override per agent
with `model`, `effort`, `runner` or `profile`. The map is `stepDown` in `~/.config/swarm/config.json`;
`swarm profiles` prints it, and `swarm run` reports what it detected and applied.

**Patterns**, each with an example in `swarm --skill`: classify-and-act, fanout-and-synthesize, adversarial
verification, generate-and-filter, tournament, loop until done, perspective-diverse verify, multi-modal
sweep, completeness critic.
