// Shared by the end-to-end tests. Refuses to run outside the isolated core made by test/run.mjs.
import { execFile, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const SWARM = join(here, '..', 'bin', 'swarm');
export const FAKE = join(here, 'fake-agent.mjs');
const FAKE_ACCOUNTS = join(here, 'fake-agent-accounts');

const ROOT = process.env.SWARM_TEST_ROOT;
function refuseUnlessIsolated() {
  const problems = [];
  // HC_SOCKET beats HC_SESSION and XDG_RUNTIME_DIR, so with it set hc would reach some other core.
  for (const name of ['HC_TERMINAL_ID', 'HC_TERMINAL_SOCKET', 'HC_SCOPE', 'HC_SOCKET']) if (process.env[name]) problems.push(`${name} must be unset`);
  if (!ROOT) problems.push('SWARM_TEST_ROOT is not set');
  if (!process.env.HC_SESSION?.startsWith('hft')) problems.push('HC_SESSION must be a test session');
  for (const name of ['XDG_RUNTIME_DIR', 'XDG_STATE_HOME', 'XDG_DATA_HOME', 'XDG_CONFIG_HOME']) {
    const value = process.env[name];
    if (!value || !ROOT || !value.startsWith(`${ROOT}/`) || value.startsWith(homedir())) problems.push(`${name} must be under the test root`);
  }
  if (Buffer.byteLength(join(process.env.XDG_RUNTIME_DIR ?? '', 'herdr-core', `${process.env.HC_SESSION}.sock`)) >= 107) problems.push('socket path too long');
  if (problems.length) throw new Error(`refusing to run outside an isolated core (use npm test): ${problems.join('; ')}`);
}
refuseUnlessIsolated();

export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

export function swarm(args, { env = {}, input, cwd } = {}) {
  return new Promise((resolve) => {
    const child = execFile(SWARM, args, { env: { ...process.env, ...env }, cwd, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ code: err ? (err.code ?? 1) : 0, stdout, stderr });
    });
    child.stdin.end(input ?? '');
  });
}

export function hc(args, { env = {} } = {}) {
  return new Promise((resolve) => {
    execFile('hc', args, { env: { ...process.env, ...env }, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ code: err ? (err.code ?? 1) : 0, stdout, stderr });
    });
  });
}

export async function hcJson(args, options) {
  const out = await hc([args[0], '--json', ...args.slice(1)], options);
  return JSON.parse(out.stdout);
}

let serial = 0;

// A project dir plus its own swarm state and config, so tests in one file do not see each other's runs.
export function project({ config = {}, runnerArgs = [], vendors = false, recovery = {} } = {}) {
  const dir = mkdtempSync(join(ROOT, `p${process.pid}-${serial++}-`));
  const cfg = join(dir, 'cfg');
  const state = join(dir, 'st');
  const work = join(dir, 'work');
  mkdirSync(join(cfg, 'swarm'), { recursive: true });
  mkdirSync(work, { recursive: true });
  // The fake agent under the real runner kinds: real argv, real transcripts, all of it inside this project.
  const standIns = vendors ? {
    claude: { kind: 'claude', command: [FAKE, '--as', 'claude', '--fake-root', dir], args: [] },
    codex: { kind: 'codex', command: [FAKE, '--as', 'codex', '--fake-root', dir, '--no-daemon'], args: [] },
    agy: { kind: 'agy', command: [FAKE, '--as', 'agy', '--fake-root', dir], args: [] },
    muse: { kind: 'muse', command: [FAKE, '--as', 'muse', '--fake-root', dir], args: [] },
  } : {};
  const full = {
    ...config,
    profiles: { fake: { runner: 'fake' }, ...(vendors ? { cl: { runner: 'claude' }, cx: { runner: 'codex' }, ag: { runner: 'agy' }, mu: { runner: 'muse' } } : {}), ...config.profiles },
    runners: {
      fake: { kind: 'custom', command: [process.execPath, FAKE], args: runnerArgs },
      // An agent that names nothing runs on the claude runner, so the fake agent stands in there too.
      claude: { kind: 'custom', command: [process.execPath, FAKE], args: runnerArgs },
      ...standIns,
      ...config.runners,
    },
    recovery: { throttleSleepMs: 100, busyWaitMs: 100, errorWaitMs: 100, authSettleMs: 100, errorGraceMs: 200, limitMarginMs: 50, helperStartMs: 50, ...recovery },
    transcripts: { claudeProjects: join(dir, '.claude', 'projects'), codexHome: join(dir, '.codex'), agyHome: join(dir, '.gemini', 'antigravity-cli'), museHome: join(dir, '.local', 'share', 'muse') },
  };
  writeFileSync(join(cfg, 'swarm', 'config.json'), JSON.stringify(full));
  const env = { XDG_CONFIG_HOME: cfg, XDG_STATE_HOME: state };
  return {
    dir,
    work,
    env,
    scratch: (name) => join(dir, name),
    runsRoot: join(state, 'swarm', 'runs'),
    script(name, source) {
      const path = join(dir, name);
      writeFileSync(path, source);
      return path;
    },
    run: (args, options = {}) => swarm(args, { cwd: work, ...options, env: { ...env, ...options.env } }),
  };
}

