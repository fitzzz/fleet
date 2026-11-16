// agy's launch: the custom agent it runs as, its settings for this session, and its argv. Moved verbatim from
// agents.mjs (Astra council plan, step 1.4).
import { dirname } from 'node:path';
import { AGY_LEVEL, PKG_ROOT, swarmCommand } from '../config.mjs';
import { CODEX_AGENT_INSTRUCTIONS } from './codex.mjs';

// agy, Google's Antigravity CLI (D70, all measured with agy 1.5.5 unless said). An agent runs as the custom agent below:
// no subagents, no question tool, no MCP servers, hooks, skills or plugins of the person's or the folder's, and only
// these tools (the CLI has no others: names it does not know are dropped without a word). agy finds the definition
// in a folder given to --add-dir, so it is written into the agent's own folder. It is kept for a resumed
// conversation, which ignores --agent. Its terminal sandbox is always on and hides the home folder, so swarm's own
// package and node are mounted read-only for `swarm return`, the one command allowed without asking.
export const AGY_AGENT = 'swarm-worker';
const AGY_TOOLS = ['read_file', 'edit_file', 'write_file', 'run_command', 'manage_task', 'search_web'];
export const AGY_AGENT_DEFINITION = [
  '---', `name: ${AGY_AGENT}`, 'description: An agent in a swarm workflow, which nobody is watching',
  'mainAgent: true', 'subagent: false', 'inheritMcp: false', 'inheritCustomizations: false',
  'tools:', ...AGY_TOOLS.map((tool) => `  - ${tool}`), 'skills: []', 'agents: []', 'plugins: []', 'hooks: []', '---',
  CODEX_AGENT_INSTRUCTIONS, '',
].join('\n');
// node's install folder (…/node/26.13.0), which the bin/swarm script needs inside agy's sandbox.
const NODE_DIR = dirname(dirname(process.execPath));
const agySettings = ({ cwd, agentDir, swarm, commands, readOnly }) => JSON.stringify({
  // Each of these is a dialog that would wait for a person (the survey and tips from agy's settings list, not seen).
  trustedWorkspaces: [cwd],
  artifactReviewPolicy: 'always-proceed',
  showFeedbackSurvey: false,
  showTips: false,
  permissions: {
    allow: [
      `read_file(${PKG_ROOT})`, `read_file(${NODE_DIR})`,
      ...commands.map((command) => `command(${swarmCommand('agy', swarm)} ${command})`),
      // readOnly (from the consultant's run, D70): a deny beats an allow, so the folder is read-only and its own takes writes.
      ...(readOnly ? [`write_file(${agentDir})`] : []),
    ],
    ...(readOnly ? { deny: [`write_file(${cwd})`] } : {}),
  },
});

// agy's part of buildRunnerArgv (see runners/index.mjs).
export function agyArgv({ start, resolved, opts, bypass, swarm, cwd, agentDir, gitGrant, logFile, helpers, resumeId, prompt }) {
  return [
    ...start,
    ...(resolved.model ? ['--model', resolved.model] : []),
    ...(resolved.effort && !AGY_LEVEL.test(resolved.model ?? '') ? ['--effort', resolved.effort] : []),
    // Routine work runs by itself and the rest asks, which the lead answers (D56; stated by Fitz, 2026-11-11).
    '--mode', 'auto',
    ...(bypass ? ['--dangerously-skip-permissions'] : []),
    // Its own folder is where the agent definition is, and where it writes its result.
    '--add-dir', agentDir,
    ...(gitGrant ? ['--add-dir', gitGrant] : []),
    ...(logFile ? ['--log-file', logFile] : []),
    '--agent', AGY_AGENT,
    '--settings', agySettings({ cwd, agentDir, swarm, commands: helpers ? ['return', 'helper'] : ['return'], readOnly: opts.readOnly }),
    ...(resumeId ? ['--conversation', resumeId] : []),
    '-i', prompt,
  ];
}
