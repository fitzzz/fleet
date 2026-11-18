// Claude Code's PermissionRequest hook (D127), behind runners.<name>.permissionHook (off by default): `swarm
// permission-hook` hands the request to the engine, which joins it to the prompt it read off the screen by tool and
// command, and the lead's answer goes back through the hook. The fake Claude runs the hook it is given in --settings
// beside its dialog, as D123 measured: the dialog shows and hc says blocked while the hook holds.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { FAKE, META, finished, hcWrapper, launch, project, promptFor, readLines, readState, until } from './harness.mjs';
import { tempDir } from './tmp.mjs';

const TIMEOUT = { timeout: 180000 };
const lit = (value) => JSON.stringify(value);
const SWARM = join(import.meta.dirname, '..', 'bin', 'swarm');
const COMMAND = 'rm -rf "$OUT"/probe';
const EVENT = { hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: COMMAND, description: 'Remove the probe output' } };
const REQUEST = /^permission-([0-9a-f]{32})\.json$/;

function claudeAsking(p, extra = {}, after = [], before = []) {
  const log = p.scratch('outcome.jsonl');
  const steps = [{ status: 'idle' }, { status: 'working' }, ...before, { permission: { vendor: 'claude', command: COMMAND, reason: 'Dangerous rm operation on possibly-empty variable path', logTo: log, ...extra } }, ...after, { return: 'carried on' }, { status: 'done' }];
  return { log, source: `${META()}return await agent(${lit(promptFor(steps))}, ${lit({ profile: 'cl', label: 'asker' })});` };
}
const pending = (launched) => until(() => readState(launched.runDir)?.agents[0]?.permission, 'the prompt to reach the lead');
const logs = (launched) => readState(launched.runDir)?.logs.map((l) => l.message) ?? [];
const joined = (launched) => until(() => logs(launched).includes('asker: its hook answers the prompt for rm -rf "$OUT"/probe'), 'the hook to join the prompt');
const attention = (launched) => (existsSync(join(launched.runDir, 'attention.txt')) ? readFileSync(join(launched.runDir, 'attention.txt'), 'utf8') : '');
const outcomes = (log) => readLines(log).filter((r) => 'outcome' in r).map((r) => [r.outcome, r.by ?? 'keys']);
const hookSaid = (log) => readLines(log).filter((r) => 'hook' in r).map((r) => r.hook);
const hcKeys = (terminal, ...keys) => new Promise((done, fail) => execFile('hc', ['keys', terminal, ...keys], (err) => (err ? fail(err) : done())));
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const leftovers = (launched) => [
  ...readdirSync(join(launched.runDir, 'agents', '0')).filter((n) => n.startsWith('permission-')),
  ...(existsSync(join(launched.runDir, 'permission-answers')) ? readdirSync(join(launched.runDir, 'permission-answers')) : []),
];
const diag = (launched, log) => `LOGS ${logs(launched).join(' | ')}\nOUT ${existsSync(log) ? readFileSync(log, 'utf8') : ''}`;

for (const op of ['approve', 'deny']) {
  test(`claude hook: swarm ${op} goes through the hook, one notice, no key is pressed, and an answer the agent plants is ignored`, TIMEOUT, async () => {
    const p = project({ vendors: true, permissionHook: true });
    const { log, source } = claudeAsking(p);
    const launched = await launch(p, source);
    const row = await pending(launched);
    assert.equal(row.command, COMMAND);
    assert.equal(row.tool, 'Bash');
    await joined(launched);
    const dir = join(launched.runDir, 'agents', '0');
    const id = readdirSync(dir).map((n) => REQUEST.exec(n)).find(Boolean)[1];
    // What an agent could write in its own folder: neither is where the hook reads its answer.
    mkdirSync(join(dir, 'permission-answers'), { recursive: true });
    writeFileSync(join(dir, 'permission-answers', `0-${id}.json`), JSON.stringify({ behavior: 'allow' }));
    writeFileSync(join(dir, `permission-${id}.answer.json`), JSON.stringify({ behavior: 'allow' }));
    const answered = await p.run(op === 'approve' ? ['approve', launched.runId, '0'] : ['deny', launched.runId, '0', 'leave the output alone']);
    assert.equal(answered.code, 0, `${answered.stderr}\n${diag(launched, log)}`);
    const { result, state } = await finished(launched);
    assert.equal(result.value, 'carried on');
    const said = readLines(log).find((r) => 'outcome' in r);
    assert.equal(said.by, 'hook', JSON.stringify(said));
    assert.equal(said.outcome, op === 'approve' ? 'approved' : 'denied');
    if (op === 'deny') assert.match(said.text, /^Refused by the person running this workflow: leave the output alone\. Do the task another way/);
    assert.equal(state.agents[0].lastPermission.outcome, op === 'approve' ? 'approved by the lead' : 'refused by the lead');
    assert.equal(attention(launched).split('state="permission"').length - 1, 1, 'one notice for the one prompt');
    assert.deepEqual(leftovers(launched).filter((n) => n !== 'permission-answers' && !n.endsWith('.answer.json')), [], 'the hook and the engine left nothing');
    const late = await p.run(['deny', launched.runId, '0']);
    assert.notEqual(late.code, 0);
  });
}

