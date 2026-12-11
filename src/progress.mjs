// Reads what a running agent writes about itself: transcript growth, tools in flight, output
// tokens, and the rows that mean a limit, a rejected login or an API error.
import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const claudeProjectsDir = (config) =>
  config.transcripts?.claudeProjects ?? join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'projects');
export const codexSqliteHome = (config) =>
  config.transcripts?.codexHome ?? process.env.CODEX_SQLITE_HOME ?? join(homedir(), '.codex');

// agy (D70): its app data, where each conversation keeps a plain JSONL transcript beside its SQLite database.
export const agyHome = (config) => config.transcripts?.agyHome ?? join(homedir(), '.gemini', 'antigravity-cli');
export const agyTranscript = (home, id) => join(home, 'brain', id, '.system_generated', 'logs', 'transcript.jsonl');

// What an agent's own agy log (--log-file) says: the conversation it created, and the model that took the session,
// the last one agy resolved and then sent to its backend (a model it resolves before its login comes through
// fails, and is logged as resolved too). A resume creates nothing and logs the same model lines (all measured,
// agy 1.5.5). A model it does not know is logged as resolved and failed ("Failed to resolve model flag X"), and agy then
// sends its own default (Gemini 4 Carbon (Medium), measured): `unknown` is that X. Only the head is read: all of it comes
// within the first seconds.
const AGY_LOG_HEAD = 4 * 1024 * 1024;
export function readAgyLog(path) {
  let text;
  try {
    const fd = openSync(path, 'r');
    try {
      const head = Buffer.alloc(AGY_LOG_HEAD);
      text = head.subarray(0, readSync(fd, head, 0, head.length, 0)).toString('utf8');
    } finally {
      closeSync(fd);
    }
  } catch {
    return { conversation: null, model: null, unknown: null };
  }
  const conversation = /\] Created conversation ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/.exec(text)?.[1] ?? null;
  const unknown = /\] Failed to resolve model flag (\S+?):/.exec(text)?.[1] ?? null;
  return { conversation, model: agyLogModel(text), unknown };
}

// The model in an agy log's text: the last one resolved and then sent to the backend. agy logs the id it was given
// (gemini-3.8-flash-low), or the label of one picked in its /model menu ("Gemini 4 Carbon (Medium)"), which is read as
// the id `agy models` lists beside it: gemini-4-carbon-medium (both seen in real logs).
export function agyLogModel(text) {
  const asId = (name) => (/^[a-z0-9.-]+$/.test(name) ? name : name.toLowerCase().replace(/\s*\((\w+)\)\s*$/, ' $1').trim().replace(/\s+/g, '-'));
  let resolving = null;
  let model = null;
  for (const line of text.split('\n')) {
    const asked = /\] Resolving model (.+?)\s*$/.exec(line);
    if (asked) resolving = asked[1];
    else if (line.includes('] Propagating selected model override to backend')) {
      // The label it sends is what runs: for a model it did not know, its default, not the one resolved (measured).
      const sent = /label="([^"]+)"/.exec(line)?.[1];
      if (sent || resolving) model = asId(sent ?? resolving);
    }
  }
  return model;
}

