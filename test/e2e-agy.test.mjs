// agy agents end to end (D70), with the fake agent writing agy 1.5.5's own log and transcript: the argv a real one gets,
// tokens and the model on the row, a stall, a tool or background task that holds the stall timer off, a resume of the
// same conversation, and a usage limit on its own login that waits for the reset its usage command gives.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { META, finished, launch, project, promptFor, readJournal, readLines, returns, turn } from './harness.mjs';
import { fleetCommand } from '../src/config.mjs';

const TIMEOUT = { timeout: 180000 };
const lit = (value) => JSON.stringify(value);
const starts = (p) => readLines(join(p.dir, 'argv.jsonl')).filter((s) => s.as === 'agy' && !s.argv.includes('-p'));

test('agy: an agent runs as fleet-worker in auto mode, returns, and its row has agy\'s tokens and the model that ran', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(returns('hello', { say: 'reading', tokens: 40 })))}, { model: 'gemini-3.8-flash-low', label: 'g' });`);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'hello');
  const [row] = state.agents;
  assert.equal(row.runnerKind, 'agy');
  assert.equal(row.effort, 'low');
  assert.equal(row.ranModel, 'gemini-3.8-flash-low');
  // The fake's replies have 900 input and 100 cached tokens: the last one's context, as Claude Code counts an agent's.
  assert.equal(row.tokens, 900 + 100 + 40);
  const [start] = starts(p);
  const dir = join(launched.runDir, 'agents', '0');
  assert.deepEqual(start.argv.slice(start.argv.indexOf('--mode'), start.argv.indexOf('--mode') + 2), ['--mode', 'auto']);
  assert.equal(start.argv[start.argv.indexOf('--agent') + 1], 'fleet-worker');
  assert.ok(start.argv.includes(dir), 'its own folder is added');
  assert.match(start.argv[start.argv.indexOf('--log-file') + 1], new RegExp(`^${dir}/agy-1-\\d+\\.log$`));
  assert.match(readFileSync(join(dir, '.agents', 'agents', 'fleet-worker.md'), 'utf8'), /^---\nname: fleet-worker\n[\s\S]*inheritMcp: false\n[\s\S]*hooks: \[\]\n---\n/);
  assert.equal(readJournal(launched.runDir).find((r) => r.type === 'result').ranModel, 'gemini-3.8-flash-low');
  // swarm status shows them too, as the panel does.
  assert.match((await p.run(['status', launched.runId])).stdout, /\n {3}0 done {6}agy {5}#1 g  gemini-3\.8-flash-low  1040 tokens\n/);
});

test('agy: a stalled agent starts over; a tool in flight and a background task hold the stall timer off', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const stuck = [{ status: 'idle' }, { status: 'working' }, { say: 'thinking', tokens: 60 }, { freeze: true }];
  const busy = turn({ toolOpen: 'a' }, { sleep: 1500 }, { toolClose: 'a' }, { return: 'tool done' });
  // Its turn ends with its background task running, and agy starts a new turn when the task ends.
  const waits = [{ status: 'idle' }, { status: 'working' }, { background: 'c1/task-3' }, { status: 'done' }, { sleep: 1500 }, { taskEnded: 'c1/task-3' }, { status: 'working' }, { return: 'task done' }, { status: 'done' }];
  const launched = await launch(p, `${META()}return await parallel([
  () => agent(${lit(promptFor({ attempts: { 1: stuck, 2: returns('again') } }))}, { profile: 'ag', label: 'stuck', stallMs: 500 }),
  () => agent(${lit(promptFor(busy))}, { profile: 'ag', label: 'busy', stallMs: 500 }),
  () => agent(${lit(promptFor(waits))}, { profile: 'ag', label: 'waits', stallMs: 500 }),
]);`);
  const { result, state } = await finished(launched);
  assert.deepEqual(result.value, ['again', 'tool done', 'task done']);
  const byLabel = Object.fromEntries(state.agents.map((a) => [a.label, a]));
  assert.equal(byLabel.stuck.attempt, 2);
  assert.ok(state.logs.some((l) => /\[stall\] agent "stuck" stalled/.test(l.message)), JSON.stringify(state.logs));
  assert.equal(byLabel.busy.attempt, 1);
  assert.equal(byLabel.waits.attempt, 1);
  assert.ok(!state.logs.some((l) => /"(busy|waits)" stalled|waits: ended its turn without a return/.test(l.message)), JSON.stringify(state.logs));
});

test('agy: an agent whose terminal ends carries on its conversation with --conversation, and its tokens go on', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const steps = { fresh: [{ status: 'idle' }, { status: 'working' }, { say: 'half way', tokens: 50 }, { exit: 0 }], resume: returns('resumed', { say: 'rest', tokens: 20 }) };
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(steps))}, { profile: 'ag' });`);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'resumed');
  const [first, second] = starts(p);
  assert.ok(!first.argv.includes('--conversation'));
  const id = second.argv[second.argv.indexOf('--conversation') + 1];
  assert.match(id, /^[0-9a-f-]{36}$/);
  assert.match(second.argv.at(-1), /^Your terminal closed before you delivered your result/);
  // One conversation, read on from where the first start left it.
  assert.equal(state.agents[0].tokens, 1000 + 20);
  const transcript = join(p.dir, '.gemini', 'antigravity-cli', 'brain', id, '.system_generated', 'logs', 'transcript.jsonl');
  assert.equal(readLines(transcript).filter((r) => r.type === 'USER_INPUT').length, 2);
  assert.ok(state.logs.some((l) => /terminal ended without a return; resuming its conversation/.test(l.message)), JSON.stringify(state.logs));
});

