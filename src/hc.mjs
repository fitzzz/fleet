import { execFile, spawn } from 'node:child_process';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { env as fleetEnv } from './env.mjs';

export class HcError extends Error {
  constructor(message, kind, code) {
    super(message);
    this.kind = kind;
    this.code = code;
  }
}

// Read labels from current terminals and from terminals left by earlier versions.
export const terminalLabel = (terminal, name) => terminal?.labels?.[`fleet.${name}`] ?? terminal?.labels?.[`swarm.${name}`];

const bin = () => fleetEnv('HC') || 'hc';

// For control calls that normally take well under a second, so one hung hc cannot stall a close.
export const CONTROL_LIMIT_MS = 30000;
// Core sends a heartbeat every 15 s, so this much silence means the stream is dead.
const QUIET_LIMIT_MS = 45000;

// Run hc and return its stdout. hc's errors are `{error:{kind,message,hint}}` on stderr.
export function hc(args, { limitMs = 0, signal, env } = {}) {
  return new Promise((resolve, reject) => {
    execFile(bin(), args, { maxBuffer: 256 * 1024 * 1024, timeout: limitMs, killSignal: 'SIGKILL', signal, ...(env ? { env } : {}) }, (err, stdout, stderr) => {
      if (!err) return resolve(stdout);
      if (err.killed) return reject(new HcError(`hc ${args[0]} did not answer within ${limitMs} ms`, 'timeout', err.code));
      let kind = 'unknown';
      let message = stderr.trim() || err.message;
      try {
        const parsed = JSON.parse(stderr).error;
        kind = parsed.kind;
        message = parsed.message;
      } catch {}
      reject(new HcError(message, kind, err.code));
    });
  });
}

export async function hcJson(args, options) {
  // Right after the command word: anything after `--` in `hc run` belongs to the program.
  return JSON.parse(await hc([args[0], '--json', ...args.slice(1)], options));
}

// Any hc call starts a core that is down, so a helper that must not do that asks the socket itself.
export function coreAnswers() {
  const socket = process.env.HC_TERMINAL_SOCKET;
  if (!socket) return Promise.resolve(true);
  return new Promise((done) => {
    const probe = connect(socket);
    probe.once('connect', () => {
      probe.destroy();
      done(true);
    });
    probe.once('error', () => done(false));
  });
}

// Codex's sandbox refuses every connect() to a unix socket with EPERM, whatever the path (measured, Codex 0.166).
export function socketForbidden() {
  const socket = process.env.HC_TERMINAL_SOCKET || join(process.env.XDG_RUNTIME_DIR || tmpdir(), 'herdr-core', `${process.env.HC_SESSION || 'default'}.sock`);
  return new Promise((done) => {
    const probe = connect(socket);
    probe.once('connect', () => {
      probe.destroy();
      done(false);
    });
    probe.once('error', (e) => done(e.code === 'EPERM'));
  });
}

// Follow `hc events` for a label until stop() is called, restarting when the stream ends or goes
// quiet. A restart and a `missed` notice both come with a fresh snapshot, passed to onSnapshot.
export function followEvents(label, { onEvent, onSnapshot }, { quietMs = QUIET_LIMIT_MS } = {}) {
  let child = null;
  let stopped = false;
  let floor = -1;
  let lastLine = 0;

  const watchdog = setInterval(() => {
    if (Date.now() - lastLine > quietMs) child?.kill('SIGKILL');
  }, quietMs / 3);
  watchdog.unref();

  const start = () => {
    child = spawn(bin(), ['events', '--label', label, '--json'], { stdio: ['ignore', 'pipe', 'ignore'] });
    floor = -1;
    lastLine = Date.now();
    createInterface({ input: child.stdout }).on('line', (line) => {
      lastLine = Date.now();
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      if (msg.terminals && msg.method === undefined) {
        floor = msg.seq;
        onSnapshot(msg.terminals);
      } else if (msg.method === 'missed') {
        floor = msg.params.seq;
        onSnapshot(msg.params.terminals);
      } else if (msg.method === 'event' && msg.params.seq > floor) {
        onEvent(msg.params);
      }
    });
    child.on('error', () => {});
    child.on('close', () => {
      if (!stopped) setTimeout(start, 200).unref();
    });
  };
  start();

  return {
    stop() {
      stopped = true;
      clearInterval(watchdog);
      child?.kill();
    },
  };
}
