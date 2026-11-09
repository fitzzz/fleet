import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { META, agentTerminals as agentTerminalsOf, engineOf, finished, hc, hcWrapper, launch, project, promptFor, readJournal, readState, returns, rowWhen, startedSinceResume, statesOf, turn, until } from './harness.mjs';

const TIMEOUT = { timeout: 180000 };
const lit = (value) => JSON.stringify(value);

async function resume(p, launched, ...flags) {
  const out = await p.run(['resume', launched.runId, ...flags]);
  assert.equal(out.code, 0, out.stderr);
  return JSON.parse(out.stdout);
}

test('full cache hit spends no new terminal', TIMEOUT, async () => {
  const p = project();
  const marks = p.scratch('marks');
  const body = `${META()}
const a = await agent(${lit(promptFor(returns('A', { writeFile: `${marks}/a` })))}, { label: 'a' });
const [b, c] = await parallel([
  () => agent(${lit(promptFor(returns('B')))}, { label: 'b' }),
  () => agent(${lit(promptFor(returns({ v: 1 })))}, { label: 'c', schema: { type: 'object' } }),
]);
const d = await pipeline([1], () => agent(${lit(promptFor(returns('D')))}, { label: 'd' }));
return { a, b, c, d };`;
  const launched = await launch(p, body);
  const first = await finished(launched);
  assert.equal(first.result.status, 'completed');
  const agentTerminals = async () => (await agentTerminalsOf(launched.runId, true)).length;
  const before = await agentTerminals();

  const again = await resume(p, launched);
  assert.equal(again.runId, launched.runId);
  const second = await finished(again);
  assert.deepEqual(second.result.value, first.result.value);
  assert.deepEqual(startedSinceResume(second.journal), []);
  assert.ok(second.state.agents.every((row) => row.state === 'cached'), JSON.stringify(second.state.counts));
  assert.equal(second.state.counts.cached, 4);
  assert.equal(await agentTerminals(), before);
  assert.equal(readdirSync(marks).length, 1);
});

test('a changed prompt re-runs only its lane and descendants; siblings stay cached', TIMEOUT, async () => {
  const p = project();
  const script = (changed) => `${META()}
const root = await agent(${lit(promptFor(returns('root')))}, { label: 'root' });
const slots = await parallel([
  async () => {
    const one = await agent(${lit(promptFor(returns('a1'), changed ? 'CHANGED' : 'a1'))}, { label: 'a1' });
    return [one, await agent(${lit(promptFor(returns('a2'), 'a2'))}, { label: 'a2' })];
  },
  async () => {
    const one = await agent(${lit(promptFor(returns('b1'), 'b1'))}, { label: 'b1' });
    return [one, await agent(${lit(promptFor(returns('b2'), 'b2'))}, { label: 'b2' })];
  },
  () => pipeline(['x'], () => agent(${lit(promptFor(returns('c1'), 'c1'))}, { label: 'c1' }), () => agent(${lit(promptFor(returns('c2'), 'c2'))}, { label: 'c2' })),
]);
const tail = await agent(${lit(promptFor(returns('tail')))}, { label: 'tail' });
return { root, slots, tail };`;
  const launched = await launch(p, script(false));
  const first = await finished(launched);
  assert.equal(first.result.status, 'completed');

  const edited = p.script('edited.js', script(true));
  const second = await finished(await resume(p, launched, '--script', edited));
  assert.equal(second.result.status, 'completed');
  assert.deepEqual(startedSinceResume(second.journal).sort(), ['a1', 'a2', 'tail']);
  const states = Object.fromEntries(second.state.agents.map((a) => [a.label, a.state]));
  assert.deepEqual(states, { root: 'cached', a1: 'done', a2: 'done', b1: 'cached', b2: 'cached', c1: 'cached', c2: 'cached', tail: 'done' });
  assert.equal(readFileSync(edited, 'utf8').includes('CHANGED'), true);
});