test('agy: a usage limit on its own login waits for the reset agy\'s usage gives, then carries on the same conversation', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const resetAt = new Date(Date.now() + 2500).toISOString();
  writeFileSync(join(p.dir, 'agy-usage.json'), JSON.stringify([
    { name: 'Gemini Models', buckets: [{ id: 'gemini-weekly', remaining_fraction: 0.4, reset_time: '2099-01-01T00:00:00Z' }, { id: 'gemini-5h', remaining_fraction: 0, reset_time: resetAt }] },
    { name: 'Claude and GPT models', buckets: [{ id: '3p-5h', remaining_fraction: 0, reset_time: '2099-01-01T00:00:00Z' }] },
  ]));
  const steps = { fresh: [{ status: 'idle' }, { status: 'working' }, { say: 'start', tokens: 60 }, { limit: 'quota' }, { status: 'done' }], resume: returns('after the reset') };
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(steps))}, { profile: 'ag', label: 'lim' });`);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'after the reset');
  const logs = state.logs.map((l) => l.message);
  assert.ok(logs.some((m) => /\[lim\] usage limit on agy:native: You have exhausted your quota on this model\./.test(m)), JSON.stringify(logs));
  assert.ok(logs.some((m) => m.includes(`[lim] agy's own login is at a usage limit; waiting until ${new Date(Date.parse(resetAt) + 50).toISOString()}`)), JSON.stringify(logs));
  const [, second] = starts(p);
  assert.ok(second.argv.includes('--conversation'));
  assert.match(second.argv.at(-1), /^Your session stopped at a usage limit and waited for it to reset/);
  assert.ok(existsSync(join(launched.runDir, 'agents', '0')));
  assert.equal(readdirSync(join(launched.runDir, 'agents', '0')).filter((f) => /^agy-1-\d+\.log$/.test(f)).length, 2, 'each start has a log of its own');
});

test('agy: a model agy does not know runs its default; the row has the model that ran, and the run says so', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(returns('ran anyway')))}, { runner: 'agy', model: 'gemini-0-bogus-medium', label: 'bogus' });`);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'ran anyway');
  assert.equal(state.agents[0].ranModel, 'gemini-4-carbon-medium');
  assert.ok(state.logs.some((l) => l.message === 'bogus: flagged: agy does not know model gemini-0-bogus-medium and ran its own default, gemini-4-carbon-medium, instead'), JSON.stringify(state.logs));
});

// As an agy agent with no network ended (live run wf_077f38cdbdbd): the error row, and the same words as its status.
test('agy: an error row that every continue meets fails the agent with its words, and swarm status says them once', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const words = 'failed to construct executor: plan model not specified; you must specify a valid model';
  const steps = [{ status: 'idle' }, { status: 'working' }, { apiError: 'agy', text: words }, { status: 'error', msg: words }];
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(steps))}, { profile: 'ag', label: 'offline' });`);
  const { result, state } = await finished(launched);
  assert.equal(result.value, null);
  assert.equal(state.agents[0].state, 'failed');
  assert.equal(state.agents[0].error, `${words} (still failing after 5 continues in a row)`);
  const out = (await p.run(['status', launched.runId])).stdout;
  const row = out.split('\n').find((line) => line.startsWith('   0 '));
  assert.equal(row.split(words).length - 1, 1, out);
});

