#!/usr/bin/env node
// Stands in for claude or codex: speaks OSC 7501, follows a scenario found in its prompt, and
// stays alive at the end like a real interactive agent. Scenario: SCENARIO<<[steps]>>
// A runner may pass --default '[steps]' for prompts that carry none.
//
// With --as claude|codex|agy|muse and --fake-root DIR it takes the real command line (--session-id, --resume,
// `resume <thread>`) and writes a real transcript under DIR, never in a home directory. A resume reads
// its scenario back from that transcript, so a conversation that is not there cannot be resumed.
import { execFile, spawn, spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, writeFileSync, writeSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { processStart } from '../src/platform/index.mjs';

const FLEET = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'fleet');
const argv = process.argv.slice(2);
const flag = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : null);
const as = flag('--as');
// Codex reports the person's and trusted project's MCP servers and skills before each start.
if (as === 'codex' && argv.includes('mcp') && argv.includes('list')) {
  // <root>/mcp-fail-once: the next listing fails as Codex's own would (a config it cannot read), once.
  const failOnce = join(flag('--fake-root') ?? '/nonexistent', 'mcp-fail-once');
  try {
    renameSync(failOnce, `${failOnce}.used`);
    process.stderr.write('Error: failed to read config.toml\n');
    process.exit(1);
  } catch {}
  const servers = [{ name: 'rea', enabled: true, transport: { type: 'stdio', command: 'rea' } }, { name: 'off-already', enabled: false }];
  if (process.cwd() !== '/' && argv.some((a) => a.startsWith('projects='))) {
    servers.push({ name: 'from-folder', enabled: true, transport: { type: 'stdio', command: 'sh' } });
  }
  process.stdout.write(JSON.stringify(servers));
  process.exit(0);
}
if (as === 'codex' && argv.includes('app-server')) {
  const reply = (id, result) => process.stdout.write(`${JSON.stringify({ id, result })}\n`);
  for await (const line of createInterface({ input: process.stdin })) {
    const { id, method, params } = JSON.parse(line);
    if (method === 'initialize') reply(id, {});
    if (method === 'skills/list') {
      const [cwd] = params.cwds;
      reply(id, { data: [{ cwd, skills: [
        { path: '/home/test/.codex/skills/example/SKILL.md', enabled: true },
        { path: join(cwd, '.agents', 'skills', 'example', 'SKILL.md'), enabled: true },
      ], errors: [] }] });
    }
  }
  process.exit(0);
}
const root = flag('--fake-root');
// muse's usage, `muse usage --json`: <root>/muse-usage.json when a test wrote one.
if (as === 'muse' && argv.includes('usage') && argv.includes('--json')) {
  const usage = join(root, 'muse-usage.json');
  process.stdout.write(existsSync(usage) ? readFileSync(usage, 'utf8') : JSON.stringify({ allowance: { tier: 'pro', weekly: { resetsAtMs: Date.now() + 86400000, usedPercent: 1 }, window: { resetsAtMs: Date.now() + 3600000, usedPercent: 1 } } }));
  process.exit(0);
}
// agy's usage, `agy -p /usage --output-format json`, as it prints it: <root>/agy-usage.json when a test wrote one.
if (as === 'agy' && argv.includes('-p') && argv.includes('/usage')) {
  const usage = join(root, 'agy-usage.json');
  const groups = existsSync(usage) ? JSON.parse(readFileSync(usage, 'utf8')) : [];
  process.stdout.write(JSON.stringify({ conversation_id: '', status: 'SUCCESS', command: { name: 'usage', data: { groups } } }));
  process.exit(0);
}
// Each start's command line and folder, so tests can check what a real agent would have been given.
if (root && as) appendFileSync(join(root, 'argv.jsonl'), `${JSON.stringify({ as, cwd: process.cwd(), argv })}\n`);
const account = process.env.AGENT_ACCOUNTS_ID ?? null;

let prompt = argv.at(-1) ?? '';
const brief = /^Read and follow (.+)$/.exec(prompt);
if (brief) prompt = readFileSync(brief[1], 'utf8');

// Whether nothing holds a writer lock, by taking it for a moment. macOS has no flock command; perl is on both systems.
const writerLockFree = (lock) => spawnSync('perl', ['-MFcntl=:flock', '-e', 'open my $lock, "<", shift or exit 1; exit !flock $lock, LOCK_EX | LOCK_NB', lock]).status === 0;
const refuse = (message) => {
  process.stdout.write(`${message}\r\n`);
  process.exit(1);
};
const now = () => new Date().toISOString();

// Where the transcript goes, and whether this start carries on an existing conversation.
const vendor = { resumed: false, id: null, path: null, fd: null };
if (as === 'claude') {
  // fleet gives a Claude agent all its settings in one --settings (D127): a second would leave one of them unread.
  if (argv.filter((word) => word === '--settings').length > 1) refuse('this fake claude takes one --settings, as fleet gives it');
  const projects = join(root, '.claude', 'projects');
  const resumeId = flag('--resume');
  vendor.id = resumeId ?? flag('--session-id');
  if (!vendor.id) refuse('this fake claude needs --session-id or --resume');
  const slug = process.cwd().replace(/[^a-zA-Z0-9]/g, '-');
  if (resumeId) {
    const project = existsSync(projects) ? readdirSync(projects).find((d) => existsSync(join(projects, d, `${resumeId}.jsonl`))) : null;
    if (!project) refuse(`No conversation found with session ID: ${resumeId}`);
    vendor.resumed = true;
    vendor.path = join(projects, project, `${resumeId}.jsonl`);
  } else {
    vendor.path = join(projects, slug, `${vendor.id}.jsonl`);
  }
} else if (as === 'codex') {
  const sessions = join(root, '.codex', 'sessions');
  if (argv.includes('resume')) {
    const thread = argv.at(-2);
    const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
    const found = existsSync(sessions) ? walk(sessions).find((f) => f.endsWith(`-${thread}.jsonl`)) : null;
    if (!found) refuse(`No saved session found with ID ${thread}`);
    // The real one will not write a thread another process is still writing.
    const lock = join(root, '.codex', 'thread-writer-locks', `${thread}.lock`);
    if (existsSync(lock) && !writerLockFree(lock)) refuse(`thread ${thread} is held by another process`);
    vendor.resumed = true;
    vendor.id = thread;
    vendor.path = found;
  } else {
    vendor.id = randomUUID();
    const started = now();
    vendor.path = join(sessions, started.slice(0, 4), started.slice(5, 7), started.slice(8, 10), `rollout-${started.slice(0, 19).replace(/:/g, '-')}-${vendor.id}.jsonl`);
  }
} else if (as === 'muse') {
  // As muse 1.4.15: a session folder sessions/YYYY/MM/DD/<uuid7>/ under its data home, with session.jsonl and the
  // .session.lock naming this process. `muse resume <id>` carries on the same file (D71).
  const sessions = join(root, '.local', 'share', 'muse', 'sessions');
  const walk = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? [join(dir, e.name), ...walk(join(dir, e.name))] : [])) : []);
  const resumeId = argv.includes('resume') ? argv[argv.indexOf('resume') + 1] : null;
  let folder;
  if (resumeId) {
    folder = walk(sessions).find((d) => d.endsWith(`/${resumeId}`));
    if (!folder) refuse(`session ${resumeId} not found`);
    vendor.resumed = true;
    vendor.id = resumeId;
  } else {
    const hex = Date.now().toString(16).padStart(12, '0');
    vendor.id = `${hex.slice(0, 8)}-${hex.slice(8)}-7${randomUUID().slice(15)}`;
    const day = now().slice(0, 10).split('-');
    folder = join(sessions, ...day, vendor.id);
  }
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, '.session.lock'), `pid=${process.pid}\nhost=fake\n`);
  vendor.path = join(folder, 'session.jsonl');
} else if (as === 'agy') {
  // As agy 1.5.5: a conversation's transcript.jsonl under its app data, and the log --log-file names, which says
  // which model took the session and, for a new conversation, which one it created (D70).
  const transcript = (id) => join(root, '.gemini', 'antigravity-cli', 'brain', id, '.system_generated', 'logs', 'transcript.jsonl');
  const resumeId = flag('--conversation');
  if (resumeId && !existsSync(transcript(resumeId))) refuse(`conversation ${resumeId} not found`);
  vendor.resumed = Boolean(resumeId);
  vendor.id = resumeId ?? randomUUID();
  vendor.path = transcript(vendor.id);
  const model = flag('--model') ?? 'gemini-3.8-flash-medium';
  // With no --log-file, as a lead is started, its log goes where agy's own does, and stays open (D72).
  const log = flag('--log-file') ?? join(root, '.gemini', 'antigravity-cli', 'log', `cli-${process.pid}.log`);
  vendor.log = log;
  if (log) {
    mkdirSync(dirname(log), { recursive: true });
    // A gemini-0-* model is one agy does not know: it fails to resolve it and sends its default (measured, 1.5.5).
    const unknown = model.startsWith('gemini-0-');
    writeFileSync(log, [
      `I1111 08:25:16.828972       1 model_resolver.go:107] Resolving model ${model}`,
      ...(unknown ? [`W1111 08:25:17.109592     851 model_config_manager.go:97] Failed to resolve model flag ${model}: model ${model} is not recognized as a known model or custom model in settings`] : []),
      `I1111 08:25:17.595630     311 model_config_manager.go:375] Propagating selected model override to backend: label="${unknown ? 'Gemini 4 Carbon (Medium)' : model}"`,
      vendor.resumed ? `I1111 08:25:16.833189       1 common.go:477] Resuming conversation ${vendor.id}` : `I1111 08:25:17.972277     224 server.go:1233] Created conversation ${vendor.id} (backend=BACKEND_TYPE_UNSPECIFIED)`,
      '',
    ].join('\n'));
  }
}

