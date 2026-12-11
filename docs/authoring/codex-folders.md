**Folders Codex has never seen.** A Codex agent would stop at "Trust this folder?" in a git repository Codex
does not know. fleet starts every Codex agent trusting its own working folder (a worktree included) for that
session only, so it never stops there and nothing is saved. Trusting a folder lets its own `.codex/config.toml`
apply, including its approval policy, while fleet's `--sandbox` and instructions still win. Hooks are off (D152).
Every Codex worker starts with skills, plugins and configured MCP servers disabled, including those the repository
defines. Codex Apps stays on for web search (D144). Connected apps can also read or act on their own services,
subject to their permissions. The built-in `codex_worktrees` tools are separate from configured MCP servers.

