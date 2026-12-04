**Folders Claude has never seen.** Claude Code asks "Is this a project you created or one you trust?" in a folder
that neither it nor a folder above it was trusted in. On this machine your home folder is trusted, which covers
agents in folders under it: a Claude agent in a folder outside your home, such as one under `/tmp`, could be asked.
Claude Code then asks about each MCP server from a `.mcp.json` in the working folder or any folder above it
("New MCP server found in this project"), and nobody answers. fleet declines those servers for every Claude agent,
with no prompt, read from those files at each start: they run outside any sandbox, and a folder's own
`.claude/settings.json` can otherwise start them without asking. Your own servers (`~/.claude.json`, your plugins,
claude.ai connectors) stay on. A `readOnly` agent runs no MCP servers at all. Measured with Claude Code 2.1.321 (D52).

