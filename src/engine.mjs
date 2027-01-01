import { spawn } from 'node:child_process';
import { closeSync, openSync } from 'node:fs';
import { readFileSync, appendFileSync, watch, existsSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AccountPool } from './accounts.mjs';
import { Fleet, harvestResults } from './agents.mjs';
import { loadConfig } from './config.mjs';
import { keepAwake, WATCH_LOOK_MS, watchMisses } from './platform/index.mjs';
import { followEvents } from './hc.mjs';
import { Journal, fold, readRows } from './journal.mjs';
import { Lanes } from './keys.mjs';
import { ScriptError, amendPrefix, checkScript } from './meta.mjs';
import { buildEnd, deliver, attentionSender, modelsLine } from './notify.mjs';
import { runInSandbox } from './sandbox.mjs';
import { StateWriter, readJson, releaseLock, takeLock, writeJsonAtomic } from './state.mjs';
import { setBoth } from './env.mjs';
import { emitTurnEvent } from './oracle.mjs';

const runDir = process.argv[2];
const file = (name) => join(runDir, name);
const run = readJson(file('run.json'));
if (run.hcPath) setBoth('HC', run.hcPath);

try {
  takeLock(runDir);
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
// Let go once the outcome is written, so a resume can take the run while the end message waits on a lead
// at a dialog, and on any exit: an engine that throws before its watcher starts leaves no lock behind,
// which from another pid namespace would show the run live for good. Never twice, since by then the
// lock at that path can be a resumed engine's.
let lockHeld = true;
const dropLock = () => {
  if (!lockHeld) return;
  lockHeld = false;
  releaseLock(runDir);
};
process.on('exit', dropLock);

const engineTerminal = process.env.HC_TERMINAL_ID ?? run.engineTerminal;
run.engineTerminal = engineTerminal;

const startedAt = Date.now();
// What agents that name no model get was settled at launch, from the lead's model (D19).
let configNote = run.configNote;
const config = { ...loadConfig(run.configPath, (message) => { configNote = message; }), leadDefault: run.leadDefault ?? null, successors: run.successors ?? null };
const priorRows = readRows(file('journal.jsonl'));
const journal = new Journal(file('journal.jsonl'));
const launched = priorRows.find((r) => r.type === 'launched');
// The run's time is every launch's added up (D55): an earlier one's runs from its launched or resumed row
// to the last row it journaled.
let priorMs = 0;
for (const [i, row] of priorRows.entries()) {
  if (row.type !== 'launched' && row.type !== 'resumed') continue;
  const next = priorRows.findIndex((r, j) => j > i && (r.type === 'launched' || r.type === 'resumed'));
  const rows = priorRows.slice(i, next === -1 ? priorRows.length : next);
  // A launch that wrote its end says what it took, the figure its own usage gave; one that died is its rows' span.
  const ended = rows.find((r) => r.type === 'ended' && Number.isFinite(r.ms));
  const last = rows.at(-1);
  if (ended) priorMs += ended.ms;
  else if (row.at && last.at) priorMs += last.at - row.at;
}
journal.append({ type: launched ? 'resumed' : 'launched', scriptSha256: run.scriptSha256, version: run.version });
harvestResults(runDir, priorRows, journal);
// What earlier launches counted for each agent, as the last result or tokens row for its key says (D55). One whose
// result is reused shows that result's count; one that runs again goes on from this.
const priorTokens = new Map();
for (const row of priorRows) if ((row.type === 'result' || row.type === 'tokens') && row.tokens != null) priorTokens.set(row.key, row.tokens);

const LOG_KEEP = 200;
const LOG_CUT = 500;
const REPORT_LIMIT = 4000;
const phases = (run.phases ?? []).map((p, index) => ({ index, title: p.title, detail: p.detail ?? '', state: 'pending' }));
let currentPhase = null;
// When each phase was last opened and when the script last called phase(), in one count, so it can tell a phase the
// script has moved past (D92).
let phaseCount = 0;
let phaseCalled = 0;
const openedAt = new Map();
const logs = [];
let status = 'running';
let endedAt = null;
let scriptError = null;
let resultPreview = null;
// The script's own words on the outcome, from report(); the last call wins.
let reportText = null;
// fleet amend's request while it waits (D147), the folder its scripts and statuses go in, and a phase's place in the
// run's list (Infinity for one not in it), which --at counts from. See requestAmend.
let amend = null;
const amendDir = file('amend');
const phaseAt = (title) => {
  // An agent in no phase is before every phase: --at never holds it.
  if (title === null || title === undefined) return -1;
  const at = phases.findIndex((p) => p.title === title);
  return at === -1 ? Infinity : at;
};

// Once the lock is let go a resume may own the run's files, so a launch that is only sending its end
// message writes nothing more to them, whatever its script still does.
const addEvent = (row) => {
  if (lockHeld) appendFileSync(file('events.jsonl'), `${JSON.stringify({ at: Date.now(), ...row })}\n`);
};
const markState = () => {
  if (lockHeld) state.mark();
};

function log(message) {
  const text = String(message);
  logs.push({ at: Date.now(), message: text.slice(0, LOG_CUT) });
  if (logs.length > LOG_KEEP) logs.shift();
  addEvent({ type: 'log', message: text });
  markState();
}

function startPhase(title) {
  let phase = phases.find((p) => p.title === title);
  if (!phase) {
    phase = { index: phases.length, title, detail: '', state: 'pending' };
    phases.push(phase);
  }
  if (phase.state !== 'running') {
    phase.state = 'running';
    openedAt.set(title, ++phaseCount);
    addEvent({ type: 'phase', index: phase.index, title });
  }
  markState();
  return phase;
}

// A phase opened only by its agents' phase option (the script never calls phase() with it) is done once the script
// has called phase() since it opened and every one of its own agents has settled (D92). Before, only the phase the
// script last named was closed, so one like it showed running until the run ended (run wf_e8d0aa698c52's "Check").
// Its agents are the script's, as the panel counts them: a helper is its asker's (D51). One with agents still at work
// stays running until they settle; in a script that never calls phase() nothing is closed before the end, so a phase
// whose agents come in turns does not flicker.
const SETTLED = new Set(['returned', 'done', 'cached', 'skipped', 'failed', 'stopped']);
function closeMovedPast() {
  const rows = fleet.recs.map((r) => r.row).filter((row) => row.parent === undefined);
  for (const p of phases) {
    if (p.state !== 'running' || p.title === currentPhase || !(phaseCalled > (openedAt.get(p.title) ?? 0))) continue;
    if (rows.every((row) => row.phase !== p.title || SETTLED.has(row.state))) p.state = 'done';
  }
}

// At the end a phase still running is done, and one still pending is skipped: the run never took it, such as
// model-research's council phases at depth update (D126). During a run a pending phase stays pending, as the script
// may still reach it.
const closePhases = () => {
  for (const p of phases) {
    if (p.state === 'running') p.state = 'done';
    else if (p.state === 'pending') p.state = 'skipped';
  }
};

// How the run came out counts the script's agents: a helper's end is its asker's business (D51). What is
// still open, and a block that needs a person, counts every row.
const OUTCOMES = new Set(['done', 'failed', 'skipped', 'stopped', 'cached']);
const countRows = () => {
  const counts = { queued: 0, running: 0, blocked: 0, limit: 0, done: 0, failed: 0, skipped: 0, stopped: 0, cached: 0 };
  for (const { row } of fleet.recs) {
    if (OUTCOMES.has(row.state) && row.parent !== undefined) continue;
    if (row.state in counts) counts[row.state]++;
    else counts.running++;
  }
  return counts;
};

// Every agent's tokens added up, helpers included, as Claude Code's totalTokens is, earlier launches' too (D55);
// null while none is known.
const totalTokens = () => fleet.recs.reduce((sum, { row }) => (row.tokens === null ? sum : (sum ?? 0) + row.tokens), null);

const state = new StateWriter(file('state.json'), () => ({
  v: 1,
  runId: run.id,
  name: run.name,
  description: run.description,
  status,
  startedAt,
  endedAt,
  // What earlier launches of this run took; the run's time is this plus this launch's (D55).
  priorMs,
  cwd: run.cwd,
  lead: run.lead ?? null,
  engineTerminal,
  // On the proxy's pool an agent's account is not known to fleet, so the panel leaves it blank (D66).
  ...(run.accountSource === 'pool' ? { accountSource: 'pool' } : {}),
  scriptPath: file('script.js'),
  error: scriptError,
  resultPreview,
  counts: countRows(),
  tokens: totalTokens(),
  phases: phases.map((p) => ({ ...p })),
  // A fleet amend waiting for its gate (D147), as fleet status shows it.
  ...(amend ? { amend: { id: amend.id, at: amend.at, script: amend.script, latched: amend.latched, running: fleet.running(), held: fleet.held() } } : {}),
  agents: fleet.recs.map(({ row }) => ({ ...row })),
  logs: [...logs],
}));

const attention = attentionSender(runDir, run.notify === false ? null : run.lead);
const lanes = new Lanes();
const fleet = new Fleet({
  run,
  runDir,
  config,
  journal,
  folded: fold(priorRows),
  priorAttempts: new Map(priorRows.filter((r) => r.type === 'started' || r.type === 'starting').map((r) => [r.index, r.attempt])),
  priorTokens,
  kept: new Set(priorRows.filter((r) => r.type === 'result').map((r) => r.terminal)),
  lanes,
  concurrency: run.concurrency,
  keepAgents: Boolean(run.keepAgents),
  engineTerminal,
  pool: new AccountPool({
    plan: run.accounts ?? {}, bin: run.agentAccountsPath ?? null, log, list: run.accountList,
    marginMs: config.recovery.limitMarginMs, memoMs: config.recovery.listMemoMs, limitMs: config.recovery.listLimitMs,
    statusCommand: run.accountSource === 'pool' ? config.pool.statusCommand : null,
    strict: run.accountSource === 'named',
  }),
  hooks: {
    log,
    tellLead: attention.tell,
    currentPhase: () => currentPhase,
    touchPhase: startPhase,
    changed(rec, stateChanged) {
      if (stateChanged) {
        const { index, label, state: word, terminal, attempt, blockedKind, phase } = rec.row;
        addEvent({ type: 'agent', index, label, state: word, terminal, attempt, blockedKind, phase });
        closeMovedPast();
        // An agent settling may be the last one an amend waits for (D147); after its slot is given back.
        if (amend) setImmediate(checkAmend);
      }
      markState();
    },
  },
});

// This launch follows the terminals it creates. The sweep reads both label names for older launches.
const events = followEvents(`fleet.run=${run.id}`, {
  onEvent: (e) => fleet.onEvent(e),
  onSnapshot: (terminals) => fleet.onSnapshot(terminals),
});

let ending = false;
let outcomeWritten = false;
let decided = null;

function writeOutcome(finalStatus, value, error) {
  if (outcomeWritten) return;
  outcomeWritten = true;
  status = finalStatus;
  endedAt = Date.now();
  scriptError = error;
  resultPreview = value === null || value === undefined ? null : (typeof value === 'string' ? value : JSON.stringify(value)).slice(0, 200);
  closePhases();
  // The end of this launch's span in the run's time (D55).
  if (lockHeld) journal.append({ type: 'ended', status, ms: endedAt - startedAt });
  const counts = countRows();
  const usage = {
    agents: fleet.recs.length,
    helpers: fleet.recs.filter((r) => r.parent).length,
    done: counts.done,
    failed: counts.failed,
    skipped: counts.skipped,
    stopped: counts.stopped,
    cached: counts.cached,
    tokens: totalTokens(),
    duration_ms: priorMs + endedAt - startedAt,
  };
  // failures has a parallel()/pipeline() slot's echo of an agent's failure; distinctFailures lists each once.
  writeJsonAtomic(file('result.json'), { status, value: value ?? null, error, report: reportText, failures: fleet.failures, distinctFailures: scriptFailures(), usage, phases: phases.map(({ index, title, state: word }) => ({ index, title, state: word })) });
  // Oracle's Task Monitor reads this to note the run on its Task; it never marks a Task done from it (D151).
  // report: the script's own report, else its error, else the start of its value, so a failed run says why.
  emitTurnEvent(run.turnInbox, 'fleet_ended', {
    runId: run.id, traceId: run.traceId, taskRef: run.taskRef, cwd: run.cwd, lead: run.lead,
    fleet: { name: run.name, description: run.description, status, report: reportText || error || resultPreview, result_path: file('result.json') },
  });
  writeFileSync(file('end.txt'), buildEnd({ run, runDir, status, value, error, failures: fleet.failures, usage, models: modelsLine(fleet.recs.map((r) => r.row)) }), { mode: 0o600 });
  try {
    state.flush();
  } catch (e) {
    addEvent({ type: 'log', message: `final state.json not written: ${e.message}` });
  }
}

async function finish(finalStatus, value, error, reason) {
  if (ending) return;
  ending = true;
  // A stop, or an end the amend did not wait for, ends a waiting amend unapplied (D147).
  if (amend && !amend.handing) amendStatus(amend.id, { state: 'dropped', reason: `the run ended (${finalStatus}) before it was handed over` });
  decided = { finalStatus, value, error, reason };
  attention.stop();
  const open = await fleet.stopRemaining(reason);
  const unfinished = open.filter((r) => r.row.state !== 'done');
  if (unfinished.length && finalStatus !== 'killed') {
    log(`Stopped because the workflow finished without waiting for: ${unfinished.map((r) => r.row.label).join(', ')}`);
  }
  // Before the outcome, so the final state.json no longer names a worktree that went (D137).
  try {
    await fleet.sweepWorktrees();
  } catch (e) {
    log(`worktree sweep failed: ${e.message}`);
  }
  writeOutcome(finalStatus, value, error);
  events.stop();
  reportStatus('done');
  // The end message can wait as long as the lead sits at a dialog; a resume meanwhile removes end.sent,
  // which ends this send (deliver), and this launch with it.
  dropLock();
  await deliver(runDir, run.notify === false ? null : run.lead, { engine: engineTerminal });
  process.exit(0);
}

// The end of this process, however it came about: the watcher takes it from here. An outcome the
// script already reached is kept, and only an interruption before that counts as killed.
function endNow(interrupted) {
  attention.stop();
  if (!outcomeWritten) {
    const { finalStatus, value, error, reason } = decided ?? { ...interrupted, value: null, reason: interrupted.error };
    fleet.markStopped(reason);
    writeOutcome(finalStatus, value, error);
  }
  events.stop();
  dropLock();
}

function onSignal() {
  try {
    endNow({ finalStatus: 'killed', error: 'stopped' });
  } finally {
    process.exit(0);
  }
}
process.on('SIGHUP', onSignal);
process.on('SIGTERM', onSignal);
process.on('SIGINT', onSignal);

process.on('uncaughtException', (e) => {
  try {
    endNow({ finalStatus: 'failed', error: e.stack ?? e.message });
  } finally {
    process.exit(1);
  }
});

// Only now is this engine known to the world: a signal from here on writes an outcome.
writeJsonAtomic(file('run.json'), run);
if (config.keepAwake) keepAwake(process.pid, log);

// Core sweeps every process that carries this terminal's HC_SCOPE, so the watcher drops it and
// leaves the session. The pipe ends when this process does, however it does.
{
  const notifier = join(dirname(fileURLToPath(import.meta.url)), 'notify.mjs');
  const { HC_SCOPE, ...env } = process.env;
  spawn(process.execPath, [notifier, runDir, engineTerminal, String(process.pid)], { detached: true, stdio: ['pipe', 'ignore', 'ignore'], env }).unref();
}

process.on('unhandledRejection', (reason) => log(`unhandled rejection in the script: ${reason?.message ?? reason}`));

let controlOffset = 0;
function readControl() {
  if (!existsSync(file('control.jsonl'))) return;
  const data = readFileSync(file('control.jsonl'));
  const end = data.lastIndexOf(0x0a) + 1;
  if (end <= controlOffset) return;
  const lines = data.subarray(controlOffset, end).toString('utf8').split('\n').filter(Boolean);
  controlOffset = end;
  for (const line of lines) {
    let op;
    try {
      op = JSON.parse(line);
    } catch {
      log(`control: unreadable line ${line.slice(0, 80)}`);
      continue;
    }
    if (op.op === 'stop') finish('killed', null, 'stopped', 'stopped');
    else if (op.op === 'skip' || op.op === 'retry') fleet.control(op);
    // The lead's fleet approve or deny (D56); the command waits for its reply in answers/.
    else if (op.op === 'approve' || op.op === 'deny') fleet.answer(op);
    // fleet amend and its cancel (D147).
    else if (op.op === 'amend') requestAmend(op);
    else if (op.op === 'amend-cancel') cancelAmend(op);
    else log(`control: unknown op ${op.op}`);
  }
}
watch(runDir, (_, name) => {
  if ((watchMisses || !name || name === 'control.jsonl') && lockHeld) readControl();
});
if (watchMisses) setInterval(() => lockHeld && readControl(), WATCH_LOOK_MS).unref();
readControl();

// A failed agent inside parallel() or pipeline() has two rows in the end message, its own and the
// slot's. failures() gives the script one, in an order that does not depend on who finished first. A
// helper's failure went to the agent that asked for it, not to the script, so it is left out (D51).
const echoes = new WeakSet();
const scriptFailures = () => fleet.failures
  .filter((f) => !echoes.has(f) && !f.helper)
  .map(({ label, reason }) => ({ label, reason }))
  .sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true }) || (a.reason < b.reason ? -1 : a.reason > b.reason ? 1 : 0));