// A fake agent-accounts for this project, with SWARM_AGENT_ACCOUNTS to reach it. The list follows SCHEMA.md.
export function fakeAccounts(p, accounts, { defaults } = {}) {
  const dir = join(p.dir, 'accounts');
  mkdirSync(dir, { recursive: true });
  const write = (rows) => writeFileSync(join(dir, 'list.json'), JSON.stringify({
    schema: 'bahamut.agent-accounts/1',
    generated_at: new Date().toISOString(),
    ...(defaults ? { defaults } : {}),
    accounts: rows.map(({ id, login = 'ok', spawnable, windows = [], stale = false }) => ({
      id,
      provider: id.split(':')[0],
      label: id.split(':')[1],
      email: id.split(':')[1],
      plan: 'pro',
      login,
      ...(spawnable === undefined ? {} : { spawnable }),
      launch_env: { AGENT_ACCOUNTS_ID: id },
      usage: { observed_at: new Date().toISOString(), stale, windows, reset_credits: null, extra_usage: { enabled: false }, last_error: null, retry_after: null },
    })),
  }));
  write(accounts);
  const path = join(dir, 'agent-accounts');
  writeFileSync(path, `#!/bin/bash\nexport FAKE_ACCOUNTS_DIR=${JSON.stringify(dir)}\nexec ${JSON.stringify(FAKE_ACCOUNTS)} "$@"\n`);
  chmodSync(path, 0o755);
  return {
    dir,
    relist: write,
    relistRaw: (text) => writeFileSync(join(dir, 'list.json'), text),
    hangAfter: (reads) => writeFileSync(join(dir, 'hang-after'), String(reads)),
    failAfter: (reads) => writeFileSync(join(dir, 'fail-after'), String(reads)),
    hungPids: () => (existsSync(join(dir, 'hung.pids')) ? readFileSync(join(dir, 'hung.pids'), 'utf8').trim().split('\n').map(Number) : []),
    refuse(id, text) {
      mkdirSync(join(dir, 'refuse'), { recursive: true });
      writeFileSync(join(dir, 'refuse', id), text);
    },
    env: { SWARM_AGENT_ACCOUNTS: path },
    runs: () => readLines(join(dir, 'runs.jsonl')),
    listed: () => existsSync(join(dir, 'calls.log')),
  };
}

export const claudeTranscript = (p, sessionId) => {
  const projects = join(p.dir, '.claude', 'projects');
  const project = readdirSync(projects).find((d) => existsSync(join(projects, d, `${sessionId}.jsonl`)));
  return readFileSync(join(projects, project, `${sessionId}.jsonl`), 'utf8');
};

export const META = (name = 'test') => `export const meta = { name: ${JSON.stringify(name)}, description: 'a test workflow', phases: [{ title: 'One' }, { title: 'Two' }] };\n`;

