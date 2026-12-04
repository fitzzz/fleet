// fleet amend (D147): a running run's phases that have not started are edited without ending any agent, and the run
// carries on from its cache with the same run id.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { endsIn, engineOf, finished, hc, hcWrapper, launch, launchClosed, project, promptFor, readJournal, readState, returns, rowWhen, startLead, turn, typedSoFar, until } from './harness.mjs';

const TIMEOUT = { timeout: 180000 };
const lit = (value) => JSON.stringify(value);
const META = `export const meta = { name: 'amended', description: 'a run whose later phase is edited', phases: [{ title: 'Gather' }, { title: 'Write' }] };\n`;

// Gather: a quick agent, then one held in flight on a file; Write: one agent, whose prompt the amend changes.
const script = (gate, { write = 'w1', extra = false, gather = 'g1' } = {}) => `${META}
phase('Gather');
const g1 = await agent(${lit(promptFor(returns('G1'), gather))}, { label: 'g1' });
const slow = await agent(${lit(promptFor(turn({ waitFile: gate }, { return: 'SLOW' }), 'slow'))}, { label: 'slow' });
phase('Write');
const w = await agent(${lit(promptFor(returns(write.toUpperCase()), write))}, { label: ${lit(write)} });
${extra ? `const more = await agent(${lit(promptFor(returns('MORE'), 'more'))}, { label: 'more' });\nreturn { g1, slow, w, more };` : 'return { g1, slow, w };'}`;

const started = (journal, label) => journal.filter((r) => r.type === 'started' && r.label === label).length;

test('amend of a phase not started: the agent in flight finishes, is never ended, and the run carries on with the new script from the cache', TIMEOUT, async () => {
  const p = project();
  const gate = p.scratch('gate');
  const launched = await launch(p, script(gate));
  await rowWhen(launched, 1, 'working');
  const edited = p.script('edited.js', `// a comment, and other spacing, before the boundary are not a change\n${script(gate, { write: 'w2', extra: true })}`);
  const out = await p.run(['amend', launched.runId, '--script', edited, '--json']);
  assert.equal(out.code, 0, out.stderr);
  const asked = JSON.parse(out.stdout);
  assert.equal(asked.state, 'waiting');
  assert.equal(asked.boundary, 'Write');
  assert.equal(asked.forced, false);
  // While it waits, status says so, and the agent in flight is still working.
  await until(() => readState(launched.runDir)?.amend, 'the amend in state.json');
  assert.equal((await p.run(['status', launched.runId])).stdout.includes(`amend ${asked.amend}`), true);
  assert.equal(readState(launched.runDir).agents[1].state, 'working');

  writeFileSync(gate, 'go');
  await until(() => readJson(join(launched.runDir, 'amend', `${asked.amend}.status.json`))?.state === 'handed-over', 'the hand-over', 60000);
  const after = await finished(launched);
  assert.equal(after.result.status, 'completed', JSON.stringify(after.result));
  assert.deepEqual(after.result.value, { g1: 'G1', slow: 'SLOW', w: 'W2', more: 'MORE' });
  const journal = readJournal(launched.runDir);
  // The agent in flight ran once, to its end; the old Write agent never started; the new ones ran once each.
  assert.equal(started(journal, 'slow'), 1);
  assert.equal(started(journal, 'w1'), 0);
  assert.equal(started(journal, 'w2'), 1);
  assert.equal(started(journal, 'more'), 1);
  assert.equal(started(journal, 'g1'), 1);
  const amended = journal.find((r) => r.type === 'amended');
  assert.equal(amended.boundary, 'Write');
  assert.equal(amended.forced, false);
  assert.ok(journal.some((r) => r.type === 'phase' && r.title === 'Gather'));
  const states = Object.fromEntries(after.state.agents.map((a) => [a.label, a.state]));
  assert.deepEqual(states, { g1: 'cached', slow: 'cached', w2: 'done', more: 'done' });
  assert.equal(readFileSync(join(launched.runDir, 'script.js'), 'utf8'), readFileSync(edited, 'utf8'));
  assert.equal(JSON.parse(readFileSync(join(launched.runDir, 'run.json'))).id, launched.runId);
});

test('the lead hears one end message, the amended run\'s, and none from the launch that handed over', TIMEOUT, async () => {
  const p = project();
  const gate = p.scratch('gate');
  const input = p.scratch('lead.log');
  const lead = await startLead(p, [{ logInput: input }, { status: 'idle' }]);
  const launched = await launch(p, script(gate), [], { env: { HC_TERMINAL_ID: lead } });
  await rowWhen(launched, 1, 'working');
  const first = engineOf(launched);
  const edited = p.script('edited.js', script(gate, { write: 'w2' }));
  assert.equal((await p.run(['amend', launched.runId, '--script', edited])).code, 0);
  writeFileSync(gate, 'go');
  const after = await finished(launched);
  assert.equal(after.result.status, 'completed');
  assert.equal(after.state.lead, lead);
  assert.notEqual(engineOf(launched), first);
  await until(() => endsIn(input) === 1, 'the end message');
  await launchClosed(first);
  await launchClosed(engineOf(launched));
  await typedSoFar(lead, input);
  assert.equal(endsIn(input), 1);
  const typed = readFileSync(input, 'utf8');
  assert.match(typed, /status="completed"/);
  assert.doesNotMatch(typed, /status="killed"/);
  await hc(['kill', lead]);
});