// fleet amend (D147). An amend waits at its gate: from the request on (or, with --at, from the first agent of that
// phase or a later one) no script agent that has not started is started, and every agent already running is left
// to finish. Once nothing runs, the engine hands the run over: it lets go of the run and starts `resume --script`
// with the amended script, the same path a person takes, so the new engine replays the cached prefix and every
// check and undo of a resume applies. It never ends an agent. One that cannot be handed over is put back: the gate
// opens and this engine carries on as if nothing was asked.
const amendStatus = (id, value) => {
  try {
    writeJsonAtomic(join(amendDir, `${id}.status.json`), { id, at: Date.now(), ...value });
  } catch (e) {
    addEvent({ type: 'log', message: `amend ${id}: status not written: ${e.message}` });
  }
};
// The script phases this run has acted on: those with an agent that started or was taken from the cache. A phase
// whose agents are all still queued, held or not, has cost nothing yet.
const startedPhases = () => [...new Set(fleet.recs.filter(({ row }) => row.parent === undefined && row.state !== 'queued' && row.phase).map(({ row }) => row.phase))];

function requestAmend(op) {
  const id = String(op.id ?? '');
  if (!/^[0-9a-f]{8,64}$/.test(id)) return log(`control: amend with no id ignored`);
  const refuse = (why) => {
    log(`amend ${id}: refused: ${why}`);
    amendStatus(id, { state: 'refused', reason: why });
  };
  if (ending) return refuse('the run is ending');
  if (amend) return refuse(`amend ${amend.id} is already waiting; cancel it first (fleet amend ${run.id} --cancel)`);
  const script = resolve(runDir, String(op.script ?? ''));
  if (dirname(script) !== amendDir || !existsSync(script)) return refuse('its script is not in the run\'s amend folder');
  try {
    checkScript(readFileSync(script, 'utf8'));
  } catch (e) {
    return refuse(e instanceof ScriptError ? e.message : `cannot read its script: ${e.message}`);
  }
  const at = typeof op.at === 'string' && op.at ? op.at : null;
  amend = { id, script, at, force: op.force === true, latched: at === null || phaseAt(currentPhase) >= phaseAt(at), scriptDone: null, handing: false };
  log(`amend ${id}: waiting for ${at === null ? 'the agents running now' : `phase "${at}"`} to hand over to ${script}; agents not yet started are held, none is ended`);
  amendStatus(id, { state: 'waiting', at });
  fleet.hold((rec) => {
    if (!amend.latched && phaseAt(rec.row.phase) >= phaseAt(amend.at)) amend.latched = true;
    return amend.latched;
  });
  markState();
  checkAmend();
}