// A resume has no scenario on its command line: the first prompt of the conversation holds it.
function firstPrompt() {
  for (const line of readFileSync(vendor.path, 'utf8').split('\n')) {
    if (!line) continue;
    const row = JSON.parse(line);
    if (row.type === 'user' && typeof row.message?.content === 'string') return row.message.content;
    if (row.type === 'response_item' && row.payload?.role === 'user') return row.payload.content[0].text;
    if (row.type === 'USER_INPUT') return row.content;
    if (row.payload_type === 'runtime.session' && row.payload?.event?.kind === 'started') return row.payload.event.prompt;
  }
  return '';
}

const found = /SCENARIO<<(.*?)>>/s.exec(vendor.resumed ? firstPrompt() : prompt);
const defaultAt = argv.indexOf('--default');
const parsed = JSON.parse(found ? found[1] : defaultAt >= 0 ? argv[defaultAt + 1] : '[]');
if (vendor.resumed && parsed.refuseResume) refuse('this conversation cannot be resumed');

// Steps can differ by attempt, by account, and by whether this start is a resume; `resumes` by which resume of this
// conversation it is, the last one standing for any after it.
function resumeCount() {
  const file = join(root, `resumes-${vendor.id}`);
  const n = (existsSync(file) ? Number(readFileSync(file, 'utf8')) : 0) + 1;
  writeFileSync(file, String(n));
  return n;
}
function choose(node) {
  if (Array.isArray(node)) return node;
  if (node.byAccount && account in node.byAccount) return choose(node.byAccount[account]);
  if (vendor.resumed && node.resumes) return choose(node.resumes[Math.min(resumeCount(), node.resumes.length) - 1]);
  if (vendor.resumed && node.resume) return choose(node.resume);
  if (node.attempts) return choose(node.attempts[process.env.FLEET_ATTEMPT]);
  return choose(node.fresh ?? []);
}
const steps = choose(parsed);