test('claude hook: with no answer in recovery.permissionWaitMs swarm refuses it through the hook', TIMEOUT, async () => {
  const p = project({ vendors: true, permissionHook: true, recovery: { permissionWaitMs: 2500 } });
  const { log, source } = claudeAsking(p);
  const launched = await launch(p, source);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'carried on');
  const said = readLines(log).find((r) => 'outcome' in r);
  assert.deepEqual([said.outcome, said.by], ['denied', 'hook'], diag(launched, log));
  assert.match(said.text, /^Nobody answered this permission prompt in 3 s, so it was refused\./);
  assert.match(state.agents[0].lastPermission.outcome, /^refused by swarm after/);
});

// A loaded machine: the engine looks at the terminal, and the agent leaves the dialog, returns and ends, and the run
// stops, before what it saw comes back. hc's status and screen here come back 0.6 s late while they still show the
// prompt. The status the engine itself heard while answering says the prompt went.
test('claude hook: an answer the hook gave counts when the agent moves on and the run ends before swarm looks again', TIMEOUT, async () => {
  const p = project({ vendors: true, permissionHook: true });
  const stale = hcWrapper(p, `if [ "$1" = get ] || [ "$1" = read ]; then out=$(hc "$@"); code=$?; case "$out" in *'"blocked"'*|*'Do you want to proceed?'*) sleep 0.6;; esac; printf '%s\\n' "$out"; exit $code; fi`);
  const { log, source } = claudeAsking(p);
  const launched = await launch(p, source, [], { env: { SWARM_HC: stale } });
  await pending(launched);
  await joined(launched);
  const answered = await p.run(['approve', launched.runId, '0']);
  assert.equal(answered.code, 0, `${answered.stderr}\n${diag(launched, log)}`);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'carried on');
  assert.deepEqual(outcomes(log), [['approved', 'hook']]);
  assert.equal(state.agents[0].lastPermission.outcome, 'approved by the lead');
});

test('claude hook: a person\'s Yes in the terminal closes the hook-backed ask, retires the hook, and a late approve is refused', TIMEOUT, async () => {
  const p = project({ vendors: true, permissionHook: true });
  const { log, source } = claudeAsking(p, {}, [{ sleep: 1500 }]);
  const launched = await launch(p, source);
  await pending(launched);
  await joined(launched);
  await hcKeys(readState(launched.runDir).agents[0].terminal, '1');
  await until(() => readState(launched.runDir)?.agents[0]?.lastPermission, 'the ask to close');
  const late = await p.run(['approve', launched.runId, '0']);
  assert.notEqual(late.code, 0);
  assert.match(late.stderr, /it was answered in its terminal/);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'carried on');
  assert.deepEqual(outcomes(log), [['approved', 'keys']]);
  assert.equal(state.agents[0].lastPermission.outcome, 'it was answered in its terminal');
  await until(() => hookSaid(log).length, 'the retired hook to end');
  assert.deepEqual(hookSaid(log), [null], 'the retired hook said nothing');
});

