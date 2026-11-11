// Permission prompts (D56): the lead answers with swarm approve or deny, swarm refuses one nobody answers, and a late
// answer fails cleanly. The fake agent draws and answers the prompts as the real Claude Code, Codex, agy and muse do.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { META, finished, launch, project, promptFor, readLines, readState, until } from './harness.mjs';

const TIMEOUT = { timeout: 180000 };
const lit = (value) => JSON.stringify(value);
const COMMAND = 'OUT="$PWD/probe-out" && mkdir -p "$OUT" && rm -f "$OUT"/*';
const REASON = 'Dangerous rm operation on possibly-empty variable path';

// An agent that asks once, then returns what the prompt's outcome was.
function asking(p, vendor, extra = {}, after = []) {
  const log = p.scratch(`outcome-${vendor}.jsonl`);
  const steps = [{ status: 'idle' }, { status: 'working' }, { permission: { vendor, command: COMMAND, reason: REASON, logTo: log, ...extra } }, ...after, { return: 'carried on' }, { status: 'done' }];
  const source = `${META()}return await agent(${lit(promptFor(steps))}, ${lit({ profile: { claude: 'cl', codex: 'cx', agy: 'ag', muse: 'mu' }[vendor], label: 'asker' })});`;
  return { log, source };
}
const pending = (launched) => until(() => readState(launched.runDir)?.agents[0]?.permission, 'the prompt to be recognised');
const attention = (launched) => (existsSync(join(launched.runDir, 'attention.txt')) ? readFileSync(join(launched.runDir, 'attention.txt'), 'utf8') : '');

for (const vendor of ['claude', 'codex', 'agy', 'muse']) {
  // muse's prompt gives no reason (D71).
  const reasoned = vendor !== 'muse';
  test(`${vendor}: the lead is told the command and the reason, and swarm approve answers Yes once`, TIMEOUT, async () => {
    const p = project({ vendors: true });
    const { log, source } = asking(p, vendor);
    const launched = await launch(p, source);
    const row = await pending(launched);
    assert.equal(row.command, COMMAND);
    assert.equal(row.reason, reasoned ? REASON : null);
    await until(() => attention(launched).includes('state="permission"'), 'the attention message');
    const told = attention(launched);
    assert.ok(told.includes(COMMAND), told);
    assert.match(told, new RegExp(`swarm approve ${launched.runId} 0`));
    assert.match(told, new RegExp(`swarm deny ${launched.runId} 0`));
    if (reasoned) assert.match(told, /Dangerous rm operation/);
    const status = await p.run(['status', launched.runId]);
    assert.match(status.stdout, /asks to run/);
    if (reasoned) assert.match(status.stdout, /reason: Dangerous rm operation/);
    const answered = await p.run(['approve', launched.runId, '0']);
    assert.equal(answered.code, 0, answered.stderr);
    assert.match(answered.stdout, /approved/);
    const { result, state } = await finished(launched);
    assert.equal(result.value, 'carried on');
    assert.deepEqual(readLines(log).map((r) => r.outcome), ['approved']);
    assert.equal(state.agents[0].permission, null);
    assert.equal(state.agents[0].lastPermission.outcome, 'approved by the lead');
    // Approved, so there is nothing to answer any more, and a late answer says so.
    const late = await p.run(['deny', launched.runId, '0']);
    assert.notEqual(late.code, 0);
  });

  test(`${vendor}: swarm deny passes the reason on and the agent carries on`, TIMEOUT, async () => {
    const p = project({ vendors: true });
    const { log, source } = asking(p, vendor);
    const launched = await launch(p, source);
    await pending(launched);
    const answered = await p.run(['deny', launched.runId, '0', 'write to a temp folder instead']);
    assert.equal(answered.code, 0, answered.stderr);
    const { result, state } = await finished(launched);
    assert.equal(result.value, 'carried on');
    const [only, ...more] = readLines(log);
    assert.equal(more.length, 0);
    assert.equal(only.outcome, 'denied');
    assert.match(only.text, /Refused by the person running this workflow: write to a temp folder instead\. Do the task another way, without this command, and carry on\./);
    // No nudge: the agent never ended its work without a result.
    assert.ok(!state.logs.some((l) => /nudged/.test(l.message)), JSON.stringify(state.logs));
    assert.equal(state.agents[0].lastPermission.outcome, 'refused by the lead');
  });

  test(`${vendor}: with no answer in recovery.permissionWaitMs swarm refuses it, never approves, and the lead gets a plain notice`, TIMEOUT, async () => {
    const p = project({ vendors: true, recovery: { permissionWaitMs: 1500 } });
    const { log, source } = asking(p, vendor);
    const launched = await launch(p, source);
    const { result, state } = await finished(launched);
    assert.equal(result.value, 'carried on');
    const [only] = readLines(log);
    assert.equal(only.outcome, 'denied');
    assert.match(only.text, /Nobody answered this permission prompt in 2 s, so it was refused/);
    assert.match(attention(launched), /"asker": no answer in 2 s, refused OUT=/);
    assert.ok(state.logs.some((l) => /flagged: no answer in 2 s to the permission prompt/.test(l.message)), JSON.stringify(state.logs));
    assert.equal(state.agents[0].lastPermission.outcome, 'refused by swarm after 2 s with no answer');
  });
}

test('claude: when Claude Code refuses it by itself first, the lead is told plainly and a late approve fails saying so', TIMEOUT, async () => {
  const p = project({ vendors: true });
  // The agent waits after the refusal, so the run is still going when the late approve arrives.
  const gate = p.scratch('gate');
  const { log, source } = asking(p, 'claude', { autoBlockMs: 1500 }, [{ waitFile: gate }]);
  const launched = await launch(p, source);
  await pending(launched);
  await until(() => readState(launched.runDir)?.agents[0]?.lastPermission, 'the prompt to end');
  const late = await p.run(['approve', launched.runId, '0']);
  writeFileSync(gate, 'go');
  assert.notEqual(late.code, 0);
  assert.match(late.stderr, /not waiting on a permission prompt any more: Claude Code refused it by itself after 2 s with no answer/);
  const { result } = await finished(launched);
  assert.equal(result.value, 'carried on');
  assert.deepEqual(readLines(log).map((r) => r.outcome), ['auto-blocked']);
  const told = attention(launched);
  assert.match(told, /Claude Code refuses it by itself at about/);
  assert.match(told, /"asker": no answer in 2 s, so Claude Code refused OUT=.* itself; it carried on\./);
});

test('a blocked agent swarm does not recognise keeps the old message, and approve and deny refuse it', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const gate = p.scratch('gate');
  const steps = [{ status: 'idle' }, { status: 'working' }, { status: 'blocked', kind: 'permission', msg: 'may I?' }, { waitFile: gate }, { status: 'working' }, { return: 'x' }, { status: 'done' }];
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(steps))}, ${lit({ profile: 'cl', label: 'asker' })});`);
  await until(() => attention(launched).includes('state="blocked"'), 'the attention message');
  assert.match(attention(launched), /hc send --force/);
  for (const op of ['approve', 'deny']) {
    const out = await p.run([op, launched.runId, '0']);
    assert.notEqual(out.code, 0);
    assert.match(out.stderr, /does not recognise as a permission prompt/);
  }
  const { writeFileSync } = await import('node:fs');
  writeFileSync(gate, 'go');
  assert.equal((await finished(launched)).result.value, 'x');
});
