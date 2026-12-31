// Recovery in docs/RECOVERY.md, driven through the fake agent under real runner kinds: real argv,
// real transcript formats. Accounts have their own file.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  FAKE, META, claudeTranscript, enginePid, finished, git, hc, launch, endsIn, project, promptFor, readJournal, readState, returns, rowWhen, sleep,
  onMacos, startLead, startedSinceResume, statesOf, turn, until,
} from './harness.mjs';
import { workNote } from '../src/platform/index.mjs';

const TIMEOUT = { timeout: 180000 };
const lit = (value) => JSON.stringify(value);
const WINDOW = 400;
// macOS says when a process started in whole seconds, and each look at a tool costs a ps and an lsof. So there a tool's window
// is longer, and a tool starts over a second after the first row, as a real model's does.
const TOOL_WINDOW = onMacos ? 3000 : WINDOW;
const SHORT_WINDOW = onMacos ? 3000 : 120;
const BEFORE_TOOL = onMacos ? 1100 : 100;
const start = [{ status: 'idle' }, { status: 'working' }];
const frozen = [...start, { say: 'working on it' }, { freeze: true }];
const VENDORS = [['claude', 'cl'], ['codex', 'cx']];

const one = (steps, opts = {}) => `${META()}return await agent(${lit(promptFor(steps))}, ${lit({ stallMs: WINDOW, ...opts })});`;
const attemptsOf = (journal) => journal.filter((r) => r.type === 'started').map((r) => r.attempt);
const logged = (state, pattern) => state.logs.some((l) => pattern.test(l.message));
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
const transcripts = (p, vendor) => (existsSync(join(p.dir, `.${vendor}`)) ? walk(join(p.dir, `.${vendor}`)).filter((f) => f.endsWith('.jsonl')) : []);

for (const [vendor, profile] of VENDORS) {
  test(`${vendor}: a stall restarts with a new conversation and the same key, and succeeds on attempt 2`, TIMEOUT, async () => {
    const p = project({ vendors: true });
    const launched = await launch(p, one({ attempts: { 1: frozen, 2: returns('second') } }, { profile, label: 'worker' }));
    const { result, state, journal } = await finished(launched);
    assert.equal(result.value, 'second');
    assert.equal(state.agents[0].attempt, 2);
    assert.deepEqual(attemptsOf(journal), [1, 2]);
    const [a, b] = journal.filter((r) => r.type === 'started');
    assert.equal(a.key, b.key);
    assert.notEqual(a.terminal, b.terminal);
    assert.ok(logged(state, /\[stall\] agent "worker" stalled .* retrying \(1\/5\)/), JSON.stringify(state.logs));
    assert.equal(transcripts(p, vendor).length, 2);
    // What the first attempt looked like is kept.
    const attempt1 = join(launched.runDir, 'agents', '0', 'attempt-1');
    assert.ok(existsSync(join(attempt1, 'screen.txt')));
    assert.ok(transcripts(p, vendor).includes(readFileSync(join(attempt1, 'transcript-path.txt'), 'utf8').trim()));
  });

  test(`${vendor}: a reply written for longer than the window is progress, though the transcript is silent`, TIMEOUT, async () => {
    const p = project({ vendors: true });
    const steps = [...start, { say: 'starting' }, { stream: { every: 40, count: Math.ceil((WINDOW * 4) / 40) } }, { return: 'streamed' }, { status: 'done' }, { status: 'idle' }];
    const launched = await launch(p, one(steps, { profile, label: 'writer' }));
    const { result, state, journal } = await finished(launched);
    assert.equal(result.value, 'streamed');
    assert.deepEqual(attemptsOf(journal), [1]);
    assert.ok(!logged(state, /\[stall\]/), JSON.stringify(state.logs));
  });

  test(`${vendor}: a screen that stops changing as well still stalls`, TIMEOUT, async () => {
    const p = project({ vendors: true });
    const stuck = [...start, { say: 'starting' }, { stream: { every: 40, count: 10 } }, { freeze: true }];
    const launched = await launch(p, one({ attempts: { 1: stuck, 2: returns('second') } }, { profile, label: 'writer' }));
    const { result, journal } = await finished(launched);
    assert.equal(result.value, 'second');
    assert.deepEqual(attemptsOf(journal), [1, 2]);
  });

  test(`${vendor}: a long tool does not restart however long it runs; the timer is back when the last tool ends`, TIMEOUT, async () => {
    const p = project({ vendors: true });
    const long = [...start, { toolOpen: 'a' }, { toolOpen: 'b' }, { toolClose: 'a' }, { sleep: WINDOW * 3 }, { toolClose: 'b' }, { sleep: 50 }, { freeze: true }];
    const { result, state, journal } = await finished(await launch(p, one({ attempts: { 1: long, 2: returns('after the tool') } }, { profile })));
    assert.equal(result.value, 'after the tool');
    assert.equal(state.agents[0].attempt, 2);
    // The restart came only after b closed, three windows in.
    const [first, second] = journal.filter((r) => r.type === 'started');
    assert.ok(second.at - first.at >= WINDOW * 3, `restarted after ${second.at - first.at} ms`);
  });

  test(`${vendor}: exit without a return resumes the same conversation in a new terminal`, TIMEOUT, async () => {
    const p = project({ vendors: true });
    // A pause first: a Codex thread is only known once its process has been seen holding the rollout.
    const scenario = { attempts: { 1: [...start, { say: 'halfway' }, { sleep: 800 }, { exit: 1 }] }, resume: [{ status: 'working' }, { return: 'carried on' }, { status: 'done' }] };
    const { result, state, journal } = await finished(await launch(p, one(scenario, { profile, stallMs: 2000 })));
    assert.equal(result.value, 'carried on');
    assert.equal(state.agents[0].attempt, 2);
    assert.equal(transcripts(p, vendor).length, 1, 'the same conversation, no second transcript');
    const text = readFileSync(transcripts(p, vendor)[0], 'utf8');
    assert.match(text, /halfway/);
    assert.match(text, /Your terminal closed before you delivered your result/);
    const [a, b] = journal.filter((r) => r.type === 'started');
    assert.notEqual(a.terminal, b.terminal);
  });

  test(`${vendor}: a lost terminal resumes the same conversation`, TIMEOUT, async () => {
    const p = project({ vendors: true });
    const scenario = { attempts: { 1: [...start, { say: 'halfway' }, { sleep: 600000 }] }, resume: [{ status: 'working' }, { return: 'found again' }, { status: 'done' }] };
    const launched = await launch(p, one(scenario, { profile, stallMs: 2000 }));
    const row = await rowWhen(launched, 0, 'working');
    await until(() => transcripts(p, vendor).length === 1, 'the transcript');
    await sleep(800);
    await hc(['kill', row.terminal]);
    const { result } = await finished(launched);
    assert.equal(result.value, 'found again');
    assert.equal(transcripts(p, vendor).length, 1);
  });

  test(`${vendor}: a resume that comes to nothing falls back to a fresh start`, TIMEOUT, async () => {
    const p = project({ vendors: true });
    const scenario = { refuseResume: true, attempts: { 1: [...start, { say: 'halfway' }, { sleep: 800 }, { exit: 1 }], 3: returns('started over') } };
    const { result, state } = await finished(await launch(p, one(scenario, { profile, stallMs: 2000 })));
    assert.equal(result.value, 'started over');
    assert.equal(state.agents[0].attempt, 3);
    assert.equal(transcripts(p, vendor).length, 2);
  });
}