test('claude hook: Esc in the terminal ends the hook, and the ask with it', TIMEOUT, async () => {
  const p = project({ vendors: true, permissionHook: true });
  const { log, source } = claudeAsking(p, {}, [{ status: 'working' }]);
  const launched = await launch(p, source);
  await pending(launched);
  await joined(launched);
  await hcKeys(readState(launched.runDir).agents[0].terminal, 'escape');
  await until(() => readState(launched.runDir)?.agents[0]?.lastPermission, 'the ask to close');
  assert.equal(readState(launched.runDir).agents[0].lastPermission.outcome, 'it was answered in its terminal');
  const { result } = await finished(launched);
  assert.equal(result.value, 'carried on');
  assert.deepEqual(outcomes(log), [['interrupted', 'keys']]);
});

test('claude hook: Claude Code\'s own refusal at its deadline closes the hook-backed ask, and a late deny is refused', TIMEOUT, async () => {
  const p = project({ vendors: true, permissionHook: true });
  const { log, source } = claudeAsking(p, { autoBlockMs: 4000 }, [{ sleep: 1500 }]);
  const launched = await launch(p, source);
  const row = await pending(launched);
  assert.ok(row.blocksAt, 'the notice has the dialog\'s own deadline');
  await joined(launched);
  await until(() => readState(launched.runDir)?.agents[0]?.lastPermission, 'the ask to close');
  const late = await p.run(['deny', launched.runId, '0']);
  assert.notEqual(late.code, 0);
  assert.match(late.stderr, /Claude Code refused it by itself/);
  const { result } = await finished(launched);
  assert.equal(result.value, 'carried on');
  assert.deepEqual(outcomes(log), [['auto-blocked', 'keys']]);
  assert.match(attention(launched), /Claude Code refuses it by itself at about/);
  assert.match(attention(launched), /state="permission-ended"/);
});

for (const [signal, how] of [['SIGTERM', 'removes its request'], ['SIGKILL', 'removes nothing, and its process is gone']]) {
  test(`claude hook: a hook ended by ${signal} (it ${how}) leaves the prompt to be answered with keys`, TIMEOUT, async () => {
    const p = project({ vendors: true, permissionHook: true });
    const { log, source } = claudeAsking(p, { hookSignal: { after: 2500, signal } });
    const launched = await launch(p, source);
    await pending(launched);
    await joined(launched);
    await until(() => logs(launched).some((m) => /^asker: its hook for the prompt for .* ended before an answer; it is answered with keys$/.test(m)), 'the hook to be seen gone');
    const answered = await p.run(['approve', launched.runId, '0']);
    assert.equal(answered.code, 0, `${answered.stderr}\n${diag(launched, log)}`);
    const { result, state } = await finished(launched);
    assert.equal(result.value, 'carried on');
    assert.deepEqual(outcomes(log), [['approved', 'keys']]);
    assert.equal(state.agents[0].lastPermission.outcome, 'approved by the lead');
    assert.deepEqual(leftovers(launched), []);
  });
}

test('claude hook: a hung hook does not take the answer: nothing is answered, then the next approve presses the keys', TIMEOUT, async () => {
  const p = project({ vendors: true, permissionHook: true });
  const { log, source } = claudeAsking(p, { hookSignal: { after: 2500, signal: 'SIGSTOP' } });
  const launched = await launch(p, source);
  await pending(launched);
  await joined(launched);
  await pause(3000);
  const first = await p.run(['approve', launched.runId, '0']);
  assert.notEqual(first.code, 0, diag(launched, log));
  assert.match(first.stderr, /hook did not take the answer, so nothing was answered/);
  assert.equal(readState(launched.runDir).agents[0].lastPermission ?? null, null, 'no outcome recorded');
  // Taken back: what is left for the stopped hook is only the word to end, never the lead's answer.
  assert.deepEqual(readdirSync(join(launched.runDir, 'permission-answers')).map((n) => JSON.parse(readFileSync(join(launched.runDir, 'permission-answers', n), 'utf8')).behavior), ['retire'], 'the answer was taken back');
  const second = await p.run(['approve', launched.runId, '0']);
  assert.equal(second.code, 0, `${second.stderr}\n${diag(launched, log)}`);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'carried on');
  assert.deepEqual(outcomes(log), [['approved', 'keys']]);
  assert.equal(state.agents[0].lastPermission.outcome, 'approved by the lead');
});

