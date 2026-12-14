import { closeSync, constants, existsSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, readlinkSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';

export const stateHome = () => process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state');
export const configHome = () => process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
// Prefer the Fleet data, but keep using the legacy location until its data is migrated.
export function appDir(home, marker) {
  const current = join(home, 'fleet');
  const legacy = join(home, 'swarm');
  return !existsSync(join(current, marker)) && existsSync(join(legacy, marker)) ? legacy : current;
}
export const stateDir = () => appDir(stateHome(), 'runs');
export const runsRoot = () => join(stateDir(), 'runs');
// One small file per run, touched whenever its state is written (2026-12-14): a folder the panel can watch. The runs
// folder itself had 42,965 folders, and herdr-app refuses a watch over 4,096, so the panel looked at every run each 5 s.
export const activityRoot = () => join(stateDir(), 'activity');
export function touchActivity(runDir) {
  try {
    const root = join(dirname(dirname(runDir)), 'activity');
    mkdirSync(root, { recursive: true, mode: 0o700 });
    writeFileSync(join(root, basename(runDir)), String(Date.now()));
  } catch {
    // The panel then finds the run on its next timed look.
  }
}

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

// An agent can write to its own folder, a readOnly one too, so whatever the engine keeps there is never
// written through a link the agent may have planted. A folder of the engine's own in it (attempt-N) that
// is not a real folder is replaced, then opened without following a link, and every path under it goes
// through that open folder, so swapping it for a link later changes nothing. A file is written new and
// renamed into place: that replaces a link or a hard link where opening it would write through it.
export function ownDir(path) {
  try {
    if (!lstatSync(path).isDirectory()) rmSync(path, { force: true });
  } catch {}
  mkdirSync(path, { recursive: true, mode: 0o700 });
  return path;
}
export function inOwnDir(dir, use) {
  const fd = openSync(dir, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    return use(`/proc/self/fd/${fd}`);
  } finally {
    closeSync(fd);
  }
}
export function writeOwn(dir, name, data, { append = false } = {}) {
  inOwnDir(dir, (at) => {
    let before = '';
    if (append) {
      try {
        const fd = openSync(join(at, name), constants.O_RDONLY | constants.O_NOFOLLOW);
        try {
          before = readFileSync(fd, 'utf8');
        } finally {
          closeSync(fd);
        }
      } catch {}
    }
    const tmp = join(at, `.${name}.${randomUUID()}.tmp`);
    try {
      writeFileSync(tmp, before + data, { flag: 'wx', mode: 0o600 });
      renameSync(tmp, join(at, name));
    } finally {
      rmSync(tmp, { force: true });
    }
  });
}

export function processStart(pid) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
  } catch {
    return null;
  }
}

export function pidAlive(pid, start) {
  try {
    process.kill(pid, 0);
  } catch (e) {
    if (e.code !== 'EPERM') return false;
  }
  const now = processStart(pid);
  return now === null || start === null || now === start;
}

const liveOwner = (path) => {
  const lock = readJson(path);
  return lock && pidAlive(lock.pid, lock.start) ? lock : null;
};

// `lock` is held by the run's engine; `resume.lock` by a fleet resume from its check to its engine's start.
export const lockOwner = (runDir, name = 'lock') => liveOwner(join(runDir, name));

export const pidNamespace = () => readlinkSync('/proc/self/ns/pid');

// Codex's sandbox has its own pid namespace, so from there the engine's pid looks dead (a lead was told a live
// run was killed, and resumed it). There only the lock file itself can be read.
export function engineHeld(runDir) {
  const launchedIn = readJson(join(runDir, 'run.json'))?.pidNamespace;
  return launchedIn && launchedIn !== pidNamespace() ? existsSync(join(runDir, 'lock')) : Boolean(lockOwner(runDir));
}

// This one lock file, not whatever is at the path now.
const fileId = (path) => {
  try {
    const { ino, mtimeMs } = statSync(path);
    return `${ino}-${mtimeMs}`;
  } catch {
    return null;
  }
};

// The lock is written first and linked into place, so it never exists without its owner in it, and
// only one link can win. A dead owner's lock is replaced by rename, so the path is never empty for a
// newcomer to link into, and only by whoever holds a claim named after that exact file. Several
// engines can see the same dead lock, but one claim exists at a time, and its holder looks again
// before replacing, so one that arrives late finds the lock has changed. A claim is itself a lock, so
// one left by an engine that died here is taken over in the same way.
function takeLockFile(path) {
  const tmp = `${path}.${randomUUID()}.tmp`;
  writeFileSync(tmp, JSON.stringify({ pid: process.pid, start: processStart(process.pid), at: Date.now() }), { flag: 'wx', mode: 0o600 });
  try {
    for (let tries = 0; tries < 8; tries++) {
      try {
        linkSync(tmp, path);
        return;
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
      }
      const seen = fileId(path);
      const owner = liveOwner(path);
      if (owner) throw new Error(`run is locked by a live engine (pid ${owner.pid})`);
      if (!seen) continue;
      const claim = `${path}.${seen}`;
      takeLockFile(claim);
      try {
        if (fileId(path) === seen && !liveOwner(path)) {
          renameSync(tmp, path);
          return;
        }
      } finally {
        rmSync(claim, { force: true });
      }
    }
  } finally {
    rmSync(tmp, { force: true });
  }
  throw new Error('could not take the run lock');
}

export const takeLock = (runDir, name = 'lock') => takeLockFile(join(runDir, name));

export function releaseLock(runDir, name = 'lock') {
  try {
    unlinkSync(join(runDir, name));
  } catch {}
}

// The lock of an engine that died without releasing it (SIGKILL), removed by its watcher. Only while
// holding the same claim a takeover needs, so an engine replacing that lock meanwhile keeps its own.
export function releaseDeadLock(runDir, pid) {
  const path = join(runDir, 'lock');
  const seen = fileId(path);
  if (!seen || readJson(path)?.pid !== pid || liveOwner(path)) return;
  const claim = `${path}.${seen}`;
  try {
    takeLockFile(claim);
  } catch {
    return;
  }
  try {
    if (fileId(path) === seen && !liveOwner(path)) unlinkSync(path);
  } finally {
    rmSync(claim, { force: true });
  }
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
    touchActivity(dirname(this.path));
  }
}

