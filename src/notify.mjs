import { appendFileSync, closeSync, existsSync, fstatSync, ftruncateSync, openSync, readFileSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONTROL_LIMIT_MS, coreAnswers, hc, hcJson } from './hc.mjs';
import { readRows } from './journal.mjs';
import { UnseenError, terminalVendor } from './lead.mjs';
import { readJson, releaseDeadLock } from './state.mjs';

// Escape closers of the message frame, its sections and hc's surrounding frame, including legacy tags.
const CLOSERS = /<\/(?=\s*(?:swarm:end|swarm:attention|fleet:end|fleet:attention|hc|result|failures|error)\b)/gi;
const NAME_LIMIT = 200;
const RESULT_LIMIT = 8000;
const FAILURES_LIMIT = 40000;
const MODELS_LIMIT = 1000;
// It travels as one argument of `hc send`, and Linux allows 128 KiB for one.
const TOTAL_BYTES = 100000;
const MAX_SEND_FAILURES = 60;
const NOT_AN_AGENT = 'the lead program does not report status, so it may be a shell: nothing was typed into it';
const SHELLS = new Set(['ash', 'bash', 'csh', 'dash', 'elvish', 'fish', 'ksh', 'mksh', 'nu', 'osh', 'pwsh', 'sh', 'tcsh', 'xonsh', 'ysh', 'zsh']);

const escapeClosers = (text) => text.replace(CLOSERS, '<\\/');
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

function cutBytes(text, max) {
  const bytes = Buffer.from(text);
  if (bytes.length <= max) return text;
  let end = Math.max(0, max);
  // Back off continuation bytes, so a character is never split.
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end--;
  return bytes.subarray(0, end).toString();
}

export function humanDuration(ms) {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

// One line, however large the fleet: what each agent that got as far as starting really ran, grouped.
// Cached agents count under what they ran as when they ran. An agent that never started counts nowhere.
export function modelsLine(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (!row.attempt) continue;
    const what = [row.ranModel ?? row.model ?? row.runner, row.ranEffort ?? row.effort].filter(Boolean).join(' ');
    groups.set(what, (groups.get(what) ?? 0) + 1);
  }
  if (!groups.size) return null;
  const sorted = [...groups].sort(([a, m], [b, n]) => n - m || (a < b ? -1 : 1));
  const text = `Models: ${sorted.map(([what, count]) => `${count} ${what}`).join(', ')}`;
  return Buffer.byteLength(text) > MODELS_LIMIT ? `${cutBytes(text, MODELS_LIMIT)}, and more` : text;
}

export function buildEnd({ run, runDir, status, value, error, failures, usage, models = null }) {
  const shortName = escapeClosers(run.name.slice(0, NAME_LIMIT));
  const verb = status === 'killed' ? 'was stopped after' : `${status} in`;
  const pointer = join(runDir, 'result.json');
  const lines = [`<fleet:end run="${run.id}" status="${status}" name="${shortName.replace(/"/g, '&quot;')}">`];
  lines.push(`Summary: ${shortName} ${verb} ${humanDuration(usage.duration_ms)}, ${usage.agents} agents.`);
  if (models) lines.push(escapeClosers(models));
  if (error && error !== 'stopped') lines.push(`<error>${escapeClosers(error.slice(0, RESULT_LIMIT))}</error>`);
  if (value !== null && value !== undefined) {
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    const cut = text.length > RESULT_LIMIT ? `${text.slice(0, RESULT_LIMIT)}... full result: ${pointer}` : text;
    lines.push(`<result>${escapeClosers(cut)}</result>`);
  }
  const closing = [
    // Only what happened: a problem that did not is not reported (Fitz, 2026-11-06).
    `<usage ${['agents', 'helpers', 'done', 'failed', 'skipped', 'stopped', 'cached', 'tokens'].filter((k) => k === 'agents' || usage[k]).map((k) => `${k}="${usage[k]}"`).join(' ')} duration_ms="${usage.duration_ms}"/>`,
    `Run dir: ${runDir}. To continue from cached results: fleet resume ${run.id} --script ${join(runDir, 'script.js')}`,
    // Named, so a summary of this launch that arrives after a resume is not taken for the resumed run's.
    `Write the panel summary: fleet summary ${run.id}${run.engineTerminal ? ` --launch ${run.engineTerminal}` : ''} "<plain answer to the request>"`,
    '</fleet:end>',
  ];
  if (failures.length) {
    const text = escapeClosers(failures.map((f) => `${f.label}: ${f.reason}`).join('\n').slice(0, FAILURES_LIMIT));
    const more = `... all failures: ${pointer}`;
    const room = TOTAL_BYTES - Buffer.byteLength([...lines, ...closing, '<failures></failures>', more].join('\n'));
    const cut = cutBytes(text, room);
    lines.push(`<failures>${cut}${cut === text ? '' : more}</failures>`);
  }
  return [...lines, ...closing].join('\n');
}