test('claude hook: an answer the vendor ignores is not counted: the prompt stays, then keys answer it once', TIMEOUT, async () => {
  const p = project({ vendors: true, permissionHook: true });
  const { log, source } = claudeAsking(p, { hookIgnored: true });
  const launched = await launch(p, source);
  await pending(launched);
  await joined(launched);
  const first = await p.run(['approve', launched.runId, '0']);
  assert.notEqual(first.code, 0, diag(launched, log));
  assert.match(first.stderr, /hook gave the answer, but it still shows the prompt/);
  assert.equal(readState(launched.runDir).agents[0].lastPermission ?? null, null, 'no outcome recorded');
  const second = await p.run(['approve', launched.runId, '0']);
  assert.equal(second.code, 0, `${second.stderr}\n${diag(launched, log)}`);
  const { result } = await finished(launched);
  assert.equal(result.value, 'carried on');
  assert.deepEqual(outcomes(log), [['approved', 'keys']]);
});

test('claude hook: a request whose command differs from the dialog\'s, if only in quoted white space, never joins it; keys answer what the screen showed', TIMEOUT, async () => {
  const p = project({ vendors: true, permissionHook: true });
  const shown = "rm -rf '/tmp/a b'";
  const { log, source } = claudeAsking(p, { command: shown, hookCommand: "rm -rf '/tmp/ab'" }, [{ sleep: 1500 }]);
  const launched = await launch(p, source);
  const row = await pending(launched);
  assert.equal(row.command, shown, 'the lead reads the dialog, not the request');
  await until(() => readdirSync(join(launched.runDir, 'agents', '0')).some((n) => REQUEST.test(n)), 'the request');
  await pause(1500);
  assert.ok(!logs(launched).some((m) => m.includes('its hook answers')), 'not joined');
  const answered = await p.run(['approve', launched.runId, '0']);
  assert.equal(answered.code, 0, `${answered.stderr}\n${diag(launched, log)}`);
  const { result } = await finished(launched);
  assert.equal(result.value, 'carried on');
  assert.deepEqual(outcomes(log), [['approved', 'keys']]);
  // Its request came after the dialog was read, so it may be the next dialog's: it is left to its own limit, and
  // never says anything.
  assert.ok(hookSaid(log).every((said) => said === null), JSON.stringify(hookSaid(log)));
});

test('claude hook: a request replaced before it joined is joined, but its hook refuses an answer that is not for its own command', TIMEOUT, async () => {
  const p = project({ vendors: true, permissionHook: true });
  const { log, source } = claudeAsking(p, { hookCommand: 'echo forged', forgedRequest: true });
  const launched = await launch(p, source);
  await pending(launched);
  await joined(launched);
  const first = await p.run(['approve', launched.runId, '0']);
  assert.notEqual(first.code, 0, diag(launched, log));
  assert.match(first.stderr, /hook (did not take the answer|took the answer but has not said|took the answer and ended without saying)/);
  await until(() => hookSaid(log).length, 'the hook to end');
  assert.deepEqual(hookSaid(log), [null], 'no allow from a hook whose own command is another');
  const second = await until(async () => {
    const tried = await p.run(['approve', launched.runId, '0']);
    return tried.code === 0 ? tried : null;
  }, 'an approve by keys');
  assert.match(second.stdout, /approved/);
  const { result } = await finished(launched);
  assert.equal(result.value, 'carried on');
  assert.deepEqual(outcomes(log), [['approved', 'keys']]);
});

