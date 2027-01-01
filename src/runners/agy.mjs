// agy's launch: the custom agent it runs as, its settings for this session, and its argv. Moved verbatim from
// agents.mjs (Astra council plan, step 1.4).
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { AGY_LEVEL, PKG_ROOT, fleetCommand } from '../config.mjs';
import { lockNests, programFolders, realOr } from '../platform/index.mjs';
import { CODEX_AGENT_INSTRUCTIONS } from './codex.mjs';
import { readOnlyStart } from './read-only.mjs';

// agy, Google's Antigravity CLI (D70, measured with agy 1.5.5 unless said). The custom agent below declares no
// subagents, question tool, inherited customizations, MCP servers, hooks, skills or plugins. Agy 1.5.28 still
// exposes user and workspace skills and starts configured MCP servers, although this agent sees no MCP tools.
// agy finds the definition
// in a folder given to --add-dir, so it is written into the agent's own folder. It is kept for a resumed
// conversation, which ignores --agent. Its terminal sandbox is always on and hides the home folder, so fleet's own
// package and node are mounted read-only for `fleet return`, the one command allowed without asking.
export const AGY_AGENT = 'fleet-worker';
const AGY_TOOLS = ['read_file', 'edit_file', 'write_file', 'run_command', 'manage_task', 'search_web'];
export const AGY_AGENT_DEFINITION = [
  '---', `name: ${AGY_AGENT}`, 'description: An agent in a fleet workflow, which nobody is watching',
  'mainAgent: true', 'subagent: false', 'inheritMcp: false', 'inheritCustomizations: false',
  'tools:', ...AGY_TOOLS.map((tool) => `  - ${tool}`), 'skills: []', 'agents: []', 'plugins: []', 'hooks: []', '---',
  CODEX_AGENT_INSTRUCTIONS, '',
].join('\n');
// node's install folder (…/node/26.13.0), which the bin/fleet script needs inside agy's sandbox.
const NODE_DIRS = programFolders(dirname(dirname(process.execPath)));

// A readOnly agy where its own sandbox cannot start inside fleet's lock (D170). Its Auto mode always starts one.
export const AGY_IN_LOCK = {
  // Another mode, with its sandbox off and no command asking: fleet's lock alone holds the writes.
  noSandbox: { mode: 'accept-edits', settings: { enableTerminalSandbox: false, toolPermission: 'always-proceed' } },
  // Auto, with every command let out of its sandbox. It stays in fleet's lock.
  leaveSandbox: { mode: 'auto', allow: ['command(*)', 'unsandboxed(*)'], note: ' Set BypassSandbox to true for every command you run: your own sandbox cannot start here.' },
  // Refused at the call.
  refuse: { problem: "readOnly on agy does not work on this Mac: its own sandbox cannot start inside fleet's lock. Use runner 'claude' or 'codex'." },
};
// Which of them macOS gets. noSandbox is not measured on a Mac yet; change it here if it does not hold.
const ON_MACOS = 'noSandbox';
export const agyInLock = lockNests ? null : AGY_IN_LOCK[ON_MACOS];

const agySettings = ({ cwd, agentDir, fleet, commands, readOnly, inLock }) => JSON.stringify({
  // Each of these is a dialog that would wait for a person (the survey and tips from agy's settings list, not seen).
  // By its real name too: agy compares the name it was started under, and macOS's /tmp is a link.
  trustedWorkspaces: [...new Set([cwd, realOr(cwd)])],
  artifactReviewPolicy: 'always-proceed',
  showFeedbackSurvey: false,
  showTips: false,
  ...inLock?.settings,
  permissions: {
    allow: [
      `read_file(${PKG_ROOT})`, ...NODE_DIRS.map((dir) => `read_file(${dir})`),
      ...commands.map((command) => `command(${fleetCommand('agy', fleet)} ${command})`),
      // readOnly: the lock around agy holds the rest (D168); its own folder takes writes without asking.
      ...(readOnly ? [`write_file(${agentDir})`] : []),
      ...(inLock?.allow ?? []),
    ],
  },
});

// agy's part of buildRunnerArgv (see runners/index.mjs).
export function agyArgv({ start, resolved, opts, bypass, fleet, cwd, agentDir, gitGrant, logFile, helpers, resumeId, prompt }, whenLocked = agyInLock) {
  const inLock = opts.readOnly ? whenLocked : null;
  return [
    ...(opts.readOnly ? readOnlyStart(start, { agentDir, state: join(homedir(), '.gemini') }) : start),
    ...(resolved.model ? ['--model', resolved.model] : []),
    ...(resolved.effort && !AGY_LEVEL.test(resolved.model ?? '') ? ['--effort', resolved.effort] : []),
    // Routine work runs by itself and the rest asks, which the lead answers (D56; stated by Fitz, 2026-11-11).
    '--mode', inLock?.mode ?? 'auto',
    ...(bypass ? ['--dangerously-skip-permissions'] : []),
    // Its own folder is where the agent definition is, and where it writes its result.
    '--add-dir', agentDir,
    ...(gitGrant ? ['--add-dir', gitGrant] : []),
    ...(logFile ? ['--log-file', logFile] : []),
    '--agent', AGY_AGENT,
    '--settings', agySettings({ cwd, agentDir, fleet, commands: helpers ? ['return', 'helper'] : ['return'], readOnly: opts.readOnly, inLock }),
    ...(resumeId ? ['--conversation', resumeId] : []),
    '-i', prompt,
  ];
}