function cancelAmend(op) {
  if (!amend || (op.id && op.id !== amend.id)) return log(`control: no amend ${op.id ?? ''} waiting to cancel`);
  if (amend.handing) return log(`amend ${amend.id}: too late to cancel, the hand-over has begun`);
  dropAmend('cancelled', 'cancelled');
}

// The gate opens and the run goes on as it was. A script that ended while the amend waited ends now, as it would have.
function dropAmend(state, reason) {
  const { id, scriptDone } = amend;
  amend = null;
  log(`amend ${id}: ${reason}`);
  amendStatus(id, { state, reason });
  fleet.release();
  markState();
  if (scriptDone) host.done(scriptDone.json, scriptDone.error);
}

function checkAmend() {
  if (!amend || amend.handing || ending || !amend.latched || fleet.running() > 0) return;
  // Checked again here, where it is sure: what the run has started by now, against the script as it will run.
  const oldSource = readFileSync(file('script.js'), 'utf8');
  let prefix;
  try {
    prefix = amendPrefix(oldSource, readFileSync(amend.script, 'utf8'), { started: startedPhases(), at: amend.at });
  } catch (e) {
    return dropAmend('refused', `refused: ${e.message}`);
  }
  if (!prefix.ok && !amend.force) return dropAmend('refused', `refused: ${prefix.why}${prefix.line ? ` (line ${prefix.line} of the new script)` : ''}; pass --force to run it anyway, at the cost of re-running that work`);
  handOver(prefix);
}