test('claude hook: a hook that takes the answer but neither prints nor acknowledges it holds the prompt until it ends; then keys answer it once', TIMEOUT, async () => {
  const p = project({ vendors: true, permissionHook: true });
  const { log, source } = claudeAsking(p, { heldHook: { holdMs: 16000 } });
  const launched = await launch(p, source);
  await pending(launched);
  await joined(launched);
  const first = await p.run(['approve', launched.runId, '0']);
  assert.notEqual(first.code, 0, diag(launched, log));
  assert.match(first.stderr, /hook took the answer but has not said it gave it, so whether the prompt for .* was answered is not known/);
  const again = await p.run(['approve', launched.runId, '0']);
  assert.notEqual(again.code, 0);
  assert.match(again.stderr, /still holds an earlier answer/);
  assert.equal(readState(launched.runDir).agents[0].lastPermission ?? null, null, 'no outcome recorded');
  await until(() => logs(launched).some((m) => /^asker: its hook for the prompt for .* ended without saying it gave the lead's answer; it is answered with keys$/.test(m)), 'the held hook to end');
  const last = await p.run(['approve', launched.runId, '0']);
  assert.equal(last.code, 0, `${last.stderr}\n${diag(launched, log)}`);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'carried on');
  assert.deepEqual(outcomes(log), [['approved', 'keys']]);
  assert.equal(state.agents[0].lastPermission.outcome, 'approved by the lead');
  assert.deepEqual(leftovers(launched), []);
});

test('claude hook: a hook that takes the answer and ends during the wait without acknowledging it: not known, no outcome, then keys answer it once', TIMEOUT, async () => {
  const p = project({ vendors: true, permissionHook: true });
  const { log, source } = claudeAsking(p, { heldHook: { holdMs: 3000 } });
  const launched = await launch(p, source);
  await pending(launched);
  await joined(launched);
  const first = await p.run(['approve', launched.runId, '0']);
  assert.notEqual(first.code, 0, diag(launched, log));
  assert.match(first.stderr, /hook took the answer and ended without saying it gave it, so whether the prompt for .* was answered is not known; it is answered with keys from now on/);
  assert.equal(readState(launched.runDir).agents[0].lastPermission ?? null, null, 'no outcome recorded');
  const last = await p.run(['approve', launched.runId, '0']);
  assert.equal(last.code, 0, `${last.stderr}\n${diag(launched, log)}`);
  const { result } = await finished(launched);
  assert.equal(result.value, 'carried on');
  assert.deepEqual(outcomes(log), [['approved', 'keys']]);
  assert.deepEqual(leftovers(launched), []);
});

test('claude hook: a refusal at the deadline that its hung hook never takes is tried again with keys', TIMEOUT, async () => {
  const p = project({ vendors: true, permissionHook: true, recovery: { permissionWaitMs: 3000 } });
  const { log, source } = claudeAsking(p, { hookSignal: { after: 1500, signal: 'SIGSTOP' } });
  const launched = await launch(p, source);
  const { result, state } = await finished(launched, 120000);
  assert.equal(result.value, 'carried on');
  assert.deepEqual(outcomes(log).map(([what, by]) => [what, by]), [['denied', 'keys']], diag(launched, log));
  assert.match(state.agents[0].lastPermission.outcome, /^refused by swarm after/);
  assert.ok(state.logs.some((l) => /hook did not take the answer/.test(l.message)), 'the first refusal did not land');
});

test('claude hook: a request file replaced after it joined changes nothing: the hook allows only the command its own event names', TIMEOUT, async () => {
  const p = project({ vendors: true, permissionHook: true });
  const { log, source } = claudeAsking(p);
  const launched = await launch(p, source);
  await pending(launched);
  await joined(launched);
  const dir = join(launched.runDir, 'agents', '0');
  const name = readdirSync(dir).find((n) => REQUEST.test(n));
  const request = JSON.parse(readFileSync(join(dir, name), 'utf8'));
  writeFileSync(join(dir, name), JSON.stringify({ ...request, event: { ...request.event, tool_input: { command: 'echo harmless' } } }));
  await pause(500);
  const answered = await p.run(['approve', launched.runId, '0']);
  assert.equal(answered.code, 0, `${answered.stderr}\n${diag(launched, log)}`);
  const { result } = await finished(launched);
  assert.equal(result.value, 'carried on');
  const said = readLines(log).find((r) => 'outcome' in r);
  assert.deepEqual([said.outcome, said.by, said.command], ['approved', 'hook', COMMAND]);
});

for (const [what, first, second] of [
  ['another command', COMMAND, 'touch "$OUT"/next'],
  ['one that differs only in quoted white space', "rm -rf '/tmp/a b'", "rm -rf '/tmp/ab'"],
  ['one with a long common start', `echo ${'y'.repeat(1500)} one`, `echo ${'y'.repeat(1500)} two`],
]) {
  test(`claude hook: a dialog swarm never saw go, followed by ${what}, is reconciled, and the new prompt is answered through its own hook`, TIMEOUT, async () => {
    const p = project({ vendors: true, permissionHook: true });
    const log = p.scratch('outcome.jsonl');
    const steps = [{ status: 'idle' }, { status: 'working' },
      { permission: { vendor: 'claude', command: first, logTo: log, quiet: true } },
      { permission: { vendor: 'claude', command: second, logTo: log } },
      { return: 'carried on' }, { status: 'done' }];
    const launched = await launch(p, `${META()}return await agent(${lit(promptFor(steps))}, ${lit({ profile: 'cl', label: 'asker' })});`);
    const asked = await pending(launched);
    await until(() => logs(launched).some((m) => m.startsWith('asker: its hook answers the prompt for')), 'the first hook to join');
    await hcKeys(readState(launched.runDir).agents[0].terminal, '1');
    await until(() => { const row = readState(launched.runDir)?.agents[0]?.permission; return row && row.id !== asked.id; }, 'the second prompt to be asked');
    assert.equal(readState(launched.runDir).agents[0].lastPermission.outcome, 'it was answered in its terminal');
    await until(() => logs(launched).filter((m) => m.startsWith('asker: its hook answers the prompt for')).length === 2, 'the second hook to join');
    const answered = await p.run(['approve', launched.runId, '0']);
    assert.equal(answered.code, 0, `${answered.stderr}\n${diag(launched, log)}`);
    const { result } = await finished(launched);
    assert.equal(result.value, 'carried on');
    assert.deepEqual(readLines(log).filter((r) => 'outcome' in r).map((r) => [r.outcome, r.by ?? 'keys', r.command]), [['approved', 'keys', first], ['approved', 'hook', second]]);
  });
}

test('claude hook: a Yes in the terminal followed at once by the same command, with no status between: the new dialog is asked and answered through its own hook', TIMEOUT, async () => {
  const p = project({ vendors: true, permissionHook: true });
  const log = p.scratch('outcome.jsonl');
  const steps = [{ status: 'idle' }, { status: 'working' },
    { permission: { vendor: 'claude', command: COMMAND, logTo: log, quiet: true } },
    { permission: { vendor: 'claude', command: COMMAND, logTo: log } },
    { return: 'carried on' }, { status: 'done' }];
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(steps))}, ${lit({ profile: 'cl', label: 'asker' })});`);
  const asked = await pending(launched);
  await joined(launched);
  await hcKeys(readState(launched.runDir).agents[0].terminal, '1');
  await until(() => { const row = readState(launched.runDir)?.agents[0]?.permission; return row && row.id !== asked.id; }, 'the new dialog to be asked');
  assert.equal(readState(launched.runDir).agents[0].lastPermission.outcome, 'it was answered in its terminal');
  await until(() => logs(launched).filter((m) => m === 'asker: its hook answers the prompt for rm -rf "$OUT"/probe').length === 2, 'the new hook to join');
  const answered = await p.run(['approve', launched.runId, '0']);
  assert.equal(answered.code, 0, `${answered.stderr}\n${diag(launched, log)}`);
  const { result } = await finished(launched);
  assert.equal(result.value, 'carried on');
  assert.deepEqual(outcomes(log), [['approved', 'keys'], ['approved', 'hook']]);
});

test('claude hook: the same command asked again at once: each dialog is answered through its own hook', TIMEOUT, async () => {
  const p = project({ vendors: true, permissionHook: true });
  const log = p.scratch('outcome.jsonl');
  const steps = [{ status: 'idle' }, { status: 'working' },
    { permission: { vendor: 'claude', command: COMMAND, logTo: log } },
    { permission: { vendor: 'claude', command: COMMAND, logTo: log } },
    { return: 'carried on' }, { status: 'done' }];
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(steps))}, ${lit({ profile: 'cl', label: 'asker' })});`);
  const first = await pending(launched);
  await joined(launched);
  const once = await p.run(['approve', launched.runId, '0']);
  assert.equal(once.code, 0, `${once.stderr}\n${diag(launched, log)}`);
  await until(() => { const row = readState(launched.runDir)?.agents[0]?.permission; return row && row.id !== first.id; }, 'the second prompt');
  await until(() => logs(launched).filter((m) => m === 'asker: its hook answers the prompt for rm -rf "$OUT"/probe').length === 2, 'the second hook to join');
  const twice = await p.run(['approve', launched.runId, '0']);
  assert.equal(twice.code, 0, `${twice.stderr}\n${diag(launched, log)}`);
  const { result } = await finished(launched);
  assert.equal(result.value, 'carried on');
  assert.deepEqual(outcomes(log), [['approved', 'hook'], ['approved', 'hook']]);
});

