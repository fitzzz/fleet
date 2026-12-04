// Edge cases of recovery and account failover in docs/RECOVERY.md: what happens when things arrive
// during a teardown, when the CLI misbehaves, and when one agent's trouble must not reach the others.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  FAKE, META, enginePid, fakeAccounts, finished, hc, hcWrapper, launch, launchClosed, project, promptFor, readJournal, readState, returns, rowWhen, sleep, startLead, turn, typedSoFar, until,
} from './harness.mjs';

const TIMEOUT = { timeout: 90000 };
const QUICK = 30000;
const lit = (value) => JSON.stringify(value);
const WINDOW = 300;
const start = [{ status: 'idle' }, { status: 'working' }];
const frozen = [...start, { say: 'working on it' }, { freeze: true }];
const A = 'claude:a@example.com';
const B = 'claude:b@example.com';
const C = 'claude:c@example.com';
const X = 'codex:x@example.com';
const Y = 'codex:y@example.com';
const soon = (ms) => new Date(Date.now() + ms).toISOString();

const one = (steps, opts = {}) => `${META()}return await agent(${lit(promptFor(steps))}, ${lit({ stallMs: WINDOW, ...opts })});`;
const nullable = (steps, opts = {}) => `${META()}return { v: await agent(${lit(promptFor(steps))}, ${lit({ stallMs: WINDOW, ...opts })}) };`;
const attemptsOf = (journal) => journal.filter((r) => r.type === 'started').map((r) => r.attempt);
const logged = (state, pattern) => state.logs.some((l) => pattern.test(l.message));
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
// A move ends the old terminal and goes straight to waiting for its writer lock.
const oldTerminalGone = async (launched) => {
  const { terminal } = readJournal(launched.runDir).find((r) => r.type === 'started');
  await until(async () => (await hc(['get', '--json', terminal])).code !== 0, 'the old terminal to go');
};
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

function setup(accounts, recovery = {}) {
  const p = project({ vendors: true, recovery });
  const fake = fakeAccounts(p, accounts);
  return { p, fake, env: { env: fake.env } };
}
// hc read sits still for a moment after raising a flag, which holds a teardown open for the test.
function slowRead(p, seconds = 1.5) {
  const flag = p.scratch('reading');
  return { flag, env: { SWARM_HC: hcWrapper(p, `if [ "$1" = read ]; then touch ${lit(flag)}; sleep ${seconds}; fi`) } };
}

// A status other than working, with no turn begun
for (const word of ['blocked', 'error']) {
  test(`${word} then idle before any turn began: the stall timer runs again and the agent restarts`, TIMEOUT, async () => {
    const p = project({ vendors: true });
    const steps = { attempts: { 1: [{ status: word, kind: 'permission', msg: 'first' }, { status: 'idle' }, { freeze: true }], 2: returns('second') } };
    const { result, state } = await finished(await launch(p, one(steps)), QUICK);
    assert.equal(result.value, 'second');
    assert.equal(state.agents[0].attempt, 2);
  });
}

// The screen kept at teardown. `hc read --lines` on a full-screen app (Claude Code with tui fullscreen, Codex) makes core
// scroll it with the wheel to read its history (hc 0.1.20's stitch): about 90 s for a long one that redraws slowly
// (measured), past CONTROL_LIMIT_MS. Run wf_720621d5562a lost 11 of its 46 final screens that way, 30 s each.
for (const profile of ['cl', 'cx']) {
  test(`a returned full-screen agent (${profile}) has its screen saved at once, its history not scrolled`, TIMEOUT, async () => {
    const p = project({ vendors: true });
    const steps = turn({ fullScreen: { lines: 3000, every: 50 } }, { return: 'ok' });
    const launched = await launch(p, `${META()}return await agent(${lit(promptFor(steps))}, { profile: ${lit(profile)} });`);
    const { result, events, state } = await finished(launched);
    assert.equal(result.value, 'ok');
    assert.ok(!logged(state, /did not answer/), 'no hc call ran out of time');
    const at = (word) => events.find((e) => e.type === 'agent' && e.state === word).at;
    assert.ok(at('done') - at('returned') < 5000, `returned to done took ${at('done') - at('returned')} ms`);
    assert.match(readFileSync(join(launched.runDir, 'agents', '0', 'screen.txt'), 'utf8'), /history line 2999/);
  });
}

// A return landing during a teardown
test('a valid return that lands during a stall teardown is taken, not paid for again', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const { flag, env } = slowRead(p, 1);
  const scenario = { attempts: { 1: [...start, { say: 'x' }, { waitFile: flag }, { return: 'first paid for' }, { freeze: true }], 2: returns('second') } };
  const { result, state, journal } = await finished(await launch(p, one(scenario), [], { env }), QUICK);
  assert.equal(result.value, 'first paid for');
  assert.equal(state.agents[0].attempt, 1);
  assert.deepEqual(attemptsOf(journal), [1]);
  assert.ok(journal.find((r) => r.type === 'result').terminal, 'the row names the terminal it came from');
});