// muse (D71): its data home, where each session has a folder sessions/YYYY/MM/DD/<uuid7>/ with session.jsonl and a
// .session.lock naming the process that holds it ("pid=<pid>\nhost=<host>"), the TUI and a resume alike (measured).
export const museHome = (config) => config.transcripts?.museHome ?? join(process.env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share'), 'muse');
// A uuid7's first 48 bits are when it was made, in ms.
const uuid7Ms = (id) => (/^[0-9a-f]{8}-[0-9a-f]{4}-7/.test(id) ? parseInt(id.replace('-', '').slice(0, 12), 16) : null);

// The session this muse process holds, begun at since or after (a pid can be reused by a later process), among the
// latest three day folders, which covers a start just after midnight in either time zone. {id, path} or null.
export function findMuseSession(home, pid, since = null) {
  if (!pid) return null;
  const sessions = join(home, 'sessions');
  const latest = (dir, n) => {
    try {
      return readdirSync(dir).filter((d) => /^\d+$/.test(d)).sort().reverse().slice(0, n).map((d) => join(dir, d));
    } catch {
      return [];
    }
  };
  const days = latest(sessions, 2).flatMap((year) => latest(year, 2)).flatMap((month) => latest(month, 3)).sort().reverse().slice(0, 3);
  for (const day of days) {
    let ids;
    try {
      ids = readdirSync(day);
    } catch {
      continue;
    }
    for (const id of ids) {
      if (since !== null && (uuid7Ms(id) ?? -Infinity) < since - START_SLACK_MS) continue;
      try {
        if (!new RegExp(`^pid=${pid}$`, 'm').test(readFileSync(join(day, id, '.session.lock'), 'utf8'))) continue;
      } catch {
        continue;
      }
      return { id, path: join(day, id, 'session.jsonl') };
    }
  }
  return null;
}

export function findClaudeTranscript(projectsDir, sessionId) {
  let projects;
  try {
    projects = readdirSync(projectsDir);
  } catch {
    return null;
  }
  for (const project of projects) {
    const path = join(projectsDir, project, `${sessionId}.jsonl`);
    if (existsSync(path)) return path;
  }
  return null;
}

// The rollout that is this agent's own conversation, among those its process has open. Codex can hold other
// rollouts open too (seen: a 770 MB one from another conversation, 25 days old, read as the agent's and crashing
// the run; and another live agent's, begun minutes earlier, D64), so a resume names the thread it carries on,
// and a new conversation must have begun at this start or after: its first row, session_meta, says when. Either
// must also be this agent's (D64): session_meta's folder is the one it was started in, and where the first
// turn_context names the sandbox's writable roots, they hold the agent's own run folder, which no other agent
// has. Of those, the earliest, since subagent threads start later.
// The first turn_context comes after the instructions, 100 to 300 KB in (400 rollouts of Codex 0.167).
const ROLLOUT_HEAD = 1024 * 1024;
const READ_CHUNK = 32 * 1024 * 1024;
const START_SLACK_MS = 60000;
// When it began, in which folder, and its sandbox's writable roots: null when the sandbox names none (no
// sandbox, or read-only), undefined when no turn has begun in what was read. full: the head was all read.
function rolloutHead(path) {
  try {
    const fd = openSync(path, 'r');
    try {
      const head = Buffer.alloc(ROLLOUT_HEAD);
      const n = readSync(fd, head, 0, head.length, 0);
      // Only whole lines: the last may be torn.
      const lines = head.subarray(0, n).toString('utf8').split('\n').slice(0, -1);
      const meta = JSON.parse(lines[0]);
      let roots;
      for (const line of lines.slice(1)) {
        if (!line.includes('"turn_context"')) continue;
        let row;
        try {
          row = JSON.parse(line);
        } catch {
          continue;
        }
        if (row?.type !== 'turn_context') continue;
        const given = row.payload?.sandbox_policy?.writable_roots;
        roots = Array.isArray(given) ? given : null;
        break;
      }
      return { start: Date.parse(meta?.payload?.timestamp ?? meta?.timestamp) || null, cwd: meta?.payload?.cwd ?? null, roots, full: n === head.length };
    } finally {
      closeSync(fd);
    }
  } catch {
    return null;
  }
}

// Codex records its working folder as the system gives it, so a path through a link is compared resolved too.
function samePath(recorded, own) {
  if (typeof recorded !== 'string') return false;
  if (recorded === own) return true;
  try {
    return realpathSync(recorded) === realpathSync(own);
  } catch {
    return false;
  }
}

// No turn begun in the head: not shown to be its own yet, so looked at again, unless the head is full and the
// turn lies past it, where the folder decides.
function isOwnRollout(head, cwd, agentDir) {
  if (!head) return false;
  if (cwd && !samePath(head.cwd, cwd)) return false;
  if (!agentDir) return true;
  if (head.roots === undefined) return head.full;
  return head.roots === null || head.roots.some((root) => samePath(root, agentDir));
}

// rejected, when given, collects the rollouts open in the process that are not this agent's.
export function findCodexRollout(pid, { thread = null, since = null, cwd = null, agentDir = null, rejected = null } = {}) {
  if (!pid) return null;
  let fds;
  try {
    fds = readdirSync(`/proc/${pid}/fd`);
  } catch {
    return null;
  }
  const open = new Set();
  for (const fd of fds) {
    try {
      const target = readlinkSync(`/proc/${pid}/fd/${fd}`);
      if (/\/rollout-[^/]*\.jsonl$/.test(target)) open.add(target);
    } catch {}
  }
  const named = thread ? [...open].filter((path) => codexThreadId(path) === thread) : [...open];
  // With nothing to check (the lead's own lookup), no rollout is read.
  if (!thread && since === null && !cwd && !agentDir) return named.sort()[0] ?? null;
  const own = named.filter((path) => {
    const head = rolloutHead(path);
    const begun = thread || since === null || (head?.start ?? -Infinity) >= since - START_SLACK_MS;
    if (begun && isOwnRollout(head, cwd, agentDir)) return true;
    rejected?.push(path);
    return false;
  });
  return own.sort()[0] ?? null;
}

export const codexThreadId = (path) => /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/.exec(path)?.[1] ?? null;

// Linux's USER_HZ, which /proc counts CPU time and start times in.
const TICKS_PER_SECOND = 100;
// A helper such as an MCP server counts only above this share of a core. Measured while idle: `rea mcp`
// used 0.06%, and kept reading and writing, so its input and output say nothing.
const BUSY_SHARE = 0.01;

export const secondsSinceBoot = () => Number(readFileSync('/proc/uptime', 'utf8').split(' ')[0]);

// Codex's own helper, which starts with its first command and works whenever Codex checks on one.
const AGENT_HELPERS = ['codex-code-mode'];

function processUsage(pid) {
  const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
  const name = stat.slice(stat.indexOf('(') + 1, stat.lastIndexOf(')'));
  const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ').map(Number);
  // Own CPU and that of children it has waited for, so a make whose compilers come and go still counts.
  const cpu = fields[11] + fields[12] + fields[13] + fields[14];
  let io = null;
  try {
    const counters = readFileSync(`/proc/${pid}/io`, 'utf8');
    io = Number(/rchar: (\d+)/.exec(counters)[1]) + Number(/wchar: (\d+)/.exec(counters)[1]);
  } catch {}
  return { name, startedAt: fields[19] / TICKS_PER_SECOND, cpu, io };
}

// Every process under root, not root itself. Null when /proc cannot show root's children at all.
export function processesUnder(root) {
  if (!existsSync(`/proc/${root}/task/${root}/children`)) return null;
  const found = new Map();
  const tasksOf = (pid) => {
    try {
      return readdirSync(`/proc/${pid}/task`);
    } catch {
      // It ended since the check above, or since its parent's listing: ENOENT or ESRCH (both measured).
      return [];
    }
  };
  const childrenOf = (pid) => tasksOf(pid).flatMap((task) => {
    try {
      return readFileSync(`/proc/${pid}/task/${task}/children`, 'utf8').split(' ').filter(Boolean).map(Number);
    } catch {
      // A thread that ended after the listing. A real Claude has dozens.
      return [];
    }
  });
  const walk = (pid) => {
    for (const child of childrenOf(pid)) {
      try {
        const usage = processUsage(child);
        if (!AGENT_HELPERS.includes(usage.name)) found.set(child, usage);
        walk(child);
      } catch {
        // It ended between the listing and the read.
      }
    }
  };
  walk(root);
  return found;
}

// Whether the processes under an agent did anything between two looks. Those started after its helpers
// are its tools: any CPU, any input or output, or one coming or going, is work. A real tool's printing
// shows here, since its output goes to a pipe and not to the agent's screen.
export function toolWorked(before, after, helpersUntil, elapsedMs) {
  for (const [pid, now] of after) {
    const was = before.get(pid);
    if (now.startedAt < helpersUntil) {
      if (was && ((now.cpu - was.cpu) * 1000) / TICKS_PER_SECOND >= elapsedMs * BUSY_SHARE) return true;
    } else if (!was || was.cpu !== now.cpu || was.io !== now.io) return true;
  }
  for (const [pid, was] of before) if (!after.has(pid) && was.startedAt >= helpersUntil) return true;
  return false;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

// What a wall clock reading in a zone is as an instant. The offset comes from the zone's own
// answer for a nearby instant, and is asked twice so a daylight change between them settles.
function zonedToMs(year, month, day, hour, minute, zone) {
  const wall = Date.UTC(year, month, day, hour, minute);
  const offsetAt = (at) => {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
    }).formatToParts(at);
    const get = (type) => Number(parts.find((p) => p.type === type).value);
    return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute')) - Math.floor(at / 60000) * 60000;
  };
  const first = wall - offsetAt(wall);
  return wall - offsetAt(first);
}