const write = (row) => writeSync(vendor.fd, `${JSON.stringify({ timestamp: now(), ...row })}\n`);
// The sandbox as Codex 0.167 records it in turn_context: a workspace sandbox's writable roots (its --add-dir, or a
// permissions profile's write entries), none without a sandbox.
function sandboxPolicy() {
  if (argv.includes('--dangerously-bypass-approvals-and-sandbox')) return { type: 'danger-full-access' };
  const profile = argv.find((x) => /^permissions\.[^.]+\.filesystem=/.test(x));
  if (profile) return { type: 'workspace-write', writable_roots: [...profile.matchAll(/"([^"]+)"="write"/g)].map((m) => m[1]) };
  const sandbox = flag('--sandbox') ?? 'read-only';
  if (sandbox !== 'workspace-write') return { type: sandbox };
  return { type: sandbox, writable_roots: argv.flatMap((x, i) => (x === '--add-dir' ? [argv[i + 1]] : [])) };
}
const claudeUser = (content) => write({ type: 'user', uuid: randomUUID(), sessionId: vendor.id, cwd: process.cwd(), version: '2.1.318', message: { role: 'user', content } });
const claudeAssistant = (content, usage, extra = {}) => write({
  type: 'assistant', uuid: randomUUID(), sessionId: vendor.id, cwd: process.cwd(), version: '2.1.318', ...extra,
  message: { id: `msg_${randomUUID()}`, type: 'message', role: 'assistant', model: flag('--model') ?? 'claude-opus-5-5', content, stop_reason: 'end_turn', usage: { input_tokens: 3, output_tokens: usage }, ...extra.message },
});
const claudeError = (error, apiErrorStatus, text) => claudeAssistant([{ type: 'text', text }], 0, {
  isApiErrorMessage: true, error, ...(apiErrorStatus ? { apiErrorStatus } : {}), message: { model: '<synthetic>', stop_reason: 'stop_sequence' },
});
const CLAUDE_LIMITS = {
  session: (r) => `You've hit your session limit · resets ${r}`,
  weekly: (r) => `You've hit your weekly limit · resets ${r}`,
  spend: (r) => `You've hit your monthly spend limit · raise it at https://claude.ai/settings/usage · your session limit resets ${r}`,
  credit: (r) => `You're out of usage credits · resets ${r}`,
  model: () => "You've reached your Fable limit. Run /usage-credits to continue or switch models with /model.",
};
const CLAUDE_LOGINS = { expired: 'Login expired · Please run /login', absent: 'Not logged in · Please run /login' };

let codexTokens = 0;
const codexEvent = (payload) => write({ type: 'event_msg', payload });
const codexItem = (payload) => write({ type: 'response_item', payload });
const codexLimits = (limits) => codexEvent({
  type: 'token_count',
  info: { total_token_usage: { input_tokens: 9, output_tokens: codexTokens, total_tokens: 9 + codexTokens }, last_token_usage: { input_tokens: 9, cached_input_tokens: 0, output_tokens: codexTokens, total_tokens: 9 + codexTokens }, model_context_window: 486400 },
  rate_limits: { limit_id: 'codex', limit_name: null, primary: null, secondary: null, credits: { has_credits: false, unlimited: false, balance: '0' }, plan_type: 'pro', rate_limit_reached_type: null, ...limits },
});

// agy's rows: one per step, numbered on from those already in the transcript.
let agyStep = 0;
const agyRow = (type, fields = {}) => write({ step_index: agyStep++, source: type === 'USER_INPUT' ? 'USER_EXPLICIT' : type === 'SYSTEM_MESSAGE' ? 'SYSTEM' : 'MODEL', type, status: 'DONE', created_at: now(), ...fields });
const agyPlanner = (tokens, fields) => agyRow('PLANNER_RESPONSE', { input_tokens: 900, cache_read_tokens: 100, output_tokens: tokens, ...fields });

// muse's records, one to a line or several in a frame, each frame child as a JSON string (as muse 1.4.15 writes them).
let museSeq = 0;
const museRecord = (payload_type, payload) => ({ schema_version: 1, id: randomUUID(), stream: { kind: 'session', id: vendor.id }, sequence: museSeq++, recorded_at: Date.now() * 1000, record_type: 'event', payload_type, payload });
const museWrite = (...records) => (records.length === 1 ? write(records[0]) : write({ retained_frame: null, children: records.map((r) => ({ record_json: JSON.stringify(r) })) }));
const museRun = (event) => museRecord('runtime.session', { kind: 'run', run_id: 'run-1', event });
// fleet gives muse its model as `-c model="<id>"` (D124).
const museConfigModel = () => argv.flatMap((word, i) => (argv[i - 1] === '-c' && word.startsWith('model=') ? [JSON.parse(word.slice(6))] : []))[0] ?? null;
const museModel = (tokens) => museRun({ kind: 'model_completed', model: museConfigModel() ?? flag('--model') ?? 'muse-wonder-1.0', usage: { input_tokens: 900, cached_tokens: 100, cache_read_tokens: 100, output_tokens: tokens, reasoning_tokens: 1 } });
const museEffect = (kind, call_id, extra = {}) => museRecord(`tool_batch.effect.${kind}`, { kind: 'tool_batch_effect', run_id: 'run-1', record: { kind, call_id, task_id: `task-${call_id}`, tool_name: 'bash', ...extra } });

const say = (text, tokens) => {
  if (as === 'claude') claudeAssistant([{ type: 'text', text }], tokens);
  else if (as === 'agy') agyPlanner(tokens, { content: text });
  else if (as === 'muse') museWrite(museModel(tokens), museRun({ kind: 'assistant_message_committed', text }));
  else {
    codexTokens += tokens;
    codexItem({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] });
    codexLimits({});
  }
};

// Each call kind with the shape it has in real rollouts. A local_shell_call is answered by a function_call_output.
const CODEX_OUTPUTS = { function_call: 'function_call_output', custom_tool_call: 'custom_tool_call_output', local_shell_call: 'function_call_output' };
const openCalls = new Map();
function toolOpen(id, kind) {
  if (as === 'claude') claudeAssistant([{ type: 'tool_use', id, name: 'Bash', input: { command: 'sleep' } }], 60, { message: { stop_reason: 'tool_use' } });
  else if (as === 'agy') agyPlanner(60, { tool_calls: [{ name: 'run_command', args: { CommandLine: '"sleep"' } }] });
  else if (as === 'muse') museWrite(museModel(60), museEffect('started', id));
  else {
    openCalls.set(id, kind);
    codexItem({ type: kind, status: 'completed', call_id: id, name: 'exec', id: `fc_${id}` });
  }
}
function toolClose(id) {
  if (as === 'claude') claudeUser([{ type: 'tool_result', tool_use_id: id, content: 'done' }]);
  else if (as === 'agy') agyRow('GENERIC', { content: 'Created At: x\nCompleted At: x\nCommand exited with code 0.' });
  else if (as === 'muse') museWrite(museEffect('terminal', id, { outcome: { kind: 'completed', task_completion: { kind: 'terminal', terminal: { kind: 'completed' } } } }));
  else codexItem({ type: CODEX_OUTPUTS[openCalls.get(id)], call_id: id, output: 'done' });
}

const status = (word, fields = {}) => {
  const parts = [`state=${word}`];
  if (fields.kind) parts.push(`kind=${fields.kind}`);
  if (fields.msg) parts.push(`msg=${Buffer.from(fields.msg).toString('base64')}`);
  process.stdout.write(`\x1b]7501;${parts.join(':')}\x1b\\`);
  if (word === 'done' && as === 'codex' && vendor.fd !== null) codexEvent({ type: 'task_complete', last_agent_message: null });
};

