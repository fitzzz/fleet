// What a run tells Oracle's task capture (D151): a fleet_started and a fleet_ended event dropped into the
// oracle-asks turn-inbox/, and, for a run bound to a Task with --task, one detached `ask task update` that marks the
// Task in progress and binds the run to it. Every part is fail-open: a run never waits on it, and never fails for it.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { accessSync, constants, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';

export const TURN_EVENT_SCHEMA = 'turn-event.v1';

// The forms ask's _parse_task_ref takes: P-7/T-3, or P-7/<kebab-case slug>.
export const TASK_REF = /^P-\d+\/(?:T-\d+|[a-z0-9]+(?:-[a-z0-9]+)*)$/;

// Where events go: ask's own store (ORACLE_ASKS_DIR, else ~/.local/share/agent-work/oracle-asks), its turn-inbox/.
// Read once by the launch and kept in run.json, because the engine runs with herdr-core's environment, not the lead's.
export function turnInboxDir(env = process.env) {
  const store = env.ORACLE_ASKS_DIR || join(homedir(), '.local', 'share', 'agent-work', 'oracle-asks');
  return join(store, 'turn-inbox');
}

// Credentials that must never reach the inbox: provider keys, tokens and private key blocks, and a value written
// after a secret-looking name. Each match becomes [redacted].
const SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi,
  /\b((?:api[_-]?key|access[_-]?token|auth[_-]?token|secret|password|passwd)\s*[:=]\s*)["']?[^\s"',;]+["']?/gi,
];

export function scrubSecrets(value) {
  if (typeof value === 'string') return SECRETS.reduce((text, re) => text.replace(re, (match, name) => (typeof name === 'string' && match.startsWith(name) ? `${name}[redacted]` : '[redacted]')), value);
  if (Array.isArray(value)) return value.map(scrubSecrets);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, scrubSecrets(inner)]));
  return value;
}

// One event, written whole or not at all: a 0600 temporary file in a 0700 folder, renamed into place, so the
// scribe never reads half of one. Returns the path, or null when it could not be written; it never throws.
export function emitTurnEvent(dir, kind, fields) {
  if (!dir) return null;
  let tmp = null;
  try {
    const receiptId = `${kind}-${fields.runId}-${Date.now().toString(36)}${randomBytes(3).toString('hex')}`;
    const event = scrubSecrets({
      schema: TURN_EVENT_SCHEMA,
      kind,
      receipt_id: receiptId,
      trace_id: fields.traceId ?? null,
      surface: 'fleet',
      // A run's lifecycle is fleet's own record, never a person's words, so the Task Monitor must not read it as Fitz's.
      speaker: { kind: 'machine', verified: true, via: 'fleet' },
      actor: { vendor: 'fleet', session_id: fields.runId, terminal: fields.lead ?? null, cwd: fields.cwd ?? null, worktree: null },
      emitted_at: new Date().toISOString(),
      ...fields,
    });
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    tmp = join(dir, `.${receiptId}.tmp`);
    writeFileSync(tmp, `${JSON.stringify(event)}\n`, { mode: 0o600, flag: 'wx' });
    const path = join(dir, `${receiptId}.json`);
    renameSync(tmp, path);
    return path;
  } catch {
    try {
      if (tmp) rmSync(tmp, { force: true });
    } catch {}
    return null;
  }
}

// ask: ORACLE_ASK_BIN, else on PATH, else Bahamut's copy. Under npm test only ORACLE_ASK_BIN, so a test never
// reaches the person's real Task store.
function findAsk(env) {
  if (env.ORACLE_ASK_BIN) return env.ORACLE_ASK_BIN;
  if (env.FLEET_TEST_ROOT) return null;
  const candidates = [...(env.PATH ?? '').split(delimiter).filter(Boolean).map((dir) => join(dir, 'ask')), join(homedir(), 'Bahamut', 'bin', 'ask')];
  for (const path of candidates) {
    try {
      accessSync(path, constants.X_OK);
      return path;
    } catch {}
  }
  return null;
}

// Marks the Task in progress and binds the run to it, in the background: the launch goes on at once and nothing
// waits for ask. Never marks it done (the Task Monitor does not either). Returns the argv started, or null when skipped.
export function bindTask({ taskRef, runId, cwd }, env = process.env) {
  if (!taskRef) return null;
  const ask = findAsk(env);
  if (!ask) return null;
  const argv = ['task', 'update', taskRef, '--status', 'in_progress', '--binding-json', JSON.stringify({ fleet_runs: [runId], agent_work_dirs: [cwd] })];
  try {
    const child = spawn(ask, argv, { detached: true, stdio: 'ignore', env });
    child.on('error', () => {});
    child.unref();
    return argv;
  } catch {
    return null;
  }
}