const claimFile = (runDir) => join(runDir, 'end.sent');

// A claim from an earlier launch says nothing about this one, and only the engine's own watcher
// takes over a send that its engine left unfinished.
function takeClaim(path, engine, takeOver) {
  if (existsSync(path)) {
    const prior = readJson(path);
    if (prior?.engine === engine && !(takeOver && prior.state === 'sending')) return null;
    rmSync(path, { force: true });
  }
  try {
    return openSync(path, 'wx', 0o600);
  } catch {
    return null;
  }
}

// end.txt is the outbox. `end.sent` is claimed with O_EXCL before sending, so one launch
// sends once, and its content says how delivery ended. The claim is written through its descriptor:
// a resume unlinks it, and a slow sender of the old launch must not recreate it.
export async function deliver(runDir, lead, { engine, takeOver = false } = {}) {
  if (!lead) return;
  let text;
  try {
    text = readFileSync(join(runDir, 'end.txt'), 'utf8');
  } catch {
    return;
  }
  const path = claimFile(runDir);
  const fd = takeClaim(path, engine, takeOver);
  if (fd === null) return;
  const record = (state, reason) => {
    const json = JSON.stringify({ engine, state, reason, at: Date.now() });
    writeSync(fd, json, 0);
    ftruncateSync(fd, Buffer.byteLength(json));
  };
  const stillOurs = () => {
    try {
      return statSync(path).ino === fstatSync(fd).ino;
    } catch {
      return false;
    }
  };
  record('sending');
  try {
    const outcome = await sendToLead(lead, () => text, stillOurs, { config: runConfig(runDir) });
    if (outcome) record(outcome.state, outcome.reason);
  } finally {
    closeSync(fd);
  }
}

const processExists = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

// Why nothing may be typed into this terminal, or null when it may. hc presses Enter after the text, so a
// shell would run each line, and backticks or $(...) in it, and a REPL, database client, remote shell or
// editor would take it as its own input. A terminal stays `reported`, with its last status, after the
// agent that reported has exited (D18), so what runs there now is told by the foreground program itself,
// which must be Claude Code, Codex, agy or muse (terminalVendor, with the config that says where Claude Code keeps
// its records). hc notices a new foreground about half a second late (measured with hc 0.1.18), so one
// that has exited counts as gone, where its pids can be seen from here at all.
export function notTypable(record, config = {}) {
  if (!record.reported) return NOT_AN_AGENT;
  const { name, argv, pid } = record.foreground ?? {};
  const shell = [name, argv?.[0]].map((word) => word && basename(word).replace(/^-/, '')).find((word) => SHELLS.has(word));
  if (shell) return `the lead's terminal is back at a shell (${shell}), so nothing was typed into it`;
  if (pid && record.pid && processExists(record.pid) && !processExists(pid)) return 'the lead program has exited, so its terminal may be back at a shell: nothing was typed into it';
  if (!terminalVendor(record, config)) return `the lead's terminal runs ${name ?? 'a program'}, not Claude Code, Codex, agy or muse, so nothing was typed into it`;
  return null;
}

// The run's config, for where its lead's vendor keeps its records.
const runConfig = (runDir) => readJson(readJson(join(runDir, 'run.json'))?.configPath ?? '') ?? {};

