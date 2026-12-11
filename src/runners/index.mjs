// What fleet runs for an agent: the runner's argv, each vendor's from its own file and a custom runner's here, and hc's
// run argv around it. Moved verbatim from agents.mjs (Astra council plan, step 1.4).
import { FLEET_BIN, runnerKind } from '../config.mjs';
import { claudeArgv } from './claude.mjs';
import { codexArgv } from './codex.mjs';
import { agyArgv } from './agy.mjs';
import { museArgv } from './muse.mjs';
import { envWords } from '../env.mjs';

// sessionId names a new Claude conversation. resumeId is the conversation to carry on with; every
// other flag stays as it was. gitGrant: a Codex agent's linked worktree metadata it may write (D66).
// logFile: where an agy agent's log goes, which names its conversation (D70).

export function buildRunnerArgv(resolved, opts, config, { fleet = FLEET_BIN, runDir, agentDir = runDir, cwd = null, mcpServers = [], codexSkills = [], claudeMdExcludes = [], prompt, sessionId = null, resumeId = null, helpers = false, gitGrant = null, logFile = null }) {
  const def = config.runners[resolved.runner];
  const start = [...def.command, ...(def.args ?? [])];
  const kind = runnerKind(resolved.runner, def);
  const claudeSession = [...(sessionId ? ['--session-id', sessionId] : []), ...(resumeId ? ['--resume', resumeId] : [])];
  const codexStart = resumeId ? [start[0], 'resume', ...start.slice(1)] : start;
  const codexThread = resumeId ? [resumeId] : [];
  const bypass = resolved.permissions === 'bypass';
  if (kind === 'claude') return claudeArgv({ start, resolved, opts, bypass, claudeSession, fleet, cwd, agentDir, mcpServers, claudeMdExcludes, helpers, hook: permissionHookFor(resolved, opts, config), prompt });
  if (kind === 'codex') return codexArgv({ codexStart, resolved, opts, bypass, codexThread, cwd, agentDir, mcpServers, codexSkills, gitGrant, prompt });
  if (kind === 'agy') return agyArgv({ start, resolved, opts, bypass, fleet, cwd, agentDir, gitGrant, logFile, helpers, resumeId, prompt });
  if (kind === 'muse') return museArgv({ start, resolved, opts, bypass, resumeId, prompt });
  if (def.transcript === 'claude') return [...start, ...claudeSession, prompt];
  if (def.transcript === 'codex') return [...codexStart, ...codexThread, prompt];
  return [...start, prompt];
}

// A Claude agent's permission hook (D127): the run's permissionWaitMs, passed to the hook on its command line so it waits
// what the engine does, and its time limit (s), which outlasts the hook's own wait (permissionWaitMs and 30 s), so the
// hook always ends first. null for an agent not given one: another vendor, a runner without permissionHook, or a
// readOnly agent, whose settings fleet leaves as they were.
export function permissionHookFor(resolved, opts, config) {
  const def = config.runners[resolved.runner];
  if (runnerKind(resolved.runner, def) !== 'claude' || def.permissionHook !== true || opts.readOnly) return null;
  const waitMs = config.recovery.permissionWaitMs;
  return { waitMs, timeout: Math.ceil(waitMs / 1000) + 60 };
}

// taskRef, traceId: the Oracle Task and relay trace of the run (D151), on the agent's labels and in its environment, so
// its own capture hooks bind what it does to that Task instead of opening a new one.
export function buildHcRunArgv({ runId, index, attempt, engineTerminal, cwd, runDir, runnerArgv, keepAgents = false, name = `agent-${index}`, env = [], taskRef = null, traceId = null }) {
  return [
    'run', '--bg', '--no-notify',
    '--name', name,
    '--parent', engineTerminal,
    ...(keepAgents ? ['--outlive-parent'] : []),
    '--label', `fleet.run=${runId}`,
    '--label', `fleet.call=${index}`,
    '--label', `fleet.engine=${engineTerminal}`,
    ...(taskRef ? ['--label', `oracle.task=${taskRef}`] : []),
    '--cwd', cwd,
    '--',
    // herdr-core's own PATH can be the bare one systemd gave it at boot (/usr/local/bin:/usr/bin), with none of mise's
    // shims: agy and muse were then not found (2026-11-29). The agent gets the engine's PATH, which is its lead's.
    'env', ...(process.env.PATH ? [`PATH=${process.env.PATH}`] : []), ...envWords([['RUN_DIR', runDir], ['CALL', index], ['ATTEMPT', attempt]]),
    ...(taskRef ? [`ORACLE_TASK_REF=${taskRef}`] : []), ...(traceId ? [`ORACLE_TRACE_ID=${traceId}`] : []), ...env,
    ...runnerArgv,
  ];
}