// The child is the CLI's own resume, run as a person would, outside this terminal's scope (the core ends every
// process in it when this engine exits) and as no terminal (so the lead stays the run's lead). This engine waits
// until the resume has passed every check and taken the run (run.json names no engine, or the new one), then exits:
// its watcher then sees another launch owns the run and says nothing. A resume that fails before that leaves the
// run as it was, and this engine takes it back.
function handOver(prefix) {
  const { id, script } = amend;
  amend.handing = true;
  status = 'amending';
  log(`amend ${id}: nothing is running; handing over to ${script}${prefix.boundary ? ` from phase "${prefix.boundary}"` : ''}`);
  journal.append({ type: 'amended', id, from: run.scriptSha256, script, at: amend.at, boundary: prefix.boundary, forced: !prefix.ok });
  amendStatus(id, { state: 'handing-over' });
  attention.stop();
  state.flush();
  const logPath = join(amendDir, `${id}.log`);
  const out = openSync(logPath, 'a', 0o600);
  const { HC_SCOPE, HC_TERMINAL_ID, HC_TERMINAL_SOCKET, CODEX_THREAD_ID, FLEET_CALL, SWARM_CALL, ...env } = process.env;
  // The run's own state folder, whatever the core's environment says: <state>/<fleet|swarm>/runs/<id>.
  env.XDG_STATE_HOME = resolve(runDir, '..', '..', '..');
  const cli = join(dirname(fileURLToPath(import.meta.url)), 'cli.mjs');
  dropLock();
  const child = spawn(process.execPath, [cli, 'resume', run.id, '--script', script], { cwd: run.cwd, detached: true, stdio: ['ignore', out, out], env });
  closeSync(out);
  let exited = null;
  child.on('exit', (code) => (exited = code ?? 1));
  child.on('error', (e) => (exited = `${e.message}`));
  // Only a new engine that holds the run counts: until then a failed resume puts run.json back, and this one takes over again.
  const taken = () => {
    const now = readJson(file('run.json'))?.engineTerminal;
    return Boolean(now) && now !== engineTerminal;
  };
  const poll = setInterval(() => {
    if (taken()) {
      clearInterval(poll);
      child.unref();
      amendStatus(id, { state: 'handed-over', log: logPath });
      events.stop();
      process.exit(0);
    }
    if (exited === null) return;
    clearInterval(poll);
    takeBack(id, `the resume failed (${exited}): ${readFileSync(logPath, 'utf8').trim().split('\n').slice(-3).join(' / ').slice(0, 600)}`);
  }, 100);
}