// Null when it stopped being wanted before it could go. The text is asked for at each try.
export async function sendToLead(lead, text, stillWanted, { signal, config } = {}) {
  let failures = 0;
  while (stillWanted()) {
    try {
      if (!(await coreIsUp())) return { state: 'undelivered', reason: 'the core is not running' };
      // Checked every time: what is typed here is submitted, and a shell would run it.
      const refused = notTypable(await hcJson(['get', lead], { signal }), config);
      if (refused) return { state: 'undelivered', reason: refused };
      await hc(['send', lead, text()], { signal });
      return { state: 'delivered' };
    } catch (e) {
      if (signal?.aborted) return null;
      if (e.kind === 'blocked') {
        failures = 0;
        // hc wait returns at once on a lead that stays blocked, hence the pause.
        await hc(['wait', lead], { signal }).catch(() => {});
      } else if (!isPassing(e) || ++failures >= MAX_SEND_FAILURES) {
        return { state: 'undelivered', reason: e.message };
      }
      await pause(1000);
    }
  }
  return null;
}

// What the lead should hear during a run, through one sender. attention.txt is the full record. A busy
// lead gets what still holds when it frees up, in one message, and nothing after the run has ended.
export function attentionSender(runDir, lead) {
  const config = runConfig(runDir);
  const stopper = new AbortController();
  let pending = [];
  let sending = false;
  const stillWanted = () => {
    pending = pending.filter((message) => message.holds());
    return pending.length > 0 && !stopper.signal.aborted;
  };
  const drain = async () => {
    sending = true;
    while (stillWanted()) {
      let batch = [];
      const text = () => {
        let bytes = 0;
        batch = pending.filter((message) => (bytes += Buffer.byteLength(message.text) + 1) <= TOTAL_BYTES);
        return batch.map((message) => message.text).join('\n');
      };
      const outcome = await sendToLead(lead, text, stillWanted, { signal: stopper.signal, config });
      if (outcome?.state === 'delivered') pending = pending.filter((message) => !batch.includes(message));
      // A lead that cannot take text at all: they stay in attention.txt.
      else if (outcome) pending = [];
    }
    sending = false;
  };
  return {
    tell(text, holds = () => true) {
      // Kept with no lead too: it is where a person finds out why an agent waited.
      appendFileSync(join(runDir, 'attention.txt'), `${text}\n`, { mode: 0o600 });
      if (!lead) return;
      // Agent labels have no length limit. A message over one send would never fit a batch, and the
      // sender would send nothing, again and again: it goes cut, its closing line kept when it is short.
      if (Buffer.byteLength(text) >= TOTAL_BYTES) {
        const close = text.slice(text.lastIndexOf('\n') + 1);
        const kept = text.includes('\n') && Buffer.byteLength(close) <= NAME_LIMIT ? [close] : [];
        const tail = [`... cut: the whole message is in ${join(runDir, 'attention.txt')}`, ...kept].join('\n');
        text = `${cutBytes(text, TOTAL_BYTES - 2 - Buffer.byteLength(tail))}\n${tail}`;
      }
      pending.push({ text, holds });
      if (!sending) drain();
    },
    stop() {
      stopper.abort();
    },
  };
}

// `unavailable` and a dropped connection (a nonzero exit with no hc error kind) can pass. An error
// from starting hc itself, which has a string code, and every other kind will not.
const isPassing = (e) => e instanceof UnseenError || e.kind === 'unavailable' || (e.kind === 'unknown' && typeof e.code === 'number');

async function coreIsUp() {
  for (let tries = 0; tries < 10; tries++) {
    if (await coreAnswers()) return true;
    await pause(500);
  }
  return false;
}

export function endStatus(runDir, run) {
  const outbox = join(runDir, 'end.txt');
  if (!existsSync(outbox)) return { state: 'pending' };
  if (!run?.lead || run.notify === false) return { state: 'not_requested', outbox };
  const claim = readJson(claimFile(runDir));
  if (claim?.state === 'delivered') return { state: 'delivered', at: claim.at };
  return { state: 'undelivered', reason: claim?.reason ?? null, outbox };
}