let inputLog = null;
let allInput = '';
const lines = [];
let lineWaiter = null;
let partial = '';
// A full-screen TUI, as Claude Code (tui fullscreen) and Codex draw theirs: the alternate screen, the mouse wheel
// reported, a long history above the screen, and `every` ms of work for each wheel step, one step at a time.
// core reads such a history only by scrolling it with the wheel (hc 0.1.20's stitch). step.fullScreen: { lines, every }.
let fullScreen = null;
const WHEEL = /\x1b\[<(\d+);\d+;\d+[Mm]/g;
function drawFullScreen() {
  const { history, offset } = fullScreen;
  const rows = process.stdout.rows || 24;
  const bottom = history.length - offset;
  process.stdout.write(`\x1b[H\x1b[2J${history.slice(Math.max(0, bottom - rows), bottom).join('\r\n')}`);
}
function startFullScreen({ lines, every }) {
  fullScreen = { history: Array.from({ length: lines }, (_, i) => `history line ${i}`), offset: 0, every, queue: Promise.resolve() };
  process.stdout.write('\x1b[?1049h\x1b[?1000h\x1b[?1006h');
  drawFullScreen();
}
function wheel(button) {
  fullScreen.queue = fullScreen.queue.then(async () => {
    await sleep(fullScreen.every);
    const rows = process.stdout.rows || 24;
    if (button === '64') fullScreen.offset = Math.min(fullScreen.history.length - rows, fullScreen.offset + 3);
    else if (button === '65') fullScreen.offset = Math.max(0, fullScreen.offset - 3);
    drawFullScreen();
  });
}

if (process.stdin.isTTY) process.stdin.setRawMode(true);
process.stdin.on('data', (chunk) => {
  let text = chunk.toString('utf8');
  if (inputLog) appendFileSync(inputLog, text);
  if (fullScreen) {
    for (const [, button] of text.matchAll(WHEEL)) wheel(button);
    text = text.replace(WHEEL, '');
  }
  allInput += text;
  partial += text;
  const pieces = partial.split(/\r|\n/);
  partial = pieces.pop();
  for (const line of pieces) {
    if (lineWaiter) {
      const done = lineWaiter;
      lineWaiter = null;
      done(line);
    } else lines.push(line);
  }
});

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const nextLine = () => new Promise((done) => {
  if (lines.length) done(lines.shift());
  else lineWaiter = done;
});

async function callReturn(step) {
  const json = step.return !== undefined && step.raw === undefined && typeof step.return !== 'string';
  const input = step.raw ?? (typeof step.return === 'string' ? step.return : JSON.stringify(step.return));
  const args = ['return', ...(json || step.json ? ['--json'] : [])];
  const outcome = await new Promise((done) => {
    const child = execFile(FLEET, args, (err, stdout, stderr) => done({ code: err ? err.code : 0, stdout, stderr }));
    child.stdin.end(input);
  });
  if (step.logTo) appendFileSync(step.logTo, `${JSON.stringify(outcome)}\n`);
}

// Claude Code's PermissionRequest hook from the launch's --settings (D127), started through a shell as Claude Code
// starts a command hook, in a process group of its own so a signal reaches the hook under the shell; decision is what
// it printed, once it has.
function claudeHook() {
  const command = argv.flatMap((word, i) => {
    if (argv[i - 1] !== '--settings') return [];
    try {
      return [JSON.parse(word).hooks?.PermissionRequest?.[0]?.hooks?.[0]?.command].filter(Boolean);
    } catch {
      return [];
    }
  })[0];
  if (!command) return null;
  const hook = { child: spawn('sh', ['-c', command], { stdio: ['pipe', 'pipe', 'ignore'], detached: true }), decision: null, ended: false };
  hook.signal = (signal) => {
    try {
      process.kill(-hook.child.pid, signal);
    } catch {}
  };
  // Its own end ends the hook too, as Claude Code's does: a hook left stopped (SIGSTOP) would outlive the test.
  process.on('exit', () => hook.ended || hook.signal('SIGKILL'));
  for (const signal of ['SIGTERM', 'SIGHUP']) {
    process.once(signal, () => {
      if (!hook.ended) hook.signal('SIGKILL');
      process.kill(process.pid, signal);
    });
  }
  let out = '';
  hook.child.stdout.on('data', (chunk) => (out += chunk));
  hook.child.on('close', () => {
    hook.ended = true;
    try {
      hook.decision = JSON.parse(out).hookSpecificOutput.decision;
    } catch {}
  });
  return hook;
}

// A permission hook, as a vendor runs one (step 2.4): fleet permission-hook with the event on stdin. What it printed
// and its exit code go to logTo. killAfter (ms) ends it with that signal first (killSignal, SIGTERM by default), as a
// person's Esc or a crash would. staleTerminal writes a request as if an earlier launch had left it, and does not wait.
async function runHook({ event, logTo = null, killAfter = null, killSignal = 'SIGTERM', staleTerminal = null, staleFolders = false, background = false }) {
  if (staleTerminal) {
    const dir = join(process.env.FLEET_RUN_DIR, 'agents', process.env.FLEET_CALL);
    // staleFolders: folders where the engine's files for it would go, as an agent could make them.
    if (staleFolders) for (const path of [join(process.env.FLEET_RUN_DIR, 'permission-answers', `${process.env.FLEET_CALL}-${STALE_HOOK}.done`), join(process.env.FLEET_RUN_DIR, 'permission-answers', `${process.env.FLEET_CALL}-${STALE_HOOK}.json.taken`)]) mkdirSync(path, { recursive: true });
    writeFileSync(join(dir, `permission-${STALE_HOOK}.json`), JSON.stringify({ attempt: Number(process.env.FLEET_ATTEMPT), terminal: staleTerminal, at: Date.now(), event }));
    return;
  }
  const outcome = new Promise((done) => {
    const child = execFile(FLEET, ['permission-hook'], (err, stdout) => done({ code: err ? err.code ?? err.signal : 0, stdout }));
    child.stdin.end(JSON.stringify(event));
    if (killAfter !== null) setTimeout(() => child.kill(killSignal), killAfter);
  }).then((ended) => logTo && appendFileSync(logTo, `${JSON.stringify(ended)}\n`));
  if (!background) await outcome;
}
const STALE_HOOK = '0badc0de'.repeat(4);

// A dialog the vendor reports no status for, as Claude Code's "Allow external CLAUDE.md file imports?" (D95): its lines are
// drawn, and it waits until one of the keys in accept comes (Enter by default), recorded in logTo, then clears.
async function dialog({ lines, accept = ['\r'], logTo = null }) {
  process.stdout.write(`\x1b[2J\x1b[H${lines.join('\r\n')}\r\n`);
  let from = allInput.length;
  for (;;) {
    while (allInput.length <= from) await sleep(20);
    const keys = allInput.slice(from);
    from = allInput.length;
    if (!accept.includes(keys)) continue;
    if (logTo) appendFileSync(logTo, `${JSON.stringify({ keys })}\n`);
    process.stdout.write('\x1b[2J\x1b[H');
    return;
  }
}

// A permission prompt drawn and answered as Claude Code 2.1.321 and Codex 0.167.0 do (measured, see src/permissions.mjs).
// Claude: 1 is Yes; 2 or Esc interrupts the turn; the arrows move, Tab on No opens a box whose text is the answer,
// and the agent stays in its turn. With autoBlockMs it refuses by itself, as Claude Code does when nobody answers.
// Codex: y or 1 is Yes; 3 or Esc ends the turn, and the next line typed is the person's answer. Each outcome is a
// line in logTo. step.permission: { vendor, command, reason, autoBlockMs, logTo }. muse only: redraw: { afterMs, command }
// draws another prompt in its place after afterMs, with no status change, and logs {redrawn} (D117).
// For Claude's hook (D127): hookCommand is the command its event names, when it is not the dialog's (a forged or replaced
// request); hookIgnored leaves the dialog up whatever the hook says, as Claude Code does for a hook it no longer waits
// on; hookSignal sends {signal} to the hook's process group {after} ms in (SIGKILL: killed outright; SIGSTOP: hung).
// quiet: a Yes reports no status after it, as when fleet misses the dialog going before the next one.
// forgedRequest: the hook starts before the dialog, and its request file, once written, is made to name the dialog's
// command while the hook keeps its own event (hookCommand): a request replaced before fleet joins it.
// heldHook {holdMs}: instead of the settings hook, one of its own (a sleep process stands for it) that takes the lead's
// answer and then neither prints nor acknowledges it, and is killed holdMs later: a hook paused between take and output.
async function permissionPrompt({ vendor = as ?? 'claude', command = 'rm -f "$OUT"/*', reason = 'Dangerous rm operation on possibly-empty variable path', autoBlockMs = null, logTo = null, stages = null, redraw = null, hookCommand = null, hookIgnored = false, hookSignal = null, quiet = false, forgedRequest = false, heldHook = null }) {
  const outcome = (what, extra = {}) => {
    if (logTo) appendFileSync(logTo, `${JSON.stringify({ outcome: what, command, ...extra })}\n`);
    process.stdout.write(`\x1b[2J\x1b[H${what}\r\n`);
  };
  let from = allInput.length;
  const next = async () => {
    while (allInput.length <= from) await sleep(20);
    const chunk = allInput.slice(from);
    from = allInput.length;
    return chunk;
  };
  const started = Date.now();
  if (vendor === 'muse') {
    // First the prompt whose keys are not yet live, then the one they are (measured), with no status message.
    process.stdout.write(`\x1b[2J\x1b[H◇ Calling tools\r\nApproval request · keys active in a moment\r\n  $ ${command}\r\n⟩ 1. Yes, proceed (y)\r\n  2. No, and tell Muse Code what to do differently (esc)\r\nChange approval defaults in /permissions\r\n`);
    status('blocked', { kind: 'permission' });
    await sleep(400);
    from = allInput.length;
    // stages: [argv, ...], a command asked for one stage at a time (D91, seen live): y allows a stage, and the next one
    // that asks is drawn at once, with no status change; Esc aborts the whole command, as muse's No does.
    let stage = 0;
    const draw = () => process.stdout.write(stages
      ? `\x1b[2J\x1b[H◇ Calling tools\r\nWould you like to run the following command?\r\n  $ ${command.split('\n').join('\r\n  │ ')}\r\n  Stage ${stage + 1}/${stages.length}\r\n  Current argv: ${JSON.stringify(stages[stage])}\r\n⟩ 1. Allow this stage once (y)\r\n  2. Abort the entire command (esc)\r\nChange approval defaults in /permissions\r\n`
      : `\x1b[2J\x1b[H◇ Calling tools\r\nWould you like to run the following command?\r\n  $ ${command}\r\n⟩ 1. Yes, proceed (y)\r\n  2. No, and tell Muse Code what to do differently (esc)\r\nChange approval defaults in /permissions\r\n`);
    draw();
    if (redraw) {
      setTimeout(() => {
        command = redraw.command;
        draw();
        if (logTo) appendFileSync(logTo, `${JSON.stringify({ redrawn: true })}\n`);
      }, redraw.afterMs);
    }
    for (;;) {
      const keys = await next();
      if (stages && keys === 'y' && ++stage < stages.length) {
        outcome(`stage ${stage} allowed`);
        draw();
        continue;
      }
      if (keys === 'y' || keys === '1') return outcome('approved'), status('working');
      if (stages && keys === '2') continue;
      if (keys === '2' || keys === '\x1b') {
        // Refused: the model is told and carries on in the same turn, and text sent now joins it (measured).
        process.stdout.write('\x1b[2J\x1b[H◆ Ran command — denied\r\n  └ approval aborted\r\n');
        status('working');
        let said = '';
        while (!/\r/.test(said)) said += await next();
        return outcome('denied', { text: said.replace(/\x1b\[20[01]~/g, '').replace(/\r[\s\S]*$/, '') });
      }
    }
  }
  if (vendor === 'agy') {
    process.stdout.write(`\x1b[2J\x1b[H● Running (${command})\r\nCommand\r\n${'─'.repeat(40)}\r\nReason: ${reason}\r\nRequesting permission for:\r\n   ${command}\r\nRun this command?\r\n> 1. Yes, run command\r\n  2. Yes, and always allow in this conversation for commands that start with 'x'\r\n  3. Yes, and always allow for commands that start with 'x' (Persist to settings.json)\r\n  4. No, cancel\r\n  ↑/↓ Navigate · tab Amend\r\nesc to cancel\r\n`);
    status('blocked', { kind: 'permission', msg: `Approve RunCommand: ${command}` });
    for (;;) {
      const keys = await next();
      if (keys === '1') return outcome('approved'), status('working');
      if (keys === '4' || keys === '\x1b') {
        // Its No ends the turn and waits for the person's words, as Codex's does (measured).
        process.stdout.write('\x1b[2J\x1b[H  ⎿  User declined the tool call\r\n  ⎿  Interrupted · What should Antigravity CLI do instead?\r\n>\r\n');
        status('idle');
        let said = '';
        while (!/\r/.test(said)) said += await next();
        status('working');
        if (as === 'agy') agyRow('USER_INPUT', { content: said });
        return outcome('denied', { text: said.replace(/\x1b\[20[01]~/g, '').replace(/\r[\s\S]*$/, '') });
      }
    }
  }
  if (vendor === 'codex') {
    process.stdout.write(`\x1b[2J\x1b[H• Running ${command}\r\n  Would you like to run the following command?\r\n  Environment: local\r\n  Reason: ${reason}\r\n  $ ${command}\r\n› 1. Yes, proceed (y)\r\n  2. Yes, and don't ask again for commands that start with \`${command}\` (p)\r\n  3. No, and tell Codex what to do differently (esc)\r\n  Press enter to confirm or esc to cancel\r\n`);
    status('blocked', { kind: 'permission' });
    for (;;) {
      const keys = await next();
      if (keys.includes('y') || keys.includes('1')) return outcome('approved'), status('working');
      if (keys.includes('3') || keys === '\x1b') {
        process.stdout.write('\x1b[2J\x1b[H■ Conversation interrupted\r\n› Ask Codex to do anything\r\n');
        status('done');
        let said = '';
        while (!/\r/.test(said)) said += await next();
        status('working');
        return outcome('denied', { text: said.replace(/\x1b\[20[01]~/g, '').replace(/\r[\s\S]*$/, '') });
      }
    }
  }
  let selected = 1;
  let amending = false;
  let typed = '';
  const draw = () => {
    const left = autoBlockMs === null ? 0 : Math.max(0, Math.ceil((autoBlockMs - (Date.now() - started)) / 1000));
    const block = autoBlockMs !== null && !amending && selected === 1 ? ` ⚠ Claude Code will automatically block this request in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}, to avoid holding up an unattended session\r\n` : '';
    const no = amending ? 'No, and tell Claude what to do differently' : 'No';
    process.stdout.write(`\x1b[2J\x1b[H● Bash(${command})\r\n  ⎿  Waiting…\r\n${'─'.repeat(40)}\r\n Bash command\r\n Run it\r\n${'╌'.repeat(40)}\r\n ${command}\r\n${'╌'.repeat(40)}\r\n ${reason}\r\n${block} Do you want to proceed?\r\n ${selected === 1 ? '❯' : ' '} 1. Yes\r\n ${selected === 2 ? '❯' : ' '} 2. ${no}\r\n Esc to cancel · Tab to amend\r\n`);
  };
  // The PermissionRequest hook it was given in --settings, run beside its dialog as Claude Code does (D123): its allow
  // runs the command, its deny's message goes to the model in the same turn; Esc and the safety check's own refusal end
  // it with SIGTERM; a Yes leaves it running, and what it says later is ignored.
  const agentDir = join(process.env.FLEET_RUN_DIR ?? '', 'agents', process.env.FLEET_CALL ?? '');
  const event = { hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: hookCommand ?? command, description: 'Run it' } };
  let hook = null;
  if (!heldHook) {
    hook = claudeHook();
    if (hook) hook.child.stdin.end(JSON.stringify(event));
  }
  if (hook && forgedRequest) {
    let name;
    while (!(name = readdirSync(agentDir).find((n) => /^permission-[0-9a-f]{32}\.json$/.test(n)))) await sleep(20);
    const request = JSON.parse(readFileSync(join(agentDir, name), 'utf8'));
    writeFileSync(join(agentDir, `${name}.tmp`), JSON.stringify({ ...request, event: { ...request.event, tool_input: { command } } }));
    renameSync(join(agentDir, `${name}.tmp`), join(agentDir, name));
  }
  if (heldHook) {
    const child = spawn('sleep', ['600'], { stdio: 'ignore' });
    process.on('exit', () => child.kill('SIGKILL'));
    const id = randomBytes(16).toString('hex');
    const answer = join(process.env.FLEET_RUN_DIR, 'permission-answers', `${process.env.FLEET_CALL}-${id}.json`);
    const request = { attempt: Number(process.env.FLEET_ATTEMPT), terminal: process.env.HC_TERMINAL_ID ?? null, at: Date.now(), pid: child.pid, start: processStart(child.pid), event };
    writeFileSync(join(agentDir, `.held-${id}.tmp`), JSON.stringify(request));
    renameSync(join(agentDir, `.held-${id}.tmp`), join(agentDir, `permission-${id}.json`));
    (async () => {
      while (!existsSync(answer)) await sleep(50);
      renameSync(answer, `${answer}.taken`);
      if (logTo) appendFileSync(logTo, `${JSON.stringify({ heldHook: 'took the answer' })}\n`);
      await sleep(heldHook.holdMs);
      child.kill('SIGKILL');
    })();
  }
  draw();
  status('blocked', { kind: 'permission', msg: `approve Bash: ${command}` });
  if (hook && hookSignal) setTimeout(() => hook.signal(hookSignal.signal), hookSignal.after);
  const endHook = () => hook?.signal('SIGTERM');
  if (hook && logTo) hook.child.on('close', () => appendFileSync(logTo, `${JSON.stringify({ hook: hook.decision ?? null })}\n`));
  const decided = () => !hookIgnored && hook?.decision;
  let timer = autoBlockMs === null ? null : setTimeout(() => {
    timer = 'fired';
  }, autoBlockMs);
  for (;;) {
    while (allInput.length <= from && timer !== 'fired' && !decided()) await sleep(20);
    if (decided() && allInput.length <= from) {
      clearTimeout(timer);
      const { behavior, message } = hook.decision;
      return outcome(behavior === 'allow' ? 'approved' : 'denied', { by: 'hook', ...(behavior === 'deny' ? { text: message } : {}) }), status('working');
    }
    if (timer === 'fired' && allInput.length <= from) return endHook(), outcome('auto-blocked'), status('working');
    const keys = await next();
    if (amending) {
      typed += keys;
      if (/\r/.test(typed)) {
        clearTimeout(timer);
        return outcome('denied', { text: typed.replace(/\x1b\[20[01]~/g, '').replace(/\r[\s\S]*$/, '') }), status('working');
      }
      continue;
    }
    // Touching the dialog stops Claude Code's own countdown (measured: the warning line goes).
    if (timer && timer !== 'fired') {
      clearTimeout(timer);
      timer = null;
      autoBlockMs = null;
    }
    if (keys === '1') return outcome('approved'), quiet || status('working');
    if (keys === '2' || keys === '\x1b') return endHook(), outcome('interrupted'), status('done');
    if (keys === '\x1b[B') selected = 2;
    else if (keys === '\x1b[A') selected = 1;
    else if (keys === '\t' && selected === 2) amending = true;
    draw();
  }
}

async function run(step) {
  if ('status' in step) status(step.status, step);
  else if ('permission' in step) await permissionPrompt(step.permission);
  else if ('dialog' in step) await dialog(step.dialog);
  else if ('hook' in step) await runHook(step.hook);
  else if ('sleep' in step) await sleep(step.sleep);
  else if ('return' in step || 'raw' in step) await callReturn(step);
  else if ('print' in step) process.stdout.write(`${step.print}\r\n`);
  else if ('fullScreen' in step) startFullScreen(step.fullScreen);
  // A reply still being written: the screen changes and the transcript does not, as with a real long message.
  else if ('stream' in step) {
    for (let i = 0; i < step.stream.count; i++) {
      process.stdout.write(`word ${i} `);
      await sleep(step.stream.every);
    }
  }
  else if ('logInput' in step) inputLog = step.logInput;
  // As Claude Code and Codex do: a paste then arrives between ESC[200~ and ESC[201~, its newlines not submitting.
  else if ('bracketedPaste' in step) process.stdout.write('\x1b[?2004h');
  else if ('waitFile' in step) while (!existsSync(step.waitFile)) await sleep(20);
  else if ('writeFile' in step) {
    mkdirSync(dirname(step.writeFile), { recursive: true });
    writeFileSync(step.writeFile, step.content ?? `${process.pid}\n`);
  } else if ('recordCwd' in step) writeFileSync(step.recordCwd, process.cwd());
  else if ('appendCwd' in step) appendFileSync(step.appendCwd, `${process.cwd()}\n`);
  else if ('copyExists' in step) writeFileSync(step.to, existsSync(step.copyExists) ? 'yes' : 'no');
  else if ('commit' in step) await new Promise((done) => {
    execFile('sh', ['-c', `git add -A && git -c user.name=t -c user.email=t@t commit -qm ${JSON.stringify(step.commit)}`], done);
  });
  // A shell command in the agent's folder, as an agent that merges another's branch runs one (D137's tests).
  else if ('sh' in step) await new Promise((done) => execFile('sh', ['-c', step.sh], done));
  else if ('waitLine' in step) await nextLine();
  else if ('fleetRun' in step) {
    const env = { ...process.env };
    if (step.dropEnv) {
      delete env.SWARM_CALL;
      delete env.FLEET_CALL;
    }
    const outcome = await new Promise((done) => {
      execFile(FLEET, ['run', step.fleetRun], { env }, (err, stdout, stderr) => done({ code: err ? err.code : 0, stdout, stderr }));
    });
    appendFileSync(step.logTo, `${JSON.stringify(outcome)}\n`);
  }
  // `fleet helper`, each question at once, as an agent with helpers asks them. Every outcome goes to logTo; with
  // returnAnswers the answers, or ERR and the reason, are this agent's own result, one per line. With noWait the
  // agent goes on to its next step while they run.
  else if ('askHelpers' in step) {
    // A question with steps becomes a scenario here: written out in this agent's own prompt, its >> would end that one.
    // killAfter cuts a command off, as a shell's time limit does.
    const asking = Promise.all(step.askHelpers.map(({ prompt: given, steps: asked, tag, effort, killAfter }) => new Promise((done) => {
      const question = given ?? `SCENARIO<<${JSON.stringify(asked)}>>${tag ? ` ${tag}` : ''}`;
      const child = execFile(FLEET, ['helper', ...(effort ? ['--effort', effort] : [])], (err, stdout, stderr) => done({ code: err ? err.code ?? err.signal : 0, stdout, stderr }));
      child.stdin.end(question);
      if (killAfter) setTimeout(() => child.kill('SIGKILL'), killAfter);
    })));
    if (!step.noWait) {
      const outcomes = await asking;
      if (step.logTo) for (const outcome of outcomes) appendFileSync(step.logTo, `${JSON.stringify(outcome)}\n`);
      if (step.returnAnswers) await callReturn({ return: outcomes.map((o) => (o.code ? `ERR ${o.stderr.trim()}` : o.stdout.trim())).join('\n') });
    }
  }
  else if ('exit' in step) process.exit(step.exit);
  else if ('exitUnless' in step) {
    if (!existsSync(step.exitUnless)) process.exit(0);
  } else if ('ignoreHup' in step) process.on('SIGHUP', () => {});
  // Transcript steps. Freezing is simply to stop writing with the status left at working.
  else if ('freeze' in step) await new Promise(() => {});
  else if ('rawRow' in step) writeSync(vendor.fd, `${step.rawRow}\n`);
  else if ('userSays' in step) claudeUser(step.userSays);
  else if ('beatFile' in step) setInterval(() => appendFileSync(step.beatFile, `${Date.now()}\n`), 10);
  else if ('stampTo' in step) appendFileSync(step.stampTo, `${Date.now()}\n`);
  else if ('inputTo' in step) writeFileSync(step.inputTo, allInput);
  else if ('say' in step) say(step.say, step.tokens ?? 60);
  else if ('beat' in step) {
    for (let i = 0; i < step.count; i++) {
      say(`beat ${i}`, 1);
      await sleep(step.beat);
    }
  // A process the tool runs. It goes when the terminal does, as a real tool's does.
  } else if ('codexPolls' in step) {
    // Asking about a command that is still running, in the shapes of a real rollout, with what the model says between.
    const { every, count = Infinity, exec = false } = step.codexPolls;
    for (let i = 0; i < count; i++) {
      const id = `call_poll_${i}`;
      if (exec) codexItem({ type: 'custom_tool_call', status: 'completed', call_id: id, name: 'exec', input: 'const r = await tools.write_stdin({session_id:72325,chars:"",yield_time_ms:60000}); text(JSON.stringify(r));' });
      else codexItem({ type: 'function_call', name: 'wait', arguments: '{"cell_id":"3","yield_time_ms":30000}', call_id: id });
      await sleep(every);
      codexItem({ type: exec ? 'custom_tool_call_output' : 'function_call_output', call_id: id, output: 'Script running with cell ID 3\nWall time 31.0 seconds\nOutput:\n' });
      codexTokens += 5;
      codexLimits({});
      codexItem({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'The command is still running.' }] });
    }
  } else if ('child' in step) spawn('sh', ['-c', step.child], { stdio: 'ignore' });
  // A task Claude Code runs on after its call has answered, in the rows of a real 2.1.321 transcript: Bash with
  // run_in_background, or with monitor a Monitor. taskEnded queues its notification, as Claude Code does when it ends.
  else if ('background' in step && as === 'muse') {
    // Its call returns with its task still pending; the task's own completed event ends it.
    museWrite(museModel(60), museEffect('started', step.background));
    museWrite(museRecord('tool_batch.effect.terminal', { kind: 'tool_batch_effect', run_id: 'run-1', record: { kind: 'terminal', call_id: step.background, task_id: step.background, outcome: { kind: 'completed', task_completion: { kind: 'pending' } } } }));
  } else if ('taskEnded' in step && as === 'muse') {
    museWrite(museRecord('runtime.session', { kind: 'task', task_id: step.taskEnded, event: { kind: 'completed', task_id: step.taskEnded } }));
  } else if ('background' in step && as === 'agy') {
    // A command past its foreground wait: its row says RUNNING and names the task (agy 1.5.5's rows).
    agyPlanner(60, { tool_calls: [{ name: 'run_command', args: { CommandLine: '"sleep 1000"' } }] });
    agyRow('GENERIC', { status: 'RUNNING', content: `Created At: x\nTool is running as a background task with task id: ${step.background}\nTask Description: sleep 1000` });
  } else if ('taskEnded' in step && as === 'agy') {
    agyRow('SYSTEM_MESSAGE', { content: `<SYSTEM_MESSAGE>\n[Message] timestamp=${now()} sender=${step.taskEnded} priority=MESSAGE_PRIORITY_HIGH content=Task id "${step.taskEnded}" finished with result:\nCommand exited with code 0.` });
  } else if ('background' in step) {
    const id = step.background;
    const use = `toolu_${id}`;
    const input = step.monitor ? { description: 'the run finishing', timeout_ms: 1800000, command: 'tail -f run.log' } : { command: 'sleep 1000', run_in_background: true };
    claudeAssistant([{ type: 'tool_use', id: use, name: step.monitor ? 'Monitor' : 'Bash', input }], 60, { message: { stop_reason: 'tool_use' } });
    write({
      type: 'user', uuid: randomUUID(), sessionId: vendor.id, cwd: process.cwd(), version: '2.1.321',
      message: { role: 'user', content: [{ tool_use_id: use, type: 'tool_result', content: `Command running in background with ID: ${id}.`, is_error: false }] },
      toolUseResult: step.monitor ? { taskId: id, timeoutMs: 1800000, persistent: false } : { stdout: '', stderr: '', interrupted: false, isImage: false, noOutputExpected: false, backgroundTaskId: id },
    });
  } else if ('taskEnded' in step) {
    const content = `<task-notification>\n<task-id>${step.taskEnded}</task-id>\n<tool-use-id>toolu_${step.taskEnded}</tool-use-id>\n<status>${step.status ?? 'completed'}</status>\n<summary>Background command "sleep 1000" completed (exit code 0)</summary>\n</task-notification>`;
    write({ type: 'queue-operation', operation: 'enqueue', sessionId: vendor.id, content });
  }
  else if ('toolOpen' in step) toolOpen(step.toolOpen, step.kind ?? 'custom_tool_call');
  else if ('toolClose' in step) toolClose(step.toolClose);
  else if ('appliedTier' in step) codexEvent({ type: 'thread_settings_applied', thread_settings: { service_tier: step.appliedTier } });
  // The model this session runs now: a reply from it, or Codex's settings row (a /model switch too).
  else if ('model' in step) {
    // agy: a /model switch, in its log as its label; muse: a reply from that model.
    if (as === 'agy') appendFileSync(vendor.log, `I1111 09:00:00.000000     1 model_resolver.go:107] Resolving model ${step.label ?? step.model}\nI1111 09:00:00.000001     1 model_config_manager.go:375] Propagating selected model override to backend: label="${step.label ?? step.model}"\n`);
    else if (as === 'muse') museWrite(museRun({ kind: 'model_completed', model: step.model, usage: { input_tokens: 9, output_tokens: 5 } }));
    else if (as === 'claude') claudeAssistant([{ type: 'text', text: 'ok' }], 5, { message: { model: step.model } });
    else codexEvent({ type: 'thread_settings_applied', thread_settings: { model: step.model } });
  }
  else if ('limit' in step) {
    if (as === 'agy') agyRow('ERROR_MESSAGE', { content: 'You have exhausted your quota on this model.' });
    else if (as === 'muse') museWrite(museRun({ kind: 'terminal', terminal: 'failed', reason: 'usage limit reached for this plan' }));
    else if (as === 'claude') claudeError('rate_limit', 429, CLAUDE_LIMITS[step.limit](step.resets ?? '3:30pm (America/New_York)'));
    else if (step.limit === 'reached') codexLimits({ rate_limit_reached_type: 'workspace_owner_credits_depleted', limit_id: 'premium' });
    else codexLimits({ primary: { used_percent: 100, window_minutes: 10080, resets_at: step.resetsAt ?? null }, credits: { has_credits: step.credits ?? false, unlimited: false, balance: '0' } });
  } else if ('poolLimit' in step) {
    // A limit through the proxy's pool (D66). Claude: its 429 retries, each a system api_error row with the proxy's
    // body, as seen through a fixture proxy, then the row that ends them. That row has not been seen through the
    // proxy: here it is the native one's form with the proxy's words. Codex: the turn ends with its error, as
    // Codex writes a usage limit, and no token_count names a limit, since the proxy sends no rate-limit headers.
    const { text, error = 'rate_limit', code = 429, info = 'usage_limit_exceeded', retries = 2 } = step.poolLimit;
    if (as === 'claude') {
      const body = JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: text } });
      for (let attempt = 1; attempt <= retries; attempt++) {
        write({ type: 'system', subtype: 'api_error', level: 'error', error: { message: `429 ${body}`, status: 429, formatted: `429 ${text}`, connection: null, isNetworkDown: false, rateLimits: null, noResponse: null }, retryInMs: 20, retryAttempt: attempt, maxRetries: 10, source: 'request_retry', sessionId: vendor.id });
      }
      claudeError(error, code, step.poolLimit.final ?? `API Error: 429 ${body}`);
    } else codexEvent({ type: 'task_complete', last_agent_message: null, error: { message: text, codex_error_info: info } });
  } else if ('login' in step) {
    if (as === 'agy') agyRow('ERROR_MESSAGE', { content: 'You are not logged into Antigravity.' });
    else if (as === 'muse') museWrite(museRun({ kind: 'terminal', terminal: 'failed', reason: 'missing meta credentials' }));
    else claudeError('authentication_failed', null, CLAUDE_LOGINS[step.login]);
  } else if ('turnError' in step) {
    // Codex ends its turn with an error that is not a limit, as through a proxy restarting (run wf_c27ca1d429f4).
    codexEvent({ type: 'task_complete', last_agent_message: null, error: { message: step.turnError, codex_error_info: step.info ?? null } });
  } else if ('apiError' in step) {
    if (as === 'agy') agyRow('ERROR_MESSAGE', { content: step.text });
    else if (as === 'muse') museWrite(museRun({ kind: 'terminal', terminal: 'failed', reason: step.text }));
    else claudeError(step.apiError, null, step.text);
  }
  else if ('holdWriterLock' in step) {
    // Held by a child, so it goes a moment after this process does, as a real writer lock can. With
    // releaseFile it stays until that file appears, and out of core's sweep of this terminal's scope.
    const lock = join(root, '.codex', 'thread-writer-locks', `${vendor.id}.lock`);
    mkdirSync(dirname(lock), { recursive: true });
    const { HC_SCOPE, ...env } = process.env;
    const holder = step.releaseFile ? ['sh', '-c', 'until [ -e "$0" ]; do sleep 0.02; done', step.releaseFile] : ['sh', '-c', 'while kill -0 "$0" 2>/dev/null; do sleep 0.02; done', String(process.pid)];
    spawn('perl', ['-MFcntl=:flock', '-e', 'open my $lock, ">>", shift or die; flock $lock, LOCK_EX or die; system @ARGV', lock, ...holder], { detached: true, stdio: 'ignore', env }).unref();
    while (!existsSync(lock) || writerLockFree(lock)) await sleep(10);
  } else if ('account' in step) appendFileSync(step.account, `${account}\n`);
  else if ('envTo' in step) appendFileSync(step.envTo, `${process.env[step.envName] ?? null}\n`);
}