export const scenario = (steps) => `SCENARIO<<${JSON.stringify(steps)}>>`;

// One real-looking turn: startup idle, then work, deliver, end of turn.
export const turn = (...middle) => [{ status: 'idle' }, { sleep: 30 }, { status: 'working' }, ...middle, { status: 'done' }, { status: 'idle' }];
export const returns = (value, ...before) => turn(...before, { return: value });
export const promptFor = (steps, tag = '') => scenario(steps) + (tag ? ` ${tag}` : '');

export async function launch(p, source, flags = [], options = {}) {
  const path = p.script(`s${serial++}.js`, source);
  const out = await p.run(['run', path, ...flags], options);
  if (out.code !== 0) throw new Error(`swarm run failed: ${out.stderr}`);
  return JSON.parse(out.stdout);
}

export const readState = (runDir) => {
  try {
    return JSON.parse(readFileSync(join(runDir, 'state.json'), 'utf8'));
  } catch {
    return null;
  }
};

export const readLines = (path) => {
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
};
export const readEvents = (runDir) => readLines(join(runDir, 'events.jsonl'));
export const readJournal = (runDir) => readLines(join(runDir, 'journal.jsonl'));

export async function until(check, what = 'condition', timeoutMs = 60000) {
  const start = Date.now();
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await sleep(25);
  }
}

// The engine has ended once result.json exists and the lock is gone.
export async function finished(launched, timeoutMs = 120000) {
  const { runDir } = launched;
  await until(() => existsSync(join(runDir, 'result.json')) && !existsSync(join(runDir, 'lock')), 'the run to end', timeoutMs);
  return {
    result: JSON.parse(readFileSync(join(runDir, 'result.json'), 'utf8')),
    state: readState(runDir),
    events: readEvents(runDir),
    journal: readJournal(runDir),
  };
}

// A run's agent terminals, found by label as swarm finds them: the run's terminals less its engines.
export async function agentTerminals(runId, finishedToo = false) {
  const ls = (...labels) => hcJson(['ls', ...(finishedToo ? ['--all'] : []), '--label', `swarm.run=${runId}`, ...labels.flatMap((l) => ['--label', l])]);
  // Engines first: one that exits between the two calls must not read as an agent.
  const engines = await ls('swarm.role=engine');
  const all = await ls();
  const engine = new Set(engines.terminals.map((t) => t.address));
  return all.terminals.filter((t) => !engine.has(t.address));
}

export const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

export const engineOf = (launched) => JSON.parse(readFileSync(join(launched.runDir, 'run.json'))).engineTerminal;
export const enginePid = (launched) => JSON.parse(readFileSync(join(launched.runDir, 'lock'))).pid;

export const eventsChildOf = (launched) => {
  const kids = execFileSync('pgrep', ['-P', String(enginePid(launched)), '-a'], { encoding: 'utf8' }).trim().split('\n');
  return Number(kids.find((k) => k.includes(' events ')).split(' ')[0]);
};

// A lead that looks like Claude Code or Codex to swarm: their records, under the project's fake root.
export async function startVendorLead(p, as, steps) {
  const vendorArgs = as === 'claude' ? ['--session-id', randomUUID()] : [];
  const argv = ['env', `XDG_CONFIG_HOME=${p.env.XDG_CONFIG_HOME}`, `XDG_STATE_HOME=${p.env.XDG_STATE_HOME}`,
    process.execPath, FAKE, '--as', as, '--fake-root', p.dir, ...vendorArgs, promptFor(steps)];
  return (await hcJson(['run', '--bg', '--no-notify', '--cwd', p.work, '--', ...argv])).address;
}