for (const kind of ['function_call', 'custom_tool_call', 'local_shell_call']) {
  test(`codex: a ${kind} in flight keeps the timer off`, TIMEOUT, async () => {
    const p = project({ vendors: true });
    const steps = [...start, { toolOpen: 'call_1', kind }, { sleep: WINDOW * 3 }, { toolClose: 'call_1' }, { return: 'tool done' }, { status: 'done' }];
    const { result, state } = await finished(await launch(p, one(steps, { profile: 'cx' })));
    assert.equal(result.value, 'tool done');
    assert.equal(state.agents[0].attempt, 1);
  });
}

test('a stall on all 6 attempts rejects, naming the reason', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(frozen))}, { stallMs: 120, label: 'stuck' }).catch((e) => e.message);`);
  const { result, state, journal } = await finished(launched);
  assert.equal(result.value, 'stuck: agent stalled on all 6 attempts (no progress for 120ms each)');
  assert.equal(result.status, 'completed');
  assert.deepEqual(attemptsOf(journal), [1, 2, 3, 4, 5, 6]);
  assert.equal(state.agents[0].state, 'failed');
  assert.equal(journal.filter((r) => r.type === 'failed').length, 1);
  for (let n = 1; n <= 6; n++) assert.ok(existsSync(join(launched.runDir, 'agents', '0', `attempt-${n}`, 'screen.txt')), `attempt ${n}`);
});

test('a stall rejection fails an unguarded script and gives null in parallel', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const launched = await launch(p, `${META()}return await parallel([() => agent(${lit(promptFor(frozen))}, { stallMs: 80, label: 'stuck' })]);`);
  const { result } = await finished(launched);
  assert.deepEqual(result.value, [null]);
  assert.match(result.failures[0].reason, /stalled on all 6 attempts/);
});

test('stallMs 0 switches the timer off for that agent', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const { result, state } = await finished(await launch(p, one([...start, { sleep: WINDOW * 3 }, { return: 'slow' }, { status: 'done' }], { stallMs: 0 })));
  assert.equal(result.value, 'slow');
  assert.equal(state.agents[0].attempt, 1);
});

test('FLEET_STALL_MS sets the window, opts.stallMs beats it, and 0 there switches it off', TIMEOUT, async () => {
  const p = project({ vendors: true });
  // Attempt 2 starts and calls `fleet return` under this window too, which takes 100 to 260 ms on a loaded machine
  // (measured), so the window is 1000 ms, against a default of 600000.
  const short = await finished(await launch(p, `${META()}return await agent(${lit(promptFor({ attempts: { 1: frozen, 2: returns('env window') } }))});`, [], { env: { FLEET_STALL_MS: '1000' } }));
  assert.equal(short.result.value, 'env window');
  assert.ok(logged(short.state, /\[stall\] agent "agent-0" stalled \(no progress for 1000ms\)/), JSON.stringify(short.state.logs));
  const [a, b] = short.journal.filter((r) => r.type === 'started');
  assert.ok(b.at - a.at >= 1000, `restarted after ${b.at - a.at} ms`);
  const beaten = await finished(await launch(p, one([...start, { sleep: 500 }, { return: 'opts won' }, { status: 'done' }], { stallMs: 0 }), [], { env: { FLEET_STALL_MS: '150' } }));
  assert.equal(beaten.state.agents[0].attempt, 1);
  const off = await finished(await launch(p, `${META()}return await agent(${lit(promptFor([...start, { sleep: 500 }, { return: 'off' }, { status: 'done' }]))});`, [], { env: { FLEET_STALL_MS: '0' } }));
  assert.equal(off.state.agents[0].attempt, 1);
  const bad = await p.run(['run', p.script('bad.js', `${META()}return 1;`)], { env: { FLEET_STALL_MS: 'soon' } });
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /FLEET_STALL_MS must be/);
});

// A tool that hangs (RECOVERY.md). The stall timer is off in a tool; this second window is not.
const stuckTool = [...start, { toolOpen: 'a' }, { freeze: true }];
const inTool = (...middle) => [...start, { toolOpen: 'a' }, ...middle, { toolClose: 'a' }, { return: 'tool finished' }, { status: 'done' }, { status: 'idle' }];
const NODE = process.execPath;

for (const [vendor, profile] of VENDORS) {
  test(`${vendor}: a tool that does nothing for toolStallMs is restarted the way a stall is, with a new conversation`, TIMEOUT, async () => {
    const p = project({ vendors: true });
    const launched = await launch(p, one({ attempts: { 1: stuckTool, 2: returns('second') } }, { profile, label: 'worker', stallMs: 60000, toolStallMs: TOOL_WINDOW }));
    const { result, state, journal } = await finished(launched);
    assert.equal(result.value, 'second');
    assert.equal(state.agents[0].attempt, 2);
    const [a, b] = journal.filter((r) => r.type === 'started');
    assert.equal(a.key, b.key);
    assert.notEqual(a.terminal, b.terminal);
    assert.ok(b.at - a.at >= TOOL_WINDOW, `restarted after ${b.at - a.at} ms`);
    assert.ok(logged(state, new RegExp(`\\[stall\\] agent "worker" stalled \\(no progress for ${TOOL_WINDOW}ms in a tool${workNote}\\), retrying \\(1/5\\)`)), JSON.stringify(state.logs));
    assert.equal(transcripts(p, vendor).length, 2);
    assert.ok(existsSync(join(launched.runDir, 'agents', '0', 'attempt-1', 'screen.txt')));
  });

  test(`${vendor}: a screen that keeps changing does not save a hung tool: both vendors draw a running clock over any tool`, TIMEOUT, async () => {
    const p = project({ vendors: true });
    const spinning = [...start, { toolOpen: 'a' }, { stream: { every: 20, count: 100000 } }];
    const { result, state } = await finished(await launch(p, one({ attempts: { 1: spinning, 2: returns('second') } }, { profile, stallMs: 60000, toolStallMs: TOOL_WINDOW })));
    assert.equal(result.value, 'second');
    assert.equal(state.agents[0].attempt, 2);
  });
}

for (const [what, child] of [
  ['a command that keeps printing, with new processes', 'while :; do echo line; sleep 0.02; done'],
  ['one process that keeps printing, and uses next to no CPU', `exec ${NODE} -e "setInterval(() => console.log('line'), 20)"`],
  ['a silent command that keeps its CPU busy', `exec ${NODE} -e "for (;;);"`],
  ['a silent command that keeps starting others', 'while :; do true; sleep 0.02; done'],
]) {
  test(`${what} is progress, for many times the window`, TIMEOUT, async () => {
    const p = project({ vendors: true });
    // A pause first, as a real model takes: what starts straight after the first row is a helper.
    const steps = inTool({ sleep: BEFORE_TOOL }, { child }, { sleep: TOOL_WINDOW * 3 });
    const { result, state } = await finished(await launch(p, one(steps, { stallMs: 60000, toolStallMs: TOOL_WINDOW })));
    assert.equal(result.value, 'tool finished');
    assert.equal(state.agents[0].attempt, 1);
    assert.ok(!logged(state, /\[stall\]/), JSON.stringify(state.logs));
  });
}

// What a real Codex does with a command that hangs: it keeps asking, each time with new rows, for as long as it is let.
for (const exec of [false, true]) {
  const form = exec ? 'write_stdin' : 'wait';
  const started = [...start, { toolOpen: 'c' }, { toolClose: 'c' }];
  test(`codex: asking again and again (${form}) about a command that hangs is no progress`, TIMEOUT, async () => {
    const p = project({ vendors: true });
    const asking = [...started, { child: 'sleep 1000' }, { codexPolls: { every: 40, exec } }];
    const { result, state } = await finished(await launch(p, one({ attempts: { 1: asking, 2: returns('second') } }, { profile: 'cx', stallMs: 60000, toolStallMs: TOOL_WINDOW })));
    assert.equal(result.value, 'second');
    assert.equal(state.agents[0].attempt, 2);
    assert.ok(logged(state, /in a tool/), JSON.stringify(state.logs));
  });

  test(`codex: asking (${form}) about a command that keeps printing is left alone`, TIMEOUT, async () => {
    const p = project({ vendors: true });
    const asking = [...started, { child: 'while :; do echo line; sleep 0.02; done' }, { codexPolls: { every: 40, count: Math.ceil((TOOL_WINDOW * 3) / 40), exec } }, { return: 'finished' }, { status: 'done' }, { status: 'idle' }];
    const { result, state } = await finished(await launch(p, one(asking, { profile: 'cx', stallMs: 60000, toolStallMs: TOOL_WINDOW })));
    assert.equal(result.value, 'finished');
    assert.equal(state.agents[0].attempt, 1);
  });
}

test('codex: a real call between the asking is progress', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const busy = Array.from({ length: 6 }, (_, i) => [{ toolOpen: `real${i}` }, { toolClose: `real${i}` }, { codexPolls: { every: 40, count: 5 } }]).flat();
  const { result, state } = await finished(await launch(p, one([...start, ...busy, { return: 'finished' }, { status: 'done' }, { status: 'idle' }], { profile: 'cx', stallMs: 60000, toolStallMs: TOOL_WINDOW })));
  assert.equal(result.value, 'finished');
  assert.equal(state.agents[0].attempt, 1);
});

test('a tool whose process sits idle is hung', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const idle = [...start, { toolOpen: 'a' }, { child: 'sleep 1000' }, { freeze: true }];
  const { result, state } = await finished(await launch(p, one({ attempts: { 1: idle, 2: returns('second') } }, { stallMs: 60000, toolStallMs: TOOL_WINDOW })));
  assert.equal(result.value, 'second');
  assert.equal(state.agents[0].attempt, 2);
});

test('a helper that started about when the transcript did, ticking over as an MCP server does, does not keep a hung tool alive', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const helper = `exec ${NODE} -e "setInterval(() => console.log('tick'), 300)"`;
  const { result, state } = await finished(await launch(p, one({ helper, attempts: { 1: stuckTool, 2: returns('second') } }, { stallMs: 60000, toolStallMs: onMacos ? TOOL_WINDOW : 600 })));
  assert.equal(result.value, 'second');
  assert.equal(state.agents[0].attempt, 2);
});

test('a process that started just before its tool\'s row is that tool: real Claude starts a tool before writing its row', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const printing = `exec ${NODE} -e "setInterval(() => console.log('line'), 20)"`;
  const steps = [...start, { sleep: BEFORE_TOOL }, { child: printing }, { sleep: 200 }, { toolOpen: 'a' }, { sleep: TOOL_WINDOW * 3 }, { toolClose: 'a' }, { return: 'tool finished' }, { status: 'done' }, { status: 'idle' }];
  const { result, state } = await finished(await launch(p, one(steps, { stallMs: 60000, toolStallMs: TOOL_WINDOW })));
  assert.equal(result.value, 'tool finished');
  assert.equal(state.agents[0].attempt, 1);
});

test('rows in the transcript during a tool are progress', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const { result, state } = await finished(await launch(p, one(inTool({ beat: TOOL_WINDOW / 4, count: 12 }), { stallMs: 60000, toolStallMs: TOOL_WINDOW })));
  assert.equal(result.value, 'tool finished');
  assert.equal(state.agents[0].attempt, 1);
});

test('a valid return alongside a tool that never ends is taken', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const steps = [...start, { toolOpen: 'a' }, { return: 'kept' }, { freeze: true }];
  const { result, state } = await finished(await launch(p, one(steps, { stallMs: 60000, toolStallMs: TOOL_WINDOW })));
  assert.equal(result.value, 'kept');
  assert.equal(state.agents[0].attempt, 1);
  assert.ok(!logged(state, /\[stall\]/), JSON.stringify(state.logs));
});

test('a stuck tool on all 6 attempts rejects, naming it', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(stuckTool))}, { stallMs: 60000, toolStallMs: ${SHORT_WINDOW}, label: 'stuck' }).catch((e) => e.message);`);
  const { result, journal } = await finished(launched);
  assert.equal(result.value, `stuck: agent stalled in a tool on all 6 attempts (no progress for ${SHORT_WINDOW}ms each)`);
  assert.deepEqual(attemptsOf(journal), [1, 2, 3, 4, 5, 6]);
});

