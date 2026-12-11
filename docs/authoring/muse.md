### muse (Meta's Muse Code)

`runner: 'muse'`, or a model whose name starts with `muse-`, runs the agent on muse. Its default is
`muse-wonder-1.0` at `medium`; `muse-ember-1.0` is the cheap one. muse runs on its own login, so `accounts` throws and
the pool does not apply to it; a usage limit waits for the reset `muse usage --json` names, then carries on the same
session.

A muse agent trusts its working folder for that run, so its `AGENTS.md` and `.mcp.json` servers load.
Fleet disables personal skill discovery. Bundled, project and plugin skills and configured user or project MCP servers can still load. Pass the relevant skill text or a readable path in the
prompt so the step can find the exact instructions it needs. Its commands run in muse's sandbox, which has the network
(`--sandbox-network enabled`, D129), so a local database or a service on another port works without asking. A write
outside the working folder, `/tmp` and the agent's own folder is still blocked or asks. A command that has to leave
the sandbox asks, with muse's own LLM judge off, so you answer it with `fleet approve` and
`fleet deny` as for the other vendors. muse gives no reason with its prompt. A refused muse command is refused at
once, and fleet sends your reason straight after; the agent stays in its turn. A command of several stages can ask
for one stage at a time ("Stage 1/3", with the stage's argv): the notice names the stage, `fleet approve` allows that
stage only, a later stage that asks is a notice of its own, and `fleet deny` aborts the whole command (D91). muse's
own classifier also asks about some commands that stay in the sandbox, such as `find … -exec`, a `for` loop over
`$(…)` or `diff <(…)`; you answer those as any other. muse's own subagents, workflows,
reminder agents, question tool and memory are off. Its `TMPDIR` is the agent's own folder, which is how `fleet return`
writes from inside the sandbox. `permissions: 'bypass'` gives it `--yolo`. `sandbox: 'danger-full-access'` turns
muse's sandbox off for that agent (`--disable-sandbox`): a command can reach any file and the network, and only what
muse's classifier sees in a command still asks, so a write inside `python3 -c` goes through with no ask (measured).
muse's other `sandbox` values have no effect. A command it runs in the background ends
its turn, and muse starts a new one when the command ends; fleet waits, as for Claude Code's background commands.

