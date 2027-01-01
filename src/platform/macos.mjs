// What fleet asks of macOS, which has no /proc: its own ps and lsof. They are named by their full paths, since Homebrew can
// put other programs of those names first. What they cannot show is never taken for free, dead or finished (D170).
import { execFile, spawn, spawnSync } from 'node:child_process';
import { closeSync, fstatSync, openSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { standIns } from './stand-ins.mjs';

const LIMIT_MS = 10000;
const tool = (path) => (standIns ? join(standIns, basename(path)) : path);
const PS = tool('/bin/ps');
const LSOF = tool('/usr/sbin/lsof');
const options = () => ({ encoding: 'latin1', timeout: LIMIT_MS, killSignal: 'SIGKILL', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' } });

// What a program printed, or null when it did not start or did not end in time. Its exit code says nothing: lsof exits 1
// whenever one of several processes has nothing to show, and ps when the process is not there.
const run = (program, args) => {
  const { stdout, error, signal } = spawnSync(program, args, options());
  return error || signal ? null : stdout;
};
const runAsync = (program, args) => new Promise((done) => {
  execFile(program, args, options(), (error, stdout) => done(error && (error.killed || typeof error.code !== 'number') ? null : stdout));
});

// /.vol/<device>/<inode> is the folder itself, whatever its name leads to later.
export const pinnedFolder = (fd) => {
  const { dev, ino } = fstatSync(fd, { bigint: true });
  return `/.vol/${dev}/${ino}`;
};

// With its name as it is on the disk: lsof prints that one, and macOS takes other spellings for the same folder.
export const realFolder = (path) => realpathSync.native(path);

// ps gives a start in whole seconds, "Thu Dec 31 10:09:16 2026".
const secondsOf = (lstart) => Date.parse(`${lstart} UTC`) / 1000;

let ownStart = null;
export function processStart(pid) {
  if (pid === process.pid && ownStart) return ownStart;
  const start = secondsOf(run(PS, ['-o', 'lstart=', '-p', String(pid)])?.trim());
  if (!Number.isFinite(start)) return null;
  if (pid === process.pid) ownStart = String(start);
  return String(start);
}

// macOS has no pid namespaces.
export const pidNamespace = () => 'macos';

const ROW = /^\s*(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]{8}\s+\d{4})\s+([\d:.]+)\s+(.*)$/;
// "0:00.01": minutes, seconds and hundredths.
const hundredths = (time) => Math.round(time.split(':').reduce((sum, part) => sum * 60 + Number(part), 0) * 100);

// Every process by its pid, or null when ps did not list them: fleet's own is always among them.
function table() {
  const rows = new Map();
  // comm is last, or ps cuts it to its column.
  for (const line of (run(PS, ['-axo', 'pid=,ppid=,lstart=,time=,comm=']) ?? '').split('\n')) {
    const [, pid, parent, lstart, time, comm] = ROW.exec(line) ?? [];
    if (pid) rows.set(Number(pid), { parent: Number(parent), startedAt: secondsOf(lstart), cpu: hundredths(time), comm });
  }
  return rows.has(process.pid) ? rows : null;
}
const childrenIn = (rows, pid) => [...rows].filter(([, row]) => row.parent === pid).map(([child]) => child);

// lsof writes a byte it does not print as \xHH, \n or \\, whatever the locale.
const ESCAPES = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', '\\': '\\' };
const nameOf = (text) => Buffer.from(text.replace(/\\(?:x([0-9a-f]{2})|([bfnrt\\]))/g, (_, hex, letter) => (hex ? String.fromCharCode(parseInt(hex, 16)) : ESCAPES[letter])), 'latin1').toString('utf8');

// lsof's -F output: one field a line, its letter first. Each process's files, by pid.
function filesIn(text) {
  const found = new Map();
  let files = null;
  for (const line of (text ?? '').split('\n')) {
    const value = line.slice(1);
    if (line[0] === 'p') found.set(Number(value), (files = []));
    else if (line[0] === 'f') files.push({ fd: value });
    else if (line[0] === 't') files.at(-1).type = value;
    else if (line[0] === 'o') files.at(-1).offset = value;
    else if (line[0] === 'n') files.at(-1).name = value;
  }
  return found;
}
const openIn = (files) => (files ?? []).filter(({ fd, name }) => /^\d+$/.test(fd) && name).map(({ name }) => nameOf(name));
const OPEN = ['-nP', '-w', '-a', '-F', 'pfn', '-p'];

// One look at the processes, for one question: one ps, and one lsof if it asks for files. seen: false when ps did not
// answer. alsoAsk: the others the question may come to, read in the same lsof.
export function processes() {
  const listed = table();
  const rows = listed ?? new Map();
  const files = new Map();
  let names = null;
  return {
    seen: listed !== null,
    parentOf: (pid) => rows.get(pid)?.parent ?? 0,
    childrenOf: (pid) => childrenIn(rows, pid),
    // The last part of its argv[0], and the program file's own name.
    namesOf(pid) {
      names ??= new Map((run(PS, ['-axo', 'pid=,ucomm=']) ?? '').split('\n').map((line) => /^\s*(\d+)\s+(.*?)\s*$/.exec(line)).filter(Boolean).map(([, of, name]) => [Number(of), name]));
      return [basename(rows.get(pid)?.comm ?? ''), names.get(pid)].filter(Boolean);
    },
    // Joined by spaces in what ps prints, so an argument with a space in it comes apart.
    argsOf: (pid) => (run(PS, ['-ww', '-o', 'args=', '-p', String(pid)]) ?? '').trimEnd().split(' '),
    openFiles(pid, alsoAsk = []) {
      if (!files.has(pid)) {
        const ask = [...new Set([pid, ...alsoAsk])];
        const found = filesIn(run(LSOF, [...OPEN, ask.join()]));
        for (const each of ask) files.set(each, openIn(found.get(each)));
      }
      return files.get(pid);
    },
  };
}

// Not blocking: a run looks once a second for each agent whose conversation it has not found.
export async function openFilesOf(pids) {
  const ask = pids.filter(Boolean);
  const found = ask.length ? filesIn(await runAsync(LSOF, [...OPEN, ask.join()])) : new Map();
  return pids.map((pid) => openIn(found.get(pid)));
}

// Starts are whole seconds: a helper is up at once after the first row and a tool about a second later, so one that
// started in a later second than the row is a tool.
export const helpersUntil = (firstRowAt) => Math.ceil(firstRowAt / 1000);

// Codex's own helper, codex-code-mode-host here.
const AGENT_HELPER = /^codex-code-mode/;

// As linux.mjs has it. macOS counts no bytes for a process, so io is where it stands in each file it has open. Null too when
// lsof did not answer: fleet's own process, asked for beside the others, is always in what it prints.
export function workUnder(root) {
  const rows = table();
  if (!rows?.has(root)) return null;
  const found = new Map();
  const queue = childrenIn(rows, root);
  for (const pid of queue) {
    const { comm, startedAt, cpu } = rows.get(pid);
    const name = basename(comm);
    if (!AGENT_HELPER.test(name)) found.set(pid, { name, startedAt, cpu, io: null });
    queue.push(...childrenIn(rows, pid));
  }
  if (!found.size) return found;
  const files = filesIn(run(LSOF, ['-nP', '-w', '-o', '-a', '-F', 'ptfo', '-p', [process.pid, ...found.keys()].join()]));
  if (!files.has(process.pid)) return null;
  for (const [pid, usage] of found) {
    if (files.has(pid)) usage.io = files.get(pid).filter(({ fd, type, offset }) => /^\d+$/.test(fd) && type === 'REG' && offset).map(({ fd, offset }) => `${fd}:${offset}`).join();
  }
  return found;
}
// A folder's events can come with no name, and what changed just after the watch began may never come (measured: a request
// written 0.2 s after an agent's start).
export const watchMisses = true;
// What a restart for a silent tool says of how it was judged.
export const workNote = '; macOS shows CPU time and file positions, not network bytes';

// Every process of this user and its working folder. Throws when lsof does not list fleet's own, as then it may have left
// out another too.
export function workingFolders() {
  const found = filesIn(run(LSOF, ['-nP', '-w', '-a', '-u', String(process.getuid()), '-d', 'cwd', '-F', 'pn']));
  if (!found.has(process.pid)) throw new Error('lsof did not list the processes');
  found.delete(process.pid);
  // lsof writes a control character as ^X and leaves a real ^ as it is, so a name with one is read both ways.
  return [...found].flatMap(([pid, files]) => files.filter(({ name }) => name).flatMap(({ name }) => [...new Set([name, name.replace(/\^([A-Z[\]^_])/g, (_, c) => String.fromCharCode(c.charCodeAt(0) - 64))])].map((each) => ({ pid, cwd: nameOf(each) }))));
}

// Whether another process has the file open: lsof does not show every kind of lock, and open is the safe side of held. This
// process opens it as well, so an lsof that does not list this one has not looked.
export async function lockHeld(path) {
  let fd;
  try {
    fd = openSync(path, 'r');
  } catch (e) {
    if (e.code === 'ENOENT') return false;
    throw e;
  }
  try {
    const found = filesIn(await runAsync(LSOF, ['-nP', '-w', '-a', '-u', String(process.getuid()), '-F', 'p', '--', path]));
    if (!found.delete(process.pid)) throw new Error('lsof did not say who has it open');
    return found.size > 0;
  } finally {
    closeSync(fd);
  }
}
export const lockReads = 2;

// A record left by an earlier process with this pid was begun before this process was. Its own procStart is not compared:
// the form it has on macOS is not measured.
export function sameClaude(session, pid) {
  const start = processStart(pid);
  return start !== null && session.startedAt >= Number(start) * 1000 - 2000;
}

// ps -E prints the environment after the arguments, joined by spaces. So the arguments are taken off by what ps prints
// without it, a word with no NAME= belongs to the value before it, and a home named twice is not known.
export function environOf(pid) {
  const ask = ['-ww', '-o', 'command=', '-p', String(pid)];
  const args = run(PS, ask)?.trimEnd();
  if (!args) return null;
  const all = run(PS, ['-E', ...ask])?.trimEnd();
  if (!all?.startsWith(`${args} `)) return null;
  const settings = [];
  for (const word of all.slice(args.length + 1).split(' ')) {
    if (/^[A-Za-z_]\w*=/.test(word) || !settings.length) settings.push(word);
    else settings[settings.length - 1] += ` ${word}`;
  }
  const count = (name) => settings.filter((setting) => setting.startsWith(`${name}=`)).length;
  // Without HOME macOS has kept the environment back.
  return count('HOME') === 1 && count('CODEX_HOME') <= 1 ? settings.join('\0') : null;
}

export function coreSocket(env = process.env) {
  const session = env.HC_SESSION || 'default';
  // macOS sets no XDG_RUNTIME_DIR, and herdr-core uses a person's own (measured, hc 0.1.23).
  if (env.XDG_RUNTIME_DIR) return join(env.XDG_RUNTIME_DIR, 'herdr-core', `${session}.sock`);
  return join(env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'herdr-core', session, `${session}.sock`);
}

// Keeps the Mac awake for as long as that process runs.
export function keepAwake(pid, log) {
  const child = spawn(tool('/usr/bin/caffeinate'), ['-i', '-w', String(pid)], { detached: true, stdio: 'ignore' });
  child.on('spawn', () => log('Keeping this Mac awake until the run ends. Closing the lid still pauses it.'));
  child.on('error', (e) => log(`flagged: this Mac may sleep during the run: caffeinate did not start: ${e.message}`));
  child.on('exit', (code) => log(`flagged: this Mac may sleep during the run: caffeinate ended (${code})`));
  child.unref();
}

// Homebrew's node loads its libraries from its neighbours' folders.
export const programFolders = (folder) => (folder.includes('/Cellar/') ? [folder, folder.slice(0, folder.indexOf('/Cellar/'))] : [folder]);

// macOS refuses a sandbox inside a sandbox.
export const lockNests = false;
export const lockNeeds = "macOS's sandbox-exec";
// The shell bin/read-only-shell runs a command with, which Claude Code then writes it for.
export const lockShell = '/bin/zsh';
// Where what a readOnly agent starts puts its temporary files: Claude Code's own go to /tmp, whatever TMPDIR says, and so do
// zsh's here-documents.
export const lockEnv = (agentDir) => ({ CLAUDE_CODE_SHELL: lockShell, CLAUDE_CODE_TMPDIR: agentDir, TMPPREFIX: join(agentDir, 'zsh') });
// Apple calls sandbox-exec deprecated, so the lock is not only started but tried: a write in the folder, and one beside it.
export const lockTest = [
  'own=$FLEET_READ_ONLY_DIR/.lock-test; beside=$FLEET_READ_ONLY_DIR.lock-test',
  '(echo x > "$own") && rm "$own" || { echo "it refuses a write in the folder it should allow" >&2; exit 1; }',
  'if (echo x > "$beside") 2>/dev/null; then rm "$beside"; echo "it lets a write through" >&2; exit 1; fi',
].join('\n');
// For a readOnly agent's brief.
export const lockNote = ' Name temporary files yourself: `mktemp "$TMPDIR/x.XXXXXX"`. A plain `mktemp` fails here.';