test('stalls and stuck tools share one budget of 5 restarts', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const attempts = { attempts: { 1: frozen, 2: stuckTool, 3: frozen, 4: stuckTool, 5: frozen, 6: stuckTool } };
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(attempts))}, { stallMs: ${SHORT_WINDOW}, toolStallMs: ${SHORT_WINDOW}, label: 'stuck' }).catch((e) => e.message);`);
  const { result, journal } = await finished(launched);
  assert.match(result.value, /^stuck: agent abandoned after 6 attempts \(stalled -> stalled in a tool -> stalled -> /);
  assert.deepEqual(attemptsOf(journal), [1, 2, 3, 4, 5, 6]);
});

// The other agent's restart is the clock: by then its window has passed, so this one's would have too.
// The same stallMs, so this one is polled as often. It has no effect here, with a tool in flight.
const beside = (steps, opts) => `${META()}return await parallel([
  () => agent(${lit(promptFor(steps, 'waits'))}, ${lit({ label: 'waits', stallMs: TOOL_WINDOW, ...opts })}),
  () => agent(${lit(promptFor({ attempts: { 1: stuckTool, 2: returns('clock') } }, 'clock'))}, ${lit({ label: 'clock', stallMs: TOOL_WINDOW, toolStallMs: TOOL_WINDOW })}),
]);`;
const clockRang = (launched) => until(() => readState(launched.runDir)?.agents.find((a) => a.label === 'clock')?.attempt === 2, 'the other agent to restart');

test('toolStallMs 0 switches this timer off for that agent', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const gate = p.scratch('gate');
  const launched = await launch(p, beside(inTool({ waitFile: gate }), { toolStallMs: 0 }));
  await clockRang(launched);
  assert.equal(readState(launched.runDir).agents[0].attempt, 1);
  writeFileSync(gate, 'go');
  const { result, state } = await finished(launched);
  assert.deepEqual(result.value, ['tool finished', 'clock']);
  assert.equal(state.agents[0].attempt, 1);
});

test('a tool waiting on a permission answer is not a stuck tool', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const gate = p.scratch('gate');
  const asking = inTool({ status: 'blocked', kind: 'permission' }, { waitFile: gate }, { status: 'working' });
  const launched = await launch(p, beside(asking, { toolStallMs: TOOL_WINDOW }));
  await rowWhen(launched, 0, 'blocked');
  await clockRang(launched);
  assert.equal(readState(launched.runDir).agents[0].attempt, 1);
  writeFileSync(gate, 'go');
  const { result, state } = await finished(launched);
  assert.deepEqual(result.value, ['tool finished', 'clock']);
  assert.equal(state.agents[0].attempt, 1);
});

test('FLEET_TOOL_STALL_MS sets the window, opts.toolStallMs beats it, and a bad one is refused', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const short = await finished(await launch(p, `${META()}return await agent(${lit(promptFor({ attempts: { 1: stuckTool, 2: returns('env window') } }))});`, [], { env: { FLEET_TOOL_STALL_MS: String(onMacos ? TOOL_WINDOW : 150) } }));
  assert.equal(short.result.value, 'env window');
  const beaten = await finished(await launch(p, one(inTool({ sleep: 500 }), { toolStallMs: 0 }), [], { env: { FLEET_TOOL_STALL_MS: String(onMacos ? TOOL_WINDOW : 150) } }));
  assert.equal(beaten.state.agents[0].attempt, 1);
  const bad = await p.run(['run', p.script('bad.js', `${META()}return 1;`)], { env: { FLEET_TOOL_STALL_MS: 'soon' } });
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /FLEET_TOOL_STALL_MS must be/);
  const badOption = await finished(await launch(p, `${META()}return await agent('x', { toolStallMs: -1 }).catch((e) => e.message);`));
  assert.match(badOption.result.value, /toolStallMs must be a number/);
});

test('progress keeps resetting the timer: a slow agent that keeps writing is not restarted', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const steps = [...start, { beat: WINDOW / 4, count: 12 }, { return: 'steady' }, { status: 'done' }];
  const { result, state } = await finished(await launch(p, one(steps)));
  assert.equal(result.value, 'steady');
  assert.equal(state.agents[0].attempt, 1);
});

test('stallMs is not in the key: changing it answers from the journal', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const launched = await launch(p, one(returns('kept'), { label: 'a', stallMs: 5000 }));
  await finished(launched);
  const edited = p.script('n.js', one(returns('kept'), { label: 'a', stallMs: 9000 }));
  const out = await p.run(['resume', launched.runId, '--script', edited]);
  assert.equal(out.code, 0, out.stderr);
  const { state, journal } = await finished(JSON.parse(out.stdout));
  assert.deepEqual(startedSinceResume(journal), []);
  assert.deepEqual(statesOf(state), { a: 'cached' });
});

test('a runner with no transcript has no stall timer, and that is logged once', TIMEOUT, async () => {
  const p = project();
  const steps = [...start, { sleep: 400 }, { return: 'silent but fine' }, { status: 'done' }];
  const launched = await launch(p, `${META()}return await parallel([0, 1].map((i) => () => agent(${lit(promptFor(steps))} + i, { stallMs: 50 })));`);
  const { result, state } = await finished(launched);
  assert.deepEqual(result.value, ['silent but fine', 'silent but fine']);
  assert.deepEqual(state.agents.map((a) => a.attempt), [1, 1]);
  assert.equal(state.logs.filter((l) => /no progress signal/.test(l.message)).length, 1);
});

test('a custom runner that declares a transcript format gets the same signal', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const cfgPath = join(p.env.XDG_CONFIG_HOME, 'fleet', 'config.json');
  const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
  cfg.runners.mine = { kind: 'custom', transcript: 'claude', command: [FAKE, '--as', 'claude', '--fake-root', p.dir] };
  writeFileSync(cfgPath, JSON.stringify(cfg));
  // Attempt 2 starts and calls `fleet return` under this window, which takes 100 to 260 ms on a loaded machine (measured).
  const { result, state } = await finished(await launch(p, one({ attempts: { 1: frozen, 2: returns('custom') } }, { runner: 'mine', stallMs: 1000 })));
  assert.equal(result.value, 'custom');
  assert.equal(state.agents[0].attempt, 2);
  assert.ok(logged(state, /\[stall\] agent "agent-0" stalled \(no progress for 1000ms\)/), JSON.stringify(state.logs));
});

test('blocked: no restart, and the lead is told once per blocked spell how to answer', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const input = p.scratch('lead.log');
  const lead = await startLead(p, [{ logInput: input }, { status: 'idle' }]);
  const gate = p.scratch('gate');
  const repeated = p.scratch('repeated');
  const gate2 = p.scratch('gate2');
  const steps = [...start, { status: 'blocked', kind: 'permission', msg: 'Bash wants to run' }, { sleep: WINDOW * 3 }, { status: 'blocked', kind: 'permission' }, { writeFile: repeated }, { waitFile: gate },
    { status: 'working' }, { status: 'blocked', kind: 'question' }, { waitFile: gate2 }, { status: 'working' }, { return: 'answered' }, { status: 'done' }];
  const launched = await launch(p, one(steps, { label: 'asker' }), [], { env: { HC_TERMINAL_ID: lead } });
  const row = await rowWhen(launched, 0, 'blocked');
  await until(() => existsSync(input) && readFileSync(input, 'utf8').includes('fleet:attention') && existsSync(repeated), 'the attention message');
  const first = readFileSync(input, 'utf8');
  assert.match(first, new RegExp(`terminal="${row.terminal}"`));
  assert.match(first, /Agent "asker"/);
  assert.match(first, new RegExp(`hc read ${row.terminal}`));
  assert.match(first, new RegExp(`hc send --force ${row.terminal} `));
  assert.match(first, /Bash wants to run/);
  writeFileSync(gate, 'go');
  await until(() => readFileSync(input, 'utf8').split('<fleet:attention ').length === 3, 'the second attention message');
  writeFileSync(gate2, 'go');
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'answered');
  assert.equal(state.agents[0].attempt, 1);
  await until(() => endsIn(input) === 1, 'the end end message');
  // One for each spell: the repeated report in the first spell added none.
  assert.equal(readFileSync(join(launched.runDir, 'attention.txt'), 'utf8').split('<fleet:attention ').length - 1, 2);
  assert.equal(readFileSync(input, 'utf8').split('<fleet:attention ').length - 1, 2);
  await hc(['kill', lead]);
});

test('blocked with no lead to tell still leaves the attention message in attention.txt', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const steps = [...start, { status: 'blocked', kind: 'permission' }, { sleep: 300 }, { status: 'working' }, { return: 'x' }, { status: 'done' }];
  const launched = await launch(p, one(steps, { label: 'asker' }));
  const { result } = await finished(launched);
  assert.equal(result.value, 'x');
  const kept = readFileSync(join(launched.runDir, 'attention.txt'), 'utf8');
  assert.equal(kept.split('<fleet:attention ').length - 1, 1);
  assert.match(kept, /Agent "asker" \(index 0\) is blocked/);
});

test('a return just before the window finishes normally though the status never left working', TIMEOUT, async () => {
  const p = project({ vendors: true });
  // `fleet return` takes 100 to 260 ms on a loaded machine (measured), so the return is called with 1000 ms of the window left.
  const window = 2000;
  const steps = [...start, { sleep: window - 1000 }, { return: 'just in time' }, { freeze: true }];
  const { result, state, journal } = await finished(await launch(p, one(steps, { stallMs: window })));
  assert.equal(result.value, 'just in time');
  assert.equal(state.agents[0].attempt, 1);
  assert.equal(state.agents[0].state, 'done');
  // Taken up at the window's end, not before, as the status still says working.
  const [started, returned] = ['started', 'result'].map((type) => journal.find((r) => r.type === type));
  assert.ok(returned.at - started.at >= window, `finished after ${returned.at - started.at} ms`);
});

test('a throttled turn sleeps, restarts once, and gets its value', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const scenario = { attempts: { 1: turn({ say: 'hm', tokens: 5 }), 2: returns('after the throttle') } };
  const { result, state, journal } = await finished(await launch(p, one(scenario, { label: 'weak' })));
  assert.equal(result.value, 'after the throttle');
  assert.deepEqual(attemptsOf(journal), [1, 2]);
  assert.ok(logged(state, /\[weak\] throttled response \(5 output tokens\)/));
});

test('a stall after a throttle restart gets no restarts', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const scenario = { attempts: { 1: turn({ say: 'hm', tokens: 5 }), 2: frozen } };
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(scenario))}, { stallMs: 200, label: 'weak' }).catch((e) => e.message);`);
  const { result, journal } = await finished(launched);
  assert.match(result.value, /weak: agent stalled after its throttle retry/);
  assert.deepEqual(attemptsOf(journal), [1, 2]);
});

