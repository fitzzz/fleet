// Reads what a running agent writes about itself: transcript growth, tools in flight, output
// tokens, and the rows that mean a limit, a rejected login or an API error.
import { closeSync, existsSync, openSync, readSync, readdirSync, readlinkSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const claudeProjectsDir = (config) =>
  config.transcripts?.claudeProjects ?? join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'projects');
export const codexSqliteHome = (config) =>
  config.transcripts?.codexHome ?? process.env.CODEX_SQLITE_HOME ?? join(homedir(), '.codex');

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

// Subagent threads share the process, and their rollouts start later, so the earliest name is the agent's own.
export function findCodexRollout(pid) {
  if (!pid) return null;
  let fds;
  try {
    fds = readdirSync(`/proc/${pid}/fd`);
  } catch {
    return null;
  }
  const open = [];
  for (const fd of fds) {
    try {
      const target = readlinkSync(`/proc/${pid}/fd/${fd}`);
      if (/\/rollout-[^/]*\.jsonl$/.test(target)) open.push(target);
    } catch {}
  }
  return open.sort()[0] ?? null;
}

export const codexThreadId = (path) => /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/.exec(path)?.[1] ?? null;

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
// A time with no date is its next occurrence, and a date with no year is the nearest one ahead.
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
      const at = zonedToMs(part('year'), month, Number(dayWord), hour, minute, zone);
      return at >= now - 86400000 ? at : zonedToMs(part('year') + 1, month, Number(dayWord), hour, minute, zone);
    }
    const at = zonedToMs(part('year'), part('month') - 1, part('day'), hour, minute, zone);
    return at > now ? at : zonedToMs(part('year'), part('month') - 1, part('day') + 1, hour, minute, zone);
  } catch {
    return null;
  }
}

const CLAUDE_SIGNALS = { rate_limit: 'limit', authentication_failed: 'login' };
const CODEX_CALLS = ['function_call', 'custom_tool_call', 'local_shell_call'];

const messageText = (message) => {
  const content = message?.content;
  if (typeof content === 'string') return content;
  return Array.isArray(content) ? content.map((c) => c?.text ?? '').join(' ').trim() : '';
};

// One agent's transcript, read by appended bytes only. A resume starts at the size the file had,
// so rows of the earlier terminal, an unanswered tool call among them, do not count.
export class TranscriptWatch {
  tools = new Set();
  outputTokens = null;
  apiError = null;
  signal = null;
  fullWindow = null;
  serviceTier = null;
  // What the vendor says ran. Claude's transcript names the model but not the effort.
  model = null;
  effort = null;
  #messageTokens = new Map();
  #seen;
  #parsed;

  constructor(provider, path = null, offset = 0) {
    this.provider = provider;
    this.path = path;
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
    const bytes = Buffer.alloc(size - this.#parsed);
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
    this.#seen = size;
    const end = bytes.lastIndexOf(0x0a) + 1;
    this.#parsed += end;
    for (const line of bytes.subarray(0, end).toString('utf8').split('\n')) {
      if (!line) continue;
      let row;
      try {
        row = JSON.parse(line);
      } catch {
        continue;
      }
      if (row === null || typeof row !== 'object') continue;
      if (this.provider === 'claude') this.#claudeRow(row);
      else this.#codexRow(row);
    }
    return true;
  }

  // A turn that ended leaves nothing running, even if a call never got its answer.
  turnEnded() {
    this.tools.clear();
  }

  #claudeRow(row) {
    const { message } = row;
    if (row.type === 'assistant') {
      if (row.isApiErrorMessage) {
        const text = messageText(message) || String(row.error ?? 'API error');
        const kind = CLAUDE_SIGNALS[row.error];
        if (kind) this.signal = { kind, reason: text, resetAt: parseResetText(text) };
        else this.apiError = text;
        return;
      }
      this.apiError = null;
      if (message?.model && !message.model.startsWith('<')) this.model = message.model;
      // Every content block of one API message has its own row, each with that message's usage.
      const tokens = message?.usage?.output_tokens;
      if (message?.id && typeof tokens === 'number') {
        this.#messageTokens.set(message.id, tokens);
        this.outputTokens = [...this.#messageTokens.values()].reduce((sum, n) => sum + n, 0);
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
    }
  }

  #codexRow({ type, payload }) {
    if (!payload) return;
    if (type === 'turn_context') {
      this.model = payload.model ?? this.model;
      this.effort = payload.effort ?? this.effort;
    } else if (type === 'response_item') {
      if (CODEX_CALLS.includes(payload.type) && payload.call_id) this.tools.add(payload.call_id);
      // A local_shell_call may be answered by a function_call_output: the call id is what pairs them.
      else if (payload.type?.endsWith('_output') && payload.call_id) this.tools.delete(payload.call_id);
    } else if (type === 'event_msg') {
      if (payload.type === 'task_complete' || payload.type === 'turn_aborted') this.tools.clear();
      else if (payload.type === 'thread_settings_applied') this.serviceTier = payload.thread_settings?.service_tier ?? this.serviceTier;
      else if (payload.type === 'token_count') {
        const tokens = payload.info?.total_token_usage?.output_tokens;
        if (typeof tokens === 'number') this.outputTokens = tokens;
        this.#codexLimit(payload.rate_limits);
      }
    }
  }

  // rate_limit_reached_type is the limit itself. A window at 100% is not: real agents work on past
  // it, without credits too, so it only says why an agent that has stopped did so.
  #codexLimit(limits) {
    if (!limits) return;
    const windows = [limits.primary, limits.secondary].filter(Boolean);
    const full = windows.filter((w) => w.used_percent >= 100);
    const resets = (full.length ? full : windows).map((w) => w.resets_at).filter((at) => typeof at === 'number' && at > 0);
    const resetAt = resets.length ? Math.max(...resets) * 1000 : null;
    if (limits.rate_limit_reached_type) this.signal = { kind: 'limit', reason: limits.rate_limit_reached_type, resetAt };
    const canCarryOn = limits.credits?.has_credits || limits.credits?.unlimited;
    this.fullWindow = full.length && !canCarryOn ? { kind: 'limit', reason: `${limits.limit_id ?? 'codex'} window at 100%`, resetAt } : null;
  }

  // For an agent that stopped by itself: a turn end, a stall, an error or an exit.
  get stopSignal() {
    return this.signal ?? this.fullWindow;
  }
}