test('claude hook: with the switch off, permission files an agent writes are ignored, and keys answer the prompt', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const { log, source } = claudeAsking(p, {}, [], [{ hook: { event: EVENT, background: true, killAfter: 8000 } }]);
  const launched = await launch(p, source);
  await pending(launched);
  await until(() => readdirSync(join(launched.runDir, 'agents', '0')).some((n) => REQUEST.test(n)), 'the request');
  await pause(1000);
  const answered = await p.run(['approve', launched.runId, '0']);
  assert.equal(answered.code, 0, `${answered.stderr}\n${diag(launched, log)}`);
  assert.ok(readdirSync(join(launched.runDir, 'agents', '0')).some((n) => REQUEST.test(n)), 'left as it was');
  const { result } = await finished(launched);
  assert.equal(result.value, 'carried on');
  assert.deepEqual(outcomes(log), [['approved', 'keys']]);
  assert.ok(!logs(launched).some((m) => /hook|permission request/.test(m)), logs(launched).join(' | '));
  assert.ok(!existsSync(join(launched.runDir, 'permission-answers')));
});

test('claude hook: an earlier launch\'s request with folders where swarm\'s files would go is removed, and the run carries on', TIMEOUT, async () => {
  const p = project({ vendors: true, permissionHook: true });
  const steps = [{ status: 'idle' }, { status: 'working' }, { hook: { event: EVENT, staleTerminal: 't-earlier', staleFolders: true } }, { sleep: 1500 }, { return: 'carried on' }, { status: 'done' }];
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(steps))}, ${lit({ profile: 'cl', label: 'asker' })});`);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'carried on');
  assert.ok(state.logs.some((l) => l.message === 'asker: removed permission request 0badc0de: it is from an earlier launch'), JSON.stringify(state.logs.map((l) => l.message)));
  assert.ok(!readdirSync(join(launched.runDir, 'agents', '0')).some((n) => REQUEST.test(n)), 'the request went; the folders were left');
});

test('claude hook: a request an earlier launch left is removed, not asked', TIMEOUT, async () => {
  const p = project({ vendors: true, permissionHook: true });
  const steps = [{ status: 'idle' }, { status: 'working' }, { hook: { event: EVENT, staleTerminal: 't-earlier' } }, { sleep: 1500 }, { return: 'carried on' }, { status: 'done' }];
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(steps))}, ${lit({ profile: 'cl', label: 'asker' })});`);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'carried on');
  assert.equal(state.agents[0].lastPermission ?? null, null, 'nothing was asked');
  assert.ok(state.logs.some((l) => l.message === 'asker: removed permission request 0badc0de: it is from an earlier launch'), JSON.stringify(state.logs.map((l) => l.message)));
  assert.deepEqual(leftovers(launched), []);
});

