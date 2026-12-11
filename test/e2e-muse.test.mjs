// muse agents end to end (D71), with the fake agent writing muse 1.4.15's own session folder, lock and records: the argv
// and env a real one gets, tokens and the model, a stall, a tool or background task that holds the stall timer off, a
// resume whose prompt is typed once muse is ready, readOnly by instruction, and a usage limit on its own login.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { META, finished, launch, project, promptFor, readLines, returns, turn } from './harness.mjs';

const TIMEOUT = { timeout: 180000 };
const lit = (value) => JSON.stringify(value);
const starts = (p) => readLines(join(p.dir, 'argv.jsonl')).filter((s) => s.as === 'muse' && !s.argv.includes('usage'));

test('muse: an agent runs with approvals to a person, memory and personal skill discovery off, and returns with tokens and model', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const envs = p.scratch('env');
  const envNames = ['MUSE_EXPERIMENTAL_MEMORY', 'MUSE_EXPERIMENTAL_FOREIGN_PERSONAL_CONTEXT_KILL', 'TBH_USER_SKILLS_HOME', 'TMPDIR'];
  const steps = turn(...envNames.map((envName) => ({ envTo: envs, envName })), { say: 'reading', tokens: 40 }, { return: 'hello' });
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(steps))}, { model: 'muse-ember-1.0', effort: 'low', label: 'm' });`);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'hello');
  const [row] = state.agents;
  assert.equal(row.runnerKind, 'muse');
  assert.equal(row.ranModel, 'muse-ember-1.0');
  // The fake's replies have 900 input tokens, the cached part among them.
  assert.equal(row.tokens, 900 + 40);
  const [start] = starts(p);
  assert.deepEqual(start.argv.slice(start.argv.indexOf('--approval-mode'), start.argv.indexOf('--approval-mode') + 4), ['--approval-mode', 'on-request', '--approval-judge', 'off']);
  assert.ok(start.argv.includes('--trust-workspace'));
  assert.deepEqual(readFileSync(envs, 'utf8').trim().split('\n'), ['0', '1', '/dev/null', join(launched.runDir, 'agents', '0')]);
  assert.match((await p.run(['status', launched.runId])).stdout, /\n {3}0 done {6}muse {4}#1 m  muse-ember-1\.0  940 tokens\n/);
});

test('muse: a stalled agent starts over; a tool in flight and a background command hold the stall timer off', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const stuck = [{ status: 'idle' }, { status: 'working' }, { say: 'thinking', tokens: 60 }, { freeze: true }];
  const busy = turn({ toolOpen: 'a' }, { sleep: 1500 }, { toolClose: 'a' }, { return: 'tool done' });
  // Its turn ends with the command running, and muse starts a new turn when it ends (measured).
  const waits = [{ status: 'idle' }, { status: 'working' }, { background: 'task-bg' }, { status: 'done' }, { sleep: 1500 }, { taskEnded: 'task-bg' }, { status: 'working' }, { return: 'task done' }, { status: 'done' }];
  const launched = await launch(p, `${META()}return await parallel([
  () => agent(${lit(promptFor({ attempts: { 1: stuck, 2: returns('again') } }))}, { profile: 'mu', label: 'stuck', stallMs: 500 }),
  () => agent(${lit(promptFor(busy))}, { profile: 'mu', label: 'busy', stallMs: 500 }),
  () => agent(${lit(promptFor(waits))}, { profile: 'mu', label: 'waits', stallMs: 500 }),
]);`);
  const { result, state } = await finished(launched);
  assert.deepEqual(result.value, ['again', 'tool done', 'task done']);
  const byLabel = Object.fromEntries(state.agents.map((a) => [a.label, a]));
  assert.equal(byLabel.stuck.attempt, 2);
  assert.equal(byLabel.busy.attempt, 1);
  assert.equal(byLabel.waits.attempt, 1);
  assert.ok(!state.logs.some((l) => /"(busy|waits)" stalled|waits: ended its turn without a return/.test(l.message)), JSON.stringify(state.logs));
});

test('muse: an agent whose terminal ends is resumed with `muse resume <id>`, and its prompt is typed once muse is ready', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const steps = { fresh: [{ status: 'idle' }, { status: 'working' }, { say: 'half way', tokens: 50 }, { exit: 0 }], resume: [{ status: 'working' }, { say: 'rest', tokens: 20 }, { return: 'resumed' }, { status: 'done' }] };
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(steps))}, { profile: 'mu' });`);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'resumed', JSON.stringify(state.logs));
  const [first, second] = starts(p);
  assert.ok(!first.argv.includes('resume'));
  const id = second.argv[second.argv.indexOf('resume') + 1];
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-7/);
  assert.notEqual(second.argv.at(-1).slice(0, 4), 'Your');
  assert.equal(state.agents[0].tokens, 900 + 20);
  const session = readLines(join(p.dir, '.local', 'share', 'muse', 'sessions', ...new Date().toISOString().slice(0, 10).split('-'), id, 'session.jsonl'));
  const prompts = session.filter((r) => r.payload?.event?.kind === 'started').map((r) => r.payload.event.prompt);
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /^Your terminal closed before you delivered your result/);
});

test('muse: readOnly runs it as a normal agent, says so once, and its brief tells it it is read-only', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(returns('looked')))}, { profile: 'mu', label: 'ro', readOnly: true });`);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'looked');
  assert.ok(state.logs.some((l) => l.message === 'flagged: readOnly on muse is by instruction only: its agents\' brief says they are read-only, and nothing stops them writing'), JSON.stringify(state.logs));
  assert.match(readFileSync(join(launched.runDir, 'agents', '0', 'brief.md'), 'utf8'), /- This task is read-only\./);
  const [start] = starts(p);
  assert.ok(start.argv.includes('--approval-mode'), 'normal permissions');
});

test('muse: a usage limit on its own login waits for the reset `muse usage` gives, then carries on the same session', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const resetAt = Date.now() + 2500;
  writeFileSync(join(p.dir, 'muse-usage.json'), JSON.stringify({ allowance: { tier: 'pro', weekly: { resetsAtMs: Date.now() + 86400000, usedPercent: 40 }, window: { resetsAtMs: resetAt, usedPercent: 100 } } }));
  const steps = { fresh: [{ status: 'idle' }, { status: 'working' }, { say: 'start', tokens: 60 }, { limit: 'quota' }, { status: 'done' }], resume: [{ status: 'working' }, { return: 'after the reset' }, { status: 'done' }] };
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(steps))}, { profile: 'mu', label: 'lim' });`);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'after the reset');
  const logs = state.logs.map((l) => l.message);
  assert.ok(logs.some((m) => m.includes(`[lim] muse's own login is at a usage limit; waiting until ${new Date(resetAt + 50).toISOString()}`)), JSON.stringify(logs));
  assert.ok(starts(p)[1].argv.includes('resume'));
});
