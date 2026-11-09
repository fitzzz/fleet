// Push notifications through ntfy (D46): one when a launch starts, one when each phase is finished, one
// when it ends, carrying the lead's summary. None of it may harm a run: each push is one POST with a short
// limit, never retried and never awaited by the script, and a failure is only noted.
import { appendFileSync, closeSync, existsSync, openSync, writeSync } from 'node:fs';
import { basename, join } from 'node:path';
import { readRows } from './journal.mjs';
import { ENGINE_LOST, endStatus, humanDuration } from './notify.mjs';
import { readJson } from './state.mjs';

export const PUSH_LIMIT_MS = 5000;
const BODY_LIMIT = 400;
const TITLE_LIMIT = 200;
// An agent that will not move again, as the panel counts it (ui/companion/mods/swarm/main.js, SETTLED_ROW
// and ENDED_ROW): a phase is finished once all of its agents are.
const SETTLED = new Set(['returned', 'done', 'cached', 'skipped', 'failed', 'stopped']);
const ENDED = new Set(['returned', 'done', 'cached']);
// The status word and the ntfy tag, whose emoji ntfy puts before the title (docs.ntfy.sh/emojis).
const END_WORDS = { completed: ['completed', 'white_check_mark'], failed: ['failed', 'x'], killed: ['stopped', 'stop_button'] };

// Where pushes go, settled at launch and resume: SWARM_NTFY, where an empty value turns them off, else
// the config's ntfy.url. Absent is off.
export function ntfyUrl(config, env = process.env) {
  if (env.SWARM_NTFY !== undefined) return env.SWARM_NTFY.trim() || null;
  const url = config.ntfy?.url;
  return typeof url === 'string' && url.trim() ? url.trim() : null;
}

const oneLine = (text) => String(text).replace(/\s+/g, ' ').trim();
const firstLine = (text) => oneLine(String(text).split('\n').find((line) => line.trim()) ?? '');
const clip = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
// A header value is bytes. ntfy reads UTF-8 sent as RFC 2047 (docs.ntfy.sh/publish), which every client
// library can send.
const headerText = (text) => (/^[\x20-\x7e]*$/.test(text) ? text : `=?UTF-8?B?${Buffer.from(text).toString('base64')}?=`);

// One POST. Null once ntfy took it, else why not. Never throws.
export async function push(url, { title, tags, priority = null, body }) {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { Title: headerText(clip(oneLine(title), TITLE_LIMIT)), Tags: tags, ...(priority ? { Priority: priority } : {}), 'Content-Type': 'text/plain; charset=utf-8' },
      body: clip(String(body).trim(), BODY_LIMIT),
      signal: AbortSignal.timeout(PUSH_LIMIT_MS),
    });
    await res.arrayBuffer();
    return res.ok ? null : `ntfy answered ${res.status}`;
  } catch (e) {
    if (e.name === 'TimeoutError') return `no answer within ${PUSH_LIMIT_MS / 1000} s`;
    return e.cause?.code ?? e.cause?.message ?? e.message;
  }
}

export function startMessage(run, resumed) {
  const verb = resumed ? 'resumed' : 'started';
  const who = run.lead ? `${verb} by ${run.lead}` : `${verb} outside Herdr`;
  const titles = (run.phases ?? []).map((p) => p.title);
  const phases = titles.length ? `${plural(titles.length, 'phase')}: ${titles.join(', ')}` : 'no phases';
  return { title: run.name, tags: 'arrow_forward', body: `${who} in ${basename(run.cwd)} · ${phases}` };
}

export function phaseMessage(run, title, rows, ms) {
  const failed = rows.filter((r) => r.state === 'failed').length;
  const done = rows.length ? `${rows.filter((r) => ENDED.has(r.state)).length}/${rows.length} done` : 'no agents';
  return { title: `${run.name} · ${title}`, tags: 'heavy_check_mark', body: [done, humanDuration(ms), failed ? `${failed} failed` : null].filter(Boolean).join(' · ') };
}

// How the launch that ended came out: result.json, else, for an engine that died, what state.json last said.
function endFacts(runDir) {
  const outcome = readJson(join(runDir, 'result.json'));
  if (outcome) return { status: outcome.status, ms: outcome.usage?.duration_ms ?? 0, agents: outcome.usage?.agents ?? 0, outcome };
  const state = readJson(join(runDir, 'state.json'));
  return { status: 'killed', ms: (state?.priorMs ?? 0) + (state?.startedAt ? Date.now() - state.startedAt : 0), agents: state?.agents?.length ?? 0, outcome: { error: ENGINE_LOST } };
}

// With no summary from a lead: the script's report(), else what went wrong, else a text result's first
// line, else the end message's own summary line.
function ownWords(run, { status, ms, agents, outcome }) {
  if (outcome.report) return outcome.report;
  if (outcome.error && outcome.error !== 'stopped') return firstLine(outcome.error);
  if (outcome.distinctFailures?.length) return outcome.distinctFailures.map((f) => `${f.label}: ${f.reason}`).join('; ');
  if (typeof outcome.value === 'string' && outcome.value.trim()) return firstLine(outcome.value);
  return `${run.name} ${status === 'killed' ? 'was stopped after' : `${status} in`} ${humanDuration(ms)}, ${plural(agents, 'agent')}.`;
}