// Ends what is left of one launch: terminals it started, by the engine's address, except those a
// journaled result says --keep-agents kept. A resumed engine's agents carry a different address.
export async function sweep(runDir, engine) {
  const kept = new Set(readRows(join(runDir, 'journal.jsonl')).filter((r) => r.type === 'result').map((r) => r.terminal));
  const lists = await Promise.allSettled(['fleet', 'swarm'].map((prefix) => (
    hcJson(['ls', '--all', '--label', `${prefix}.engine=${engine}`], { limitMs: CONTROL_LIMIT_MS })
  )));
  const addresses = new Set(lists.flatMap((list) => (
    list.status === 'fulfilled' ? list.value.terminals.map((t) => t.address) : []
  )));
  await Promise.all([...addresses].filter((address) => !kept.has(address)).map(async (address) => {
    await hc(['kill', address], { limitMs: CONTROL_LIMIT_MS }).catch(() => {});
    await hc(['rm', address], { limitMs: CONTROL_LIMIT_MS }).catch(() => {});
  }));
  const failed = lists.find((list) => list.status === 'rejected');
  if (failed) throw failed.reason;
}

export const ENGINE_LOST = 'the engine died without writing an outcome';

function lostOutbox(runDir, run) {
  const state = readJson(join(runDir, 'state.json'));
  const counts = state?.counts ?? {};
  const agents = state?.agents ?? [];
  // As the engine counts them: outcomes are the script's agents', so a helper still open is not one stopped (D51).
  const ended = new Set(['done', 'failed', 'skipped', 'stopped', 'cached']);
  const usage = {
    agents: agents.length,
    helpers: agents.filter((a) => a.parent !== undefined).length,
    done: counts.done ?? 0,
    failed: counts.failed ?? 0,
    skipped: counts.skipped ?? 0,
    stopped: agents.filter((a) => a.parent === undefined && !ended.has(a.state)).length,
    cached: counts.cached ?? 0,
    tokens: state?.tokens ?? null,
    duration_ms: (state?.priorMs ?? 0) + (state?.startedAt ? Date.now() - state.startedAt : 0),
  };
  const text = buildEnd({ run, runDir, status: 'killed', value: null, error: ENGINE_LOST, failures: [], usage, models: modelsLine(state?.agents ?? []) });
  writeFileSync(join(runDir, 'end.txt'), text, { mode: 0o600 });
}

// Core marks the engine finished a moment after its process ends. Before that, a start it was
// still handling could land after a sweep. False if the core stopped meanwhile: every hc call
// starts a core that is down, so each one here is preceded by a look at the socket.
async function engineFinished(engine) {
  for (let tries = 0; tries < 50; tries++) {
    if (!(await coreAnswers())) return false;
    const record = await hcJson(['get', engine], { limitMs: CONTROL_LIMIT_MS }).catch(() => null);
    if (record?.reason === 'server_stop') return false;
    if (!record || record.state === 'finished') return true;
    await pause(100);
  }
  return true;
}

// The engine's watcher: started detached at launch, reading a pipe only the engine holds, so it
// wakes however the engine ended. SIGKILL gives the engine no chance to do any of this, and
// hc kill escalates to SIGKILL within a second, too short for the engine to do it either.
async function afterEngine(runDir, engine, pid) {
  // Left by an engine that could not release it. From another pid namespace (a Codex lead's sandbox)
  // the lock file is all fleet can read, so one left behind would show the run live for good.
  releaseDeadLock(runDir, pid);
  // A stop of the core ends the engine first; give it a moment to take its socket down too.
  await pause(250);
  const up = (await coreAnswers()) && (await engineFinished(engine));
  // A wedged hc must not keep the end message from going: the sweep is only tidying up.
  if (up) await sweep(runDir, engine).catch(() => {});
  const run = readJson(join(runDir, 'run.json'));
  // A resume has taken the run over: this launch has nothing more to say.
  if (run?.engineTerminal === engine) {
    if (!existsSync(join(runDir, 'result.json'))) lostOutbox(runDir, run);
    await deliver(runDir, run.notify === false ? null : run.lead, { engine, takeOver: true });
  }
  if (up && (await coreAnswers())) await hc(['rm', engine], { limitMs: CONTROL_LIMIT_MS }).catch(() => {});
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [runDir, engine, pid] = process.argv.slice(2);
  process.stdin.on('error', () => {});
  process.stdin.on('close', () => afterEngine(runDir, engine, Number(pid)).finally(() => process.exit(0)));
  process.stdin.resume();
}