test('a valid return that lands during a throttle teardown is taken too', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const { flag, env } = slowRead(p, 1);
  const scenario = { attempts: { 1: [...turn({ say: 'hm', tokens: 5 }), { waitFile: flag }, { return: 'first paid for' }, { freeze: true }], 2: returns('second') } };
  const { result, journal } = await finished(await launch(p, one(scenario, { stallMs: 10000 }), [], { env }), QUICK);
  assert.equal(result.value, 'first paid for');
  assert.deepEqual(attemptsOf(journal), [1]);
});

// skip and retry during a teardown
test('skip during a stall teardown gives null and starts nothing new', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const { flag, env } = slowRead(p);
  const launched = await launch(p, nullable({ attempts: { 1: frozen, 2: returns('second') } }), [], { env });
  await until(() => existsSync(flag), 'the teardown');
  assert.equal((await p.run(['skip', launched.runId, '0'])).code, 0);
  const { result, state, journal } = await finished(launched, QUICK);
  assert.deepEqual(result.value, { v: null });
  assert.equal(state.agents[0].state, 'skipped');
  assert.deepEqual(attemptsOf(journal), [1]);
});

test('skip during an account move gives null and starts nothing on the next account', TIMEOUT, async () => {
  const { p, fake } = setup([{ id: A }, { id: B }]);
  const { flag, env } = slowRead(p);
  const scenario = { byAccount: { [A]: [...start, { limit: 'weekly' }, { freeze: true }], [B]: returns('on b') } };
  const launched = await launch(p, nullable(scenario, { stallMs: 10000 }), ['--accounts', `claude=${A},${B}`], { env: { ...fake.env, ...env } });
  await until(() => existsSync(flag), 'the teardown');
  assert.equal((await p.run(['skip', launched.runId, '0'])).code, 0);
  const { result, state } = await finished(launched, QUICK);
  assert.deepEqual(result.value, { v: null });
  assert.equal(state.agents[0].state, 'skipped');
  assert.deepEqual(fake.runs().map((r) => r.account), [A]);
});

test('retry during an account move starts over: a new conversation, sharing the budget', TIMEOUT, async () => {
  const { p, fake } = setup([{ id: A }, { id: B }]);
  const { flag, env } = slowRead(p);
  const scenario = { byAccount: { [A]: [...start, { limit: 'weekly' }, { freeze: true }], [B]: returns('fresh on b') } };
  const launched = await launch(p, one(scenario, { stallMs: 10000 }), ['--accounts', `claude=${A},${B}`], { env: { ...fake.env, ...env } });
  await until(() => existsSync(flag), 'the teardown');
  assert.equal((await p.run(['retry', launched.runId, '0'])).code, 0);
  const { result, state } = await finished(launched, QUICK);
  assert.equal(result.value, 'fresh on b');
  assert.equal(state.agents[0].attempt, 2);
  const [, second] = fake.runs();
  assert.equal(second.argv.includes('--resume'), false);
});

test('a skip while the writer lock is still held settles at once, with no new terminal', TIMEOUT, async () => {
  const { p, fake, env } = setup([{ id: X }, { id: Y }]);
  const release = p.scratch('release');
  const scenario = { byAccount: { [X]: [...start, { holdWriterLock: true, releaseFile: release }, { say: 'x' }, { sleep: 200 }, { limit: 'reached' }], [Y]: returns('on y') } };
  const launched = await launch(p, nullable(scenario, { profile: 'cx', stallMs: 10000 }), ['--accounts', `codex=${X},${Y}`], env);
  await until(() => readState(launched.runDir)?.logs.some((l) => /usage limit on/.test(l.message)), 'the limit');
  await oldTerminalGone(launched);
  const asked = Date.now();
  assert.equal((await p.run(['skip', launched.runId, '0'])).code, 0);
  const { result, state } = await finished(launched, QUICK);
  writeFileSync(release, 'go');
  assert.ok(Date.now() - asked < 5000, `took ${Date.now() - asked} ms`);
  assert.deepEqual(result.value, { v: null });
  assert.equal(state.agents[0].state, 'skipped');
  assert.deepEqual(fake.runs().map((r) => r.account), [X]);
});

test('a stop while the writer lock is still held starts no new terminal', TIMEOUT, async () => {
  const { p, fake, env } = setup([{ id: X }, { id: Y }]);
  const release = p.scratch('release');
  const scenario = { byAccount: { [X]: [...start, { holdWriterLock: true, releaseFile: release }, { say: 'x' }, { sleep: 200 }, { limit: 'reached' }], [Y]: returns('on y') } };
  const launched = await launch(p, one(scenario, { profile: 'cx', stallMs: 10000 }), ['--accounts', `codex=${X},${Y}`], env);
  await until(() => readState(launched.runDir)?.logs.some((l) => /usage limit on/.test(l.message)), 'the limit');
  await oldTerminalGone(launched);
  const asked = Date.now();
  const stopped = await p.run(['stop', launched.runId, '--json']);
  writeFileSync(release, 'go');
  assert.ok(Date.now() - asked < 4000, `took ${Date.now() - asked} ms`);
  assert.equal(JSON.parse(stopped.stdout).status, 'killed');
  assert.deepEqual(fake.runs().map((r) => r.account), [X]);
  assert.deepEqual(attemptsOf(readJournal(launched.runDir)), [1], 'no terminal was started, even to be killed');
});

