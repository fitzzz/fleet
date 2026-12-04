### agy (Google's Antigravity CLI)

`runner: 'agy'`, or a model whose name starts with `gemini-`, runs the agent on agy (`agy models` lists them). Its
default is `gemini-4-carbon-medium`. An agy model's name carries its effort (`gemini-3.8-flash-low`); a family's bare
name (`gemini-4-carbon`) takes `effort`, and an effort that contradicts the name throws at the call. Its `claude-*`
and `gpt-*` models are refused for their own runners. A tier is ignored and logged. agy runs on its own
login: `accounts` throws and the pool does not apply; a usage limit waits for the reset `agy -p /usage` names, then
resumes the conversation.

An agy agent runs in `--mode auto`: edits and the commands agy counts as safe run by themselves, and anything else
asks, which you answer with `fleet approve` and `fleet deny` as for the other vendors (`fleet --skill permissions`).
It runs as a custom agent, `fleet-worker`, written into its own folder: no subagents, no question tool, and none of
your or the folder's MCP servers, hooks, skills, plugins or rules (`AGENTS.md`, `GEMINI.md`); its tools are
`read_file`, `edit_file`, `write_file`, `run_command`, `manage_task` and `search_web`. Its terminal sandbox is always
on (`sandbox` has no effect, D121), with no host network, and hides your home but the working folder, its own and
fleet (read-only). To reach a server on this machine or run agent-browser, have it set `run_command`'s
`BypassSandbox` to true for that command (a tool setting, not an env var); Auto mode clears it itself. A command
past agy's 10 s foreground wait becomes a background task (`manage_task`), handled as Claude Code's are.
`permissions: 'bypass'` gives it `--dangerously-skip-permissions`.

