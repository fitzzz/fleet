// Which model the lead runs, read from the vendor's own records, never from what the lead says, and
// so which model a workflow's agents get when a call names none. Rules: docs/DESIGN.md, D19.
import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync, readdirSync, readlinkSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { hc, hcJson } from './hc.mjs';
import { claudeProjectsDir, codexSqliteHome, codexThreadId, findClaudeTranscript, findCodexRollout } from './progress.mjs';

// Stated by Fitz: a lead on one of these hands agent work to the model it names.
export const BUILTIN_STEP_DOWN = { 'claude-fable-5-2': 'claude-opus-5-5', 'claude-fable-5-1': 'claude-opus-5-5', 'gpt-6-astra': 'gpt-6.1-sol' };
// Stated by Fitz: what an agent of each vendor gets when no lead model is known, or the lead is another vendor's.
export const FALLBACK_MODELS = { claude: 'claude-opus-5-5', codex: 'gpt-6.1-sol', agy: 'gemini-4-carbon-medium', muse: 'muse-wonder-1.0' };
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
  return terminalTree(terminalPids, out);
}

// A terminal's processes, breadth first from the ones given, added to `out`.
function terminalTree(terminalPids, out = []) {
  const queue = terminalPids.filter(Boolean);
  for (let seen = 0; queue.length && seen < 256; seen++) {
    const pid = queue.shift();
    if (!out.includes(pid)) out.push(pid);
    queue.push(...childrenOf(pid));
  }
  return out;
}

// Read from the end in chunks: a long-lived lead's transcript or rollout can be gigabytes, more than one
// string can hold (over 512 MiB, measured on this machine up to 1.6 GB). None of the rows read here comes
// near ROW_LIMIT, so a longer one is skipped rather than held.
const CHUNK = 1 << 20;
const ROW_LIMIT = 64 << 20;

// The last line of the file holding one of `markers` that `pick` accepts, or null.
function lastMatch(path, markers, pick) {
  let fd;
  try {
    fd = openSync(path, 'r');
  } catch {
    return null;
  }
  const accept = (line) => {
    if (!markers.some((marker) => line.includes(marker))) return null;
    try {
      return pick(JSON.parse(line.toString())) || null;
    } catch {
      return null;
    }
  };
  try {
    // `tail` is the part of a line already read whose start is in an earlier chunk.
    let tail = Buffer.alloc(0);
    let skipping = false;
    for (let end = fstatSync(fd).size; end > 0;) {
      const chunk = Buffer.alloc(Math.min(CHUNK, end));
      end -= chunk.length;
      for (let got = 0; got < chunk.length;) {
        const n = readSync(fd, chunk, got, chunk.length - got, end + got);
        if (n === 0) return null;
        got += n;
      }
      let stop = chunk.length;
      for (let nl = chunk.lastIndexOf(10, stop - 1); stop > 0 && nl >= 0; nl = stop > 0 ? chunk.lastIndexOf(10, stop - 1) : -1) {
        const found = !skipping && accept(Buffer.concat([chunk.subarray(nl + 1, stop), tail]));
        if (found) return found;
        skipping = false;
        tail = Buffer.alloc(0);
        stop = nl;
      }
      if (!skipping) tail = Buffer.concat([chunk.subarray(0, stop), tail]);
      if (tail.length > ROW_LIMIT) {
        skipping = true;
        tail = Buffer.alloc(0);
      }
    }
    return skipping ? null : accept(tail);
  } finally {
    closeSync(fd);
  }
}

