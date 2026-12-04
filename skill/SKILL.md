---
name: fleet
description: Run a JavaScript workflow script that drives a fleet of live terminal agents of any vendor (Claude Code, Codex, agy, muse) with the `fleet` command. Use only when the user asks for a workflow, a fleet, or multi-agent orchestration, invokes this skill (/fleet, $fleet), or a skill or command they asked you to follow says to use one. Otherwise describe what a workflow would do and ask first.
---

# fleet

Run `fleet --skill` and follow what it prints before you write a script. It is the short guide to writing, checking, running and reporting a workflow, and it says which topic to read for anything more (`fleet --skill <topic>`). Do not read the full reference unless you need it.

When the person asks for a review, an audit or a judgement, those agents get the person's whole request. Never narrow it to what you think they want: "Do not narrow reviewers and judges" in the guide says how.

Before that first command, apply the line for your own CLI:

- **Claude Code:** run `fleet` as any shell command.
- **Codex:** `fleet --skill`, `check`, `status` and `result` work in your sandbox. Run `fleet run`, `resume`, `summary`, `stop`, `skip`, `retry`, `rerun`, `approve` and `deny` each as a command of its own, with `sandbox_permissions: "require_escalated"` from the first try.
- **agy:** your sandbox cannot see `fleet`. Run every `fleet` command outside it, with `BypassSandbox` set to true.
- **muse:** your sandbox cannot reach what `fleet` talks to. Run every `fleet` command outside it, with `sandbox_permissions: "require_escalated"`. If the first line `fleet --skill` prints starts with ⚠️, put that line, word for word and in bold, at the top of your first reply, before you write or run anything.

Run `fleet` by name with plain arguments, no `$(...)`, so the person's own allow rule can match. Do not change their permission settings.
