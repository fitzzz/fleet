// The hook bridge (Astra council plan, step 2.4): `swarm permission-hook`, run by a vendor's permission hook, hands the
// request to the engine, which asks the lead as for a prompt on the screen, and prints the lead's answer in the hook's
// shape. No runner gives its agents a hook yet, so the fake agent runs the command itself, as a vendor would.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { META, finished, launch, project, promptFor, readLines, readState, until } from './harness.mjs';

const TIMEOUT = { timeout: 180000 };
const lit = (value) => JSON.stringify(value);
const SWARM = join(import.meta.dirname, '..', 'bin', 'swarm');
const COMMAND = 'rm -rf "$OUT"/probe';
const EVENT = { hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: COMMAND, description: 'Remove the probe output' } };

function hooked(p, hook = {}, after = []) {
  const log = p.scratch('hook.jsonl');
  const steps = [{ status: 'idle' }, { status: 'working' }, { hook: { event: EVENT, logTo: log, ...hook } }, ...after, { return: 'carried on' }, { status: 'done' }];
  return { log, source: `${META()}return await agent(${lit(promptFor(steps))}, ${lit({ profile: 'cl', label: 'asker' })});` };
}
const pending = (launched) => until(() => readState(launched.runDir)?.agents[0]?.permission, 'the request to reach the lead');
const attention = (launched) => (existsSync(join(launched.runDir, 'attention.txt')) ? readFileSync(join(launched.runDir, 'attention.txt'), 'utf8') : '');
const decision = (log) => readLines(log).map((r) => (r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : null));

test('hook: the lead is told the command, swarm approve reaches the hook as allow, and nothing is pressed', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const { log, source } = hooked(p);
  const launched = await launch(p, source);
  const row = await pending(launched);
  assert.equal(row.command, COMMAND);
  assert.equal(row.tool, 'Bash');
  assert.equal(row.reason, 'Remove the probe output');
  assert.equal(readState(launched.runDir).agents[0].state, 'blocked');
  await until(() => attention(launched).includes('state="permission"'), 'the attention message');
  assert.match(attention(launched), new RegExp(`swarm approve ${launched.runId} 0`));
  const answered = await p.run(['approve', launched.runId, '0']);
  assert.equal(answered.code, 0, answered.stderr);
  assert.match(answered.stdout, /approved/);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'carried on');
  assert.deepEqual(decision(log), [{ hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } }]);
  assert.equal(state.agents[0].permission, null);
  assert.equal(state.agents[0].lastPermission.outcome, 'approved by the lead');
  // The hook took its files with it.
  assert.deepEqual(readdirSync(join(launched.runDir, 'agents', '0')).filter((n) => n.startsWith('permission-')), []);
  const late = await p.run(['deny', launched.runId, '0']);
  assert.notEqual(late.code, 0);
});

test('hook: swarm deny reaches the hook as deny with the reason, and an answer planted in the agent\'s own folder is ignored', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const { log, source } = hooked(p);
  const launched = await launch(p, source);
  await pending(launched);
  const dir = join(launched.runDir, 'agents', '0');
  const id = readdirSync(dir).map((n) => /^permission-([0-9a-f]{8})\.json$/.exec(n)).find(Boolean)[1];
  // What an agent could write itself: neither is where the hook reads its answer.
  mkdirSync(join(dir, 'permission-answers'), { recursive: true });
  writeFileSync(join(dir, 'permission-answers', `0-${id}.json`), JSON.stringify({ behavior: 'allow' }));
  writeFileSync(join(dir, `permission-${id}.answer.json`), JSON.stringify({ behavior: 'allow' }));
  const answered = await p.run(['deny', launched.runId, '0', 'write the output under /tmp instead']);
  assert.equal(answered.code, 0, answered.stderr);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'carried on');
  const [hook] = decision(log);
  assert.equal(hook.decision.behavior, 'deny');
  assert.match(hook.decision.message, /^Refused by the person running this workflow: write the output under \/tmp instead\. Do the task another way/);
  assert.equal(state.agents[0].lastPermission.outcome, 'refused by the lead');
});