test('amend that changes a phase already started is refused without --force, and the run goes on unchanged', TIMEOUT, async () => {
  const p = project();
  const gate = p.scratch('gate');
  const launched = await launch(p, script(gate));
  await rowWhen(launched, 1, 'working');
  const edited = p.script('edited.js', script(gate, { gather: 'G1-CHANGED' }));
  const out = await p.run(['amend', launched.runId, '--script', edited]);
  assert.equal(out.code, 1);
  assert.match(out.stderr, /amend refused: it changes the script before phase\('Write'\), the first phase not started \(line \d+/);
  assert.match(out.stderr, /Started phases: Gather/);
  assert.equal(existsSync(join(launched.runDir, 'amend')), false);
  writeFileSync(gate, 'go');
  const after = await finished(launched);
  assert.deepEqual(after.result.value, { g1: 'G1', slow: 'SLOW', w: 'W1' });
  assert.equal(after.journal.some((r) => r.type === 'amended'), false);
});

test('amend --at a later phase lets the phase before it run on, then hands over at its first agent', TIMEOUT, async () => {
  const p = project();
  const gate = p.scratch('gate');
  const launched = await launch(p, script(gate));
  await rowWhen(launched, 1, 'working');
  const edited = p.script('edited.js', script(gate, { write: 'w2' }));
  const out = await p.run(['amend', launched.runId, '--script', edited, '--at', 'Write', '--json']);
  assert.equal(out.code, 0, out.stderr);
  const asked = JSON.parse(out.stdout);
  assert.equal(asked.at, 'Write');
  assert.equal(readState(launched.runDir).amend.latched, false);
  writeFileSync(gate, 'go');
  const after = await finished(launched);
  assert.deepEqual(after.result.value, { g1: 'G1', slow: 'SLOW', w: 'W2' });
  const journal = readJournal(launched.runDir);
  const at = journal.findIndex((r) => r.type === 'amended');
  assert.ok(at > journal.findIndex((r) => r.type === 'phase' && r.title === 'Write'), 'handed over after the script reached Write');
  assert.equal(started(journal, 'w1'), 0);
  // --at a phase that has started is refused.
  const late = await p.run(['amend', launched.runId, '--script', edited, '--at', 'Gather']);
  assert.equal(late.code, 1);
});

test('amend --force re-runs the changed started phase and what follows it', TIMEOUT, async () => {
  const p = project();
  const gate = p.scratch('gate');
  const launched = await launch(p, script(gate));
  await rowWhen(launched, 1, 'working');
  const edited = p.script('edited.js', script(gate, { gather: 'G1-CHANGED' }));
  const out = await p.run(['amend', launched.runId, '--script', edited, '--force', '--json']);
  assert.equal(out.code, 0, out.stderr);
  assert.equal(JSON.parse(out.stdout).forced, true);
  writeFileSync(gate, 'go');
  const after = await finished(launched);
  assert.equal(after.result.status, 'completed');
  const journal = readJournal(launched.runDir);
  assert.equal(journal.find((r) => r.type === 'amended').forced, true);
  // g1 changed, so it and everything after it on its lane run again; slow, in flight at the request, finished first.
  assert.equal(started(journal, 'g1'), 2);
  assert.equal(started(journal, 'slow'), 2);
  assert.equal(journal.filter((r) => r.type === 'failed').length, 0);
});

test('a hand-over whose resume fails is taken back: the run carries on with its own script, and nothing was lost', TIMEOUT, async () => {
  const p = project();
  const gate = p.scratch('gate');
  const marker = p.scratch('no-engine');
  // From the marker on, no new engine can start, so the resume the hand-over runs fails after its checks.
  const FLEET_HC = hcWrapper(p, `if [ "$1" = run ] && [ -e ${JSON.stringify(marker)} ]; then case "$*" in *role=engine*) echo '{"error":{"kind":"unavailable","message":"not now"}}' >&2; exit 3;; esac; fi`);
  const launched = await launch(p, script(gate), [], { env: { FLEET_HC } });
  await rowWhen(launched, 1, 'working');
  const first = engineOf(launched);
  writeFileSync(marker, '');
  const edited = p.script('edited.js', script(gate, { write: 'w2' }));
  const out = await p.run(['amend', launched.runId, '--script', edited, '--json']);
  assert.equal(out.code, 0, out.stderr);
  const { amend: id } = JSON.parse(out.stdout);
  writeFileSync(gate, 'go');
  const after = await finished(launched);
  assert.equal(after.result.status, 'completed', JSON.stringify(after.result));
  assert.deepEqual(after.result.value, { g1: 'G1', slow: 'SLOW', w: 'W1' });
  assert.equal(engineOf(launched), first);
  const status = readJson(join(launched.runDir, 'amend', `${id}.status.json`));
  assert.equal(status.state, 'failed');
  assert.match(status.reason, /not handed over: the resume failed/);
  assert.match(readFileSync(join(launched.runDir, 'script.js'), 'utf8'), /label: "w1"/);
  assert.equal(started(readJournal(launched.runDir), 'slow'), 1);
});

test('a cancelled amend starts the agents it held, and the run ends on its own script', TIMEOUT, async () => {
  const p = project();
  const gate = p.scratch('gate');
  const launched = await launch(p, script(gate));
  await rowWhen(launched, 1, 'working');
  const edited = p.script('edited.js', script(gate, { write: 'w2' }));
  assert.equal((await p.run(['amend', launched.runId, '--script', edited])).code, 0);
  // A second amend while one waits is refused.
  const second = await p.run(['amend', launched.runId, '--script', edited]);
  assert.equal(second.code, 1);
  assert.match(second.stderr, /already has amend \w+ waiting/);
  const cancelled = await p.run(['amend', launched.runId, '--cancel', '--json']);
  assert.equal(cancelled.code, 0, cancelled.stderr);
  assert.equal(JSON.parse(cancelled.stdout).state, 'cancelled');
  writeFileSync(gate, 'go');
  const after = await finished(launched);
  assert.deepEqual(after.result.value, { g1: 'G1', slow: 'SLOW', w: 'W1' });
  assert.equal(after.journal.some((r) => r.type === 'amended'), false);
});

test('a held agent is not started while the amend waits, and the agents running are never ended', TIMEOUT, async () => {
  const p = project();
  const gate = p.scratch('gate');
  // Two agents in flight at once in Gather, then Write; the amend arrives while both run.
  const two = (write) => `${META}
phase('Gather');
const [a, b] = await parallel([
  () => agent(${lit(promptFor(turn({ waitFile: gate }, { return: 'A' }), 'a'))}, { label: 'a' }),
  () => agent(${lit(promptFor(turn({ waitFile: `${gate}-b` }, { return: 'B' }), 'b'))}, { label: 'b' }),
]);
phase('Write');
return { a, b, w: await agent(${lit(promptFor(returns(write), write))}, { label: ${lit(write)} }) };`;
  const launched = await launch(p, two('w1'));
  await rowWhen(launched, 0, 'working');
  await rowWhen(launched, 1, 'working');
  const edited = p.script('edited.js', two('w2'));
  assert.equal((await p.run(['amend', launched.runId, '--script', edited])).code, 0);
  writeFileSync(gate, 'go');
  await rowWhen(launched, 0, 'done');
  // One still runs: no hand-over yet, and nothing was ended.
  await new Promise((done) => setTimeout(done, 500));
  assert.equal(readState(launched.runDir).agents[1].state, 'working');
  assert.equal(readState(launched.runDir).status, 'running');
  writeFileSync(`${gate}-b`, 'go');
  const after = await finished(launched);
  assert.deepEqual(after.result.value, { a: 'A', b: 'B', w: 'w2' });
  const journal = readJournal(launched.runDir);
  assert.equal(journal.filter((r) => r.type === 'failed').length, 0);
  assert.equal(started(journal, 'a'), 1);
  assert.equal(started(journal, 'b'), 1);
});

test('amend checks the run and the script before anything is sent', TIMEOUT, async () => {
  const p = project();
  const gate = p.scratch('gate');
  const launched = await launch(p, script(gate));
  await rowWhen(launched, 1, 'working');
  const broken = p.script('broken.js', `${META}\nconst x = Date.now();\nreturn x;`);
  const bad = await p.run(['amend', launched.runId, '--script', broken]);
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /Date\.now/);
  assert.equal((await p.run(['amend', launched.runId])).code, 1);
  // fleet script prints the running script, and --edit-copy makes a draft beside it to edit.
  const path = (await p.run(['script', launched.runId])).stdout.trim();
  assert.equal(path, join(launched.runDir, 'script.js'));
  const draft = (await p.run(['script', launched.runId, '--edit-copy'])).stdout.trim();
  assert.equal(readFileSync(draft, 'utf8'), readFileSync(path, 'utf8'));
  assert.deepEqual(readdirSync(join(launched.runDir, 'amend')), ['draft.js']);
  writeFileSync(gate, 'go');
  await finished(launched);
  // A run that is not running is changed with resume --script, as the refusal says.
  const ended = await p.run(['amend', launched.runId, '--script', draft]);
  assert.equal(ended.code, 1);
  assert.match(ended.stderr, /is not running.*resume/);
});

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}