test('a second low turn is not throttled again: it gets the nudge', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const input = p.scratch('input.log');
  const after = [{ logInput: input }, ...turn({ say: 'hm', tokens: 5 }), { waitLine: true }, { status: 'working' }, { return: 'nudged' }, { status: 'done' }];
  const scenario = { attempts: { 1: turn({ say: 'hm', tokens: 5 }), 2: after } };
  const { result, journal } = await finished(await launch(p, one(scenario, { stallMs: 10000 })));
  assert.equal(result.value, 'nudged');
  assert.deepEqual(attemptsOf(journal), [1, 2]);
  assert.match(readFileSync(input, 'utf8'), /ended your turn/);
});

test('a turn with enough output and no return gets the nudge, not a throttle restart', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const steps = [...turn({ say: 'a real answer', tokens: 80 }), { waitLine: true }, { status: 'working' }, { return: 'nudged' }, { status: 'done' }];
  const { result, journal } = await finished(await launch(p, one(steps, { stallMs: 10000 })));
  assert.equal(result.value, 'nudged');
  assert.deepEqual(attemptsOf(journal), [1]);
});

test('status error that stays through every continue: failed with the reason from the transcript, journal failed, null', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const steps = [...start, { apiError: 'server_error', text: 'API Error: Connection lost mid-response.' }, { status: 'error', msg: 'it broke' }];
  const launched = await launch(p, `${META()}return { v: await agent(${lit(promptFor(steps))}, { stallMs: 5000, label: 'hurt' }) };`);
  const { result, state, journal } = await finished(launched);
  assert.deepEqual(result.value, { v: null });
  assert.equal(state.agents[0].state, 'failed');
  // Continued five times (D77), then failed with the transcript's words.
  assert.ok(logged(state, /\[hurt\] failed: API Error: Connection lost mid-response\. \(still failing after 5 continues in a row\)/), JSON.stringify(state.logs));
  assert.equal(journal.filter((r) => r.type === 'failed').length, 1);
  // Six starts, the first and its five continues, all one attempt.
  assert.deepEqual(attemptsOf(journal), [1, 1, 1, 1, 1, 1]);
});

