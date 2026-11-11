// muse, Meta's Muse Code, as a runner kind (D71): its argv, readOnly by instruction, finding its session by its lock,
// its records and its permission prompt. Rows and screens are muse 1.4.15's own, cut down (the probes of 2026-11-11 in
// ~/.local/share/agent-work/swarm-new-vendors/build/museprobe).
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { EFFORTS, buildRunnerArgv, framePrompt, loadConfig, resolveProfile, runnerProvider } from '../src/agents.mjs';
import { approveKeys, codexDenyKeys, readPermissionPrompt } from '../src/permissions.mjs';
import { TranscriptWatch, findMuseSession } from '../src/progress.mjs';

const config = loadConfig('/nonexistent/config.json');
const scratch = mkdtempSync(join(process.env.SWARM_TEST_ROOT ?? tmpdir(), 'muse-'));

test('muse runner: built in as kind muse, its own efforts and login, and a muse model picks it', () => {
  assert.deepEqual(config.runners.muse, { command: ['muse'], args: [] });
  assert.equal(runnerProvider('muse', config.runners.muse), 'muse');
  assert.deepEqual(EFFORTS.muse, ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']);
  assert.equal(resolveProfile({ model: 'muse-ember-1.0' }, config).runner, 'muse');
  // Stated by Fitz, 2026-11-11: muse-wonder-1.0 at medium.
  assert.deepEqual(resolveProfile({ runner: 'muse' }, config), { runner: 'muse', model: 'muse-wonder-1.0', effort: 'medium', tier: undefined, permissions: undefined });
  assert.equal(resolveProfile({ runner: 'muse', tier: 'fast' }, config).ignoredTier, 'fast');
  assert.throws(() => resolveProfile({ runner: 'muse', effort: 'extreme' }, config), /unknown effort "extreme" for muse/);
});

test('muse argv: the folder trusted, approvals to a person with the judge off, its own agents and questions off, prompt last', () => {
  const resolved = resolveProfile({ runner: 'muse', model: 'muse-ember-1.0', effort: 'low' }, config);
  const argv = buildRunnerArgv(resolved, {}, config, { runDir: '/r', agentDir: '/r/agents/0', cwd: '/w', prompt: 'p' });
  assert.deepEqual(argv, [
    'muse', '--model', 'muse-ember-1.0', '--effort', 'low', '--approval-mode', 'on-request', '--approval-judge', 'off',
    '--trust-workspace', '--disable-request-user-input',
    '-c', 'run.reminder_roster=[]', '-c', 'run.subagent_delegation_mode="off"', '-c', 'run.workflow_trigger_mode="off"', 'p',
  ]);
  // A resume names its session after the subcommand and has no prompt: it is typed once muse is ready.
  const resumed = buildRunnerArgv(resolved, {}, config, { runDir: '/r', agentDir: '/r/agents/0', cwd: '/w', prompt: 'p', resumeId: '01a1cae2-c2e3-7372-afde-bc661db347b0' });
  assert.deepEqual(resumed.slice(0, 3), ['muse', 'resume', '01a1cae2-c2e3-7372-afde-bc661db347b0']);
  assert.equal(resumed.at(-1), 'run.workflow_trigger_mode="off"');
  const bypass = buildRunnerArgv({ ...resolved, permissions: 'bypass' }, {}, config, { runDir: '/r', prompt: 'p' });
  assert.ok(bypass.includes('--yolo') && !bypass.includes('--approval-mode'));
});

test('muse readOnly is by instruction: the brief says plainly it is read-only, and the other vendors\' line is not there', () => {
  const told = framePrompt('look', { readOnly: true, byInstruction: true });
  assert.match(told, /- This task is read-only\. Do not create, change, move or delete any file, anywhere/);
  assert.match(told, /Nothing here enforces this, so it is up to you\./);
  assert.doesNotMatch(told, /files, and network from the shell, are blocked here/);
  assert.doesNotMatch(framePrompt('look', { byInstruction: true }), /read-only/);
});

test('muse session: the one whose lock names the process and that began at the start or after', () => {
  const home = join(scratch, 'home');
  const at = Date.parse('2026-11-11T13:50:00Z');
  const uuid7 = (ms, tail) => { const hex = ms.toString(16).padStart(12, '0'); return `${hex.slice(0, 8)}-${hex.slice(8)}-7${tail}`; };
  const day = join(home, 'sessions', '2026', '11', '11');
  const make = (id, pid) => {
    mkdirSync(join(day, id), { recursive: true });
    writeFileSync(join(day, id, '.session.lock'), `pid=${pid}\nhost=omarchy-threadripper\n`);
    return id;
  };
  const old = make(uuid7(at - 3600000, '000-8000-000000000001'), 4242);
  const mine = make(uuid7(at + 1000, '000-8000-000000000002'), 4242);
  make(uuid7(at + 2000, '000-8000-000000000003'), 777);
  assert.deepEqual(findMuseSession(home, 4242, at), { id: mine, path: join(day, mine, 'session.jsonl') });
  assert.equal(findMuseSession(home, 4242, null).id === old || findMuseSession(home, 4242, null).id === mine, true);
  assert.equal(findMuseSession(home, 99, at), null);
  assert.equal(findMuseSession(join(scratch, 'none'), 4242, at), null);
  // pid=42 is not pid=4242.
  assert.equal(findMuseSession(home, 42, at), null);
});

const rec = (payload_type, payload) => ({ schema_version: 1, id: Math.random().toString(36).slice(2), stream: { kind: 'session', id: 's' }, sequence: 1, recorded_at: 1794405000000000, payload_type, payload });
const run = (event) => rec('runtime.session', { kind: 'run', run_id: 'r', event });
const model = (input, cached, output) => run({ kind: 'model_completed', model: 'muse-ember-1.0', usage: { input_tokens: input, cached_tokens: cached, cache_read_tokens: cached, output_tokens: output, reasoning_tokens: 1 } });
const effect = (kind, call, task, completion) => rec(`tool_batch.effect.${kind}`, { kind: 'tool_batch_effect', run_id: 'r', record: { kind, call_id: call, task_id: task, tool_name: 'bash', ...(completion ? { outcome: { kind: 'completed', task_completion: { kind: completion } } } : {}) } });
const frame = (...records) => ({ retained_frame: null, children: records.map((r) => ({ record_json: JSON.stringify(r) })) });

function watchOf(lines) {
  const path = join(scratch, `s-${Math.random().toString(36).slice(2)}.jsonl`);
  writeFileSync(path, '');
  const watch = new TranscriptWatch('muse', path);
  const add = (...more) => {
    writeFileSync(path, more.map((l) => `${JSON.stringify(l)}\n`).join(''), { flag: 'a' });
    watch.read();
  };
  add(...lines);
  return { watch, add };
}

test('muse records: tokens and model from model_completed, in frames too; a tool from its effect\'s start to its end', () => {
  const { watch, add } = watchOf([run({ kind: 'started', prompt: 'task' }), frame(model(28944, 0, 192), effect('started', 'call_a', 'task_a'))]);
  assert.equal(watch.firstRowAt, 1794405000000);
  assert.equal(watch.model, 'muse-ember-1.0');
  assert.equal(watch.outputTokens, 192);
  assert.equal(watch.contextTokens, 28944 + 192);
  assert.deepEqual([...watch.tools], ['call_a']);
  add(effect('terminal', 'call_a', 'task_a', 'terminal'));
  assert.equal(watch.tools.size, 0);
  assert.equal(watch.background.size, 0);
  // The cached part is inside input_tokens (measured: 29187 input, 16244 of it cached).
  add(model(29187, 16244, 78));
  assert.equal(watch.contextTokens, 29187 + 78);
  assert.equal(watch.outputTokens, 270);
  assert.equal(watch.work, 5);
});

test('muse records: a call whose task is pending runs on in the background until that task ends', () => {
  const task = '01a1cae5-62a9-7572-88f1-c9b6ec000014';
  const { watch, add } = watchOf([effect('started', 'call_b', task), effect('terminal', 'call_b', task, 'pending')]);
  assert.equal(watch.tools.size, 0);
  assert.deepEqual([...watch.background], [task]);
  add(rec('runtime.session', { kind: 'task', task_id: task, event: { kind: 'status', message: 'terminal process running', task_id: task } }));
  assert.equal(watch.background.size, 1);
  add(rec('runtime.session', { kind: 'task', task_id: task, event: { kind: 'completed', task_id: task } }));
  assert.equal(watch.background.size, 0);
});

test('muse records: a failed turn is an API error, a usage limit or a login; a new turn leaves no tool in flight', () => {
  const { watch, add } = watchOf([run({ kind: 'terminal', terminal: 'failed', reason: 'model stream failed: 500' })]);
  assert.equal(watch.apiError, 'model stream failed: 500');
  add(model(1, 0, 1));
  assert.equal(watch.apiError, null);
  add(run({ kind: 'terminal', terminal: 'cancelled', reason: 'interrupted' }));
  assert.equal(watch.apiError, null);
  add(effect('started', 'call_c', 't'), run({ kind: 'started', prompt: '' }));
  assert.equal(watch.tools.size, 0);
  add(run({ kind: 'terminal', terminal: 'failed', reason: 'usage limit reached' }));
  assert.equal(watch.signal.kind, 'limit');
  assert.equal(watchOf([run({ kind: 'terminal', terminal: 'failed', reason: 'missing meta credentials' })]).watch.signal.kind, 'login');
});

// As hc read showed it, keys live (the probe's curl of 2026-11-11), and the form before they are.
const MUSE_PROMPT = `◇ Calling tools (3s · esc to interrupt)
${'─'.repeat(60)}
Would you like to run the following command?
  $ curl -sI https://example.com | head -1
⟩ 1. Yes, proceed (y)
  2. No, and tell Muse Code what to do differently (esc)
Change approval defaults in /permissions
${'─'.repeat(60)}
  muse-ember-1.0 · low · ~/w · Launch overrides · Curl Example Head Request`;

test('a muse approval prompt is read once its keys are live, approved by y and refused by its No', () => {
  const p = readPermissionPrompt(MUSE_PROMPT, 'muse');
  assert.deepEqual([p.vendor, p.tool, p.command, p.reason], ['muse', 'shell', 'curl -sI https://example.com | head -1', null]);
  assert.equal(p.options.find((o) => o.selected).n, 1);
  assert.deepEqual(approveKeys(p), ['y']);
  assert.deepEqual(codexDenyKeys(p), ['2']);
  assert.equal(readPermissionPrompt(MUSE_PROMPT.replace('Would you like to run the following command?', 'Approval request · keys active in a moment'), 'muse'), null);
  assert.equal(readPermissionPrompt(MUSE_PROMPT.replace('Change approval defaults in /permissions', ''), 'muse'), null);
  assert.equal(readPermissionPrompt(MUSE_PROMPT, 'codex'), null);
  // A command it can be told to always allow has that option too, and its No moves to 3; always is never pressed.
  const three = readPermissionPrompt(MUSE_PROMPT.replace('  2. No, and tell Muse Code', "  2. Always allow outside the sandbox in this workspace: /x/bin/swarm run ... (p)\n  3. No, and tell Muse Code"), 'muse');
  assert.deepEqual(approveKeys(three), ['y']);
  assert.deepEqual(codexDenyKeys(three), ['3']);
  // A long command's middle rows are left out on the screen; what shows is kept, the note is not.
  const long = MUSE_PROMPT.replace('  $ curl -sI https://example.com | head -1', '  $ echo one\n    echo two\n  … 5 command rows omitted\n    echo eight');
  assert.equal(readPermissionPrompt(long, 'muse').command, 'echo one\necho two\necho eight');
});