// agy 1.5.5's own words for busy servers (its binary); Fitz decided they wait a minute and carry on (D76).
const BUSY = 'Our servers are experiencing high traffic right now, please try again in a minute.';

test('agy: busy servers wait a minute and the agent carries on its conversation, not failed and not a limit', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const steps = { fresh: [{ status: 'idle' }, { status: 'working' }, { say: 'start', tokens: 40 }, { apiError: 'busy', text: BUSY }, { status: 'done' }], resume: returns('carried on') };
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(steps))}, { profile: 'ag', label: 'busy' });`);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'carried on');
  assert.equal(state.agents[0].state, 'done');
  const logs = state.logs.map((l) => l.message);
  assert.ok(logs.includes(`[busy] servers busy: ${BUSY} Waiting 0s, then continuing (continue 1 of 5 in a row)`), JSON.stringify(logs));
  assert.ok(!logs.some((m) => m.startsWith('[busy]') && /usage limit|login rejected|failed/.test(m)), JSON.stringify(logs));
  const [, second] = starts(p);
  assert.ok(second.argv.includes('--conversation'));
  assert.match(second.argv.at(-1), /^Your session stopped because the servers were busy, and waited a minute\./);
});

test('agy: servers busy six times in a row fail the agent with their words; the five before are waited out', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const busy = [{ status: 'idle' }, { status: 'working' }, { apiError: 'busy', text: BUSY }, { status: 'done' }];
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor({ fresh: busy, resume: busy }))}, { profile: 'ag', label: 'jammed' });`);
  const { result, state } = await finished(launched);
  assert.equal(result.value, null);
  assert.equal(state.agents[0].state, 'failed');
  assert.equal(state.agents[0].error, `${BUSY} (still failing after 5 continues in a row)`);
  assert.equal(state.logs.filter((l) => l.message.startsWith('[jammed] servers busy:')).length, 5);
  assert.equal(starts(p).length, 6);
});

// D81: agy says "Sign in required" for about a second at every start while its login loads (run wf_9fabcc6b784a); a
// sign-in is told only once it has lasted.
test('agy: a sign-in shown for a moment at the start tells the lead nothing, one that lasts does', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const blip = [{ status: 'idle' }, { status: 'blocked', kind: 'auth', msg: 'Sign in required' }, { status: 'working' }, { return: 'went on' }, { status: 'done' }];
  const lasts = [{ status: 'idle' }, { status: 'blocked', kind: 'auth', msg: 'Sign in required' }, { sleep: 1500 }, { status: 'working' }, { return: 'signed in' }, { status: 'done' }];
  const launched = await launch(p, `${META()}return await parallel([
  () => agent(${lit(promptFor(blip))}, { profile: 'ag', label: 'blip' }),
  () => agent(${lit(promptFor(lasts))}, { profile: 'ag', label: 'lasts' }),
]);`);
  const { result } = await finished(launched);
  assert.deepEqual(result.value, ['went on', 'signed in']);
  const told = existsSync(join(launched.runDir, 'attention.txt')) ? readFileSync(join(launched.runDir, 'attention.txt'), 'utf8') : '';
  assert.match(told, /agent="lasts"[\s\S]*\(auth: Sign in required\)/);
  assert.doesNotMatch(told, /agent="blip"/);
});

test('agy: an agent calls swarm through node\'s own path, in its brief and its allow rules, as agy\'s shell has no node (D83)', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(returns('ok')))}, { profile: 'ag', label: 'n', helpers: true });`);
  const { result } = await finished(launched);
  assert.equal(result.value, 'ok');
  const command = fleetCommand('agy');
  assert.ok(command.startsWith(`${process.execPath} `), command);
  const brief = readFileSync(join(launched.runDir, 'agents', '0', 'brief.md'), 'utf8');
  assert.ok(brief.includes(`${command} return <<'FLEET_EOF'`) && brief.includes(`${command} helper <<'FLEET_EOF'`), brief);
  const start = readLines(join(p.dir, 'argv.jsonl')).find((s) => s.as === 'agy');
  const allow = JSON.parse(start.argv[start.argv.indexOf('--settings') + 1]).permissions.allow;
  assert.deepEqual(allow.filter((rule) => rule.startsWith('command(')), [`command(${command} return)`, `command(${command} helper)`]);
});

test('agy: accounts are refused at the call, since agy runs on its own login', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const launched = await launch(p, `${META()}return await agent('x', { profile: 'ag', accounts: ['a1'] });`);
  const { result } = await finished(launched);
  assert.match(JSON.stringify(result), /accounts needs a claude or codex runner; agy runs on its own login/);
});