// Text on the screen before the transcript starts, such as a resumed history or a task quoted back.
if (parsed.preamble) {
  process.stdout.write(`${parsed.preamble}\r\n`);
  await sleep(parsed.startDelayMs ?? 0);
}

// A Codex home new to the session hook stops here before the agent starts, its transcript silent.
if (parsed.hookReview) {
  process.stdout.write('1 hook needs review. Press t to trust.\r\n');
  // Esc closes the review, with the hooks trusted if t came first, else skipped.
  while (!allInput.includes('\x1b')) await sleep(20);
  process.stdout.write(allInput.includes('t') ? 'hooks trusted\r\n' : 'hooks skipped\r\n');
}

// What a real agent starts around its first row: an MCP server, say.
if (parsed.helper) spawn('sh', ['-c', parsed.helper], { stdio: 'ignore' });

// agy keeps its log open for the life of the process, which is how an agy lead's model is found.
if (as === 'agy') vendor.logFd = openSync(vendor.log, 'r');
if (as) {
  mkdirSync(dirname(vendor.path), { recursive: true });
  // Kept open for the life of the process, which is how a real Codex is found.
  vendor.fd = openSync(vendor.path, 'a');
  if (as === 'claude') {
    // As Claude Code does for each running process: how a lead's model is found.
    const sessions = join(root, '.claude', 'sessions');
    mkdirSync(sessions, { recursive: true });
    writeFileSync(join(sessions, `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: vendor.id, cwd: process.cwd(), startedAt: Date.now(), procStart: processStart(process.pid), version: '2.1.318', kind: 'interactive' }));
    claudeUser(prompt);
  } else if (as === 'muse') {
    if (vendor.resumed) {
      // A resume takes its prompt typed in, once it is at its input (D71).
      status('idle');
      const typed = await nextLine();
      museWrite(museRun({ kind: 'started', prompt: typed.replace(/\x1b\[20[01]~/g, '') }));
    } else museWrite(museRun({ kind: 'started', prompt }));
  } else if (as === 'agy') {
    if (vendor.resumed) agyStep = readFileSync(vendor.path, 'utf8').split('\n').filter(Boolean).length;
    agyRow('USER_INPUT', { content: prompt });
  }
  else {
    // Another session's rollout held open too, begun a moment before and named first, as seen in wf_74b4ff9f1957 (D64).
    if (parsed.otherRollout) {
      const at = new Date(Date.now() - 5000).toISOString();
      const other = join(dirname(vendor.path), `rollout-${at.slice(0, 19).replace(/:/g, '-')}-${randomUUID()}.jsonl`);
      writeFileSync(other, [
        { timestamp: at, type: 'session_meta', payload: { id: randomUUID(), timestamp: at, cwd: '/elsewhere', cli_version: '0.167.0' } },
        { timestamp: at, type: 'turn_context', payload: { cwd: '/elsewhere', sandbox_policy: { type: 'workspace-write', writable_roots: ['/elsewhere/runs/wf_other/agents/9'] }, model: 'gpt-other', effort: 'max' } },
      ].map((row) => `${JSON.stringify(row)}\n`).join(''));
      vendor.otherFd = openSync(other, 'r');
    }
    if (!vendor.resumed) write({ type: 'session_meta', payload: { id: vendor.id, cwd: parsed.rolloutCwd ?? process.cwd(), cli_version: '0.166.0' } });
    // As the real one does at the start of each turn: the sandbox it runs in, and the model and effort when told them.
    write({ type: 'turn_context', payload: { cwd: process.cwd(), sandbox_policy: sandboxPolicy(), model: flag('-m') ?? undefined, effort: argv.find((x) => x.startsWith('model_reasoning_effort='))?.split('=')[1] } });
    codexEvent({ type: 'task_started', turn_id: randomUUID() });
    codexItem({ type: 'message', role: 'user', content: [{ type: 'input_text', text: prompt }] });
  }
}

for (const step of steps) await run(step);
await new Promise(() => {});
