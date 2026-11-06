// Which model the lead runs, read from the vendor's own records, never from what the lead says, and
// so which model a workflow's agents get when a call names none. Rules: docs/DESIGN.md, D19.
import { existsSync, readFileSync, readdirSync, readlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { claudeProjectsDir, codexSqliteHome, codexThreadId, findClaudeTranscript, findCodexRollout } from './progress.mjs';

// Stated by Fitz: a lead on one of these hands agent work to the model it names.
export const BUILTIN_STEP_DOWN = { 'claude-fable-5-1': 'claude-opus-5-5', 'gpt-6-astra': 'gpt-6.1-sol' };
// Stated by Fitz: what an agent of each vendor gets when no lead model is known, or the lead is another vendor's.
export const FALLBACK_MODELS = { claude: 'claude-opus-5-5', codex: 'gpt-6.1-sol' };
export const DEFAULT_EFFORT = 'medium';

const parentOf = (pid) => {
  try {
    // The name in field 2 can hold spaces and parentheses; the fields after the last ")" cannot.
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    return Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
  } catch {
    return 0;
  }
};

const startTime = (pid) => {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
  } catch {
    return null;
  }
};

const childrenOf = (pid) => {
  let kids = [];
  try {
    for (const task of readdirSync(`/proc/${pid}/task`)) {
      kids = kids.concat(readFileSync(`/proc/${pid}/task/${task}/children`, 'utf8').split(' ').filter(Boolean).map(Number));
    }
  } catch {}
  return kids;
};

// swarm's own ancestors first (a lead that ran `swarm run` itself), then the lead terminal's
// processes, breadth first (a launch from a UI on the lead's behalf).
export function candidatePids(selfPid, terminalPids) {
  const out = [];
  for (let pid = parentOf(selfPid); pid > 1 && out.length < 64; pid = parentOf(pid)) out.push(pid);
  const queue = terminalPids.filter(Boolean);
  for (let seen = 0; queue.length && seen < 256; seen++) {
    const pid = queue.shift();
    if (!out.includes(pid)) out.push(pid);
    queue.push(...childrenOf(pid));
  }
  return out;
}

// The last line of `text` holding `marker` that `pick` accepts, read from the end.
function lastMatch(text, marker, pick) {
  for (let at = text.lastIndexOf(marker); at >= 0; at = text.lastIndexOf(marker, at - 1)) {
    const start = text.lastIndexOf('\n', at) + 1;
    const end = text.indexOf('\n', at);
    try {
      const found = pick(JSON.parse(text.slice(start, end < 0 ? undefined : end)));
      if (found) return found;
    } catch {}
    if (start === 0) break;
    at = start;
  }
  return null;
}

// Claude Code keeps <home>/sessions/<pid>.json for each running process; its transcript's latest
// assistant row names the model now in use, a /model switch included. "<synthetic>" rows are its own.
export function claudeModel(pid, claudeHome) {
  const path = join(claudeHome, 'sessions', `${pid}.json`);
  if (!existsSync(path)) return null;
  let session;
  try {
    session = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
  // A file left by an earlier process with this pid is not this one's.
  if (session.procStart && String(session.procStart) !== startTime(pid)) return null;
  const transcript = findClaudeTranscript(join(claudeHome, 'projects'), session.sessionId);
  const model = transcript && lastMatch(readFileSync(transcript, 'utf8'), '"type":"assistant"', (row) => {
    const m = row.type === 'assistant' ? row.message?.model : null;
    return m && !m.startsWith('<') ? m : null;
  });
  return { vendor: 'claude', pid, model: model ?? null, source: transcript ?? path };
}

// Codex holds its rollout open, and its latest settings or turn context names the model. A lead
// that ran swarm itself passed CODEX_THREAD_ID down, which picks its own thread out of several.
export function codexModel(pid, threadId) {
  let rollout = null;
  if (threadId) {
    try {
      rollout = readdirSync(`/proc/${pid}/fd`).map((fd) => {
        try {
          return readlinkSync(`/proc/${pid}/fd/${fd}`);
        } catch {
          return '';
        }
      }).find((target) => codexThreadId(target) === threadId) ?? null;
    } catch {}
  }
  rollout ??= findCodexRollout(pid);
  if (!rollout) return null;
  return { vendor: 'codex', pid, model: rolloutModel(rollout), source: rollout };
}

// The model in a Codex rollout: the later of the last settings row and the last turn context.
function rolloutModel(rollout) {
  const text = readFileSync(rollout, 'utf8');
  const fromSettings = (row) => (row.payload?.type === 'thread_settings_applied' ? row.payload.thread_settings?.model : null);
  const fromTurn = (row) => (row.type === 'turn_context' ? row.payload?.model : null);
  const a = text.lastIndexOf('"thread_settings_applied"');
  const b = text.lastIndexOf('"turn_context"');
  return (a > b ? lastMatch(text, '"thread_settings_applied"', fromSettings) ?? lastMatch(text, '"turn_context"', fromTurn)
    : lastMatch(text, '"turn_context"', fromTurn) ?? lastMatch(text, '"thread_settings_applied"', fromSettings)) ?? null;
}

// Codex runs a lead's shell commands in a sandbox with its own pid namespace, so `swarm run` from a Codex
// lead sees none of its processes. CODEX_THREAD_ID, which that shell has, names the rollout instead:
// <codex home>/sessions/YYYY/MM/DD/rollout-...-<thread>.jsonl, newest days first.
export function codexRolloutById(threadId, codexHome) {
  const sessions = join(codexHome, 'sessions');
  const desc = (dir) => {
    try {
      return readdirSync(dir).sort().reverse();
    } catch {
      return [];
    }
  };
  let days = 0;
  for (const y of desc(sessions)) {
    for (const m of desc(join(sessions, y))) {
      for (const d of desc(join(sessions, y, m))) {
        const name = desc(join(sessions, y, m, d)).find((f) => f.endsWith(`-${threadId}.jsonl`));
        if (name) return join(sessions, y, m, d, name);
        if (++days >= 400) return null;
      }
    }
  }
  return null;
}

// { vendor, model, pid, source } for the first Claude or Codex process found, or for the Codex thread
// the environment names, or { vendor: null, model: null, reason } saying why not.
export function detectLead({ selfPid = process.pid, terminalPids = [], config = {}, env = process.env }) {
  const claudeHome = dirname(claudeProjectsDir(config));
  for (const pid of candidatePids(selfPid, terminalPids)) {
    const found = claudeModel(pid, claudeHome) ?? codexModel(pid, env.CODEX_THREAD_ID);
    if (found?.model) return found;
    if (found) return { ...found, reason: `no model in ${found.source} yet` };
  }
  const rollout = env.CODEX_THREAD_ID ? codexRolloutById(env.CODEX_THREAD_ID, codexSqliteHome(config)) : null;
  if (rollout) {
    const model = rolloutModel(rollout);
    return { vendor: 'codex', pid: null, model, source: rollout, ...(model ? {} : { reason: `no model in ${rollout} yet` }) };
  }
  return { vendor: null, model: null, reason: terminalPids.length ? 'no Claude Code or Codex process found for the lead' : 'no lead terminal' };
}

// What an agent() with no profile, runner or model gets: the lead's model, stepped down when the map
// says so, at medium effort. Null when the lead's model is not known.
export function leadDefault(lead, config) {
  if (!lead?.vendor || !lead.model) return null;
  const map = { ...BUILTIN_STEP_DOWN, ...config.stepDown };
  return { runner: lead.vendor, model: map[lead.model] ?? lead.model };
}