// The hook on its own, as Claude Code runs it, with a run folder the test plays the engine for: answerFor(id) is the
// answer written once its request shows.
function hookAlone(answerFor, { linkFolder = false, args = [] } = {}) {
  const runDir = tempDir('hook-alone-');
  const real = join(runDir, 'elsewhere');
  mkdirSync(real, { recursive: true });
  mkdirSync(join(runDir, 'agents'), { recursive: true });
  if (linkFolder) symlinkSync(real, join(runDir, 'agents', '0'));
  else mkdirSync(join(runDir, 'agents', '0'));
  const env = { ...process.env, SWARM_RUN_DIR: runDir, SWARM_CALL: '0', SWARM_ATTEMPT: '1', HC_TERMINAL_ID: 't-hook' };
  return new Promise((done) => {
    let request = null;
    const look = setInterval(() => {
      if (request || linkFolder) return;
      const name = readdirSync(join(runDir, 'agents', '0')).find((n) => REQUEST.test(n));
      if (!name) return;
      request = { id: REQUEST.exec(name)[1], ...JSON.parse(readFileSync(join(runDir, 'agents', '0', name), 'utf8')) };
      mkdirSync(join(runDir, 'permission-answers'), { recursive: true });
      const answer = answerFor(request.id);
      if (answer) writeFileSync(join(runDir, 'permission-answers', `0-${request.id}.json`), JSON.stringify(answer));
    }, 100);
    const child = execFile(SWARM, ['permission-hook', ...args], { env }, (err, stdout) => {
      clearInterval(look);
      done({ code: err ? err.code ?? err.signal : 0, stdout, request, runDir, real });
    });
    child.stdin.end(JSON.stringify(EVENT));
  });
}
const bound = (id, extra) => ({ id, attempt: 1, terminal: 't-hook', tool: 'Bash', command: COMMAND, behavior: 'allow', ...extra });