test('status error with nothing in the transcript fails with the status message', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const launched = await launch(p, `${META()}return { v: await agent(${lit(promptFor([...start, { status: 'error', msg: 'it broke' }]))}, { label: 'hurt' }) };`);
  const { result, state } = await finished(launched);
  assert.deepEqual(result.value, { v: null });
  assert.ok(logged(state, /\[hurt\] failed: it broke/));
});

test('status error that clears within the grace goes on as if nothing happened', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const steps = [...start, { status: 'error', msg: 'blip' }, { sleep: 50 }, { status: 'working' }, { sleep: 400 }, { return: 'recovered' }, { status: 'done' }];
  const { result, state } = await finished(await launch(p, one(steps, { stallMs: 5000 })));
  assert.equal(result.value, 'recovered');
  assert.equal(state.agents[0].attempt, 1);
});

test('an API error row at turn end is terminal, and a later good row clears it', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const failing = turn({ say: 'starting', tokens: 80 }, { apiError: 'invalid_request', text: 'API Error: flagged' });
  const recovered = [...turn({ apiError: 'server_error', text: 'API Error: blip' }, { say: 'went on', tokens: 80 }), { waitLine: true }, { status: 'working' }, { return: 'fine' }, { status: 'done' }];
  const launched = await launch(p, `${META()}
const bad = await agent(${lit(promptFor(failing))}, { label: 'bad' });
const good = await agent(${lit(promptFor(recovered))}, { label: 'good' });
return { bad, good };`);
  const { result, state } = await finished(launched);
  assert.deepEqual(result.value, { bad: null, good: 'fine' });
  // Each continue gets its reply and then the same error (D77): the count in a row starts again each time, so the
  // cap in all ends it.
  assert.ok(logged(state, /\[bad\] failed: API Error: flagged \(still failing after 20 continues\)/), JSON.stringify(state.logs));
});

