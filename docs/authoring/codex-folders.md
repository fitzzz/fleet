**Folders Codex has never seen.** A Codex agent would stop at "Trust this folder?" in a git repository Codex
does not know. swarm starts every Codex agent trusting its own working folder (a worktree included) for that
session only, so it never stops there and nothing is saved. Trusting a folder lets its own `.codex/config.toml`
apply: it can change the approval policy and add hooks, while swarm's `--sandbox` and instructions
still win. A hook that this brings up for review is skipped, so it does not run, and the run logs a `flagged:` line.
MCP servers the folder defines are switched off for every Codex agent, with no prompt, because they run outside
Codex's sandbox: a cloned repository could otherwise start its own programs. Your own servers, from
`~/.codex/config.toml` and your plugins, stay on, unless the folder redefines one, which switches that one off too.
A `readOnly` agent takes none of that folder's hooks and no MCP servers at all.