// "resets 3:30pm (America/New_York)", "resets Nov 5, 9am (America/New_York)", "resets 9am".
// A time with no date is its next occurrence, and a date with no year is the first one that is at
// most a day past.
export function parseResetText(text, now = Date.now()) {
  const found = /resets\s+(?:([A-Za-z]{3})[a-z]*\s+(\d{1,2}),?\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b(?:\s*\(([^)]+)\))?/i.exec(text);
  if (!found) return null;
  const [, monthWord, dayWord, hourWord, minuteWord, meridiem, zoneWord] = found;
  const zone = zoneWord ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const hour = (Number(hourWord) % 12) + (meridiem.toLowerCase() === 'pm' ? 12 : 0);
  const minute = Number(minuteWord ?? 0);
  try {
    const today = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(now);
    const part = (type) => Number(today.find((p) => p.type === type).value);
    if (monthWord) {
      const month = MONTHS.indexOf(monthWord.toLowerCase());
      if (month < 0) return null;
      // Last year's comes first, for a December date read just after New Year.
      const year = part('year');
      return [year - 1, year, year + 1].map((y) => zonedToMs(y, month, Number(dayWord), hour, minute, zone)).find((at) => at >= now - 86400000);
    }
    const at = zonedToMs(part('year'), part('month') - 1, part('day'), hour, minute, zone);
    return at > now ? at : zonedToMs(part('year'), part('month') - 1, part('day') + 1, hour, minute, zone);
  } catch {
    return null;
  }
}

