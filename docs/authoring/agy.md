### agy (Google's Antigravity CLI)

`runner: 'agy'`, or a model whose name starts with `gemini-`, runs the agent on agy (`agy models` lists them). Its
default is `gemini-4-carbon-medium`. An agy model's name carries its effort (`gemini-3.8-flash-low`); a family's bare
name (`gemini-4-carbon`) takes `effort`, and an effort that contradicts the name throws at the call. agy also offers
Claude and GPT models; swarm refuses them at the call (`claude-*`, `gpt-*` on agy), since those run on their own
runners. agy has no tier: one given is ignored and logged, as on Claude. agy runs on its own login, so `accounts`
throws and the pool does not apply to it; a usage limit waits for the reset `agy -p /usage` names, then carries on
the same conversation.

An agy agent runs in `--mode auto`: edits and the commands agy counts as safe run by themselves, and anything else
asks, which you answer with `swarm approve` and `swarm deny` as for the other vendors (`swarm --skill permissions`). It
runs as a custom agent, `swarm-worker`, written into its own folder: no subagents, no question tool, and none of
your own or the folder's MCP servers, hooks, skills, plugins or rules (`AGENTS.md`, `GEMINI.md`); its tools are
`read_file`, `edit_file`, `write_file`, `run_command`, `manage_task` and `search_web`. Its terminal sandbox is
always on and hides your home folder from its commands, except its working folder, its own agent folder and swarm
itself, read-only. A command longer than agy's 10 s foreground wait becomes a background task, which the agent can
check with `manage_task`; swarm treats it as Claude Code's background commands. `permissions: 'bypass'` gives it
`--dangerously-skip-permissions`. `sandbox` has no effect on it.

