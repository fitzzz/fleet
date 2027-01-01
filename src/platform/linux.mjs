// What fleet asks of Linux, from /proc.
import { existsSync, readFileSync, readdirSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

// The path that stays on a folder this process holds open, whatever its name leads to later.
export const pinnedFolder = (fd) => `/proc/self/fd/${fd}`;

export const realFolder = (path) => realpathSync(path);

// When a process started, as the system counts it, or null when it cannot be seen. With the pid it names one process.
export function processStart(pid) {
  try {
    // The name in field 2 can hold spaces and parentheses; the fields after the last ")" cannot.
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
  } catch {
    return null;
  }
}

export const pidNamespace = () => readlinkSync('/proc/self/ns/pid');

const parentOf = (pid) => {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    return Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
  } catch {
    return 0;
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

// The files a process holds open.
const openFiles = (pid) => {
  try {
    return readdirSync(`/proc/${pid}/fd`).map((fd) => {
      try {
        return readlinkSync(`/proc/${pid}/fd/${fd}`);
      } catch {
        return null;
      }
    }).filter(Boolean);
  } catch {
    return [];
  }
};

const argsOf = (pid) => {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0');
  } catch {
    return [];
  }
};

// The names a process runs under: the kernel's, and the last part of its argv[0].
const namesOf = (pid) => {
  try {
    const comm = readFileSync(`/proc/${pid}/comm`, 'utf8').trim();
    const [argv0] = argsOf(pid);
    return [comm, argv0 && basename(argv0)].filter(Boolean);
  } catch {
    return [];
  }
};

// One look at the processes, for one question. seen: whether the system answered at all.
export const processes = () => ({ seen: true, parentOf, childrenOf, namesOf, argsOf, openFiles });

// Each process's open files, in the order asked.
export const openFilesOf = async (pids) => pids.map(openFiles);

// Linux's USER_HZ, which /proc counts CPU time and start times in.
const TICKS_PER_SECOND = 100;

const secondsSinceBoot = () => Number(readFileSync('/proc/uptime', 'utf8').split(' ')[0]);

// The start, as workUnder gives it, before which a process under an agent is one of the agent's own helpers.
export const helpersUntil = (firstRowAt, helperStartMs) => secondsSinceBoot() - (Date.now() - firstRowAt - helperStartMs) / 1000;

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

// Every process under root, not root itself, and what each has used: { name, startedAt (s), cpu (hundredths of a
// second), io }. Null when /proc cannot show root's children at all.
export function workUnder(root) {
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

// What a restart for a silent tool says of how it was judged.
export const workNote = '';
// inotify names every change from the moment the watch is made.
export const watchMisses = false;

// Every process whose working folder this user can read.
export function workingFolders() {
  const found = [];
  for (const pid of readdirSync('/proc')) {
    if (!/^\d+$/.test(pid) || Number(pid) === process.pid) continue;
    try {
      found.push({ pid: Number(pid), cwd: readlinkSync(`/proc/${pid}/cwd`) });
    } catch {}
  }
  return found;
}

// The devices a lock on this file can be listed under in /proc/locks, which prints them in hex: the
// file's own, and its mount's. They differ on btrfs, where /proc/locks names the filesystem's device
// (measured here: 00:1d, which is the mount's 0:29 in mountinfo) and stat a subvolume's (0:52).
function lockDevices(path, dev, mountinfo) {
  const devices = new Set([`${(dev >> 8n) & 0xfffn | (dev >> 32n) & ~0xfffn}:${dev & 0xffn | (dev >> 12n) & ~0xffn}`]);
  const real = realpathSync(path);
  let best = null;
  for (const line of mountinfo.split('\n')) {
    const fields = line.split(' ');
    if (fields.length < 5) continue;
    const point = fields[4].replace(/\\([0-7]{3})/g, (_, octal) => String.fromCharCode(parseInt(octal, 8)));
    const under = point === '/' || real === point || real.startsWith(`${point}/`);
    // The longest mount point holds the file; of two on one point, the later is on top.
    if (under && (!best || point.length >= best.point.length)) best = { point, device: fields[2] };
  }
  if (best) devices.add(best.device);
  return devices;
}

// Held if a process in /proc/locks holds the file: its inode, on its own device or its mount's. A
// missing file has no holder. If the mounts cannot be read, the inode alone decides, as held is the
// safe side. A line marked -> is a process waiting for a lock, not one holding it.
export function lockHeld(path, { locks = () => readFileSync('/proc/locks', 'utf8'), mountinfo = () => readFileSync('/proc/self/mountinfo', 'utf8') } = {}) {
  let st;
  try {
    st = statSync(path, { bigint: true });
  } catch {
    return false;
  }
  const inode = String(st.ino);
  let devices = null;
  try {
    devices = lockDevices(path, st.dev, mountinfo());
  } catch {}
  return locks().split('\n').some((line) => {
    const fields = line.trim().split(/\s+/);
    if (fields[1] === '->') return false;
    const [major, minor, ino] = fields[5]?.split(':') ?? [];
    if (ino !== inode) return false;
    return !devices || devices.has(`${parseInt(major, 16)}:${parseInt(minor, 16)}`);
  });
}
// One read of /proc/locks can miss a lock that is held, because the kernel builds the file by position across
// several reads, so free means this many clean reads in a row.
export const lockReads = 10;

// Whether a Claude Code session record is this process's, and not one left by an earlier process with its pid.
export const sameClaude = (session, pid) => !session.procStart || String(session.procStart) === processStart(pid);

// A process's environment, each setting ended by a NUL. Null when it cannot be read.
export function environOf(pid) {
  try {
    return readFileSync(`/proc/${pid}/environ`, 'utf8');
  } catch {
    return null;
  }
}

// Where herdr-core listens when nothing names its socket.
export const coreSocket = (env = process.env) => join(env.XDG_RUNTIME_DIR || tmpdir(), 'herdr-core', `${env.HC_SESSION || 'default'}.sock`);

// Linux keeps itself awake.
export const keepAwake = () => {};

// The folders a program installed in this one loads from.
export const programFolders = (folder) => [folder];

// Whether a program in the lock can start a sandbox of its own.
export const lockNests = true;
// What a readOnly agent's lock is made with, for the message when it is missing.
export const lockNeeds = 'bubblewrap (bwrap)';
// The shell bin/read-only-shell runs a command with, which Claude Code then writes it for.
export const lockShell = '/bin/bash';
// What else a readOnly agent's launch sets, a command that shows the lock works, and what its brief adds.
export const lockEnv = () => ({});
export const lockTest = 'true';
export const lockNote = '';
