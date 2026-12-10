// Claude Code's launch: its settings for a readOnly agent, the MCP servers and outer CLAUDE.md files a folder brings,
// and its argv. Moved verbatim from agents.mjs (Astra council plan, step 1.4).
import { readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { shellWord } from '../config.mjs';

// What a readOnly agent runs with, all of it measured against real agents (see `fleet --skill readonly`, from
// docs/authoring/readonly.md):
// - Claude: only these built-in tools, and Claude Code's own sandbox around Bash. Bash cannot leave the
//   sandbox, and with no working sandbox Claude refuses to start. The sandbox lets Bash write to the
//   working directory and to Claude's temp folder unless told otherwise, and a deny beats an allow, so
//   a working directory that holds the agent's folder cannot work.
// - Both: no MCP servers. They run outside the sandbox and can write anywhere. Claude has a flag for
//   it. Codex does not: mcp_servers={} merges, and leaves them all there. Plugins and apps go with
//   these features, and every server it lists is switched off by name. `.enabled=false` alone is not
//   enough for a server from the folder's own .codex/config.toml: Codex then refuses to start, so each
//   gets a whole stand-in entry of its own transport. Hooks are off too: they run outside the sandbox.
const CLAUDE_READ_ONLY_TOOLS = 'Bash,Read,WebFetch,WebSearch';
const globLiteral = (path) => path.replace(/[\\*?[\]{}()!+@]/g, '\\$&');

// The person's own CLAUDE.md (~/.claude/CLAUDE.md, or under CLAUDE_CONFIG_DIR) and what it imports: their rules for their own
// sessions, not a worker's. A worker gets the repository's instructions and its lead's brief only (Fitz, 2026-12-02,
// D145). Measured: with it in claudeMdExcludes a worker no longer had the person's rules; login, settings and hooks stay.
export const personalClaudeMd = () => globLiteral(join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'CLAUDE.md'));

const claudeReadOnlySettings = (cwd, agentDir) => JSON.stringify({
  claudeMdExcludes: [personalClaudeMd()],
  disableAllHooks: true,
  sandbox: {
    enabled: true,
    failIfUnavailable: true,
    autoAllowBashIfSandboxed: true,
    allowUnsandboxedCommands: false,
    filesystem: { denyWrite: [cwd], allowWrite: [agentDir] },
  },
});

// The MCP servers a Claude agent's working folder brings, to switch off (D52): Claude Code takes a
// .mcp.json from the working folder and every folder above it (measured one above a repository's root),
// asks about each new one in a dialog nobody answers, and starts without asking any the folder's own
// .claude/settings.json enables. Read at every start, since agents can change these files. A file that
// is not JSON is skipped: Claude Code ignores it too (measured). A folder reached through a symlink is
// walked up both its paths, the one as given and the physical one, since which of them Claude Code walks
// is not measured.
export function claudeFolderServers(cwd) {
  const names = new Set();
  const starts = [resolve(cwd)];
  try {
    starts.push(realpathSync(cwd));
  } catch {}
  for (const start of new Set(starts)) {
    for (let dir = start; ; dir = dirname(dir)) {
      try {
        const servers = JSON.parse(readFileSync(join(dir, '.mcp.json'), 'utf8'))?.mcpServers;
        if (servers && typeof servers === 'object') for (const name of Object.keys(servers)) names.add(name);
      } catch {}
      if (dirname(dir) === dir) break;
    }
  }
  return [...names].sort().map((name) => ({ name }));
}

// A worktree agent's folder sits inside the folder it was made from (<top>/.herdr/worktrees/<name>), and Claude Code loads
// the CLAUDE.md of every folder above its own. Those outer files are the same repository's, at whatever the outer folder has,
// and one that imports a file from its own folder (`@AGENTS.md`) makes Claude Code ask "Allow external CLAUDE.md file
// imports?" whenever that folder is not the repository's main checkout (D95, measured with Claude Code 2.1.322: a worktree
// nested in a linked worktree asks, one nested in the main checkout does not). The agent's worktree has its own copy, so
// Claude Code is told not to load the outer ones: the folders from the worktree's parent up to <top>, as claudeMdExcludes,
// whose entries are picomatch patterns (measured: no dialog then).
export function outerClaudeMd(worktree, top) {
  const dirs = [];
  for (let dir = dirname(worktree); ; dir = dirname(dir)) {
    dirs.push(dir);
    if (dir === top || dir === dirname(dir)) break;
  }
  return dirs.flatMap((dir) => ['CLAUDE.md', 'CLAUDE.local.md', join('.claude', 'CLAUDE.md')].map((file) => globLiteral(join(dir, file))).concat(`${globLiteral(join(dir, '.claude', 'rules'))}/**`));
}

// Claude Code's part of buildRunnerArgv (see runners/index.mjs).
export function claudeArgv({ start, resolved, opts, bypass, claudeSession, fleet, cwd, agentDir, mcpServers, claudeMdExcludes, helpers, hook = null, prompt }) {
  return [
    ...start,
    ...(resolved.model ? ['--model', resolved.model] : []),
    ...(resolved.effort ? ['--effort', resolved.effort] : []),
    ...claudeSession,
    ...(bypass ? ['--permission-mode', 'bypassPermissions'] : []),
    // The folder's own .claude settings could add hooks, which run outside the sandbox: user settings only.
    ...(opts.readOnly ? ['--settings', claudeReadOnlySettings(cwd, agentDir), '--setting-sources', 'user', '--strict-mcp-config', '--tools', CLAUDE_READ_ONLY_TOOLS] : []),
    // The folder's own MCP servers (see claudeFolderServers): listed here, they neither ask nor start,
    // whatever the folder's settings say, and the person's own servers and plugins stay on (measured). And a worktree
    // agent's outer CLAUDE.md files (see outerClaudeMd), which would otherwise ask about their imports (D95).
    // With runners.claude.permissionHook (step 2.5, off by default), also a PermissionRequest hook that hands Claude
    // Code's permission request to the lead through fleet permission-hook (D123): in the same one object, never a
    // second --settings. It fires only where Claude Code would show its dialog. A readOnly agent, helpers among them,
    // keeps the screen.
    ...(!opts.readOnly ? ['--settings', JSON.stringify({
      ...(mcpServers.length ? { disabledMcpjsonServers: mcpServers.map((server) => server.name) } : {}),
      ...(claudeMdExcludes.length ? { claudeMdExcludes } : {}),
      // No hooks of the person's (Fitz, 2026-12-10, D152). Claude Code has one switch for every hook, fleet's own
      // permission hook included, so with runners.claude.permissionHook on (off by default) the person's hooks run too.
      ...(hook ? {} : { disableAllHooks: true }),
      ...(hook ? { hooks: { PermissionRequest: [{ matcher: '*', hooks: [{ type: 'command', command: `${shellWord(fleet)} permission-hook ${hook.waitMs}`, timeout: hook.timeout }] }] } } : {}),
    })] : []),
    // The command as the prompt spells it, and the path as it is, should Claude match the words.
    '--allowedTools', ...new Set((helpers ? ['return', 'helper'] : ['return']).flatMap((command) => [`Bash(${shellWord(fleet)} ${command}:*)`, `Bash(${fleet} ${command}:*)`])),
    // AskUserQuestion: nobody is watching this agent. Claude Code denies it to its subagents too.
    '--disallowedTools', 'Agent', 'Workflow', 'AskUserQuestion',
    // Both flags above are variadic: without -- they swallow the prompt and Claude sits at turn 0.
    '--', prompt,
  ];
}