test('retry shares the budget with exits', TIMEOUT, async () => {
  const p = project();
  const quiet = turn({ sleep: 600000 });
  const scenario = { attempts: { 1: [...start, { exit: 1 }], 2: [...start, { exit: 1 }], 3: quiet, 4: quiet, 5: quiet, 6: quiet } };
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(scenario))}, { label: 'x' }).catch((e) => e.message);`);
  for (let attempt = 3; attempt <= 6; attempt++) {
    await until(() => {
      const row = readState(launched.runDir)?.agents[0];
      return row?.attempt === attempt && row.state === 'working';
    }, `attempt ${attempt}`);
    assert.equal((await p.run(['retry', launched.runId, '0'])).code, 0);
  }
  const { result, journal } = await finished(launched);
  assert.equal(result.value, 'x: agent abandoned after 6 attempts (exited -> exited -> user-retry -> user-retry -> user-retry -> user-retry)');
  assert.deepEqual(attemptsOf(journal), [1, 2, 3, 4, 5, 6]);
});

test('retry on every attempt says the user asked', TIMEOUT, async () => {
  const p = project();
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(turn({ sleep: 600000 })))}, { label: 'x' }).catch((e) => e.message);`);
  for (let attempt = 1; attempt <= 6; attempt++) {
    await until(() => {
      const row = readState(launched.runDir)?.agents[0];
      return row?.attempt === attempt && row.state === 'working';
    }, `attempt ${attempt}`);
    assert.equal((await p.run(['retry', launched.runId, '0'])).code, 0);
  }
  assert.equal((await finished(launched)).result.value, 'x: agent abandoned: user requested retry on all 6 attempts');
});