export function endMessage(run, facts, summary) {
  const [word, tags] = END_WORDS[facts.status] ?? [facts.status, 'grey_question'];
  return {
    title: `${run.name} ${word} · ${humanDuration(facts.ms)} · ${plural(facts.agents, 'agent')}`,
    tags,
    priority: facts.status === 'failed' ? 'high' : null,
    body: summary ?? ownWords(run, facts),
  };
}

const claimPath = (runDir, launch) => join(runDir, `ntfy-end.${launch}`);

// The one end push of a launch, from whichever comes first: `swarm summary`, or the engine's watcher. The
// claim is created with O_EXCL, so of any number of senders exactly one sends, and a summary written again
// later finds it there. Its content says how the push went. Never throws.
export async function sendEnd(runDir, by, engine = null) {
  try {
    const run = readJson(join(runDir, 'run.json'));
    // Off; a launch that has not ended (end.txt is its outbox, which a resume removes); one a resume took over.
    if (!run?.ntfy || !run.launch || !existsSync(join(runDir, 'end.txt')) || (engine && run.engineTerminal !== engine)) return;
    let fd;
    try {
      fd = openSync(claimPath(runDir, run.launch), 'wx', 0o600);
    } catch {
      return;
    }
    try {
      const summary = readJson(join(runDir, 'summary.json'))?.text ?? null;
      const error = await push(run.ntfy, endMessage(run, endFacts(runDir), summary));
      writeSync(fd, JSON.stringify({ by, at: Date.now(), summary: summary !== null, error }));
    } finally {
      closeSync(fd);
    }
  } catch {
    // A push is never worth a failed command or a dead watcher.
  }
}

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

// The engine's end push, sent by its watcher once the engine has gone, however it went. A lead that got
// the end message has waitMs to write its summary, which `swarm summary` sends; the watcher sends as soon
// as it sees one, or at the limit with the run's own words. No lead, or one that was not reached: at once.
export async function pushEnd(runDir, engine, waitMs) {
  try {
    const run = readJson(join(runDir, 'run.json'));
    if (!run?.ntfy || !run.launch || run.engineTerminal !== engine) return;
    if (run.notify !== false && run.lead && endStatus(runDir, run).state === 'delivered') {
      const until = Date.now() + waitMs;
      const settled = () => existsSync(join(runDir, 'summary.json')) || existsSync(claimPath(runDir, run.launch)) || readJson(join(runDir, 'run.json'))?.engineTerminal !== engine;
      while (Date.now() < until && !settled()) await pause(250);
    }
    await sendEnd(runDir, 'watcher', engine);
  } catch {
    // As in sendEnd.
  }
}

// The engine's start and phase pushes. They go one after another, so they arrive in order, and nothing
// waits for them but the engine's exit. Each is recorded in ntfy.jsonl before it goes, so a phase is
// pushed once per run, across resumes too. The first failure of a launch is logged; all are in ntfy.jsonl.
export class Pushes {
  constructor({ run, runDir, log, resumed }) {
    this.run = run;
    this.url = run.ntfy ?? null;
    this.path = join(runDir, 'ntfy.jsonl');
    this.log = log;
    this.resumed = resumed;
    this.sent = new Set(readRows(this.path).filter((r) => r.type === 'phase').map((r) => r.title));
    this.began = new Map();
    this.chain = Promise.resolve();
    this.closed = false;
    this.flagged = false;
  }

  #record(row) {
    try {
      appendFileSync(this.path, `${JSON.stringify({ at: Date.now(), launch: this.run.launch, ...row })}\n`, { mode: 0o600 });
    } catch {
      // Only the record is lost.
    }
  }

  #send(row, message) {
    this.#record(row);
    this.chain = this.chain.then(async () => {
      const error = await push(this.url, message);
      if (!error) return;
      this.#record({ type: 'failed', of: row.type, title: row.title, error });
      if (!this.flagged) {
        this.flagged = true;
        this.log(`flagged: ntfy push to ${this.url} failed (${error}); not retried, later failures only in ntfy.jsonl`);
      }
    }).catch(() => {});
  }

  start() {
    if (this.url) this.#send({ type: 'start' }, startMessage(this.run, this.resumed));
  }

  // When a phase began in this launch, for its push's duration.
  running(title) {
    if (!this.began.has(title)) this.began.set(title, Date.now());
  }

  // A phase the script has moved on from (the engine marks it done, and the panel shows ✓) whose agents
  // have all settled. One still open when the run ends is left to the end push. Its agents are the script's,
  // as the panel counts them: a helper is its asker's (D51).
  check(phases, rows) {
    if (!this.url || this.closed) return;
    try {
      for (const phase of phases) {
        if (phase.state !== 'done' || this.sent.has(phase.title)) continue;
        const mine = rows.filter((r) => r.phase === phase.title && r.parent === undefined);
        if (!mine.every((r) => SETTLED.has(r.state))) continue;
        this.sent.add(phase.title);
        this.#send({ type: 'phase', title: phase.title }, phaseMessage(this.run, phase.title, mine, Date.now() - (this.began.get(phase.title) ?? Date.now())));
      }
    } catch {
      // As in sendEnd.
    }
  }

  close() {
    this.closed = true;
  }

  drain() {
    return this.chain;
  }
}
