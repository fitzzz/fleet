// muse, Meta's Muse Code, as a runner kind (D71): its argv, readOnly by instruction, finding its session by its lock,
// its records and its permission prompt. Rows and screens are muse 1.4.15's own, cut down (the probes of 2026-11-11 in
// ~/.local/share/agent-work/swarm-new-vendors/build/museprobe).
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ownUsageReset } from '../src/agents.mjs';
import { EFFORTS, loadConfig, resolveProfile, runnerProvider } from '../src/config.mjs';
import { framePrompt } from '../src/brief.mjs';
import { buildRunnerArgv } from '../src/runners/index.mjs';
import { approveKeys, codexDenyKeys, readPermissionPrompt } from '../src/permissions.mjs';
import { TranscriptWatch, findMuseSession } from '../src/progress.mjs';
import { tempDir } from './tmp.mjs';

const config = loadConfig('/nonexistent/config.json');
const scratch = tempDir('muse-');

test('muse runner: built in as kind muse, its own efforts and login, and a muse model picks it', () => {
  assert.deepEqual(config.runners.muse, { command: ['muse'], args: [] });
  assert.equal(runnerProvider('muse', config.runners.muse), 'muse');
  assert.deepEqual(EFFORTS.muse, ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
  // Not ultra (D80).
  assert.throws(() => resolveProfile({ runner: 'muse', effort: 'ultra' }, config), /effort "ultra" is not used in swarm: muse's ultra/);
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
    'muse', '-c', 'model="muse-ember-1.0"', '-c', 'model_reasoning_efforts={"muse-ember-1.0":"low"}', '--approval-mode', 'on-request', '--approval-judge', 'off',
    '--sandbox-network', 'enabled', '--trust-workspace', '--disable-request-user-input',
    '-c', 'run.reminder_roster=[]', '-c', 'run.subagent_delegation_mode="off"', '-c', 'run.workflow_trigger_mode="off"', 'p',
  ]);
  // A resume names its session after the subcommand and has no prompt: it is typed once muse is ready.
  const resumed = buildRunnerArgv(resolved, {}, config, { runDir: '/r', agentDir: '/r/agents/0', cwd: '/w', prompt: 'p', resumeId: '01a1cae2-c2e3-7372-afde-bc661db347b0' });
  assert.deepEqual(resumed.slice(0, 3), ['muse', 'resume', '01a1cae2-c2e3-7372-afde-bc661db347b0']);
  assert.equal(resumed.at(-1), 'run.workflow_trigger_mode="off"');
  const bypass = buildRunnerArgv({ ...resolved, permissions: 'bypass' }, {}, config, { runDir: '/r', prompt: 'p' });
  assert.ok(bypass.includes('--yolo') && !bypass.includes('--approval-mode'));
});

test('muse sandbox: the shell has the network by default, and danger-full-access turns the sandbox off (D129)', () => {
  const resolved = resolveProfile({ runner: 'muse', model: 'muse-ember-1.0', effort: 'low' }, config);
  const ctx = { runDir: '/r', agentDir: '/r/agents/0', cwd: '/w', prompt: 'p' };
  const off = buildRunnerArgv(resolved, { sandbox: 'danger-full-access' }, config, ctx);
  assert.ok(off.includes('--disable-sandbox') && !off.includes('--sandbox-network'));
  assert.deepEqual(off.slice(off.indexOf('--approval-mode'), off.indexOf('--approval-mode') + 5), ['--approval-mode', 'on-request', '--approval-judge', 'off', '--disable-sandbox']);
  // The other values leave muse's own sandbox, with the network; readOnly too (by instruction, D71).
  for (const opts of [{}, { sandbox: 'workspace-write' }, { sandbox: 'read-only' }, { readOnly: true }]) {
    const argv = buildRunnerArgv(resolved, opts, config, ctx);
    assert.ok(!argv.includes('--disable-sandbox'), JSON.stringify(opts));
    assert.deepEqual(argv.slice(argv.indexOf('--sandbox-network'), argv.indexOf('--sandbox-network') + 2), ['--sandbox-network', 'enabled']);
  }
  // --yolo already has no sandbox: nothing else is added.
  const yolo = buildRunnerArgv({ ...resolved, permissions: 'bypass' }, { sandbox: 'danger-full-access' }, config, ctx);
  assert.ok(!yolo.includes('--disable-sandbox') && !yolo.includes('--sandbox-network'));
});

