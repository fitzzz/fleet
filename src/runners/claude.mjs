// Claude Code's launch settings, context isolation, and argv.
import { readdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { shellWord } from '../config.mjs';
import { lockEnv, lockShell } from '../platform/index.mjs';
import { readJson } from '../state.mjs';
import { READ_ONLY_SHELL, readOnlyEnv } from './read-only.mjs';

// What a readOnly agent runs with, all of it measured against real agents (see `fleet --skill readonly`, from
// docs/authoring/readonly.md):
// - Claude: only these built-in tools, all allowed, since none of them can write: every shell command runs in
//   bin/read-only-shell. Claude Code's own sandbox is not used: it has no way to open the network to a
//   program that ignores its proxy, as database clients do (D168). A person who has it on would get it inside the
//   lock, which macOS refuses, so it is turned off (D170).
// All Claude workers use strict MCP configuration, including read-only workers.
const CLAUDE_READ_ONLY_TOOLS = ['Bash', 'Read', 'WebFetch', 'WebSearch'];
const globLiteral = (path) => path.replace(/[\\*?[\]{}()!+@]/g, '\\$&');
const claudeConfigDir = () => process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');

// The person's own CLAUDE.md (~/.claude/CLAUDE.md, or under CLAUDE_CONFIG_DIR) and what it imports: their rules for their own
// sessions, not a worker's. A worker gets the repository's instructions and its lead's brief only (Fitz, 2026-12-02,
// D145). Measured: with it in claudeMdExcludes a worker no longer had the person's rules; login, settings and hooks stay.
export const personalClaudeMd = () => globLiteral(join(claudeConfigDir(), 'CLAUDE.md'));

// Set in --settings, which wins over the person's own settings, so a shell prefix of theirs cannot replace the lock.
// Claude Code writes a command for the shell it chose, so that is the one the lock runs (D170).
const claudeReadOnlyEnv = (agentDir) => ({ CLAUDE_CODE_SHELL_PREFIX: READ_ONLY_SHELL, CLAUDE_CODE_SHELL: lockShell, ...readOnlyEnv(agentDir), ...lockEnv(agentDir) });

function directoryEntries(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory() || entry.isSymbolicLink()).map((entry) => entry.name);
  } catch {
    return [];
  }
}

// An empty enabledPlugins map merges with Claude's existing settings. Turn each plugin off by ID
// at launch, including plugins Claude discovers in the skills directory without a settings entry.
function disabledPlugins(cwd) {
  const configDir = claudeConfigDir();
  const configs = new Set([configDir]);
  const starts = cwd ? new Set([resolve(cwd)]) : new Set();
  if (cwd) {
    try {
      starts.add(realpathSync(cwd));
    } catch {}
  }
  for (const start of starts) {
    for (let dir = start; ; dir = dirname(dir)) {
      configs.add(join(dir, '.claude'));
      if (dirname(dir) === dir) break;
    }
  }
  const names = new Set(Object.keys(readJson(join(configDir, 'plugins', 'installed_plugins.json'))?.plugins ?? {}));
  for (const dir of configs) {
    for (const file of ['settings.json', 'settings.local.json']) {
      for (const name of Object.keys(readJson(join(dir, file))?.enabledPlugins ?? {})) names.add(name);
    }
    const skillsDir = join(dir, 'skills');
    for (const entry of directoryEntries(skillsDir)) {
      const manifest = readJson(join(skillsDir, entry, '.claude-plugin', 'plugin.json'));
      if (typeof manifest?.name === 'string' && manifest.name) names.add(`${manifest.name}@skills-dir`);
    }
  }
  const synced = join(configDir, 'plugins', 'synced');
  for (const bucket of directoryEntries(synced)) {
    const manifest = readJson(join(synced, bucket, 'manifest.json'));
    if (!Array.isArray(manifest?.plugins)) continue;
    for (const plugin of manifest.plugins) {
      if (typeof plugin?.name !== 'string' || !plugin.name) continue;
      names.add(`${plugin.name}@synced`);
      if (typeof plugin.marketplaceName === 'string' && plugin.marketplaceName) names.add(`${plugin.name}@${plugin.marketplaceName}`);
    }
  }
  return Object.fromEntries([...names].sort().map((name) => [name, false]));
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
export function claudeArgv({ start, resolved, opts, bypass, claudeSession, fleet, cwd, agentDir, claudeMdExcludes, helpers, hook = null, prompt }) {
  const enabledPlugins = disabledPlugins(cwd);
  const excludes = opts.readOnly ? [personalClaudeMd()] : claudeMdExcludes;
  const settings = {
    ...(excludes.length ? { claudeMdExcludes: excludes } : {}),
    ...(Object.keys(enabledPlugins).length ? { enabledPlugins } : {}),
    // Claude Code has one switch for every hook, fleet's optional permission hook included (D127, D152).
    ...(hook ? { hooks: { PermissionRequest: [{ matcher: '*', hooks: [{ type: 'command', command: `${shellWord(fleet)} permission-hook ${hook.waitMs}`, timeout: hook.timeout }] }] } } : { disableAllHooks: true }),
    ...(opts.readOnly ? { env: claudeReadOnlyEnv(agentDir), sandbox: { enabled: false } } : {}),
  };
  return [
    ...start,
    ...(resolved.model ? ['--model', resolved.model] : []),
    ...(resolved.effort ? ['--effort', resolved.effort] : []),
    ...claudeSession,
    ...(bypass ? ['--permission-mode', 'bypassPermissions'] : []),
    // --no-chrome: a worker never drives the person's own browser, and a new install asks about it at the start and waits (D171).
    '--disable-slash-commands', '--strict-mcp-config', '--no-chrome',
    '--settings', JSON.stringify(settings),
    // Read-only workers and helpers keep user settings only and tools that cannot write. dontAsk: what is allowed below runs,
    // anything else is refused and never asks. Auto mode would pass over an allow rule as wide as Bash.
    ...(opts.readOnly ? ['--setting-sources', 'user', '--permission-mode', 'dontAsk', '--tools', CLAUDE_READ_ONLY_TOOLS.join(',')] : []),
    // The command as the prompt spells it, and the path as it is, should Claude match the words.
    '--allowedTools', ...(opts.readOnly ? CLAUDE_READ_ONLY_TOOLS : []), ...new Set((helpers ? ['return', 'helper'] : ['return']).flatMap((command) => [`Bash(${shellWord(fleet)} ${command}:*)`, `Bash(${fleet} ${command}:*)`])),
    // AskUserQuestion: nobody is watching this agent. Claude Code denies it to its subagents too.
    '--disallowedTools', 'Agent', 'Workflow', 'AskUserQuestion',
    // Both flags above are variadic: without -- they swallow the prompt and Claude sits at turn 0.
    '--', prompt,
  ];
}