// The two safeguards against two processes writing one conversation
test('a move waits until the writer lock is free, however long that takes', TIMEOUT, async () => {
  const { p, fake, env } = setup([{ id: X }, { id: Y }]);
  const release = p.scratch('release');
  const scenario = { byAccount: { [X]: [...start, { holdWriterLock: true, releaseFile: release }, { say: 'remember' }, { sleep: 200 }, { limit: 'reached' }], [Y]: [{ status: 'working' }, { return: 'moved' }, { status: 'done' }] } };
  // The same move with no lock held: once it has been made, the held one has had its time.
  const free = { byAccount: { [X]: [...start, { say: 'remember' }, { sleep: 200 }, { limit: 'reached' }], [Y]: [{ status: 'working' }, { return: 'free' }, { status: 'done' }] } };
  const launched = await launch(p, `${META()}return await parallel([
    () => agent(${lit(promptFor(scenario, 'held'))}, { profile: 'cx', stallMs: 10000, label: 'held' }),
    () => agent(${lit(promptFor(free, 'free'))}, { profile: 'cx', stallMs: 10000, label: 'free' }),
  ]);`, ['--accounts', `codex=${X},${Y}`], env);
  await rowWhen(launched, 1, 'done');
  assert.equal(fake.runs().filter((r) => r.account === Y).length, 1, 'nothing may start on the next account while the old writer holds the lock');
  const released = Date.now();
  writeFileSync(release, 'go');
  const { result, state } = await finished(launched, QUICK);
  assert.deepEqual(result.value, ['moved', 'free']);
  assert.equal(state.agents[0].attempt, 1);
  assert.equal(state.agents[0].account, Y);
  assert.ok(fake.runs().at(-1).at > released, 'the resume came after the release');
});

// hc kill and hc rm normally return once the program has ended. Here they answer at once and it ends
// later, as when the calls give up at their limit. Core will not start a second terminal under the
// held name, so going ahead too early costs the attempt rather than an overlap, and both are checked.
test('a move waits for the old process to end: an agent still writing never overlaps the new one', TIMEOUT, async () => {
  const { p, fake } = setup([{ id: A }, { id: B }]);
  const beats = p.scratch('beats');
  const stamp = p.scratch('stamp');
  const lateKill = hcWrapper(p, 'case "$1" in kill|rm) (sleep 2; hc "$1" "$2") >/dev/null 2>&1 & exit 0;; esac');
  const env = { env: { ...fake.env, SWARM_HC: lateKill } };
  const scenario = { byAccount: { [A]: [...start, { ignoreHup: true }, { beatFile: beats }, { say: 'x' }, { sleep: 100 }, { limit: 'weekly' }, { freeze: true }], [B]: [{ stampTo: stamp }, { status: 'working' }, { return: 'moved' }, { status: 'done' }] } };
  const { result, state } = await finished(await launch(p, one(scenario, { stallMs: 10000 }), ['--accounts', `claude=${A},${B}`], env), QUICK);
  assert.equal(result.value, 'moved');
  assert.equal(state.agents[0].attempt, 1);
  const lastBeat = Math.max(...readFileSync(beats, 'utf8').trim().split('\n').map(Number));
  const started = Number(readFileSync(stamp, 'utf8').trim());
  assert.ok(lastBeat < started, `the old agent wrote until ${lastBeat}, the new one started at ${started}`);
});

// The throttle rule
test('a low turn on a later attempt gets the nudge: the throttle rule is for the first attempt', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const low = [...turn({ say: 'hm', tokens: 5 }), { waitLine: true }, { status: 'working' }, { freeze: true }];
  const scenario = { attempts: { 1: frozen, 2: low, 3: frozen, 4: returns('fourth') } };
  const { result, state, journal } = await finished(await launch(p, one(scenario)), QUICK);
  assert.equal(result.value, 'fourth');
  assert.deepEqual(attemptsOf(journal), [1, 2, 3, 4]);
  assert.equal(logged(state, /throttled/), false);
});

test('a low first turn after an account move gets the nudge: a resumed agent is not throttled', TIMEOUT, async () => {
  const { p, fake, env } = setup([{ id: A }, { id: B }]);
  const scenario = { byAccount: { [A]: [...start, { say: 'x' }, { limit: 'weekly' }], [B]: [{ status: 'working' }, { say: 'hm', tokens: 5 }, { status: 'done' }, { status: 'idle' }, { waitLine: true }, { status: 'working' }, { return: 'nudged' }, { status: 'done' }] } };
  const { result, state } = await finished(await launch(p, one(scenario, { stallMs: 10000 }), ['--accounts', `claude=${A},${B}`], env), QUICK);
  assert.equal(result.value, 'nudged');
  assert.equal(state.agents[0].attempt, 1);
  assert.equal(fake.runs().length, 2);
  assert.equal(logged(state, /throttled/), false);
});