// A lead swarm types into: node run as `claude`, known by its program name as a Claude Code with no record
// here is (terminalVendor). Through a link, not a shell's `exec -a`: hc notices a new foreground a moment
// late, and until then it would read as that shell. `plain` is the fake agent as itself, a program that
// reports status but is neither CLI (D18).
export const startLead = async (p, steps, { name = `lead-${process.pid}-${serial++}`, plain = false } = {}) => {
  const claude = join(p.dir, 'bin', 'claude');
  if (!plain && !existsSync(claude)) {
    mkdirSync(dirname(claude), { recursive: true });
    symlinkSync(process.execPath, claude);
  }
  const out = await hcJson(['run', '--bg', '--no-notify', '--name', name, '--cwd', p.work, '--', plain ? process.execPath : claude, FAKE, promptFor(steps)]);
  return out.address;
};
// The last thing a launch does, after every agent of it has been ended and every send to the lead has
// been made: its watcher removes the engine's record. From here nothing of that launch can act, and
// a start still on its way is refused, since its parent is gone. So what has not happened by now
// never will. Reached only when the record goes, however the engine ended.
export const launchClosed = (engine) => until(async () => (await hc(['get', '--json', engine])).code !== 0, `the record of ${engine} to go`);

// What reaches a terminal arrives in order, so once this key has arrived, so has anything typed before it.
// A key and not hc send, which waits for a person to pause (about 5 s here).
const F12 = '\x1b[24~';
export async function typedSoFar(lead, path) {
  const marks = () => (existsSync(path) ? readFileSync(path, 'utf8').split(F12).length - 1 : 0);
  const before = marks();
  const pressed = await hc(['keys', lead, 'f12']);
  if (pressed.code !== 0) throw new Error(`could not press a key in the lead: ${pressed.stderr}`);
  await until(() => marks() > before, 'the key to arrive');
}

export const endsIn = (path) => (existsSync(path) ? readFileSync(path, 'utf8').split('<swarm:end ').length - 1 : 0);

// An hc stand-in for one test: the body runs first, then the real hc.
export function hcWrapper(p, body) {
  const path = p.scratch(`hcw${serial++}`);
  writeFileSync(path, `#!/bin/bash\n${body}\nexec hc "$@"\n`);
  chmodSync(path, 0o755);
  return path;
}

export const startedSinceResume = (journal) => {
  const at = journal.findLastIndex((r) => r.type === 'resumed');
  return journal.slice(at + 1).filter((r) => r.type === 'started').map((r) => r.label);
};

export const statesOf = (state) => Object.fromEntries(state.agents.map((a) => [a.label, a.state]));

export const rowWhen = (launched, index, word) => until(() => {
  const row = readState(launched.runDir)?.agents[index];
  return row?.state === word && row;
}, `agent ${index} ${word}`);

// A stand-in for ntfy.sh on this machine, so no test reaches the network (D46). Each request is kept with
// its headers, an RFC 2047 title decoded. `hold` leaves every request unanswered: an ntfy that hangs.
export async function ntfyStub({ hold = false } = {}) {
  const requests = [];
  const held = new Set();
  const decode = (value) => value?.replace(/=\?UTF-8\?B\?([A-Za-z0-9+/=]*)\?=/g, (_, b64) => Buffer.from(b64, 'base64').toString('utf8')) ?? null;
  const server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      const row = {
        at: Date.now(), method: req.method, path: req.url, title: decode(req.headers.title), rawTitle: req.headers.title ?? null,
        tags: req.headers.tags ?? null, priority: req.headers.priority ?? null, body, closedAt: null,
      };
      requests.push(row);
      if (!hold) return res.end('{}');
      held.add(res);
      req.socket.on('close', () => (row.closedAt = Date.now()));
    });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${server.address().port}/swarm-test`;
  return {
    url,
    requests,
    env: { SWARM_NTFY: url },
    ends: () => requests.filter((r) => / (completed|failed|stopped) · /.test(r.title ?? '')),
    close: () => new Promise((done) => {
      for (const res of held) res.destroy();
      server.closeAllConnections();
      server.close(() => done());
    }),
  };
}

// An address where nothing listens: an ntfy that cannot be reached.
export async function deadUrl() {
  const server = createNetServer();
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address();
  await new Promise((done) => server.close(done));
  return `http://127.0.0.1:${port}/swarm-test`;
}