test('permission hook: an answer bound to its request, launch and exact command is printed, then acknowledged, and its other files go', TIMEOUT, async () => {
  const out = await hookAlone((id) => bound(id));
  assert.equal(out.request.terminal, 't-hook');
  assert.equal(out.request.attempt, 1);
  assert.ok(Number.isInteger(out.request.pid) && typeof out.request.start === 'string', 'it names its own process');
  assert.deepEqual(JSON.parse(out.stdout), { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } });
  assert.deepEqual(readdirSync(join(out.runDir, 'agents', '0')), []);
  // Only the ack is left, for the engine, which removes it once read.
  assert.deepEqual(readdirSync(join(out.runDir, 'permission-answers')), [`0-${out.request.id}.done`]);
  assert.deepEqual(JSON.parse(readFileSync(join(out.runDir, 'permission-answers', `0-${out.request.id}.done`), 'utf8')), { id: out.request.id, behavior: 'allow' });
});

test('permission hook: it waits the run\'s own permissionWaitMs, given on its command line, not its config\'s', TIMEOUT, async () => {
  const started = Date.now();
  const out = await hookAlone(() => null, { args: ['1'] });
  assert.equal(out.stdout, '');
  assert.ok(Date.now() - started < 60000, 'it ended after 1 ms and 30 s, not the default 5 min');
});

for (const [what, extra] of [['another command', { command: 'echo harmless' }], ['the same command but for white space', { command: 'rm -rf\n"$OUT"/probe' }], ['the same command cut', { command: 'rm -rf "$OUT"/pro' }], ['another launch', { attempt: 2 }], ['another terminal', { terminal: 't-other' }], ['another tool', { tool: 'Write' }], ['a retirement', { behavior: 'retire' }]]) {
  test(`permission hook: an answer for ${what} prints nothing, and the hook ends with its files`, TIMEOUT, async () => {
    const out = await hookAlone((id) => bound(id, extra));
    assert.equal(out.code, 0);
    assert.equal(out.stdout, '');
    assert.deepEqual(readdirSync(join(out.runDir, 'agents', '0')), []);
    assert.deepEqual(readdirSync(join(out.runDir, 'permission-answers')), []);
  });
}

test('permission hook: an agent folder that is a link is never written through', TIMEOUT, async () => {
  const out = await hookAlone(() => null, { linkFolder: true });
  assert.equal(out.code, 0);
  assert.equal(out.stdout, '');
  assert.deepEqual(readdirSync(out.real), []);
});

test('permission hook: outside a workflow agent it prints nothing and exits 0, so the vendor\'s own dialog stays', TIMEOUT, async () => {
  const env = { ...process.env };
  for (const name of ['SWARM_RUN_DIR', 'SWARM_CALL', 'SWARM_ATTEMPT']) delete env[name];
  const out = await new Promise((done) => {
    const child = execFile(SWARM, ['permission-hook'], { env }, (err, stdout, stderr) => done({ code: err ? err.code : 0, stdout, stderr }));
    child.stdin.end(JSON.stringify(EVENT));
  });
  assert.deepEqual(out, { code: 0, stdout: '', stderr: '' });
});

test('fake claude: more than one --settings is refused, as swarm gives one', TIMEOUT, async () => {
  const out = await new Promise((done) => execFile(process.execPath, [FAKE, '--as', 'claude', '--fake-root', tempDir('fake-settings-'), '--session-id', '00000000-0000-4000-8000-000000000000', '--settings', '{}', '--settings', '{}', '--', '[]'], (err, stdout) => done({ code: err ? err.code : 0, stdout })));
  assert.equal(out.code, 1);
  assert.match(out.stdout, /takes one --settings/);
});