// Claude Code keeps <home>/sessions/<pid>.json for each running process. A file left by an earlier
// process with this pid is not this one's.
function claudeSession(pid, claudeHome) {
  const path = join(claudeHome, 'sessions', `${pid}.json`);
  if (!existsSync(path)) return null;
  let session;
  try {
    session = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
  if (session.procStart && String(session.procStart) !== startTime(pid)) return null;
  return { ...session, path };
}

// The latest assistant row of a Claude Code process's transcript names the model now in use, a /model
// switch included. "<synthetic>" rows are its own.
export function claudeModel(pid, claudeHome) {
  const session = claudeSession(pid, claudeHome);
  if (!session) return null;
  const transcript = findClaudeTranscript(join(claudeHome, 'projects'), session.sessionId);
  const model = transcript && lastMatch(transcript, ['"type":"assistant"'], (row) => {
    const m = row.type === 'assistant' ? row.message?.model : null;
    return m && !m.startsWith('<') ? m : null;
  });
  return { vendor: 'claude', pid, model: model ?? null, source: transcript ?? session.path };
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
  const fromSettings = (row) => (row.payload?.type === 'thread_settings_applied' ? row.payload.thread_settings?.model : null);
  const fromTurn = (row) => (row.type === 'turn_context' ? row.payload?.model : null);
  return lastMatch(rollout, ['"thread_settings_applied"', '"turn_context"'], (row) => fromSettings(row) ?? fromTurn(row));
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

// How much of a prompt identifies a pane: long enough not to be chance, short enough to fit a narrow pane's
// first line. A shorter prompt ("yes") says nothing.
const PROMPT_CHARS = 48;
const MIN_MARK_CHARS = 12;
const squeeze = (text) => text.replace(/\s+/g, '');

// What only the lead's own pane should show now, with whitespace removed because the pane wraps it.
export function codexLeadMarks(prompt, command) {
  return [prompt && squeeze(prompt).slice(0, PROMPT_CHARS), command && squeeze(command)].filter((mark) => mark?.length >= MIN_MARK_CHARS);
}

// The one pane showing the most marks. A tie is not an answer: a wrong pick types into someone else's agent.
export function pickCodexLead(panes, marks) {
  const scored = panes.map(({ address, text }) => {
    const shown = squeeze(text);
    return { address, score: marks.filter((mark) => shown.includes(mark)).length };
  });
  const best = Math.max(0, ...scored.map((pane) => pane.score));
  const top = scored.filter((pane) => pane.score === best);
  return best > 0 && top.length === 1 ? top[0].address : null;
}

const isCodexDaemon = (pid) => {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').includes('app-server');
  } catch {
    return false;
  }
};

// The terminal a `swarm` run by a Codex lead belongs to. Codex normally runs a lead's commands under its shared app-server
// daemon, not under the pane, so they get the daemon's environment: no HC_TERMINAL_ID, or the one of the pane
// that happened to start the daemon (both measured, Codex 0.166). With CODEX_THREAD_ID set, HC_TERMINAL_ID
// therefore counts only if that terminal's program is an ancestor, as with `codex --no-daemon`. Nothing links a
// thread to a pane, so otherwise the pane is recognised by what it shows: a Codex pane in mid-turn with this
// thread's latest prompt or this very command on its screen.
export async function codexLeadTerminal({ command, config = {}, env = process.env, selfPid = process.pid }) {
  const claimed = env.HC_TERMINAL_ID;
  const thread = env.CODEX_THREAD_ID;
  if (claimed) {
    const record = await hcJson(['get', claimed]).catch(() => null);
    // The daemon can be a child of the pane that started it, so whatever is above the daemon does not count.
    const ancestors = candidatePids(selfPid, []);
    const daemon = ancestors.findIndex(isCodexDaemon);
    const ours = daemon < 0 ? ancestors : ancestors.slice(0, daemon);
    if (record && [record.pid, record.foreground?.pid].some((pid) => ours.includes(pid))) return claimed;
  }
  const rollout = codexRolloutById(thread, codexSqliteHome(config)) ?? (env.CODEX_HOME ? codexRolloutById(thread, env.CODEX_HOME) : null);
  const prompt = rollout && lastMatch(rollout, ['"UserMessage"'], (row) => (row.payload?.item?.type === 'UserMessage' ? row.payload.item.content?.find((part) => part.text)?.text : null));
  const marks = codexLeadMarks(prompt, command);
  const { terminals } = await hcJson(['ls']).catch(() => ({ terminals: [] }));
  const busy = terminals.filter((t) => t.agent === 'codex' && ['working', 'blocked'].includes(t.status));
  const panes = await Promise.all(busy.map(async ({ address }) => ({ address, text: await hc(['read', address, '--lines', '2000']).catch(() => '') })));
  return pickCodexLead(panes, marks);
}

const VENDOR_PROGRAMS = new Set(['claude', 'codex']);

// The name a process runs under, as the kernel has it, or its argv[0]: `claude` or `codex` for the real CLIs.
function vendorProgram(pid) {
  try {
    const comm = readFileSync(`/proc/${pid}/comm`, 'utf8').trim();
    const argv0 = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0')[0];
    return [comm, argv0 && basename(argv0)].find((name) => VENDOR_PROGRAMS.has(name)) ?? null;
  } catch {
    return null;
  }
}

// Which CLI runs in a terminal now, 'claude' or 'codex', or null: what `swarm rerun` types depends on it.
// Only the foreground program and its children count: what is typed goes to it, and swarm's own ancestors
// may be another agent. Per process: the vendor's own record of it, as detectLead reads them, then its name,
// which is all there is for a Claude Code whose home is not the one configured.
export function terminalVendor(record, config = {}) {
  const claudeHome = dirname(claudeProjectsDir(config));
  for (const pid of terminalTree([record?.foreground?.pid ?? record?.pid])) {
    if (claudeSession(pid, claudeHome)) return 'claude';
    if (findCodexRollout(pid)) return 'codex';
    const name = vendorProgram(pid);
    if (name) return name;
  }
  return null;
}

// What an agent() with no profile, runner or model gets: the lead's model, stepped down when the map
// says so, at medium effort. Null when the lead's model is not known.
export function leadDefault(lead, config) {
  if (!lead?.vendor || !lead.model) return null;
  const map = { ...BUILTIN_STEP_DOWN, ...config.stepDown };
  return { runner: lead.vendor, model: map[lead.model] ?? lead.model };
}