// Through the proxy (D66), a reset in what the vendor's program writes. The proxy's own words for a pool cooling
// down end "(reset after 2m8s)", a Go duration (seen in its 429 bodies); Codex turns a usage limit into "try again
// at 2:07 PM." or "try again at Nov 4th, 2026 7:56 PM." in this machine's time (seen in its output and rollouts).
const DURATION_UNITS = { h: 3600000, m: 60000, s: 1000, ms: 1, us: 0.001, 'µs': 0.001, ns: 0.000001 };
export function parseRetryText(text, now = Date.now()) {
  if (typeof text !== 'string') return null;
  // agy through the pool says "Resets in 29h44m11s." (2026-12-11, D155).
  const after = /resets? (?:after|in)\s+((?:\d+(?:\.\d+)?(?:h|ms|m|s|us|µs|ns))+)/i.exec(text);
  if (after) {
    const ms = [...after[1].matchAll(/(\d+(?:\.\d+)?)(h|ms|m|s|us|µs|ns)/gi)].reduce((sum, [, n, unit]) => sum + Number(n) * DURATION_UNITS[unit.toLowerCase()], 0);
    return now + Math.ceil(ms);
  }
  const again = /try again at\s+(?:([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(?:\d{4},?\s+)?)?(\d{1,2}(?::\d{2})?)\s*([ap]m)\b/i.exec(text);
  if (again) return parseResetText(`resets ${again[1] ? `${again[1]} ${again[2]}, ` : ''}${again[3]}${again[4]}`, now);
  return null;
}

// The proxy's message when every account it has for a model is cooling down (its 429 bodies, both vendors).
const POOL_COOLING = /All credentials for model \S+ are cooling down/;

const CLAUDE_SIGNALS = { rate_limit: 'limit', authentication_failed: 'login' };
const CODEX_CALLS = ['function_call', 'custom_tool_call', 'local_shell_call'];

// A call that only waits, or asks whether a command has finished. A command that hangs gets these for
// as long as the model keeps asking, so they say nothing about the command. These are the forms in
// real rollouts: `wait`, `sleep`, and an `exec` whose only tool call is write_stdin with nothing to type.
function codexOnlyWaits({ name, arguments: args, input }) {
  if (name === 'wait' || name === 'sleep') return true;
  const body = args ?? input ?? '';
  if (name === 'write_stdin') return !/"chars"\s*:\s*"[^"]/.test(body);
  if (name !== 'exec') return false;
  const tools = [...body.matchAll(/\btools\.(\w+)/g)].map((m) => m[1]);
  return tools.length > 0 && tools.every((tool) => tool === 'write_stdin') && !/\bchars\s*:\s*(?!\s|""|'')/.test(body);
}

const messageText = (message) => {
  const content = message?.content;
  if (typeof content === 'string') return content;
  return Array.isArray(content) ? content.map((c) => c?.text ?? '').join(' ').trim() : '';
};

// One agent's transcript, read by appended bytes only. A resume starts at the size the file had,
// so rows of the earlier terminal, an unanswered tool call among them, do not count.
export class TranscriptWatch {
  tools = new Set();
  // Claude: the agent's own background tasks that have not ended, by task id: a command run in the background, or a
  // Monitor. Claude Code starts a new turn when one ends, so a turn end leaves them running (D59).
  background = new Set();
  #endedTasks = new Set();
  // When this agent's first row was written, which is about when its MCP servers start. No tool can start
  // until a model has answered. A tool's own row is no use for this: real Claude started one before it (0.4 s).
  firstRowAt = null;
  // Codex is waiting on a command, between calls that ask about it.
  polling = false;
  // Rows that say the agent did something. Codex asking about a command again is not one.
  work = 0;
  outputTokens = null;
  // The tokens of this conversation's latest response, as Claude Code counts an agent's: all of its input, cache
  // included, plus its output. So about the conversation's size, not what it has spent. Null until a response.
  contextTokens = null;
  apiError = null;
  // The vendor's own kind for that error, where it gives one: Codex's codex_error_info (model_not_found, D77), Claude
  // Code's row error, and model_not_found for muse's words for a model that does not exist (D88).
  apiErrorKind = null;
  // A reply from the model since this watch began, so since this terminal's start: an API error after one is not one
  // in a row with the errors before it (D77).
  replied = false;
  signal = null;
  fullWindow = null;
  serviceTier = null;
  // What the vendor says ran. Claude's transcript names the model but not the effort.
  model = null;
  effort = null;
  #messageTokens = new Map();
  #pollCalls = new Set();
  // agy: the calls its model made that have no result row yet, oldest first.
  #agyCalls = [];
  // Claude through the proxy: the reset its last 429 retry row named, should the row that ends the retries name none.
  #retryReset = null;
  #seen;
  #parsed;

  // pool: the agent runs on the proxy's pool (D66), whose limits look different from the vendor's own.
  constructor(provider, path = null, offset = 0, { pool = false } = {}) {
    this.provider = provider;
    this.path = path;
    this.pool = pool;
    this.#seen = offset;
    this.#parsed = offset;
  }

  attach(path, offset = 0) {
    if (path === this.path) return;
    this.path = path;
    this.#seen = offset;
    this.#parsed = offset;
  }

  // True when the file changed. Only whole lines are parsed: a torn last line waits for its end.
  read() {
    if (!this.path) return false;
    let size;
    try {
      size = statSync(this.path).size;
    } catch {
      return false;
    }
    if (size === this.#seen) return false;
    if (size <= this.#parsed) {
      this.#seen = size;
      this.#parsed = size;
      return true;
    }
    // At most READ_CHUNK a look, so a huge file is read over several looks and never as one string.
    const bytes = Buffer.alloc(Math.min(size - this.#parsed, READ_CHUNK));
    try {
      const fd = openSync(this.path, 'r');
      try {
        readSync(fd, bytes, 0, bytes.length, this.#parsed);
      } finally {
        closeSync(fd);
      }
    } catch {
      // Trouble with one agent's file is that agent's: it shows as no growth, and is tried again.
      return false;
    }
    // A line longer than a whole chunk is skipped, not waited for.
    const end = bytes.lastIndexOf(0x0a) + 1 || (bytes.length === READ_CHUNK ? READ_CHUNK : 0);
    this.#parsed += end;
    // Not all read: the next look carries on at once, so the file counts as changed until it is done.
    this.#seen = this.#parsed < size ? -1 : size;
    for (const line of bytes.subarray(0, end).toString('utf8').split('\n')) {
      if (!line) continue;
      let row;
      try {
        row = JSON.parse(line);
      } catch {
        continue;
      }
      if (row === null || typeof row !== 'object') continue;
      const at = row.timestamp ?? row.created_at;
      if (this.firstRowAt === null && at) this.firstRowAt = Date.parse(at) || null;
      if (this.provider === 'claude') {
        this.work++;
        this.#claudeRow(row);
      } else if (this.provider === 'agy') {
        this.work++;
        this.#agyRow(row);
      } else if (this.provider === 'muse') {
        // A line is a record, or a frame of records, each as a JSON string.
        const records = Array.isArray(row.children) ? row.children.map((child) => {
          try {
            return JSON.parse(child.record_json);
          } catch {
            return null;
          }
        }).filter(Boolean) : [row];
        for (const record of records) {
          this.work++;
          if (this.firstRowAt === null && typeof record.recorded_at === 'number') this.firstRowAt = Math.floor(record.recorded_at / 1000);
          this.#museRecord(record);
        }
      } else {
        if (this.#codexWork(row)) this.work++;
        this.#codexRow(row);
      }
    }
    return true;
  }

  // A turn that ended leaves nothing running, even if a call never got its answer. Background tasks run on.
  turnEnded() {
    this.tools.clear();
    this.polling = false;
  }

  #claudeRow(row) {
    const { message } = row;
    if (row.type === 'assistant') {
      if (row.isApiErrorMessage) {
        const text = messageText(message) || String(row.error ?? 'API error');
        // Every real limit row is a 429 with error rate_limit; through the proxy the status is the surer of the two (D66).
        const kind = CLAUDE_SIGNALS[row.error] ?? (this.pool && (row.apiErrorStatus === 429 || POOL_COOLING.test(text)) ? 'limit' : undefined);
        const resetAt = parseResetText(text) ?? (this.pool && kind === 'limit' ? parseRetryText(text) ?? this.#retryReset : null);
        // The limit's own name: "your weekly limit", "your Fable limit" (all seen in real rows).
        if (kind) this.signal = { kind, reason: text, resetAt, limitName: /\byour\s+(.+?)\s+limit\b/i.exec(text)?.[1] ?? null };
        else {
          this.apiError = text;
          // "There's an issue with the selected model (…). It may not exist or you may not have access to it." is error
          // model_not_found (Claude Code 2.1.322's binary; not seen live).
          this.apiErrorKind = typeof row.error === 'string' ? row.error : null;
        }
        return;
      }
      this.apiError = null;
      this.apiErrorKind = null;
      this.replied = true;
      if (message?.model && !message.model.startsWith('<')) this.model = message.model;
      // Every content block of one API message has its own row, each with that message's usage.
      const tokens = message?.usage?.output_tokens;
      if (message?.id && typeof tokens === 'number') {
        this.#messageTokens.set(message.id, tokens);
        this.outputTokens = [...this.#messageTokens.values()].reduce((sum, n) => sum + n, 0);
        const { input_tokens: input = 0, cache_creation_input_tokens: written = 0, cache_read_input_tokens: read = 0 } = message.usage;
        this.contextTokens = input + written + read + tokens;
      }
      for (const block of Array.isArray(message?.content) ? message.content : []) {
        if (block?.type === 'tool_use' && block.id) this.tools.add(block.id);
      }
    } else if (row.type === 'user') {
      // Only a result ends a tool. A plain user row can arrive with one still running: real
      // transcripts have background task notifications and typed messages there.
      const { content } = message ?? {};
      if (Array.isArray(content)) {
        for (const block of content) if (block?.type === 'tool_result') this.tools.delete(block.tool_use_id);
      }
      // Bash in the background answers with backgroundTaskId (also when Claude Code moved it there at its time
      // limit), a Monitor with taskId. TaskStop answers with task_id, and the task it stops sends no notice.
      const result = row.toolUseResult;
      const task = result?.backgroundTaskId ?? result?.taskId;
      if (typeof task === 'string' && !this.#endedTasks.has(task)) this.background.add(task);
      if (typeof result?.task_id === 'string') this.#taskEnded(result.task_id);
      this.#tasksEnded(messageText(message));
    } else if (row.type === 'queue-operation' && row.operation === 'enqueue') this.#tasksEnded(row.content);
    // An API key gets Claude Code's retries on a 429, ten of them, each a row like this (seen through a fixture proxy).
    else if (this.pool && row.type === 'system' && row.subtype === 'api_error' && row.error?.status === 429) {
      this.#retryReset = parseRetryText(`${row.error.message ?? ''} ${row.error.formatted ?? ''}`) ?? this.#retryReset;
    }
  }

  // Claude Code's notice that background tasks ended: a <status> (completed, failed, killed, stopped) and the ids it
  // names, which can be several. A Monitor's events have no <status> and end nothing, except the one it sends when it
  // expires. Queued first, then the message of the turn it starts.
  #tasksEnded(text) {
    if (typeof text !== 'string' || !text.trimStart().startsWith('<task-notification>')) return;
    for (const [, notice] of text.matchAll(/<task-notification>([\s\S]*?)<\/task-notification>/g)) {
      if (!/<status>[^<]+<\/status>|<event>\[Monitor expired after /.test(notice)) continue;
      for (const [, id] of notice.matchAll(/<task-id>([^<]+)<\/task-id>/g)) this.#taskEnded(id);
    }
  }

  // An end seen before its start is kept, so the start does not count.
  #taskEnded(id) {
    this.background.delete(id);
    this.#endedTasks.add(id);
  }

  // agy's transcript.jsonl (D70, agy 1.5.5): a row is written when its step is done. A PLANNER_RESPONSE is the model's,
  // with its tokens and the tool calls it makes, written before they run; each call's GENERIC row, in order, is its
  // result (measured: a call stays in flight between them). A denied call gets no row and its turn ends, so a turn's
  // USER_INPUT leaves nothing in flight. A command past its foreground wait runs on as a background task: its GENERIC
  // row has status RUNNING and names the task, which ends in a SYSTEM_MESSAGE from it, or when the agent's own
  // manage_task status says so. ERROR_MESSAGE has not been seen (its words come from the binary's strings).
  #agyRow(row) {
    const text = typeof row.content === 'string' ? row.content : '';
    if (row.type === 'USER_INPUT') {
      this.tools.clear();
      this.#agyCalls = [];
    } else if (row.type === 'PLANNER_RESPONSE') {
      this.apiError = null;
      this.apiErrorKind = null;
      this.replied = true;
      // A reply after busy servers: agy got through by itself.
      if (this.signal?.kind === 'busy') this.signal = null;
      const { input_tokens: input = 0, cache_read_tokens: read = 0, output_tokens: output } = row;
      if (typeof output === 'number') {
        this.#messageTokens.set(row.step_index, output);
        this.outputTokens = [...this.#messageTokens.values()].reduce((sum, n) => sum + n, 0);
        // agy's input_tokens leaves out what the cache served (measured: the two add up to the context).
        this.contextTokens = input + read + output;
      }
      (Array.isArray(row.tool_calls) ? row.tool_calls : []).forEach((_, i) => {
        const id = `${row.step_index}.${i}`;
        this.tools.add(id);
        this.#agyCalls.push(id);
      });
    } else if (row.type === 'GENERIC') {
      const call = this.#agyCalls.shift();
      if (call) this.tools.delete(call);
      const task = /\btask id: (\S+)/.exec(text)?.[1];
      if (row.status === 'RUNNING' && task && !this.#endedTasks.has(task)) this.background.add(task);
      const checked = /^Task: (\S+)\nStatus: (\w+)/m.exec(text);
      if (checked && checked[2] !== 'RUNNING') this.#taskEnded(checked[1]);
    } else if (row.type === 'SYSTEM_MESSAGE') {
      for (const [, id] of text.matchAll(/content=Task id "([^"]+)" finished/g)) this.#taskEnded(id);
    } else if (row.type === 'ERROR_MESSAGE') {
      const reason = text.trim() || 'agy reported an error';
      // Its words for a limit (agy 1.5.5's binary): "You have exhausted your quota on this model.", "Usage limit reached".
      // Through the proxy's pool (D155) it says "Individual quota reached. ... Resets in 29h44m11s.": a limit there, so the
      // pool's reset decides; off the pool what to do with it is still Fitz's to decide, so it stays an API error.
      if (/exhausted your quota|RESOURCE_EXHAUSTED|quota exceeded|usage limit reached/i.test(reason) || (this.pool && /quota reached/i.test(reason))) this.signal = { kind: 'limit', reason, resetAt: parseResetText(reason) ?? parseRetryText(reason) };
      else if (/not logged in|authentication required|sign in again|login expired/i.test(reason)) this.signal = { kind: 'login', reason, resetAt: null };
      // "Our servers are experiencing high traffic right now, please try again in a minute." (agy 1.5.5's binary): the
      // agent waits a minute and carries on, as Fitz decided (D76).
      else if (/experiencing high traffic|try again in a minute/i.test(reason)) this.signal = { kind: 'busy', reason, resetAt: null };
      else {
        this.apiError = reason;
        this.apiErrorKind = null;
      }
    }
  }

  // muse's session.jsonl (D71, muse 1.4.15, measured): a turn is runtime.session run started ... terminal; each model
  // step's model_completed names the model and its usage, whose input_tokens holds the cached part (cached_tokens
  // grows inside it), so the context is input plus output. A tool runs from tool_batch.effect.started to its
  // terminal, by call id; one whose terminal says its task is still pending runs on as a background command, until
  // that task's own completed, failed or cancelled event, and muse then starts a new turn by itself (D59). A failed
  // turn's reason is the error. Its rows at a usage limit or a rejected login have not been seen: their words are
  // the binary's.
  #museRecord(record) {
    const payload = record.payload ?? {};
    const event = payload.event ?? {};
    if (record.payload_type === 'runtime.session' && payload.kind === 'run') {
      if (event.kind === 'started') this.tools.clear();
      else if (event.kind === 'model_completed') {
        this.apiError = null;
        this.apiErrorKind = null;
        this.replied = true;
        if (typeof event.model === 'string') this.model = event.model;
        const { input_tokens: input = 0, output_tokens: output } = event.usage ?? {};
        if (typeof output === 'number') {
          this.#messageTokens.set(record.id, output);
          this.outputTokens = [...this.#messageTokens.values()].reduce((sum, n) => sum + n, 0);
          this.contextTokens = input + output;
        }
      } else if (event.kind === 'terminal' && event.terminal === 'failed') {
        const reason = String(event.reason ?? 'muse ended its turn with an error');
        // Its words (muse 1.4.15's binary): "usage limit reached", "rate limited", "... for increased limits, or wait for
        // usage to reset at ...", and "authentication failed" for a login it no longer takes.
        if (/usage limit|quota|rate.?limit|payment|wait for usage to reset/i.test(reason)) this.signal = { kind: 'limit', reason, resetAt: parseResetText(reason) };
        else if (/credential|not (signed|logged) in|sign in|log in|unauthori[sz]ed|\b401\b|authentication failed/i.test(reason)) this.signal = { kind: 'login', reason, resetAt: null };
        else {
          this.apiError = reason;
          // "model `muse-bogus-1.0` does not exist or you lack access" (seen live, run wf_3239f9887ec3; D88).
          this.apiErrorKind = /\bmodel `[^`]*` does not exist\b/.test(reason) ? 'model_not_found' : null;
        }
      }
    } else if (record.payload_type === 'runtime.session' && payload.kind === 'task') {
      if (['completed', 'failed', 'cancelled'].includes(event.kind) && event.task_id) this.#taskEnded(event.task_id);
    } else if (record.payload_type === 'tool_batch.effect.started') {
      if (payload.record?.call_id) this.tools.add(payload.record.call_id);
    } else if (record.payload_type === 'tool_batch.effect.terminal') {
      const effect = payload.record ?? {};
      this.tools.delete(effect.call_id);
      if (effect.outcome?.task_completion?.kind === 'pending' && effect.task_id && !this.#endedTasks.has(effect.task_id)) this.background.add(effect.task_id);
    }
  }

  #codexWork({ type, payload }) {
    const kind = payload?.type;
    if (type === 'response_item' && CODEX_CALLS.includes(kind)) {
      this.polling = codexOnlyWaits(payload);
      if (this.polling) this.#pollCalls.add(payload.call_id);
      return !this.polling;
    }
    if (type === 'response_item' && kind?.endsWith('_output') && this.#pollCalls.delete(payload.call_id)) return false;
    const stops = (type === 'response_item' && kind === 'message' && payload.role === 'user')
      || (type === 'event_msg' && (kind === 'task_complete' || kind === 'turn_aborted'));
    if (stops) this.polling = false;
    return !this.polling;
  }

  #codexRow({ type, payload }) {
    if (!payload) return;
    if (type === 'turn_context') {
      this.model = payload.model ?? this.model;
      this.effort = payload.effort ?? this.effort;
    } else if (type === 'response_item') {
      // What the model sends back: a message, its reasoning, or a call.
      if ((payload.type === 'message' && payload.role === 'assistant') || payload.type === 'reasoning' || CODEX_CALLS.includes(payload.type)) {
        this.replied = true;
        this.apiError = null;
        this.apiErrorKind = null;
      }
      if (CODEX_CALLS.includes(payload.type) && payload.call_id) this.tools.add(payload.call_id);
      // A local_shell_call may be answered by a function_call_output: the call id is what pairs them.
      else if (payload.type?.endsWith('_output') && payload.call_id) this.tools.delete(payload.call_id);
    } else if (type === 'event_msg') {
      if (payload.type === 'task_complete' || payload.type === 'turn_aborted') {
        this.tools.clear();
        if (payload.error) this.#codexTurnError(payload.error);
      }
      else if (payload.type === 'thread_settings_applied') this.serviceTier = payload.thread_settings?.service_tier ?? this.serviceTier;
      else if (payload.type === 'token_count') {
        const tokens = payload.info?.total_token_usage?.output_tokens;
        if (typeof tokens === 'number') this.outputTokens = tokens;
        // Codex's input_tokens already holds the cached part, so total_tokens is input plus output.
        const last = payload.info?.last_token_usage?.total_tokens;
        if (typeof last === 'number') this.contextTokens = last;
        this.#codexLimit(payload.rate_limits);
      }
    }
  }

  // rate_limit_reached_type is the limit itself. A window at 100% is not: real agents work on past
  // it, without credits too, so it only says why an agent that has stopped did so. The reset is a full
  // window's. With none full, a window's reset says nothing about when the limit ends (credits
  // depleted, as in every real row, has no time-based reset), so there is none, and the list's is used.
  #codexLimit(limits) {
    if (!limits) return;
    const windows = [limits.primary, limits.secondary].filter(Boolean);
    const full = windows.filter((w) => w.used_percent >= 100);
    const resets = full.map((w) => w.resets_at).filter((at) => typeof at === 'number' && at > 0);
    const resetAt = resets.length ? Math.max(...resets) * 1000 : null;
    if (limits.rate_limit_reached_type) this.signal = { kind: 'limit', reason: limits.rate_limit_reached_type, resetAt };
    const canCarryOn = limits.credits?.has_credits || limits.credits?.unlimited;
    this.fullWindow = full.length && !canCarryOn ? { kind: 'limit', reason: `${limits.limit_id ?? 'codex'} window at 100%`, resetAt } : null;
  }

  // Codex ends a turn it could not finish with the error in task_complete: a usage limit is codex_error_info
  // usage_limit_exceeded (real rollouts, with a token_count naming the limit before it). Through the proxy no
  // token_count names one, as it sends no rate-limit headers, so this row is the limit (D66). A 429 that is not a
  // usage limit, such as the proxy's model_cooldown, has not been seen in a rollout: its status code or the proxy's
  // own words are looked for.
  // Any other error ends the turn as an API error, on the pool or not (D77): a proxy restarting answered
  // "unknown provider for model gpt-6.1-terra" with model_not_found (run wf_c27ca1d429f4). On its own login a usage
  // limit is told by token_count's rate limits, so it is not taken for one here.
  #codexTurnError(error) {
    const text = typeof error.message === 'string' ? error.message : '';
    const info = error.codex_error_info;
    if (this.pool && (info === 'usage_limit_exceeded' || /"http_status_code":429\b/.test(JSON.stringify(info ?? null)) || POOL_COOLING.test(text) || /\b429 Too Many Requests\b/.test(text))) {
      this.signal = { kind: 'limit', reason: text || String(info), resetAt: parseRetryText(text) };
    } else if (info !== 'usage_limit_exceeded') {
      this.apiError = text || (typeof info === 'string' ? info : 'Codex ended its turn with an error');
      this.apiErrorKind = typeof info === 'string' ? info : null;
    }
  }

  // For an agent that stopped by itself: a turn end, a stall, an error or an exit.
  get stopSignal() {
    return this.signal ?? this.fullWindow;
  }
}