test('an agent cut off in flight re-runs, without diverging its lane', TIMEOUT, async () => {
  const p = project();
  const gate = p.scratch('gate');
  const source = `${META()}
const first = await agent(${lit(promptFor(returns('first')))}, { label: 'first' });
const cut = agent(${lit(promptFor(turn({ waitFile: gate }, { return: 'cut' })))}, { label: 'cut' });
const later = await agent(${lit(promptFor(returns('later')))}, { label: 'later' });
return { first, cut: await cut, later };`;
  const launched = await launch(p, source);
  await until(() => readState(launched.runDir)?.agents.find((a) => a.label === 'later')?.state === 'done', 'later to finish');
  assert.equal((await hc(['kill', JSON.parse(readFileSync(`${launched.runDir}/run.json`)).engineTerminal])).code, 0);
  await until(() => readState(launched.runDir)?.status === 'killed', 'status killed');
  const stopped = readJournal(launched.runDir);
  assert.equal(stopped.filter((r) => r.type === 'failed').length, 0);
  assert.ok(stopped.some((r) => r.type === 'started' && r.label === 'cut'));
  assert.ok(!stopped.some((r) => r.type === 'result' && r.value === 'cut'));

  writeFileSync(gate, 'go');
  const second = await finished(await resume(p, launched));
  assert.equal(second.result.status, 'completed');
  assert.deepEqual(second.result.value, { first: 'first', cut: 'cut', later: 'later' });
  assert.deepEqual(startedSinceResume(second.journal), ['cut']);
  const states = Object.fromEntries(second.state.agents.map((a) => [a.label, a.state]));
  assert.deepEqual(states, { first: 'cached', cut: 'done', later: 'cached' });
});

test('resume is refused while a live engine holds the run', TIMEOUT, async () => {
  const p = project();
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(turn({ sleep: 600000 })))});`);
  await until(() => readState(launched.runDir)?.agents[0]?.state === 'working', 'agent working');
  const refused = await p.run(['resume', launched.runId]);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /held by a live engine/);
  assert.equal((await p.run(['stop', launched.runId])).code, 0);
});

// The panel's Resume and a lead's swarm resume, both prompted by the same stop message.
test('two resumes at once: one starts the run, the other is refused and leaves the live run alone', TIMEOUT, async () => {
  const p = project();
  const gate = p.scratch('gate');
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(turn({ waitFile: gate }, { return: 'once' })))});`);
  await rowWhen(launched, 0, 'working');
  assert.equal((await p.run(['stop', launched.runId])).code, 0);
  // A slow engine start, so both resumes are inside the moment before the first engine holds the lock.
  const env = { SWARM_HC: hcWrapper(p, 'if [ "$1" = run ]; then sleep 1; fi') };
  const outs = await Promise.all([p.run(['resume', launched.runId], { env }), p.run(['resume', launched.runId], { env })]);
  assert.deepEqual(outs.map((o) => o.code).sort(), [0, 1], outs.map((o) => o.stderr).join('\n'));
  assert.match(outs.find((o) => o.code === 1).stderr, /being resumed already|held by a live engine/);
  await rowWhen(launched, 0, 'working');
  assert.equal(existsSync(join(launched.runDir, 'result.json')), false);
  const status = JSON.parse((await p.run(['status', launched.runId, '--json'])).stdout);
  assert.equal(status.status, 'running');
  assert.equal(status.engineAlive, true);
  writeFileSync(gate, 'go');
  const { result } = await finished(launched);
  assert.equal(result.status, 'completed');
  assert.equal(result.value, 'once');
  assert.equal(existsSync(join(launched.runDir, 'resume.lock')), false);
});

test('a failed agent re-runs on resume and diverges its lane', TIMEOUT, async () => {
  const p = project();
  const gate = p.scratch('allow');
  const source = `${META()}
const a = await agent(${lit(promptFor([{ status: 'idle' }, { status: 'working' }, { exit: 0 }]))}, { label: 'dies' }).catch(() => null);
const b = await agent(${lit(promptFor(returns('b', { writeFile: gate })))}, { label: 'b' });
return { a, b };`;
  const launched = await launch(p, source);
  const first = await finished(launched);
  assert.deepEqual(first.result.value, { a: null, b: 'b' });
  assert.ok(first.journal.some((r) => r.type === 'failed' && r.reason));
  const second = await finished(await resume(p, launched));
  assert.deepEqual([...new Set(startedSinceResume(second.journal))], ['dies', 'b']);
});

const killed = async (launched) => {
  assert.equal((await hc(['kill', engineOf(launched)])).code, 0);
  await until(() => readState(launched.runDir)?.status === 'killed', 'status killed');
};

