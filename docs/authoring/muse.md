### muse (Meta's Muse Code)

`runner: 'muse'`, or a model whose name starts with `muse-`, runs the agent on muse. Its default is
`muse-wonder-1.0` at `medium`; `muse-ember-1.0` is the cheap one. muse runs on its own login, so `accounts` throws and
the pool does not apply to it; a usage limit waits for the reset `muse usage --json` names, then carries on the same
session.

A muse agent trusts its working folder for that run, so the folder's own `.mcp.json` servers start (Fitz's choice),
and its `AGENTS.md`, skills and plugins load. Its commands run in muse's sandbox, and one that has to leave it (the
network, a path outside the folder) asks, with muse's own LLM judge off, so you answer it with `swarm approve` and
`swarm deny` as for the other vendors. muse gives no reason with its prompt. A refused muse command is refused at
once, and swarm sends your reason straight after; the agent stays in its turn. A command of several stages can ask
for one stage at a time ("Stage 1/3", with the stage's argv): the notice names the stage, `swarm approve` allows that
stage only, a later stage that asks is a notice of its own, and `swarm deny` aborts the whole command (D91). muse's own subagents, workflows,
reminder agents, question tool and memory are off. Its `TMPDIR` is the agent's own folder, which is how `swarm return`
writes from inside the sandbox. `permissions: 'bypass'` gives it `--yolo`. A command it runs in the background ends
its turn, and muse starts a new one when the command ends; swarm waits, as for Claude Code's background commands.

