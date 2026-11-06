import { mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync, closeSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const stateHome = () => process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state');
export const configHome = () => process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
export const runsRoot = () => join(stateHome(), 'swarm', 'runs');

export function readJson(path, fallback = null) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return fallback;
  }
}

export function writeJsonAtomic(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, typeof value === 'string' ? value : JSON.stringify(value));
  renameSync(tmp, path);
}

function processStart(pid) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
  } catch {
    return null;
  }
}

function pidAlive(pid, start) {
  try {
    process.kill(pid, 0);
  } catch (e) {
    if (e.code !== 'EPERM') return false;
  }
  const now = processStart(pid);
  return now === null || start === null || now === start;
}

export function lockOwner(runDir) {
  const lock = readJson(join(runDir, 'lock'));
  return lock && pidAlive(lock.pid, lock.start) ? lock : null;
}

export function takeLock(runDir) {
  const path = join(runDir, 'lock');
  for (let tries = 0; tries < 2; tries++) {
    try {
      const fd = openSync(path, 'wx', 0o600);
      writeFileSync(fd, JSON.stringify({ pid: process.pid, start: processStart(process.pid), at: Date.now() }));
      closeSync(fd);
      return;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const owner = lockOwner(runDir);
      if (owner) throw new Error(`run is locked by a live engine (pid ${owner.pid})`);
      unlinkSync(path);
    }
  }
  throw new Error('could not take the run lock');
}

export function releaseLock(runDir) {
  try {
    unlinkSync(join(runDir, 'lock'));
  } catch {}
}

const BATCH_MS = 150;
// Mods read state.json through readTextFile, which stops at 1 MiB.
const MAX_BYTES = 1024 * 1024 - 4096;

const TEXT_CUT = 2000;

const cutFields = (object, fields, length) => {
  for (const field of fields) if (typeof object[field] === 'string') object[field] = object[field].slice(0, length);
};
const ROW_TEXT = ['label', 'phase', 'statusMsg', 'error', 'worktree', 'branch', 'account', 'promptPreview', 'resultPreview'];
const cutRows = (snapshot, fields, length) => {
  for (const row of snapshot.agents) cutFields(row, fields, length);
};
const SHRINK_STEPS = [
  (s) => { s.logs = s.logs.slice(-50); },
  (s) => { cutRows(s, ['promptPreview', 'resultPreview'], 40); s.phases = s.phases.slice(-50); },
  (s) => { s.logs = []; cutRows(s, ['promptPreview', 'resultPreview', 'statusMsg', 'error'], 0); },
  (s) => { cutRows(s, ROW_TEXT, 32); s.phases = s.phases.slice(-10); },
];

// What a script throws or names can be any size. The full error stays in result.json.
function capText(snapshot) {
  cutFields(snapshot, ['name', 'description', 'error'], TEXT_CUT);
  for (const phase of snapshot.phases) cutFields(phase, ['title', 'detail'], TEXT_CUT);
  cutRows(snapshot, ROW_TEXT, TEXT_CUT);
}

export function serializeState(snapshot) {
  capText(snapshot);
  let text = JSON.stringify(snapshot);
  for (const step of SHRINK_STEPS) {
    if (Buffer.byteLength(text) <= MAX_BYTES) return text;
    step(snapshot);
    text = JSON.stringify(snapshot);
  }
  // Rows of plain numbers and short words: only an absurd number of them gets here.
  while (Buffer.byteLength(text) > MAX_BYTES) {
    const total = snapshot.agents.length + (snapshot.agentsTrimmed ?? 0);
    snapshot.agents = snapshot.agents.slice(0, Math.floor(snapshot.agents.length / 2));
    snapshot.agentsTrimmed = total - snapshot.agents.length;
    text = JSON.stringify(snapshot);
  }
  return text;
}

export class StateWriter {
  #timer = null;
  #last = 0;

  constructor(path, build) {
    this.path = path;
    this.build = build;
  }

  mark() {
    if (this.#timer) return;
    this.#timer = setTimeout(() => this.flush(), Math.max(0, BATCH_MS - (Date.now() - this.#last)));
    this.#timer.unref();
  }

  flush() {
    clearTimeout(this.#timer);
    this.#timer = null;
    this.#last = Date.now();
    writeJsonAtomic(this.path, serializeState(this.build()));
  }
}