test('hook: with no answer in recovery.permissionWaitMs swarm refuses it through the hook', TIMEOUT, async () => {
  const p = project({ vendors: true, recovery: { permissionWaitMs: 1500 } });
  const { log, source } = hooked(p);
  const launched = await launch(p, source);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'carried on');
  const [hook] = decision(log);
  assert.equal(hook.decision.behavior, 'deny');
  assert.match(hook.decision.message, /^Nobody answered this permission prompt in 2 s, so it was refused\./);
  assert.match(state.agents[0].lastPermission.outcome, /^refused by swarm after/);
});

for (const [signal, how] of [['SIGTERM', 'removes its request'], ['SIGKILL', 'leaves its files, whose wait goes stale']]) {
  test(`hook: a hook ended by ${signal} before an answer (it ${how}) closes the ask, and the lead is told`, TIMEOUT, async () => {
    const p = project({ vendors: true });
    const gate = p.scratch('gate');
    const { log, source } = hooked(p, { killAfter: 1500, killSignal: signal }, [{ waitFile: gate }]);
    const launched = await launch(p, source);
    await pending(launched);
    await until(() => readState(launched.runDir)?.agents[0]?.lastPermission?.outcome === 'its hook ended before an answer', 'the ask to close');
    assert.equal(readState(launched.runDir).agents[0].permission, null);
    await until(() => attention(launched).includes('state="permission-ended"'), 'the lead to be told');
    assert.match(attention(launched), /its request to run rm -rf .* ended before an answer/);
    const late = await p.run(['approve', launched.runId, '0']);
    assert.notEqual(late.code, 0);
    assert.match(late.stderr, /its hook ended before an answer/);
    writeFileSync(gate, 'go');
    const { result } = await finished(launched);
    assert.equal(result.value, 'carried on');
    assert.deepEqual(decision(log), [null], 'the hook printed nothing');
  });
}

