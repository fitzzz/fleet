// What a run tells Oracle's task capture (D151): a fleet_started and a fleet_ended event dropped into the
// oracle-asks turn-inbox/, and, for a run bound to a Task with --task, one detached `ask task update` that marks the
// Task in progress and binds the run to it. Every part is fail-open: a run never waits on it, and never fails for it.
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { accessSync, constants, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';

// oracle-hub's contracts/schemas/turn-event.v1.json, which every event must pass (test/fixtures holds a copy).
export const SCHEMA_VERSION = 1;
// trace_id's maxLength there.
export const TRACE_MAX = 120;

// The forms ask's _parse_task_ref takes: P-7/T-3, or P-7/<kebab-case slug>.
export const TASK_REF = /^P-\d+\/(?:T-\d+|[a-z0-9]+(?:-[a-z0-9]+)*)$/;

// Where events go: ask's own store (ORACLE_ASKS_DIR, else ~/.local/share/agent-work/oracle-asks), its turn-inbox/.
// Read once by the launch and kept in run.json, because the engine runs with herdr-core's environment, not the lead's.
export function turnInboxDir(env = process.env) {
  const store = env.ORACLE_ASKS_DIR || join(homedir(), '.local', 'share', 'agent-work', 'oracle-asks');
  return join(store, 'turn-inbox');
}

// Credentials that must never reach the inbox: provider keys, tokens and private key blocks, and a value written
// after a secret-looking name. Each match becomes [redacted]. Every pattern of the Task Monitor's own set (task-monitor's
// _SECRET_RES) is covered, most with a lower length floor.
const SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\bsk-(?:ant-|proj-|live_)?[A-Za-z0-9_-]{16,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bxox[abposr]-[A-Za-z0-9-]{10,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi,
  /\bocr1\.[A-Za-z0-9_-]{8,}\.[a-f0-9]{16,}/g,
  /\b((?:api[_-]?key|access[_-]?token|auth[_-]?token|token|secret|password|passwd)\b\s*[:=]\s*)["']?[^\s"',;]+["']?/gi,
];

export function scrubSecrets(value) {
  if (typeof value === 'string') return SECRETS.reduce((text, re) => text.replace(re, (match, name) => (typeof name === 'string' && match.startsWith(name) ? `${name}[redacted]` : '[redacted]')), value);
  if (Array.isArray(value)) return value.map(scrubSecrets);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, scrubSecrets(inner)]));
  return value;
}

// A string the schema takes in that place: not empty and within its maxLength. Anything else is left out, never sent as
// null, since the schema has no nullable fields.
const fits = (value, max = Infinity) => (typeof value === 'string' && value.length > 0 && value.length <= max ? value : undefined);
const defined = (object) => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));

// One fleet_started or fleet_ended event, written whole or not at all: a 0600 temporary file in a 0700 folder, renamed
// to evt-<ts_ms>-fleet-<sha8>.json, so the Task Monitor never reads half of one. Its receipt_id is rcpt_<ts_ms>_<sha8> with
// the same two parts, and its trace_id the relay's trace, else the run id, so a run's start and end group together.
// fleet holds run_id, name, description, request, status, report, result_path and lead. Returns the path, or null when
// it could not be written; it never throws.
export function emitTurnEvent(dir, kind, { runId, traceId, taskRef, cwd, lead, fleet = {} }) {
  if (!dir) return null;
  let tmp = null;
  try {
    // Scrubbed before the lengths are checked, so what is written is what was checked.
    const clean = scrubSecrets({ traceId, taskRef, cwd, lead, fleet: { run_id: runId, lead, ...fleet } });
    const now = Date.now();
    const sha8 = createHash('sha256').update(`${kind}\0${runId}\0${now}\0${randomBytes(8).toString('hex')}`).digest('hex').slice(0, 8);
    const event = defined({
      schema_version: SCHEMA_VERSION,
      kind,
      receipt_id: `rcpt_${now}_${sha8}`,
      trace_id: fits(clean.traceId, TRACE_MAX) ?? runId,
      surface: 'fleet',
      // A run's lifecycle is fleet's own record, never a person's words, so the Task Monitor must not read it as Fitz's.
      speaker: { kind: 'machine', verified: true, via: 'fleet' },
      actor: defined({ vendor: 'fleet', session_id: fits(runId, 200), terminal: fits(clean.lead, 120), cwd: fits(clean.cwd, 1000) }),
      task_ref: fits(clean.taskRef),
      emitted_at: new Date(now).toISOString(),
      fleet: defined(Object.fromEntries(Object.entries(clean.fleet).map(([key, value]) => [key, fits(value)]))),
    });
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const name = `evt-${now}-fleet-${sha8}.json`;
    tmp = join(dir, `.${name}.tmp`);
    writeFileSync(tmp, `${JSON.stringify(event)}\n`, { mode: 0o600, flag: 'wx' });
    const path = join(dir, name);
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