test('a worktree is reused as left across attempts, and the slot is held across them', TIMEOUT, async () => {
  const p = project({ vendors: true });
  git(p.work, 'init', '-q', '-b', 'main');
  writeFileSync(join(p.work, 'file.txt'), 'hello\n');
  git(p.work, 'add', 'file.txt');
  git(p.work, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'first');
  const cwds = p.scratch('cwds');
  const seen = p.scratch('seen');
  const scenario = {
    attempts: {
      1: [...start, { appendCwd: cwds }, { writeFile: 'left-behind.txt' }, { say: 'x' }, { freeze: true }],
      2: [...start, { appendCwd: cwds }, { copyExists: 'left-behind.txt', to: seen }, { return: 'done' }, { status: 'done' }],
    },
  };
  const other = promptFor(returns('later'), 'other');
  const launched = await launch(p, `${META()}return await parallel([
    () => agentDetail(${lit(promptFor(scenario))}, { isolation: 'worktree', stallMs: 300, label: 'w' }),
    () => agent(${lit(other)}, { label: 'other' }),
  ]);`, ['--concurrency', '1']);
  const { result, journal } = await finished(launched);
  const [detail] = result.value;
  assert.equal(detail.result, 'done');
  assert.equal(detail.attempt, 2);
  const [first, second] = readFileSync(cwds, 'utf8').trim().split('\n');
  assert.equal(first, second);
  assert.match(first, /\.herdr\/worktrees\/wf_/);
  assert.equal(readFileSync(seen, 'utf8'), 'yes');
  assert.ok(existsSync(join(detail.worktree, 'left-behind.txt')));
  assert.deepEqual(journal.filter((r) => r.type === 'started').map((r) => r.label), ['w', 'w', 'other']);
});