test('hook: a request an earlier launch left is not asked', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const steps = [{ status: 'idle' }, { status: 'working' }, { hook: { event: EVENT, staleTerminal: 't-earlier' } }, { sleep: 1500 }, { return: 'carried on' }, { status: 'done' }];
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(steps))}, ${lit({ profile: 'cl', label: 'asker' })});`);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'carried on');
  assert.equal(state.agents[0].lastPermission ?? null, null, 'nothing was asked');
  assert.ok(state.logs.some((l) => l.message === 'asker: ignored permission request 0badc0de: it is from an earlier launch'), JSON.stringify(state.logs.map((l) => l.message)));
  assert.doesNotMatch(attention(launched), /state="permission"/);
});

test('hook: outside a workflow agent it prints nothing and exits 0, so the vendor\'s own dialog stays', TIMEOUT, async () => {
  const env = { ...process.env };
  for (const name of ['SWARM_RUN_DIR', 'SWARM_CALL', 'SWARM_ATTEMPT']) delete env[name];
  const out = await new Promise((done) => {
    const child = execFile(SWARM, ['permission-hook'], { env }, (err, stdout, stderr) => done({ code: err ? err.code : 0, stdout, stderr }));
    child.stdin.end(JSON.stringify(EVENT));
  });
  assert.deepEqual(out, { code: 0, stdout: '', stderr: '' });
});

// Step 2.5: Claude Code's PermissionRequest hook, behind runners.claude.permissionHook (off by default). The fake Claude
// runs the hook it is given beside its dialog, as D123 measured: the dialog shows and hc says blocked while it holds.
function claudeAsking(p, extra = {}, after = []) {
  const log = p.scratch('outcome.jsonl');
  const steps = [{ status: 'idle' }, { status: 'working' }, { permission: { vendor: 'claude', command: COMMAND, reason: 'Dangerous rm operation on possibly-empty variable path', logTo: log, ...extra } }, ...after, { return: 'carried on' }, { status: 'done' }];
  return { log, source: `${META()}return await agent(${lit(promptFor(steps))}, ${lit({ profile: 'cl', label: 'asker' })});` };
}
const hcKeys = (terminal, ...keys) => new Promise((done, fail) => execFile('hc', ['keys', terminal, ...keys], (err) => (err ? fail(err) : done())));

for (const op of ['approve', 'deny']) {
  test(`claude hook: swarm ${op} goes through the hook, one notice, and no key is pressed`, TIMEOUT, async () => {
    const p = project({ vendors: true, permissionHook: true });
    const { log, source } = claudeAsking(p);
    const launched = await launch(p, source);
    await pending(launched);
    await until(() => readState(launched.runDir)?.logs.some((l) => /asker: its hook answers the prompt|asker: waiting for permission/.test(l.message)) && readdirSync(join(launched.runDir, 'agents', '0')).some((n) => /^permission-[0-9a-f]{8}\.json$/.test(n)), 'the hook to be waiting');
    await until(() => readState(launched.runDir)?.agents[0]?.permission && readdirSync(join(launched.runDir, 'agents', '0')).some((n) => n.endsWith('.wait')), 'the hook ask');
    const answered = await p.run(op === 'approve' ? ['approve', launched.runId, '0'] : ['deny', launched.runId, '0', 'leave the output alone']);
    assert.equal(answered.code, 0, `${answered.stderr}\nLOGS ${readState(launched.runDir)?.logs.map((l) => l.message).join(' | ')}\nOUT ${existsSync(log) ? readFileSync(log, 'utf8') : ''}`);
    const { result, state } = await finished(launched);
    assert.equal(result.value, 'carried on');
    const [row] = readLines(log);
    assert.equal(row.by, 'hook', JSON.stringify(row));
    assert.equal(row.outcome, op === 'approve' ? 'approved' : 'denied');
    if (op === 'deny') assert.match(row.text, /^Refused by the person running this workflow: leave the output alone\. Do the task another way/);
    assert.equal(state.agents[0].lastPermission.outcome, op === 'approve' ? 'approved by the lead' : 'refused by the lead');
    assert.equal(attention(launched).split('state="permission"').length - 1, 1, 'one notice for the one prompt');
  });
}

test('claude hook: a person\'s Yes in the terminal ends the ask though the hook keeps running, and a late answer says so', TIMEOUT, async () => {
  const p = project({ vendors: true, permissionHook: true });
  const { log, source } = claudeAsking(p);
  const launched = await launch(p, source);
  await pending(launched);
  await until(() => readState(launched.runDir)?.logs.some((l) => l.message.startsWith('asker: its hook answers the prompt')) || readState(launched.runDir)?.agents[0]?.permission?.tool === 'Bash', 'the hook ask');
  await hcKeys(readState(launched.runDir).agents[0].terminal, '1');
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'carried on');
  assert.deepEqual(readLines(log).map((r) => [r.outcome, r.by ?? 'keys']), [['approved', 'keys']]);
  assert.equal(state.agents[0].lastPermission.outcome, 'it was answered in its terminal');
});

test('claude hook: Esc in the terminal ends the hook, and the ask with it', TIMEOUT, async () => {
  const p = project({ vendors: true, permissionHook: true });
  const { log, source } = claudeAsking(p, {}, [{ status: 'working' }]);
  const launched = await launch(p, source);
  await pending(launched);
  await until(() => readdirSync(join(launched.runDir, 'agents', '0')).some((n) => n.endsWith('.wait')), 'the hook to wait');
  await hcKeys(readState(launched.runDir).agents[0].terminal, 'escape');
  await until(() => readState(launched.runDir)?.agents[0]?.lastPermission, 'the ask to close');
  assert.match(readState(launched.runDir).agents[0].lastPermission.outcome, /^(it was answered in its terminal|its hook ended before an answer)$/);
  assert.equal(readState(launched.runDir).agents[0].permission, null);
  const { result } = await finished(launched);
  assert.equal(result.value, 'carried on');
  assert.deepEqual(readLines(log).map((r) => r.outcome), ['interrupted']);
});

test('claude hook: Claude Code\'s own refusal at its deadline ends the hook, and the lead hears of it', TIMEOUT, async () => {
  const p = project({ vendors: true, permissionHook: true });
  const { log, source } = claudeAsking(p, { autoBlockMs: 3000 });
  const launched = await launch(p, source);
  await pending(launched);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'carried on');
  assert.deepEqual(readLines(log).map((r) => r.outcome), ['auto-blocked']);
  assert.ok(state.agents[0].lastPermission, 'the ask closed');
  assert.match(attention(launched), /state="permission-ended"/);
});