test('a re-run that replaces a result invalidates older results down its lane, once', TIMEOUT, async () => {
  const p = project();
  const allowA = p.scratch('allow-a');
  const gAlive = p.scratch('g-alive');
  const gGo = p.scratch('g-go');
  const a = [{ status: 'idle' }, { status: 'working' }, { exitUnless: allowA }, { return: 'a-real' }, { status: 'done' }];
  const g = [{ status: 'idle' }, { status: 'working' }, { exitUnless: gAlive }, { waitFile: gGo }, { return: 'g' }, { status: 'done' }];
  const source = `${META()}
return await parallel([
  async () => {
    const one = await agent(${lit(promptFor(a))}, { label: 'A' }).catch(() => null);
    const two = await agent(${lit(promptFor(returns('B')))}, { label: 'B' });
    return { one, two };
  },
  () => agent(${lit(promptFor(g))}, { label: 'G' }),
]);`;
  const launched = await launch(p, source, ['--concurrency', '1']);
  const first = await finished(launched);
  assert.deepEqual(first.result.value, [{ one: null, two: 'B' }, null]);

  // A gets its real answer, G holds the only slot, B has only its old result, and the engine dies.
  writeFileSync(allowA, 'go');
  writeFileSync(gAlive, 'go');
  await resume(p, launched);
  await until(() => readState(launched.runDir)?.agents.find((row) => row.label === 'A')?.state === 'done', 'A done');
  await until(() => readState(launched.runDir)?.agents.find((row) => row.label === 'G')?.state === 'working', 'G working');
  await killed(launched);

  writeFileSync(gGo, 'go');
  const third = await finished(await resume(p, launched));
  assert.deepEqual(third.result.value, [{ one: 'a-real', two: 'B' }, 'g']);
  assert.deepEqual(startedSinceResume(third.journal).sort(), ['B', 'G']);
  assert.deepEqual(statesOf(third.state), { A: 'cached', B: 'done', G: 'done' });

  // Everything now was computed after what it depends on, so nothing runs again.
  const fourth = await finished(await resume(p, launched));
  assert.deepEqual(startedSinceResume(fourth.journal), []);
  assert.deepEqual(statesOf(fourth.state), { A: 'cached', B: 'cached', G: 'cached' });
});

test('a demoted key is not taken for one cut off: what follows it re-runs', TIMEOUT, async () => {
  const p = project();
  const allowA = p.scratch('allow-a');
  const bGo = p.scratch('b-go');
  writeFileSync(bGo, 'go');
  const source = `${META()}
const a = await agent(${lit(promptFor([{ status: 'idle' }, { status: 'working' }, { exitUnless: allowA }, { return: 'a' }, { status: 'done' }]))}, { label: 'a' }).catch(() => null);
const b = await agent(${lit(promptFor(turn({ waitFile: bGo }, { return: 'b' })))}, { label: 'b' });
const c = await agent(${lit(promptFor(returns('c')))}, { label: 'c' });
return { a, b, c };`;
  const launched = await launch(p, source);
  assert.deepEqual((await finished(launched)).result.value, { a: null, b: 'b', c: 'c' });

  writeFileSync(allowA, 'go');
  rmSync(bGo);
  await resume(p, launched);
  await rowWhen(launched, 1, 'working');
  await killed(launched);

  writeFileSync(bGo, 'go');
  const third = await finished(await resume(p, launched));
  assert.deepEqual(startedSinceResume(third.journal), ['b', 'c']);
  assert.deepEqual(statesOf(third.state), { a: 'cached', b: 'done', c: 'done' });
});

test('a demoted key diverges its lane even when what follows is newer than the replaced result', TIMEOUT, async () => {
  const p = project();
  const allowA = p.scratch('allow-a');
  const bGo = p.scratch('b-go');
  writeFileSync(bGo, 'go');
  const source = `${META()}
const a = await agent(${lit(promptFor([{ status: 'idle' }, { status: 'working' }, { exitUnless: allowA }, { return: 'a' }, { status: 'done' }]))}, { label: 'a' }).catch(() => null);
const pendingB = agent(${lit(promptFor(turn({ waitFile: bGo }, { return: 'b' })))}, { label: 'b' });
const c = await agent(${lit(promptFor(returns('c')))}, { label: 'c' });
return { a, b: await pendingB, c };`;
  const launched = await launch(p, source);
  assert.deepEqual((await finished(launched)).result.value, { a: null, b: 'b', c: 'c' });

  // a gets its real answer and c runs again after it, but b is cut off while demoted.
  writeFileSync(allowA, 'go');
  rmSync(bGo);
  await resume(p, launched);
  await rowWhen(launched, 2, 'done');
  await killed(launched);

  writeFileSync(bGo, 'go');
  const third = await finished(await resume(p, launched));
  assert.deepEqual(startedSinceResume(third.journal), ['b', 'c']);
  assert.deepEqual(statesOf(third.state), { a: 'cached', b: 'done', c: 'done' });
});