// The Codex hook review
test('text on the screen that only mentions a review is not the hook prompt: nothing is typed into the agent', TIMEOUT, async () => {
  const { p, fake, env } = setup([{ id: X }]);
  const home = join(fake.dir, 'homes', X);
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, 'hooks.json'), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ command: "bash '/x/herdr-agent-state.sh' session" }] }] } }));
  const input = p.scratch('input');
  const scenario = { preamble: 'Task: this pull request needs review', startDelayMs: 2500, fresh: [{ inputTo: input }, ...returns('reviewed')] };
  const { result, state } = await finished(await launch(p, one(scenario, { profile: 'cx', stallMs: 30000 }), ['--accounts', `codex=${X}`], env), QUICK);
  assert.equal(result.value, 'reviewed');
  assert.equal(readFileSync(input, 'utf8'), '');
  assert.equal(logged(state, /approved Herdr's session hook/), false);
});

// What is kept of an attempt
test('the transcript path of an attempt is kept even when its terminal can no longer be read', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const gone = hcWrapper(p, 'if [ "$1" = read ]; then echo \'{"error":{"kind":"not_found","message":"gone"}}\' >&2; exit 3; fi');
  const launched = await launch(p, one({ attempts: { 1: frozen, 2: returns('second') } }), [], { env: { SWARM_HC: gone } });
  await finished(launched, QUICK);
  const path = readFileSync(join(launched.runDir, 'agents', '0', 'attempt-1', 'transcript-path.txt'), 'utf8').trim();
  assert.match(path, /\.jsonl$/);
});

test('fleet resume goes on counting attempts, so an earlier launch keeps its evidence', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const scenario = { attempts: { 1: frozen, 2: [...start, { say: 'x' }, { sleep: 600000 }], 3: returns('third') } };
  const launched = await launch(p, one(scenario, { stallMs: 500 }));
  await until(() => {
    const row = readState(launched.runDir)?.agents[0];
    return row?.attempt === 2 && row.state === 'working';
  }, 'attempt 2');
  const attempt1 = join(launched.runDir, 'agents', '0', 'attempt-1');
  const screenBefore = readFileSync(join(attempt1, 'screen.txt'), 'utf8');
  const pathBefore = readFileSync(join(attempt1, 'transcript-path.txt'), 'utf8');
  assert.equal((await p.run(['stop', launched.runId])).code, 0);
  const out = await p.run(['resume', launched.runId]);
  assert.equal(out.code, 0, out.stderr);
  const { result, journal } = await finished(JSON.parse(out.stdout), QUICK);
  assert.equal(result.value, 'third');
  assert.deepEqual(attemptsOf(journal), [1, 2, 3]);
  assert.equal(readFileSync(join(attempt1, 'screen.txt'), 'utf8'), screenBefore);
  assert.equal(readFileSync(join(attempt1, 'transcript-path.txt'), 'utf8'), pathBefore);
});