test('engine SIGKILL then resume: a return it never journaled is harvested, and nothing returned runs again', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const gate = p.scratch('gate');
  const launched = await launch(p, `${META()}
const early = await agent(${lit(promptFor(returns('journaled'), 'early'))}, { label: 'early', stallMs: 0 });
const [harvested, cut] = await parallel([
  () => agent(${lit(promptFor(turn({ waitFile: gate }, { return: { kept: 'on disk' } }), 'harvested'))}, { label: 'harvested', stallMs: 0, schema: { type: 'object' } }),
  () => agent(${lit(promptFor(turn({ sleep: 600000 }), 'cut'))}, { label: 'cut', stallMs: 0 }),
]);
return { early, harvested, cut };`);
  await rowWhen(launched, 1, 'working');
  await rowWhen(launched, 2, 'working');
  const engine = enginePid(launched);
  process.kill(engine, 'SIGSTOP');
  writeFileSync(gate, 'go');
  await until(() => existsSync(join(launched.runDir, 'agents', '1', 'result.json')), 'the return');
  assert.ok(!readJournal(launched.runDir).some((r) => r.type === 'result' && r.index === 1), 'the engine must not have seen it');
  process.kill(engine, 'SIGKILL');
  await until(() => {
    try {
      process.kill(engine, 0);
      return false;
    } catch {
      return true;
    }
  }, 'the engine to die');

  const scriptPath = p.script('edited.js', `${META()}
const early = await agent(${lit(promptFor(returns('journaled'), 'early'))}, { label: 'early', stallMs: 0 });
const [harvested, cut] = await parallel([
  () => agent(${lit(promptFor(turn({ waitFile: gate }, { return: { kept: 'on disk' } }), 'harvested'))}, { label: 'harvested', stallMs: 0, schema: { type: 'object' } }),
  () => agent(${lit(promptFor(returns('cut-rerun'), 'cut'))}, { label: 'cut', stallMs: 0 }),
]);
return { early, harvested, cut };`);
  const out = await p.run(['resume', launched.runId, '--script', scriptPath]);
  assert.equal(out.code, 0, out.stderr);
  const second = await finished(JSON.parse(out.stdout));
  assert.deepEqual(second.result.value.early, 'journaled');
  assert.deepEqual(second.result.value.harvested, { kept: 'on disk' });
  assert.ok(second.journal.some((r) => r.type === 'result' && r.harvested && r.index === 1));
  assert.deepEqual(startedSinceResume(second.journal).filter((l) => l !== 'cut'), []);
  assert.equal(statesOf(second.state).early, 'cached');
  assert.equal(statesOf(second.state).harvested, 'cached');
});

test('the transcript found for a claude agent is the one named by its session id', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const launched = await launch(p, one(returns('x')));
  const { journal } = await finished(launched);
  assert.equal(journal.filter((r) => r.type === 'started').length, 1);
  const path = readFileSync(join(launched.runDir, 'agents', '0', 'attempt-1', 'transcript-path.txt'), 'utf8').trim();
  const sessionId = path.match(/([0-9a-f-]{36})\.jsonl$/)[1];
  assert.match(claudeTranscript(p, sessionId), /"type":"user"/);
});