test('muse never gets --permission-profile beside --approval-mode, --approval-judge or --sandbox-network, which it refuses to start with', () => {
  const resolved = resolveProfile({ runner: 'muse', model: 'muse-ember-1.0', effort: 'low' }, config);
  const ctx = { runDir: '/r', agentDir: '/r/agents/0', cwd: '/w', prompt: 'p' };
  for (const permissions of [undefined, 'default', 'bypass']) {
    for (const opts of [{}, { readOnly: true }, { sandbox: 'danger-full-access' }, { sandbox: 'read-only' }]) {
      for (const resumeId of [null, 'sess-1']) {
        const argv = buildRunnerArgv({ ...resolved, permissions }, opts, config, { ...ctx, resumeId });
        if (argv.includes('--permission-profile')) {
          for (const clash of ['--approval-mode', '--approval-judge', '--sandbox-network']) assert.ok(!argv.includes(clash), `${clash} beside --permission-profile: ${argv.join(' ')}`);
        }
      }
    }
  }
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

// One stage of a command, as swarm's lead saved it from run wf_e8d0aa698c52 (its script cut there), and as hc read
// showed it in run wf_45e3a4fd462a (D91).
const STAGE_SAVED = `Would you like to run the following command?

  $ cat > /tmp/a1.py << 'PY'
  │ import json, collections
  │ ... (a python script) ...
  │ PY
  │ python3 /tmp/a1.py 2>&1 | head -n 250
  Stage 1/3
  Current argv: ["cat"]

⟩ 1. Allow this stage once (y)
  2. Abort the entire command (esc)
Change approval defaults in /permissions`;
const STAGE_LIVE = `◆ Calling tools (8s · esc to interrupt)
${'─'.repeat(60)}
Would you like to run the following command?
  $ cat > /tmp/swarm-stage-probe-a.txt << 'EOF'
  │ hello a
  │ EOF
  │ wc -c /tmp/swarm-stage-probe-a.txt | head -n 1
  Stage 1/3
  Current argv: ["cat"]
⟩ 1. Allow this stage once (y)
  2. Abort the entire command (esc)
Change approval defaults in /permissions
${'─'.repeat(60)}
  muse-ember-1.0 · low · ~/w · Launch overrides · Swarm Stage Probe A`;

test('a muse stage prompt is read with its stage, approved by y for that stage and refused by Esc, never an always', () => {
  const saved = readPermissionPrompt(STAGE_SAVED, 'muse');
  assert.equal(saved.command, 'cat > /tmp/a1.py << \'PY\'\nimport json, collections\n... (a python script) ...\nPY\npython3 /tmp/a1.py 2>&1 | head -n 250\n(stage 1 of 3, which runs ["cat"])');
  assert.deepEqual(approveKeys(saved), ['y']);
  assert.deepEqual(codexDenyKeys(saved), ['esc']);
  const live = readPermissionPrompt(STAGE_LIVE, 'muse');
  assert.equal(live.command, 'cat > /tmp/swarm-stage-probe-a.txt << \'EOF\'\nhello a\nEOF\nwc -c /tmp/swarm-stage-probe-a.txt | head -n 1\n(stage 1 of 3, which runs ["cat"])');
  // Stage 2 of the same command is another prompt.
  assert.notEqual(readPermissionPrompt(STAGE_LIVE.replace('Stage 1/3', 'Stage 2/3'), 'muse').command, live.command);
  // Long details are cut on the screen with notes of the binary's own, which are not part of the command.
  const cutShort = STAGE_LIVE.replace('  Stage 1/3', '  ... skipped stage details continue\n  Stage 1/3').replace('  Current argv: ["cat"]', '  Current argv: ["cat"]\n  ... current argv details continue');
  assert.equal(readPermissionPrompt(cutShort, 'muse').command, live.command);
  // An always option, as its binary has one (allow_local_prefix), is never what approve or deny press.
  const always = readPermissionPrompt(STAGE_LIVE.replace('  2. Abort the entire command (esc)', '  2. Always allow outside the sandbox in this workspace: /x/bin/cat (p)\n  3. Abort the entire command (esc)'), 'muse');
  assert.deepEqual([approveKeys(always), codexDenyKeys(always)], [['y'], ['esc']]);
  // Without its stage line, or with only one of its two options, it is not a prompt swarm knows.
  assert.equal(readPermissionPrompt(STAGE_LIVE.replace('  Stage 1/3\n', ''), 'muse'), null);
  assert.equal(readPermissionPrompt(STAGE_LIVE.replace('  2. Abort the entire command (esc)\n', ''), 'muse'), null);
});

// `muse usage --json` as it printed on 2026-11-11 (build/usage), nothing used up.
const MUSE_USAGE = {"allowance":{"asOfMs":1794410552123,"source":"mint","tier":"Muse Code Power Usage","weekly":{"resetsAtMs":1794787200000,"usedPercent":14},"window":{"resetsAtMs":1794418994000,"usedPercent":28}},"hint":null,"reason":null,"schemaVersion":1};

test('muse usage: the real output parses; a window at 99% or more gives its reset', () => {
  assert.equal(ownUsageReset('muse', MUSE_USAGE, 'muse-ember-1.0'), null);
  const used = structuredClone(MUSE_USAGE);
  used.allowance.window.usedPercent = 100;
  assert.equal(ownUsageReset('muse', used, 'muse-ember-1.0'), 1794418994000);
  used.allowance.weekly.usedPercent = 99;
  assert.equal(ownUsageReset('muse', used, 'muse-ember-1.0'), 1794787200000);
});

test('muse limit words: each of its binary\'s is a limit or a login, in a failed turn as muse records one', () => {
  // The record is a failed turn as muse wrote one live (failure_retryable, reason); the reasons hold muse 1.4.15's
  // words, the text around the last one made up, since a real one at a limit is not seen.
  const failed = (reason) => watchOf([run({ failure_retryable: false, kind: 'terminal', reason, terminal: 'failed', turn_duration_ms: 874 })]).watch;
  for (const reason of ['model failed: usage limit reached', 'model failed: rate limited', 'Upgrade with /upgrade (Muse Code Power Usage) for increased limits, or wait for usage to reset at 3:00 PM']) {
    assert.equal(failed(reason).signal?.kind, 'limit', reason);
  }
  assert.equal(failed('model failed: authentication failed').signal?.kind, 'login');
  assert.equal(failed('missing meta credentials: run `muse login` or set META_API_KEY').signal?.kind, 'login');
  // Seen live (D73): an unknown model and no network are API errors.
  assert.match(failed('model `muse-bogus-1.0` does not exist or you lack access [request_id=85072bdd]').apiError, /does not exist/);
  assert.match(failed('network connection could not be opened within 15 seconds (after 4 provider attempts)').apiError, /network/);
  // Only the first says the model does not exist (D88).
  assert.equal(failed('model `muse-bogus-1.0` does not exist or you lack access [request_id=85072bdd]').apiErrorKind, 'model_not_found');
  assert.equal(failed('network connection could not be opened within 15 seconds (after 4 provider attempts)').apiErrorKind, null);
});