test('SWARM_STALL_MS on fleet resume replaces the window', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const scenario = { attempts: { 1: frozen, 2: frozen, 3: returns('third') } };
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(scenario))}, { label: 'x' });`);
  await rowWhen(launched, 0, 'working');
  assert.equal((await p.run(['stop', launched.runId])).code, 0);
  // Attempt 3 starts and calls `fleet return` under this window, which takes 100 to 260 ms on a loaded machine (measured);
  // the run's own window is the default 600000.
  const out = await p.run(['resume', launched.runId], { env: { SWARM_STALL_MS: '1000' } });
  assert.equal(out.code, 0, out.stderr);
  const resumed = await finished(JSON.parse(out.stdout), QUICK);
  assert.equal(resumed.result.value, 'third');
  assert.equal(resumed.state.logs.filter((l) => /\[stall\] agent "x" stalled \(no progress for 1000ms\)/.test(l.message)).length, 1, JSON.stringify(resumed.state.logs));
});

// Two agents hitting different rows on one account
// A limit is seen at a poll, a tenth of stallMs apart: 200 ms here, so the first agent's is seen before the second's, 400 ms later.
test('a limit row with no reset does not throw away a reset another agent is waiting for', TIMEOUT, async () => {
  const { p, fake } = setup([{ id: A, windows: [{ kind: 'weekly', label: '7d Opus', used_percent: 100, resets_at: soon(3000), model_label: 'Opus' }] }]);
  const scenario = (tag, delay) => promptFor({ fresh: [...start, { sleep: delay }, { limit: 'model' }], resume: [{ status: 'working' }, { return: `after ${tag}` }, { status: 'done' }] }, tag);
  const launched = await launch(p, `${META()}return await parallel([
    () => agent(${lit(scenario('known', 0))}, { model: 'claude-opus-5-5', stallMs: 2000 }),
    () => agent(${lit(scenario('unknown', 400))}, { model: 'claude-fable-5', stallMs: 2000 }),
  ]);`, ['--accounts', `claude=${A}`], { env: fake.env });
  const { result, state } = await finished(launched, QUICK);
  assert.deepEqual(result.value, ['after known', 'after unknown'], JSON.stringify(state.logs));
});

// A custom runner under a plan
test('a custom runner that declares a transcript keeps its own program under a plan, and the log says so', TIMEOUT, async () => {
  const { p, fake, env } = setup([{ id: A }]);
  const cfgPath = join(p.env.XDG_CONFIG_HOME, 'fleet', 'config.json');
  const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
  cfg.runners.mine = { kind: 'custom', transcript: 'claude', command: [FAKE, '--as', 'claude', '--fake-root', p.dir] };
  writeFileSync(cfgPath, JSON.stringify(cfg));
  const { result, state } = await finished(await launch(p, one(returns('my own'), { runner: 'mine', stallMs: 10000 }), ['--accounts', `claude=${A}`], env), QUICK);
  assert.equal(result.value, 'my own');
  assert.equal(state.agents[0].account, null);
  assert.deepEqual(fake.runs(), []);
  assert.ok(logged(state, /runner mine is custom.*own login/), JSON.stringify(state.logs));
});

// 2026-11-29: after a reboot herdr-core had PATH=/usr/local/bin:/usr/bin, `env` could not find agy, and each agent burnt
// its six attempts in a second as "exited without returning". A program env cannot find now fails at once, saying so.
test('a runner whose program cannot be found fails at once, naming it', TIMEOUT, async () => {
  const { p, env } = setup([{ id: A }]);
  const cfgPath = join(p.env.XDG_CONFIG_HOME, 'fleet', 'config.json');
  const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
  cfg.runners.gone = { kind: 'custom', command: ['fleet-no-such-program'] };
  writeFileSync(cfgPath, JSON.stringify(cfg));
  const { state } = await finished(await launch(p, `${META()}return await agent('p', { label: 'g', runner: 'gone', stallMs: 10000 });`, [], env), QUICK);
  const row = state.agents[0];
  assert.equal(row.state, 'failed', JSON.stringify(state.logs));
  assert.match(row.error ?? '', /the program fleet-no-such-program was not found on the agent's PATH/);
  assert.equal(row.attempt, 1, 'no restarts');
});

// agent-accounts misbehaving
test('a list that hangs at launch is refused with a clear message', TIMEOUT, async () => {
  const { p, fake, env } = setup([{ id: A }], { listLimitMs: 300 });
  fake.hangAfter(0);
  const asked = Date.now();
  const out = await p.run(['run', p.script('s.js', `${META()}return 1;`), '--accounts', `claude=${A}`], env);
  assert.equal(out.code, 1);
  assert.match(out.stderr, /list --json did not answer within 300 ms/);
  assert.ok(Date.now() - asked < 10000);
});

test('skip reaches an agent held up by a hung list', TIMEOUT, async () => {
  const { p, fake, env } = setup([{ id: A }], { listMemoMs: 0, listLimitMs: 60000 });
  fake.hangAfter(1);
  const launched = await launch(p, nullable(returns('never'), { stallMs: 1000 }), ['--accounts', `claude=${A}`], env);
  await rowWhen(launched, 0, 'starting');
  await until(() => fake.hungPids().length, 'the hung read');
  assert.equal((await p.run(['skip', launched.runId, '0'])).code, 0);
  const { result, state } = await finished(launched, QUICK);
  assert.deepEqual(result.value, { v: null });
  assert.equal(state.agents[0].state, 'skipped');
  assert.deepEqual(fake.runs(), []);
});

test('stop does not wait for a hung list, and the read does not outlive the engine', TIMEOUT, async () => {
  const { p, fake, env } = setup([{ id: A }], { listMemoMs: 0, listLimitMs: 60000 });
  fake.hangAfter(1);
  const launched = await launch(p, one(returns('never')), ['--accounts', `claude=${A}`], env);
  await until(() => fake.hungPids().length, 'the hung read');
  const asked = Date.now();
  const stopped = await p.run(['stop', launched.runId, '--json']);
  assert.ok(Date.now() - asked < 4000, `took ${Date.now() - asked} ms`);
  assert.equal(JSON.parse(stopped.stdout).status, 'killed');
  await until(() => !alive(fake.hungPids()[0]), 'the read to end', 5000);
});

test('a read that hangs during a run counts as a failed read: the last list carries on', TIMEOUT, async () => {
  const { p, fake, env } = setup([{ id: A }], { listMemoMs: 0, listLimitMs: 200 });
  fake.hangAfter(1);
  const { result, state } = await finished(await launch(p, one(returns('on the last list'), { stallMs: 10000 }), ['--accounts', `claude=${A}`], env), QUICK);
  assert.equal(result.value, 'on the last list');
  assert.ok(logged(state, /keeping the last list.*did not answer/), JSON.stringify(state.logs));
});

test('a list that fails right after a good launch does not fail the agent: the launch list is used', TIMEOUT, async () => {
  const { p, fake, env } = setup([{ id: A }]);
  fake.failAfter(1);
  const { result } = await finished(await launch(p, one(returns('on the launch list'), { stallMs: 10000 }), ['--accounts', `claude=${A}`], env), QUICK);
  assert.equal(result.value, 'on the launch list');
});

test('a list that keeps failing later is logged and the last one kept', TIMEOUT, async () => {
  const { p, fake, env } = setup([{ id: A }], { listMemoMs: 0 });
  fake.failAfter(1);
  const { result, state } = await finished(await launch(p, one(returns('kept'), { stallMs: 10000 }), ['--accounts', `claude=${A}`], env), QUICK);
  assert.equal(result.value, 'kept');
  assert.ok(logged(state, /keeping the last list.*boom/), JSON.stringify(state.logs));
});

test('a list that is not a list is refused at launch with a message, not a stack', TIMEOUT, async () => {
  const { p, fake, env } = setup([{ id: A }]);
  const script = p.script('s.js', `${META()}return 1;`);
  for (const text of ['null', '[]', '{"schema":"bahamut.agent-accounts/1"}', '{"schema":"bahamut.agent-accounts/1","accounts":[null]}']) {
    fake.relistRaw(text);
    const out = await p.run(['run', script, '--accounts', `claude=${A}`], env);
    assert.equal(out.code, 1, text);
    assert.match(out.stderr, /list --json/, text);
    assert.doesNotMatch(out.stderr, /\n\s+at /, text);
  }
});

test('a reset the list cannot state is an unknown reset: the agent is declined, not stuck', TIMEOUT, async () => {
  const { p, env } = setup([{ id: A, windows: [{ kind: 'weekly', label: '7d', used_percent: 100, resets_at: 'soon' }] }]);
  const { result, state } = await finished(await launch(p, nullable([...start, { limit: 'model' }], { label: 'x', stallMs: 1000 }), ['--accounts', `claude=${A}`], env), QUICK);
  assert.deepEqual(result.value, { v: null });
  assert.equal(state.agents[0].state, 'failed');
  assert.ok(logged(state, /\[x\] failed: usage limit: no account left and no known reset/), JSON.stringify(state.logs));
});

// A launch agent-accounts will not run
test('a launch refused on the first account moves to the next, using none of the budget', TIMEOUT, async () => {
  const { p, fake, env } = setup([{ id: A }, { id: B }]);
  fake.refuse(A, 'credentials are gone');
  const { result, state, journal } = await finished(await launch(p, one(returns('on b'), { label: 'x', stallMs: 10000 }), ['--accounts', `claude=${A},${B}`], env), QUICK);
  assert.equal(result.value, 'on b');
  assert.equal(state.agents[0].attempt, 1);
  assert.equal(state.agents[0].account, B);
  assert.deepEqual(attemptsOf(journal), [1, 1]);
  assert.equal(state.agents[0].moves[0].from, A);
  assert.deepEqual(fake.runs().map((r) => r.account), [B]);
  assert.ok(logged(state, /launch on claude:a@example.com exited 2: agent-accounts: credentials are gone/), JSON.stringify(state.logs));
});

test('after a limit, a refused fallback passes to the one after it, carrying the same conversation', TIMEOUT, async () => {
  const { p, fake, env } = setup([{ id: A }, { id: B }, { id: C }]);
  fake.refuse(B, 'no');
  const scenario = { byAccount: { [A]: [...start, { say: 'x' }, { limit: 'weekly' }], [C]: [{ status: 'working' }, { return: 'on c' }, { status: 'done' }] } };
  const { result, state } = await finished(await launch(p, one(scenario, { stallMs: 10000 }), ['--accounts', `claude=${A},${B},${C}`], env), QUICK);
  assert.equal(result.value, 'on c');
  assert.equal(state.agents[0].attempt, 1);
  assert.equal(state.agents[0].account, C);
  const [first, second] = fake.runs();
  assert.equal(second.account, C);
  assert.equal(second.argv[second.argv.indexOf('--resume') + 1], first.argv[first.argv.indexOf('--session-id') + 1]);
});

test('every account refusing declines with the refusal text', TIMEOUT, async () => {
  const { p, fake, env } = setup([{ id: A }, { id: B }]);
  fake.refuse(A, 'first refusal');
  fake.refuse(B, 'second refusal');
  const { result, state, journal } = await finished(await launch(p, nullable(returns('never'), { label: 'x', stallMs: 10000 }), ['--accounts', `claude=${A},${B}`], env), QUICK);
  assert.deepEqual(result.value, { v: null });
  assert.equal(state.agents[0].state, 'failed');
  assert.deepEqual(attemptsOf(journal), [1, 1]);
  const failed = state.logs.find((l) => l.message.startsWith('[x] failed: ')).message;
  assert.equal(failed, `[x] failed: could not start on any account: ${A} exited 2: agent-accounts: first refusal; ${B} exited 2: agent-accounts: second refusal`);
});

// Run wf_a2696d1c3b43: Codex refused a flag agent-accounts passed, on every account alike.
test('a launch that exits early on every account says it could not start, with the error line whole', TIMEOUT, async () => {
  const { p, fake, env } = setup([{ id: X }, { id: Y }]);
  const line = 'Error adding directories: Ignoring --add-dir (/home/programmer/Work/Repos/portal-build-service/.git/worktrees/r4-wave0) because the effective permissions do not allow additional writable roots. Switch to workspace-write or danger-full-access to allow them.';
  const steps = [{ print: 'starting up' }, { print: line }, { print: '[hc] incomplete: older output may be missing' }, { exit: 1 }];
  const { result, state, journal } = await finished(await launch(p, nullable(steps, { label: 'x', profile: 'cx', stallMs: 10000 }), ['--accounts', `codex=${X},${Y}`], env), QUICK);
  assert.deepEqual(result.value, { v: null });
  assert.equal(state.agents[0].state, 'failed');
  assert.deepEqual(attemptsOf(journal), [1, 1], 'none of the budget');
  assert.deepEqual(fake.runs().map((r) => r.account), [X, Y], 'it still moves on, as a refusal looks the same');
  const excerpt = `exited 1: ${line.slice(0, 199)}…`;
  assert.equal(state.agents[0].moves[0].reason, `launch on ${X} ${excerpt}`.slice(0, 200));
  assert.ok(logged(state, new RegExp(`^\\[x\\] launch on ${Y} exited 1: Error adding directories: `)), JSON.stringify(state.logs));
  const failed = state.logs.find((l) => l.message.startsWith('[x] failed: ')).message;
  assert.equal(failed, `[x] failed: could not start on any account (${X}, ${Y}): ${excerpt}`);
  assert.doesNotMatch(JSON.stringify(state.logs), /\[hc\] incomplete|no account left/);
});

test('accounts used up by a limit keep the limit wording, though the last one refused its launch', TIMEOUT, async () => {
  const { p, fake, env } = setup([{ id: A }, { id: B }]);
  fake.refuse(B, 'no');
  const scenario = { byAccount: { [A]: [...start, { say: 'x' }, { limit: 'model' }] } };
  const { result, state } = await finished(await launch(p, nullable(scenario, { label: 'x', stallMs: 10000 }), ['--accounts', `claude=${A},${B}`], env), QUICK);
  assert.deepEqual(result.value, { v: null });
  assert.ok(logged(state, new RegExp(`^\\[x\\] failed: launch on ${B} exited 2: agent-accounts: no: no account left and no known reset$`)), JSON.stringify(state.logs));
});

test('a resume that fails on the only account left falls back to a fresh start there', TIMEOUT, async () => {
  const { p, env } = setup([{ id: A }, { id: B }]);
  const scenario = { refuseResume: true, byAccount: { [A]: [...start, { say: 'x' }, { limit: 'weekly' }], [B]: returns('started over') } };
  const { result, state } = await finished(await launch(p, one(scenario, { stallMs: 10000 }), ['--accounts', `claude=${A},${B}`], env), QUICK);
  assert.equal(result.value, 'started over');
  assert.equal(state.agents[0].attempt, 2);
});

// A frozen machine
test('a freeze of the engine itself is not a stall: the window starts again when it wakes', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const gate = p.scratch('gate');
  const steps = { attempts: { 1: [...start, { say: 'x' }, { waitFile: gate }, { return: 'same attempt' }, { status: 'done' }], 2: returns('restarted') } };
  const launched = await launch(p, `${META()}return await parallel([
    () => agent(${lit(promptFor(steps, 'one'))}, { stallMs: 1500 }),
    () => agent(${lit(promptFor(turn({ freeze: true }), 'two'))}, { stallMs: 60000, label: 'other' }),
  ]);`);
  await rowWhen(launched, 0, 'working');
  await rowWhen(launched, 1, 'working');
  // Past the first poll, so nothing is waiting to be read when it wakes.
  await sleep(500);
  const engine = enginePid(launched);
  process.kill(engine, 'SIGSTOP');
  await sleep(2500);
  process.kill(engine, 'SIGCONT');
  // A woken engine runs its overdue timers, this agent's poll among them, before it gets to a control
  // line that comes after. So once the other agent is skipped, any stall has been called.
  assert.equal((await p.run(['skip', launched.runId, '1'])).code, 0);
  await rowWhen(launched, 1, 'skipped');
  assert.equal(readState(launched.runDir).agents[0].attempt, 1);
  writeFileSync(gate, 'go');
  const { result, state } = await finished(launched, QUICK);
  assert.deepEqual(result.value, ['same attempt', null]);
  assert.equal(state.agents[0].attempt, 1);
});

// What a transcript can hold
test('a plain user row during a tool does not start the stall timer', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const steps = [...start, { toolOpen: 'a' }, { userSays: '<task-notification>done</task-notification>' }, { sleep: WINDOW * 4 }, { toolClose: 'a' }, { return: 'tool done' }, { status: 'done' }];
  const { result, state } = await finished(await launch(p, one(steps)), QUICK);
  assert.equal(result.value, 'tool done');
  assert.equal(state.agents[0].attempt, 1);
});

test('a tool left open at a turn end does not keep the stall timer off afterwards', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const scenario = { attempts: { 1: [...start, { toolOpen: 'a' }, { status: 'done' }, { status: 'idle' }, { waitLine: true }, { status: 'working' }, { freeze: true }], 2: returns('second') } };
  const { result, state } = await finished(await launch(p, one(scenario, { stallMs: 500 })), QUICK);
  assert.equal(result.value, 'second');
  assert.equal(state.agents[0].attempt, 2);
});

test('a valid return alongside a tool that never ends finishes once the transcript has been silent for the window', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const steps = [...start, { toolOpen: 'a' }, { return: 'held' }, { freeze: true }];
  const { result, state } = await finished(await launch(p, one(steps, { stallMs: 500 })), QUICK);
  assert.equal(result.value, 'held');
  assert.equal(state.agents[0].attempt, 1);
  assert.equal(state.agents[0].state, 'done');
});

test('a null row in one agent\'s transcript does not end the run', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const steps = [...start, { rawRow: 'null' }, { sleep: 800 }, { say: 'went on' }, { return: 'fine' }, { status: 'done' }];
  for (const profile of ['cl', 'cx']) {
    const { result } = await finished(await launch(p, one(steps, { profile, stallMs: 5000 })), QUICK);
    assert.equal(result.status, 'completed');
    assert.equal(result.value, 'fine');
  }
});

// What the lead is told
// Past core's wait for a new terminal's output to settle. A send already in that wait when the run
// ends cannot be called back, and would land once the lead frees up.
const attentionCount = (launched) => {
  const path = join(launched.runDir, 'attention.txt');
  return existsSync(path) ? readFileSync(path, 'utf8').split('<fleet:attention ').length - 1 : 0;
};
const blockedLead = async (p, input, gate) => {
  const lead = await startLead(p, [{ logInput: input }, { status: 'blocked', kind: 'permission' }, { waitFile: gate }, { status: 'idle' }]);
  // This returns only once core has finished that wait.
  await until(async () => /blocked/.test((await hc(['get', '--json', lead])).stdout), 'the lead to report blocked');
  assert.equal((await hc(['send', '--force', lead, 'settled'])).code, 0);
  return lead;
};

test('attention messages that no longer hold are dropped: a lead that frees up after the run hears only how it ended', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const input = p.scratch('lead.log');
  const gate = p.scratch('lead-gate');
  const lead = await blockedLead(p, input, gate);
  const answered = p.scratch('answered');
  const steps = (tag) => promptFor([...start, { status: 'blocked', kind: 'permission' }, { waitFile: answered }, { status: 'working' }, { return: tag }, { status: 'done' }], tag);
  const launched = await launch(p, `${META()}return await parallel([
    () => agent(${lit(steps('one'))}, { stallMs: 10000 }),
    () => agent(${lit(steps('two'))}, { stallMs: 10000 }),
  ]);`, [], { env: { HC_TERMINAL_ID: lead } });
  await until(() => attentionCount(launched) === 2, 'both attention messages');
  writeFileSync(answered, 'go');
  await until(() => existsSync(join(launched.runDir, 'result.json')), 'the run to end');
  writeFileSync(gate, 'go');
  const engine = JSON.parse(readFileSync(join(launched.runDir, 'run.json'), 'utf8')).engineTerminal;
  await finished(launched, QUICK);
  await until(() => existsSync(input) && readFileSync(input, 'utf8').includes('fleet:end'), 'the end end message');
  await launchClosed(engine);
  await typedSoFar(lead, input);
  const typed = readFileSync(input, 'utf8');
  assert.equal(typed.split('<fleet:attention ').length - 1, 0, typed);
  assert.equal(typed.split('<fleet:end ').length - 1, 1, typed);
  assert.equal(readFileSync(join(launched.runDir, 'attention.txt'), 'utf8').split('<fleet:attention ').length - 1, 2, 'attention.txt is the full record');
  await hc(['kill', lead]);
});

test('attention messages that still hold when the lead frees up arrive as one message', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const input = p.scratch('lead.log');
  const gate = p.scratch('lead-gate');
  const lead = await blockedLead(p, input, gate);
  const answered = p.scratch('answered');
  const steps = (tag) => promptFor([...start, { status: 'blocked', kind: 'permission' }, { waitFile: answered }, { status: 'working' }, { return: tag }, { status: 'done' }], tag);
  const launched = await launch(p, `${META()}return await parallel([
    () => agent(${lit(steps('one'))}, { stallMs: 10000 }),
    () => agent(${lit(steps('two'))}, { stallMs: 10000 }),
  ]);`, [], { env: { HC_TERMINAL_ID: lead } });
  await until(() => attentionCount(launched) === 2, 'both attention messages');
  writeFileSync(gate, 'go');
  await until(() => existsSync(input) && readFileSync(input, 'utf8').split('<fleet:attention ').length === 3, 'the attention messages');
  assert.match(readFileSync(input, 'utf8'), /<\/fleet:attention>\n<fleet:attention /);
  writeFileSync(answered, 'go');
  await finished(launched, QUICK);
  await hc(['kill', lead]);
});
