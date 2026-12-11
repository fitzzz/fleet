**Folders Claude has never seen.** Claude Code asks "Is this a project you created or one you trust?" in a folder
that neither it nor a folder above it was trusted in. On this machine your home folder is trusted, which covers
agents in folders under it: a Claude agent in a folder outside your home, such as one under `/tmp`, could be asked.
Every Claude worker starts with skills, installed plugins and MCP servers disabled, including those the repository
defines. Claude's built-in plugins remain. Enabling `runners.claude.permissionHook` also enables the person's hooks for normal workers (D152). Helpers and read-only workers keep all hooks off. Claude loaded the repository's `CLAUDE.md` in the live check. Pass any required `AGENTS.md` instructions explicitly when the repository does not import them. The same context rules apply to read-only workers and helpers.
If a step needs a skill, include its text or a readable path in the prompt. If it needs data normally reached
through an MCP tool, provide the data or a command the worker can use with its own permissions.

To check the effective plugin list, run `node /path/to/fleet/bin/check-claude-worker-plugins.mjs` in the worker's project from the engine's environment. For a named login, append the worker's account launcher and its arguments through the final `--`. The check applies the normal worker settings, prints `flagged:` for each enabled non-built-in plugin and exits nonzero for a leak or a failed inventory.