test('two forks open at once land in fork order, so a full resume re-runs nothing', TIMEOUT, async () => {
  const p = project();
  const gate = p.scratch('gate');
  const source = `${META()}
const [slow, fast] = await Promise.all([
  parallel([() => agent(${lit(promptFor(turn({ waitFile: gate }, { return: 'slow' })))}, { label: 'slow' })]),
  parallel([() => agent(${lit(promptFor(returns('fast')))}, { label: 'fast' })]),
]);
const tail = await agent(${lit(promptFor(returns('tail')))}, { label: 'tail' });
return { slow, fast, tail };`;
  const launched = await launch(p, source);
  await rowWhen(launched, 1, 'done');
  writeFileSync(gate, 'go');
  const first = await finished(launched);
  assert.equal(first.result.status, 'completed');
  const second = await finished(await resume(p, launched));
  assert.deepEqual(startedSinceResume(second.journal), []);
  assert.deepEqual(statesOf(second.state), { slow: 'cached', fast: 'cached', tail: 'cached' });
  assert.deepEqual(second.result.value, first.result.value);
});

test('a flagged result replayed from the journal is still reported', TIMEOUT, async () => {
  const p = project();
  const steps = [...turn({ print: 'this is on the screen' }), { waitLine: true }, { status: 'working' }, { status: 'done' }, { status: 'idle' }];
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(steps))}, { label: 'talker' });`);
  const first = await finished(launched);
  assert.equal(first.result.failures.length, 1);
  const second = await finished(await resume(p, launched));
  assert.equal(second.state.agents[0].state, 'cached');
  assert.match(second.result.failures[0].reason, /^flagged:/);
  assert.equal(second.result.failures[0].label, 'talker');
  assert.ok(second.state.logs.some((l) => /talker: flagged/.test(l.message)));
  assert.match(readFileSync(`${launched.runDir}/end.txt`, 'utf8'), /flagged/);
  assert.match(second.state.agents[0].error, /^flagged:/);
});

test('shuffle: judges keep their order across a resume, so every call is a cache hit', TIMEOUT, async () => {
  const p = project();
  const body = `${META()}
const entries = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const orders = [0, 1, 2].map((seed) => shuffle(entries, seed));
const picks = await parallel(orders.map((order, i) => () => agent(${lit(promptFor(returns('pick')))} + order.join(','), { label: 'judge:' + i })));
return { orders, picks };`;
  const launched = await launch(p, body);
  const first = await finished(launched);
  assert.equal(first.result.status, 'completed');
  assert.equal(new Set(first.result.value.orders.map(String)).size, 3);
  const second = await finished(await resume(p, launched));
  assert.deepEqual(second.result.value, first.result.value);
  assert.deepEqual(startedSinceResume(second.journal), []);
  assert.equal(second.state.counts.cached, 3);
});

test('failures: what a script sees is one row per failure, sorted, and the same on a resume', TIMEOUT, async () => {
  const p = project();
  const body = `${META()}
const before = failures();
const values = await parallel([
  () => agent(${lit(promptFor(returns('fine')))}, { label: 'fine' }),
  () => agent(${lit(promptFor([{ exit: 1 }], 'gone'))}, { label: 'gone' }),
  () => { throw new Error('my own error'); },
  () => agent('bad option', { effort: 1 }),
]);
const piped = await pipeline([1], () => agent(${lit(promptFor([{ exit: 1 }], 'piped'))}, { label: 'also-gone' }));
const seen = failures();
let caught = null;
try {
  await agent(${lit(promptFor([{ exit: 1 }], 'caught'))}, { label: 'caught' });
} catch (e) {
  caught = e.message;
}
seen[0].label = 'a script cannot change the record';
return { before, values, piped, seen, later: failures(), caught };`;
  const launched = await launch(p, body);
  const first = await finished(launched);
  assert.equal(first.result.status, 'completed', first.result.error);
  const { before, values, piped, seen, later, caught } = first.result.value;
  assert.deepEqual(before, []);
  assert.deepEqual(values, ['fine', null, null, null]);
  assert.deepEqual(piped, [null]);
  const exited = 'agent exited without returning on all 6 attempts';
  assert.deepEqual(later, [
    { label: 'also-gone', reason: exited },
    { label: 'caught', reason: exited },
    { label: 'gone', reason: exited },
    { label: 'parallel[2]', reason: 'my own error' },
    { label: 'parallel[3]', reason: 'agent(): effort must be a string' },
  ]);
  assert.equal(seen.length, 4);
  assert.match(caught, /caught/);
  // The end message and result.json keep their rows as they were, the slots' included.
  assert.ok(first.result.failures.some((f) => f.label === 'parallel[1]'));

  const second = await finished(await resume(p, launched));
  assert.deepEqual(second.result.value.later, later);
  assert.deepEqual(second.result.value.seen.slice(1), seen.slice(1));
  assert.equal(second.state.agents.find((a) => a.label === 'fine').state, 'cached');
});

test('failures: a flagged result read from the cache is listed as it was the first time', TIMEOUT, async () => {
  const p = project();
  const body = `${META()}