function takeBack(id, why) {
  try {
    takeLock(runDir);
    lockHeld = true;
  } catch (e) {
    // Someone else holds the run now: it is theirs.
    amendStatus(id, { state: 'failed', reason: `${why}; the run is held by another engine (${e.message})` });
    process.exit(0);
  }
  status = 'running';
  amend.handing = false;
  dropAmend('failed', `not handed over: ${why}. The run carries on with its own script`);
  reportStatus('working');
}

const timers = new Map();
let nextTimer = 1;

// Nothing here may throw into the script: a host error object would hand it host Function.
const host = {
  agent(prompt, optsJson, detail, resolve, reject) {
    try {
      fleet.call(prompt, JSON.parse(optsJson), detail).then(
        (value) => resolve(JSON.stringify(value ?? null)),
        (e) => reject(e.message, true),
      );
    } catch (e) {
      reject(e.message, false);
    }
  },
  fork: (kind, count) => lanes.fork(kind, count),
  inSlot: (fork, i, fn) => lanes.runSlot(fork, i, fn),
  join: (fork) => lanes.join(fork),
  failure(label, reason, echo) {
    const row = { label, reason };
    fleet.failures.push(row);
    if (echo) echoes.add(row);
    log(`${label}: ${reason}`);
  },
  failures: () => JSON.stringify(scriptFailures()),
  report(text) {
    reportText = text.slice(0, REPORT_LIMIT);
  },
  phase(title) {
    if (currentPhase) {
      const previous = phases.find((p) => p.title === currentPhase);
      if (previous && previous.title !== title) previous.state = 'done';
    }
    currentPhase = title;
    phaseCalled = ++phaseCount;
    startPhase(title);
    closeMovedPast();
    // Where the script is, kept in the journal (D147): fold() passes over it, and fleet amend reads it.
    if (lockHeld) journal.append({ type: 'phase', title });
    if (amend && !amend.latched && amend.at !== null && phaseAt(title) >= phaseAt(amend.at)) {
      amend.latched = true;
      markState();
      setImmediate(checkAmend);
    }
  },
  log,
  setTimeout(fn, ms) {
    const id = nextTimer++;
    timers.set(id, setTimeout(() => {
      timers.delete(id);
      fn();
    }, ms));
    return id;
  },
  clearTimeout(id) {
    clearTimeout(timers.get(id));
    timers.delete(id);
  },
  done(json, error) {
    // An amend still waiting takes over once nothing runs: the new script may go further than this one did (D147).
    if (amend && !ending) {
      amend.latched = true;
      amend.scriptDone = { json, error };
      markState();
      return checkAmend();
    }
    if (error !== null) finish('failed', null, error, 'stopped: the script threw');
    else finish('completed', JSON.parse(json), null, 'stopped: the workflow finished without waiting for it');
  },
};

// hc tags a message with its sender only when both ends have reported a status. Without this
// the lead would get the end message as bare text, as if a person had typed it.
const reportStatus = (word) => process.stdout.write(`\x1b]7501;state=${word}:app=fleet\x1b\\`);
reportStatus('working');

if (configNote) log(configNote);
if (run.accountsNote) log(run.accountsNote);
state.flush();
try {
  runInSandbox(readFileSync(file('script.js'), 'utf8'), host, { args: run.args, filename: file('script.js') });
} catch (e) {
  finish('failed', null, e.stack ?? e.message, 'stopped: the script threw');
}
