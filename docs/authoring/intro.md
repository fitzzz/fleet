# Writing and running swarm workflows

swarm runs a JavaScript script that starts and steers real terminal agents through herdr-core.
Each `agent()` call is a separate live Claude Code, Codex, agy (Google's Antigravity CLI) or muse (Meta's Muse
Code) process in its own `hc` terminal, so you can mix vendors, watch any agent, and attach to one.

## When to start one

A workflow spends real tokens across many agents. **Workflows are opt-in.** Start one only when:

- the user asked for a workflow, a fleet, or orchestration in their own words,
- the user named a saved workflow, or
- a skill or command you are following says to use one.

Otherwise, describe what the workflow would do and roughly how many agents it would start, and ask
first. Do not start one because the task looks large.