const text = await agent(${lit(promptFor([...turn(), { waitLine: true }, { status: 'working' }, { status: 'done' }, { status: 'idle' }], 'mute'))}, { label: 'mute' });
return { saw: failures(), got: typeof text };`;
  const launched = await launch(p, body);
  const first = await finished(launched);
  assert.equal(first.result.status, 'completed', first.result.error);
  assert.equal(first.result.value.saw.length, 1);
  assert.match(first.result.value.saw[0].reason, /^flagged: no swarm return after the nudge/);
  const second = await finished(await resume(p, launched));
  assert.deepEqual(startedSinceResume(second.journal), []);
  assert.deepEqual(second.result.value, first.result.value);
});

// A resume used to replace the script, then remove the outcome, summary and state, before it knew its
// engine could start; one that failed turned a completed run into a failed one.
test('a resume that cannot start leaves the run as it was: outcome, summary and script; its engine leaves no lock', TIMEOUT, async () => {
  const p = project();
  const cwd = join(p.work, 'going');
  mkdirSync(cwd);
  const launched = JSON.parse((await p.run(['run', p.script('x.js', `${META('first')}return 'value';`), '--cwd', cwd])).stdout);
  await finished(launched);
  assert.equal((await p.run(['summary', launched.runId, 'It worked.'])).code, 0);
  const names = ['run.json', 'script.js', 'result.json', 'summary.json', 'state.json', 'end.txt', 'journal.jsonl'];
  const files = () => Object.fromEntries(names.map((name) => [name, existsSync(join(launched.runDir, name)) ? readFileSync(join(launched.runDir, name), 'utf8') : null]));
  const before = files();
  const other = p.script('y.js', `${META('second')}return 'other';`);
  const asBefore = async (what) => {
    assert.deepEqual(files(), before, what);
    const status = JSON.parse((await p.run(['status', launched.runId, '--json'])).stdout);
    assert.equal(status.status, 'completed', what);
    assert.equal(status.summary, 'It worked.', what);
    assert.equal(status.engineAlive, false, what);
    assert.equal((await p.run(['result', launched.runId])).stdout.trim(), 'value', what);
    assert.equal(existsSync(join(launched.runDir, 'lock')), false, what);
  };

  // Refused by a check: nothing is written, the new script included.
  const config = join(p.env.XDG_CONFIG_HOME, 'swarm', 'config.json');
  const good = readFileSync(config, 'utf8');
  writeFileSync(config, '{not json');
  let out = await p.run(['resume', launched.runId, '--script', other]);
  assert.equal(out.code, 1);
  assert.match(out.stderr, /not valid JSON/);
  await asBefore('a config error');
  writeFileSync(config, good);

  // No engine at all: its folder is gone.
  rmSync(cwd, { recursive: true });
  out = await p.run(['resume', launched.runId, '--script', other]);
  assert.equal(out.code, 1);
  assert.match(out.stderr, /going/);
  assert.match(out.stderr, /The run is as it was before this resume/);
  await asBefore('a folder that is gone');
  mkdirSync(cwd);

  // An engine that throws after taking the lock, before its watcher runs: an unreadable journal.
  const journal = join(launched.runDir, 'journal.jsonl');
  renameSync(journal, `${journal}.aside`);
  mkdirSync(journal);
  out = await p.run(['resume', launched.runId, '--script', other]);
  assert.equal(out.code, 1);
  assert.match(out.stderr, /the engine exited before it started/);
  assert.match(out.stderr, /EISDIR/);
  rmSync(journal, { recursive: true });
  renameSync(`${journal}.aside`, journal);
  await asBefore('an engine that threw');

  const again = await finished(await resume(p, launched, '--script', other));
  assert.equal(again.result.value, 'other');
  assert.equal(JSON.parse((await p.run(['status', launched.runId, '--json'])).stdout).summary, null);
});
