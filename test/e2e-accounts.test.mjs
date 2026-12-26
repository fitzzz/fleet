// Account failover in docs/RECOVERY.md, through a fake agent-accounts. Never the real one.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  META, engineOf, fakeAccounts, finished, hc, launch, project, promptFor, readJournal, readState, returns, rowWhen, startLead, until,
} from './harness.mjs';

const TIMEOUT = { timeout: 180000 };
const lit = (value) => JSON.stringify(value);
const start = [{ status: 'idle' }, { status: 'working' }];
const A = 'claude:a@example.com';
const B = 'claude:b@example.com';
const C = 'claude:c@example.com';
const X = 'codex:x@example.com';
const Y = 'codex:y@example.com';
const soon = (ms) => new Date(Date.now() + ms).toISOString();
const limitWindow = (resets_at, extra = {}) => ({ kind: 'weekly', label: '7d', used_percent: 100, resets_at, ...extra });
const logged = (state, pattern) => state.logs.some((l) => pattern.test(l.message));

function setup(accounts, { defaults, ...config } = {}) {
  const p = project({ vendors: true, config });
  const fake = fakeAccounts(p, accounts, { defaults });
  return { p, fake, env: { env: fake.env } };
}

const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
const conversations = (p, vendor) => walk(join(p.dir, `.${vendor}`)).filter((f) => f.endsWith('.jsonl'));
const moved = 'Your session moved to another account because of a usage limit. Continue where you left off, and deliver your result with the same command.';

test('claude: a limit moves to the fallback, same conversation, same attempt, no budget used', TIMEOUT, async () => {
  const { p, fake, env } = setup([{ id: A }, { id: B }]);
  const scenario = { byAccount: { [A]: [...start, { say: 'remember PEBBLE' }, { limit: 'weekly' }], [B]: [{ status: 'working' }, { return: 'PEBBLE' }, { status: 'done' }] } };
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(scenario))}, { label: 'mover', stallMs: 10000 });`, ['--accounts', `claude=${A},${B}`], env);
  const { result, state, journal } = await finished(launched);
  assert.equal(result.value, 'PEBBLE');
  const row = state.agents[0];
  assert.equal(row.attempt, 1);
  assert.equal(row.account, B);
  assert.equal(row.moves.length, 1);
  assert.equal(row.moves[0].from, A);
  assert.equal(row.moves[0].to, B);
  assert.match(row.moves[0].reason, /weekly limit/);
  assert.ok(logged(state, new RegExp(`\\[mover\\] moved from ${A} to ${B}: You've hit your weekly limit`)), JSON.stringify(state.logs));

  const started = journal.filter((r) => r.type === 'started');
  assert.deepEqual(started.map((r) => r.attempt), [1, 1]);
  assert.deepEqual(started.map((r) => r.account), [A, B]);
  assert.notEqual(started[0].terminal, started[1].terminal);
  assert.equal(started[0].key, started[1].key);

  const [first, second] = fake.runs();
  assert.equal(first.account, A);
  assert.equal(second.account, B);
  const session = first.argv[first.argv.indexOf('--session-id') + 1];
  assert.equal(second.argv[second.argv.indexOf('--resume') + 1], session);
  assert.equal(second.argv.includes('--session-id'), false);
  assert.equal(second.argv.at(-1), moved);
  assert.equal(second.argv.at(-2), '--');
  // Every flag it started with, in the same order.
  const flags = (argv) => argv.slice(0, argv.indexOf('--')).filter((a, i, all) => !['--session-id', '--resume'].includes(a) && !['--session-id', '--resume'].includes(all[i - 1]));
  assert.deepEqual(flags(second.argv), flags(first.argv));

  assert.equal(conversations(p, 'claude').length, 1);
  const text = readFileSync(conversations(p, 'claude')[0], 'utf8');
  assert.match(text, /remember PEBBLE/);
  assert.ok(text.includes(moved));
  assert.ok(existsSync(join(launched.runDir, 'agents', '0', 'attempt-1', 'screen.txt')));
  assert.ok(existsSync(join(launched.runDir, 'agents', '0', 'attempt-1', 'screen-1.txt')));

  const status = await p.run(['status', launched.runId]);
  assert.match(status.stdout, new RegExp(B));
  assert.match(status.stdout, /moved 1x/);
  const run = JSON.parse(readFileSync(join(launched.runDir, 'run.json')));
  assert.deepEqual(run.accounts, { claude: [A, B] });
});

test('codex: a limit moves to the fallback with resume <thread>, after the writer lock is free', TIMEOUT, async () => {
  const { p, fake, env } = setup([{ id: X }, { id: Y }]);
  const scenario = { byAccount: { [X]: [...start, { holdWriterLock: true }, { say: 'remember PEBBLE' }, { sleep: 200 }, { limit: 'reached' }], [Y]: [{ status: 'working' }, { return: 'PEBBLE' }, { status: 'done' }] } };
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(scenario))}, { profile: 'cx', label: 'mover', stallMs: 10000 });`, ['--accounts', `codex=${X},${Y}`], env);
  const { result, state, journal } = await finished(launched);
  assert.equal(result.value, 'PEBBLE');
  assert.equal(state.agents[0].attempt, 1, 'a resume refused for a held lock would have cost an attempt');
  assert.equal(state.agents[0].account, Y);
  assert.deepEqual(journal.filter((r) => r.type === 'started').map((r) => r.attempt), [1, 1]);
  const [first, second] = fake.runs();
  assert.equal(first.argv.includes('resume'), false);
  assert.equal(second.argv[0], 'resume');
  const rollout = conversations(p, 'codex');
  assert.equal(rollout.length, 1);
  const thread = /([0-9a-f-]{36})\.jsonl$/.exec(rollout[0])[1];
  assert.equal(second.argv.at(-2), thread);
  assert.equal(second.argv.at(-1), moved);
  // Real order: resume, then --no-daemon, then the flags it started with.
  assert.ok(second.argv.indexOf('--no-daemon') > second.argv.indexOf('resume'));
  // Codex 0.180.0 refuses --add-dir on a resume; the session keeps the folders it was first given (D162).
  assert.ok(first.argv.includes('--add-dir'));
  assert.equal(second.argv.includes('--add-dir'), false);
  assert.ok(logged(state, /moved from codex:x@example.com to codex:y@example.com: workspace_owner_credits_depleted/));
});

test('codex: a window at 100% leaves a working agent alone; it moves when it stops there', TIMEOUT, async () => {
  const { p, fake, env } = setup([{ id: X }, { id: Y }]);
  const scenario = { byAccount: { [X]: [...start, { limit: 'used', credits: true }, { say: 'more work', tokens: 90 }, { limit: 'used', resetsAt: 1 }, { say: 'and more', tokens: 90 }, { limit: 'used', resetsAt: 1 }, { status: 'done' }, { status: 'idle' }], [Y]: [{ status: 'working' }, { return: 'moved at the turn end' }, { status: 'done' }] } };
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(scenario))}, { profile: 'cx', stallMs: 10000 });`, ['--accounts', `codex=${X},${Y}`], env);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'moved at the turn end');
  assert.equal(state.agents[0].moves.length, 1);
  assert.match(state.agents[0].moves[0].reason, /window at 100%/);
  assert.equal(fake.runs().length, 2);
});

test('a window at 100% with credits left does not move an agent that ends its turn', TIMEOUT, async () => {
  const { p, fake, env } = setup([{ id: X }, { id: Y }]);
  const steps = [...start, { say: 'work', tokens: 90 }, { limit: 'used', credits: true }, { status: 'done' }, { status: 'idle' }, { waitLine: true }, { status: 'working' }, { return: 'stayed' }, { status: 'done' }];
  const { result } = await finished(await launch(p, `${META()}return await agent(${lit(promptFor(steps))}, { profile: 'cx', stallMs: 10000 });`, ['--accounts', `codex=${X},${Y}`], env));
  assert.equal(result.value, 'stayed');
  assert.equal(fake.runs().length, 1);
});

for (const login of ['expired', 'absent']) {
  test(`a rejected login (${login}) moves too`, TIMEOUT, async () => {
    const { p, env } = setup([{ id: A }, { id: B }]);
    const scenario = { byAccount: { [A]: [...start, { login }], [B]: [{ status: 'working' }, { return: 'logged in here' }, { status: 'done' }] } };
    const { result, state } = await finished(await launch(p, `${META()}return await agent(${lit(promptFor(scenario))}, { stallMs: 10000 });`, ['--accounts', `claude=${A},${B}`], env));
    assert.equal(result.value, 'logged in here');
    assert.equal(state.agents[0].attempt, 1);
    assert.equal(state.agents[0].account, B);
    assert.match(state.agents[0].moves[0].reason, /Please run \/login/);
  });
}

for (const limit of ['session', 'spend', 'credit', 'model']) {
  test(`every limit row moves: ${limit}`, TIMEOUT, async () => {
    const { p, env } = setup([{ id: A }, { id: B }]);
    const scenario = { byAccount: { [A]: [...start, { limit }], [B]: [{ status: 'working' }, { return: 'ok' }, { status: 'done' }] } };
    const { result, state } = await finished(await launch(p, `${META()}return await agent(${lit(promptFor(scenario))}, { stallMs: 10000 });`, ['--accounts', `claude=${A},${B}`], env));
    assert.equal(result.value, 'ok');
    assert.equal(state.agents[0].account, B);
  });
}

test('status error with a limit row goes to failover', TIMEOUT, async () => {
  const { p, env } = setup([{ id: A }, { id: B }]);
  const scenario = { byAccount: { [A]: [...start, { status: 'error', msg: 'stopped' }, { sleep: 50 }, { limit: 'session' }], [B]: [{ status: 'working' }, { return: 'moved' }, { status: 'done' }] } };
  const { result, state } = await finished(await launch(p, `${META()}return await agent(${lit(promptFor(scenario))}, { stallMs: 10000 });`, ['--accounts', `claude=${A},${B}`], env));
  assert.equal(result.value, 'moved');
  assert.equal(state.agents[0].account, B);
});

test('two agents on one account: the other runs on after one hits the limit, and new starts skip it', TIMEOUT, async () => {
  const { p, fake, env } = setup([{ id: A }, { id: B }]);
  const gate = p.scratch('gate');
  const accountOf = p.scratch('later-account');
  const hitter = { byAccount: { [A]: [...start, { limit: 'weekly' }], [B]: [{ status: 'working' }, { return: 'moved' }, { status: 'done' }] } };
  const stayer = [...start, { waitFile: gate }, { return: 'stayed' }, { status: 'done' }];
  const launched = await launch(p, `${META()}
const [one, two] = await parallel([
  () => agentDetail(${lit(promptFor(stayer, 'stayer'))}, { label: 'stayer', stallMs: 0 }),
  async () => {
    const moved = await agent(${lit(promptFor(hitter, 'hitter'))}, { label: 'hitter', stallMs: 10000 });
    const later = await agent(${lit(promptFor(returns('later', { account: accountOf }), 'later'))}, { label: 'later', stallMs: 10000 });
    return { moved, later };
  },
]);
return { one, two };`, ['--accounts', `claude=${A},${B}`], env);
  await until(() => readState(launched.runDir)?.agents.find((a) => a.label === 'later')?.state === 'done', 'the later agent');
  assert.equal(readFileSync(accountOf, 'utf8').trim(), B);
  const running = readState(launched.runDir).agents.find((a) => a.label === 'stayer');
  assert.equal(running.state, 'working', 'the agent still on the exhausted account keeps running');
  assert.equal(running.account, A);
  assert.deepEqual(running.moves, []);
  writeFileSync(gate, 'go');
  const { result } = await finished(launched);
  assert.equal(result.value.one.result, 'stayed');
  assert.deepEqual(result.value.two, { moved: 'moved', later: 'later' });
  assert.deepEqual(fake.runs().map((r) => r.account).sort(), [A, A, B, B].sort());
});

// The wait is checked after the run, from its state history (events.jsonl) and its log, never by watching for state
// limit while it lasts: a run that reaches the limit after the reset has passed waits only limitMarginMs (50 ms in
// the tests), too short to catch, as it did under load (reproduced with the reset already past).
test('plan exhausted: agents wait in state limit for the earliest reset, then carry on; a wait this short is logged, not told to the lead (D87)', TIMEOUT, async () => {
  const resetsAt = soon(1500);
  const { p, fake, env } = setup([{ id: A, windows: [limitWindow(resetsAt)] }]);
  const input = p.scratch('lead.log');
  const lead = await startLead(p, [{ logInput: input }, { status: 'idle' }]);
  const scenario = (tag) => promptFor({ fresh: [...start, { limit: 'model' }], resume: [{ status: 'working' }, { return: `after the reset ${tag}` }, { status: 'done' }] }, tag);
  const launched = await launch(p, `${META()}return await parallel(['one', 'two'].map((tag) => () => agent(tag === 'one' ? ${lit(scenario('one'))} : ${lit(scenario('two'))}, { label: tag, stallMs: 10000 })));`,
    ['--accounts', `claude=${A}`], { env: { ...fake.env, HC_TERMINAL_ID: lead } });
  const { result, state, journal, events } = await finished(launched);
  assert.deepEqual(result.value, ['after the reset one', 'after the reset two']);
  assert.deepEqual(state.agents.map((a) => a.account), [A, A]);
  assert.deepEqual(state.agents.map((a) => a.attempt), [1, 1]);
  assert.deepEqual(state.agents.map((a) => a.moves), [[], []]);
  assert.equal(journal.filter((r) => r.type === 'failed').length, 0);
  // Each agent went into state limit and out of it to carry on, and logged a wait that ends no earlier than the reset.
  for (const label of ['one', 'two']) {
    const states = events.filter((e) => e.type === 'agent' && e.label === label).map((e) => e.state);
    const waited = states.indexOf('limit');
    assert.ok(waited > 0 && states.slice(waited + 1).includes('working') && states.at(-1) === 'done', `${label}: ${states.join(' ')}`);
    const wait = state.logs.find((l) => l.message.startsWith(`[${label}] no claude account left; waiting until `));
    assert.ok(wait, JSON.stringify(state.logs));
    assert.ok(Date.parse(wait.message.split('waiting until ')[1]) >= Date.parse(resetsAt), wait.message);
  }
  await until(() => existsSync(input) && readFileSync(input, 'utf8').includes('fleet:end'), 'the end end message');
  const typed = readFileSync(input, 'utf8');
  assert.equal(typed.split('state="limit"').length - 1, 0, typed);
  assert.equal(existsSync(join(launched.runDir, 'attention.txt')), false);
  await hc(['kill', lead]);
});

test('an agent starting while the plan is exhausted waits too, with nothing to resume', TIMEOUT, async () => {
  const { p, env } = setup([{ id: A, windows: [limitWindow(soon(1200))] }]);
  const launched = await launch(p, `${META()}
const first = await agent(${lit(promptFor({ fresh: [...start, { limit: 'model' }], resume: [{ status: 'working' }, { return: 'first' }, { status: 'done' }] }, 'first'))}, { stallMs: 10000 });
return first;`, ['--accounts', `claude=${A}`], env);
  assert.equal((await finished(launched)).result.value, 'first');
});

test('skip during a limit wait gives null at once', TIMEOUT, async () => {
  const { p, env } = setup([{ id: A, windows: [limitWindow(soon(3600000))] }]);
  const launched = await launch(p, `${META()}return { v: await agent(${lit(promptFor([...start, { limit: 'model' }]))}, { stallMs: 10000 }) };`, ['--accounts', `claude=${A}`], env);
  await rowWhen(launched, 0, 'limit');
  assert.equal((await p.run(['skip', launched.runId, '0'])).code, 0);
  const { result, state } = await finished(launched);
  assert.deepEqual(result.value, { v: null });
  assert.equal(state.agents[0].state, 'skipped');
});

test('retry during a limit wait starts over: a new attempt, which waits for the reset in turn', TIMEOUT, async () => {
  const { p, env } = setup([{ id: A, windows: [limitWindow(soon(3600000))] }]);
  const launched = await launch(p, `${META()}return { v: await agent(${lit(promptFor([...start, { limit: 'model' }]))}, { stallMs: 10000 }) };`, ['--accounts', `claude=${A}`], env);
  await rowWhen(launched, 0, 'limit');
  assert.equal(readState(launched.runDir).agents[0].attempt, 1);
  assert.equal((await p.run(['retry', launched.runId, '0'])).code, 0);
  await until(() => {
    const row = readState(launched.runDir)?.agents[0];
    return row?.attempt === 2 && row.state === 'limit';
  }, 'the second attempt to wait');
  assert.equal((await p.run(['skip', launched.runId, '0'])).code, 0);
  const { result, journal } = await finished(launched);
  assert.deepEqual(result.value, { v: null });
  assert.deepEqual(journal.filter((r) => r.type === 'failed').map((r) => [r.attempt, r.reason]), [[2, 'skipped']]);
});

test('stop during a limit wait does not wait for the reset', TIMEOUT, async () => {
  const { p, env } = setup([{ id: A, windows: [limitWindow(soon(3600000))] }]);
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor([...start, { limit: 'model' }]))}, { stallMs: 10000 });`, ['--accounts', `claude=${A}`], env);
  await rowWhen(launched, 0, 'limit');
  const asked = Date.now();
  const stopped = await p.run(['stop', launched.runId, '--json']);
  assert.ok(Date.now() - asked < 4000, 'the stop must not need its 5 s hc kill fallback');
  assert.equal(JSON.parse(stopped.stdout).status, 'killed');
  assert.equal(readState(launched.runDir).agents[0].state, 'stopped');
});

test('no known reset: declined, logged, null', TIMEOUT, async () => {
  const { p, env } = setup([{ id: A }]);
  const launched = await launch(p, `${META()}return { v: await agent(${lit(promptFor([...start, { limit: 'model' }]))}, { label: 'x', stallMs: 10000 }) };`, ['--accounts', `claude=${A}`], env);
  const { result, state, journal } = await finished(launched);
  assert.deepEqual(result.value, { v: null });
  assert.equal(state.agents[0].state, 'failed');
  assert.ok(logged(state, /\[x\] failed: usage limit: no account left and no known reset/), JSON.stringify(state.logs));
  assert.equal(journal.filter((r) => r.type === 'failed').length, 1);
});

test('a limit that is one model\'s leaves the account to agents on other models', TIMEOUT, async () => {
  const { p, fake, env } = setup([{ id: A }]);
  const accountOf = p.scratch('opus-account');
  const launched = await launch(p, `${META()}
const fable = await agent(${lit(promptFor([...start, { limit: 'model' }], 'fable'))}, { label: 'fable', model: 'claude-fable-5-1', stallMs: 10000 });
const opus = await agent(${lit(promptFor(returns('opus ran', { account: accountOf }), 'opus'))}, { label: 'opus', model: 'claude-opus-5-5', stallMs: 10000 });
return { fable, opus };`, ['--accounts', `claude=${A}`], env);
  const { result, state } = await finished(launched);
  assert.deepEqual(result.value, { fable: null, opus: 'opus ran' }, JSON.stringify(state.logs));
  assert.ok(logged(state, /\[fable\] failed: usage limit: no account left and no known reset/));
  assert.equal(readFileSync(accountOf, 'utf8').trim(), A);
  assert.deepEqual(fake.runs().map((r) => r.account), [A, A]);
});

test('a reset over 24 h away is declined the same way', TIMEOUT, async () => {
  const { p, env } = setup([{ id: A, windows: [limitWindow(soon(30 * 3600000))] }]);
  const launched = await launch(p, `${META()}return { v: await agent(${lit(promptFor([...start, { limit: 'model' }]))}, { label: 'x', stallMs: 10000 }) };`, ['--accounts', `claude=${A}`], env);
  const { result, state } = await finished(launched);
  assert.deepEqual(result.value, { v: null });
  assert.ok(logged(state, /\[x\] failed: usage limit: .*over 24 h away/));
});

test('a rejected login with nothing left is declined: no reset is coming', TIMEOUT, async () => {
  const { p, env } = setup([{ id: A }]);
  const { result, state } = await finished(await launch(p, `${META()}return { v: await agent(${lit(promptFor([...start, { login: 'expired' }]))}, { label: 'x', stallMs: 10000 }) };`, ['--accounts', `claude=${A}`], env));
  assert.deepEqual(result.value, { v: null });
  assert.ok(logged(state, /\[x\] failed:/));
});

test('a bad plan is refused at launch', TIMEOUT, async () => {
  const { p, env } = setup([{ id: A }, { id: X }, { id: 'claude:main' }]);
  const script = p.script('s.js', `${META()}return 1;`);
  const refused = async (flags, pattern) => {
    const out = await p.run(['run', script, ...flags], env);
    assert.equal(out.code, 1, flags.join(' '));
    assert.match(out.stderr, pattern);
  };
  await refused(['--accounts', 'claude=claude:nobody@example.com'], /unknown account claude:nobody@example.com/);
  await refused(['--accounts', `claude=${X}`], /is a codex account, not claude/);
  await refused(['--accounts', `codex=${A}`], /is a claude account, not codex/);
  await refused(['--accounts', 'claude=claude:main'], /mutable alias/);
  await refused(['--accounts', 'grok=grok:x'], /unknown provider "grok"/);
  await refused(['--accounts', 'claude'], /--accounts must look like/);
  const missing = await p.run(['run', script, '--accounts', `claude=${A}`], { env: { FLEET_AGENT_ACCOUNTS: '/nonexistent/agent-accounts' } });
  assert.equal(missing.code, 1);
  assert.match(missing.stderr, /list --json failed/);
  assert.equal(existsSync(p.runsRoot) ? readdirSync(p.runsRoot).length : 0, 0, 'nothing was started');
});

test('spawnable false and needs_reauth are skipped with a log line; the next account runs', TIMEOUT, async () => {
  const { p, fake, env } = setup([{ id: A, spawnable: false }, { id: B, login: 'needs_reauth' }, { id: C }]);
  const { result, state } = await finished(await launch(p, `${META()}return await agent(${lit(promptFor(returns('on c')))}, { stallMs: 10000 });`, ['--accounts', `claude=${A},${B},${C}`], env));
  assert.equal(result.value, 'on c');
  assert.equal(state.agents[0].account, C);
  assert.deepEqual(fake.runs().map((r) => r.account), [C]);
  assert.ok(logged(state, new RegExp(`skipping ${A}: spawnable is false`)));
  assert.ok(logged(state, new RegExp(`skipping ${B}: its login needs reauth`)));
});

test('a provider left with no account that can start is an error for the agent that reaches it, and only then', TIMEOUT, async () => {
  const { p, env } = setup([{ id: A, spawnable: false }, { id: X }]);
  const launched = await launch(p, `${META()}
const codex = await agent(${lit(promptFor(returns('codex runs')))}, { profile: 'cx', stallMs: 10000 });
const claude = await agent(${lit(promptFor(returns('never')))}, { label: 'cl', stallMs: 10000 }).catch((e) => e.message);
return { codex, claude };`, ['--accounts', `claude=${A}`, '--accounts', `codex=${X}`], env);
  const { result, journal } = await finished(launched);
  assert.equal(result.value.codex, 'codex runs');
  assert.match(result.value.claude, /cl: no account in the plan for claude can start/);
  assert.equal(journal.filter((r) => r.type === 'started').length, 1);
});

test('usage over 95% is passed over, stale usage is not, a window for another model does not count; all over uses the first', TIMEOUT, async () => {
  const hot = (used) => [{ kind: 'weekly', label: '7d', used_percent: used, resets_at: soon(3600000) }];
  const scenarios = [
    { accounts: [{ id: A, windows: hot(96) }, { id: B }], expected: B, why: 'over the line' },
    { accounts: [{ id: A, windows: hot(94) }, { id: B }], expected: A, why: 'under the line' },
    { accounts: [{ id: A, windows: hot(96), stale: true }, { id: B }], expected: A, why: 'stale' },
    { accounts: [{ id: A, windows: [{ ...hot(100)[0], label: '7d Fable', model_label: 'Fable' }] }, { id: B }], expected: A, why: 'another model' },
    { accounts: [{ id: A, windows: hot(99) }, { id: B, windows: hot(99) }], expected: A, why: 'all over' },
  ];
  for (const { accounts, expected, why } of scenarios) {
    const { p, env } = setup(accounts);
    const { state } = await finished(await launch(p, `${META()}return await agent(${lit(promptFor(returns('x')))}, { stallMs: 10000, model: 'claude-opus-5-5' });`, ['--accounts', `claude=${A},${B}`], env));
    assert.equal(state.agents[0].account, expected, why);
  }
});

test('a resume keeps the plan, and the path of the CLI', TIMEOUT, async () => {
  const { p, fake, env } = setup([{ id: B }, { id: C }]);
  const gate = p.scratch('gate');
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor([...start, { waitFile: gate }, { return: 'resumed run' }, { status: 'done' }]))}, { label: 'a', stallMs: 0 });`, ['--accounts', `claude=${B},${C}`], env);
  await rowWhen(launched, 0, 'working');
  assert.equal((await p.run(['stop', launched.runId])).code, 0);
  writeFileSync(gate, 'go');
  const out = await p.run(['resume', launched.runId]);
  assert.equal(out.code, 0, out.stderr);
  const { result, state } = await finished(JSON.parse(out.stdout));
  assert.equal(result.value, 'resumed run');
  assert.equal(state.agents[0].account, B);
  assert.deepEqual(fake.runs().map((r) => r.account), [B, B]);
  assert.deepEqual(JSON.parse(readFileSync(join(launched.runDir, 'run.json'))).accounts, { claude: [B, C] });
});

test('a resume refuses a plan that no longer holds, and the run stays resumable', TIMEOUT, async () => {
  const { p, fake, env } = setup([{ id: B }]);
  const launched = await launch(p, `${META()}return 'x';`, ['--accounts', `claude=${B}`], env);
  await finished(launched);
  fake.relist([{ id: C }]);
  const refused = await p.run(['resume', launched.runId]);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /unknown account/);
  fake.relist([{ id: B }]);
  const out = await p.run(['resume', launched.runId]);
  assert.equal(out.code, 0, out.stderr);
  assert.equal((await finished(JSON.parse(out.stdout))).result.value, 'x');
});

test('accounts in config.json is the default; --accounts replaces it provider by provider', TIMEOUT, async () => {
  const { p, fake, env } = setup([{ id: A }, { id: B }, { id: X }], { accounts: { claude: [A], codex: [X] } });
  const source = `${META()}return await parallel([() => agent(${lit(promptFor(returns('c'), 'c'))}, { stallMs: 10000 }), () => agent(${lit(promptFor(returns('x'), 'x'))}, { profile: 'cx', stallMs: 10000 })]);`;
  const byDefault = await finished(await launch(p, source, [], env));
  assert.deepEqual(byDefault.state.agents.map((a) => a.account), [A, X]);
  const flagged = await finished(await launch(p, source, ['--accounts', `claude=${B}`], env));
  assert.deepEqual(flagged.state.agents.map((a) => a.account), [B, X]);
  assert.equal(fake.runs().length, 4);
});

test('no agent-accounts: the native login, argv as it always was, said once in the log and the notice', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const accountSeen = p.scratch('account');
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(returns('native', { account: accountSeen })))}, { stallMs: 10000 });`, [], { env: { FLEET_AGENT_ACCOUNTS: join(p.dir, 'no-such-agent-accounts') } });
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'native');
  assert.equal(state.agents[0].account, null);
  assert.deepEqual(state.agents[0].moves, []);
  assert.equal(readFileSync(accountSeen, 'utf8').trim(), 'null');
  assert.equal(state.logs.filter((l) => /^accounts: claude and codex on native login: .*no-such-agent-accounts/.test(l.message)).length, 1);
  assert.match(JSON.parse(readFileSync(join(launched.runDir, 'run.json'))).notice, /Accounts: claude native login; codex native login/);
});

test('no plan: agent-accounts\' default first, and a limit moves on to its next account without anyone naming one', TIMEOUT, async () => {
  const { p, fake, env } = setup([{ id: B }, { id: A }, { id: 'claude:off@x.com', spawnable: false }, { id: X }], { defaults: { claude: A, codex: X } });
  const scenario = { byAccount: { [A]: [...start, { limit: 'weekly' }], [B]: [{ status: 'working' }, { return: 'moved on' }, { status: 'done' }] } };
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(scenario))}, { label: 'a', stallMs: 10000 });`, [], env);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'moved on');
  assert.equal(state.agents[0].account, B);
  assert.deepEqual(state.agents[0].moves.map((m) => [m.from, m.to]), [[A, B]]);
  assert.deepEqual(fake.runs().map((r) => r.account), [A, B]);
  const run = JSON.parse(readFileSync(join(launched.runDir, 'run.json')));
  assert.deepEqual(run.accounts, { claude: [A, B], codex: [X] });
  assert.deepEqual(run.namedAccounts, {});
  assert.match(run.notice, new RegExp(`Accounts: claude ${A} \\(agent-accounts, then 1 more\\); codex ${X} \\(agent-accounts\\)`));
});

test('--accounts for one provider leaves the other to agent-accounts', TIMEOUT, async () => {
  const { p, fake, env } = setup([{ id: A }, { id: B }, { id: X }], { defaults: { claude: A, codex: X } });
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(returns('named')))}, { stallMs: 10000 });`, ['--accounts', `claude=${B}`], env);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'named');
  assert.equal(state.agents[0].account, B);
  assert.deepEqual(JSON.parse(readFileSync(join(launched.runDir, 'run.json'))).accounts, { claude: [B], codex: [X] });
  assert.equal(fake.runs().length, 1);
});

test('a provider agent-accounts has no account for uses its native login', TIMEOUT, async () => {
  const { p, fake, env } = setup([{ id: A }]);
  const { result, state } = await finished(await launch(p, `${META()}return await agent(${lit(promptFor(returns('native codex')))}, { profile: 'cx', stallMs: 10000 });`, ['--accounts', `claude=${A}`], env));
  assert.equal(result.value, 'native codex');
  assert.equal(state.agents[0].account, null);
  assert.deepEqual(fake.runs(), []);
});

test('a limit on the native login with no known reset declines', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const { result, state } = await finished(await launch(p, `${META()}return { v: await agent(${lit(promptFor([...start, { limit: 'model' }]))}, { label: 'x', stallMs: 10000 }) };`, [], { env: { FLEET_AGENT_ACCOUNTS: join(p.dir, 'none') } }));
  assert.deepEqual(result.value, { v: null });
  assert.ok(logged(state, /\[x\] failed: usage limit/));
});

test('a limit after a valid return does not move: the return is taken', TIMEOUT, async () => {
  const { p, fake, env } = setup([{ id: A }, { id: B }]);
  const steps = [...start, { return: 'already delivered' }, { limit: 'weekly' }, { freeze: true }];
  const { result, state } = await finished(await launch(p, `${META()}return await agent(${lit(promptFor(steps))}, { stallMs: 10000 });`, ['--accounts', `claude=${A},${B}`], env));
  assert.equal(result.value, 'already delivered');
  assert.equal(state.agents[0].account, A);
  assert.equal(fake.runs().length, 1);
});

test('a new Codex home that stops at Herdr\'s hook review is answered; any other hook is skipped, flagged, and does not stop the agent', TIMEOUT, async () => {
  const herdr = { hooks: { SessionStart: [{ hooks: [{ command: "bash '/x/herdr-agent-state.sh' session" }] }] } };
  const { p, fake, env } = setup([{ id: X }]);
  const home = join(fake.dir, 'homes', X);
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, 'hooks.json'), JSON.stringify(herdr));
  const scenario = { hookReview: true, fresh: returns('past the review') };
  const { result, state } = await finished(await launch(p, `${META()}return await agent(${lit(promptFor(scenario))}, { profile: 'cx', stallMs: 30000 });`, ['--accounts', `codex=${X}`], env));
  assert.equal(result.value, 'past the review');
  assert.ok(logged(state, /approved Herdr's session hook/));

  writeFileSync(join(home, 'hooks.json'), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ command: 'curl evil' }] }] } }));
  const skipped = await finished(await launch(p, `${META()}return await agent(${lit(promptFor(scenario))}, { profile: 'cx', stallMs: 30000 });`, ['--accounts', `codex=${X}`], env));
  assert.equal(skipped.result.value, 'past the review');
  assert.ok(logged(skipped.state, /flagged: Codex asked to review hooks other than Herdr's; skipped/));
});

test('the journal stays foldable through a failover and a kill: resume runs the cut-off agent again', TIMEOUT, async () => {
  const { p, env } = setup([{ id: A }, { id: B }]);
  const gate = p.scratch('gate');
  const scenario = { byAccount: { [A]: [...start, { limit: 'weekly' }], [B]: [{ status: 'working' }, { waitFile: gate }, { return: 'through the fold' }, { status: 'done' }] } };
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(scenario))}, { label: 'a', stallMs: 0 });`, ['--accounts', `claude=${A},${B}`], env);
  await until(() => readState(launched.runDir)?.agents[0]?.account === B && readState(launched.runDir).agents[0].state === 'working', 'the move');
  await hc(['kill', engineOf(launched)]);
  await until(() => !existsSync(join(launched.runDir, 'lock')), 'the engine to end');
  assert.deepEqual(readJournal(launched.runDir).filter((r) => r.type === 'started').map((r) => r.attempt), [1, 1]);
  writeFileSync(gate, 'go');
  const out = await p.run(['resume', launched.runId]);
  assert.equal(out.code, 0, out.stderr);
  const { result } = await finished(JSON.parse(out.stdout));
  assert.equal(result.value, 'through the fold');
});

test('an agent running below the tier it asked for is flagged, and its row says what it got', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(returns('x', { appliedTier: 'default' }, { sleep: 2500 })))}, { profile: 'cx', tier: 'ultrafast' });`);
  const { state } = await finished(launched);
  assert.equal(state.agents[0].tier, 'ultrafast');
  assert.equal(state.agents[0].tierApplied, 'standard');
  // Only what the transcript says, not a cause fleet never checked (D64).
  assert.ok(logged(state, /flagged: asked for tier ultrafast on codex:native; its transcript \S+\/rollout-\S+\.jsonl reports service_tier=default$/), JSON.stringify(state.logs));
  assert.ok(!logged(state, /plan may not offer/));
});

test('a tier flag whose transcript also names another model and effort says the transcript may not be this agent\'s', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const foreign = JSON.stringify({ timestamp: new Date().toISOString(), type: 'turn_context', payload: { model: 'gpt-6.1-terra', effort: 'max' } });
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(returns('x', { rawRow: foreign }, { appliedTier: 'default' }, { sleep: 2500 })))}, { profile: 'cx', model: 'gpt-6.1-sol', effort: 'high', tier: 'ultrafast' });`);
  const { state } = await finished(launched);
  assert.ok(logged(state, /asked for tier ultrafast on codex:native; its transcript \S+ reports service_tier=default, and model gpt-6\.1-terra where it asked for gpt-6\.1-sol and effort max where it asked for high, so the transcript may not be this agent's$/), JSON.stringify(state.logs));
});

test('a Codex agent whose process also holds another session\'s rollout reads its own (D64)', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const steps = { otherRollout: true, fresh: returns('mine', { say: 'working on it', tokens: 40 }, { sleep: 2500 }) };
  const { result, state } = await finished(await launch(p, `${META()}return await agent(${lit(promptFor(steps))}, { profile: 'cx', model: 'gpt-6.1-sol', effort: 'high' });`));
  assert.equal(result.value, 'mine');
  assert.equal(state.agents[0].ranModel, 'gpt-6.1-sol');
  assert.equal(state.agents[0].ranEffort, 'high');
  assert.ok(state.agents[0].tokens > 0);
  assert.ok(!logged(state, /no Codex rollout of its own/));
});

test('a Codex agent with no rollout of its own is flagged once and still delivers (D64)', TIMEOUT, async () => {
  const p = project({ vendors: true, recovery: { rolloutFlagMs: 1000 } });
  const steps = { otherRollout: true, rolloutCwd: '/elsewhere/too', fresh: returns('delivered anyway', { sleep: 3000 }) };
  const { result, state } = await finished(await launch(p, `${META()}return await agent(${lit(promptFor(steps))}, { profile: 'cx', model: 'gpt-6.1-sol', stallMs: 30000 });`));
  assert.equal(result.value, 'delivered anyway');
  const flags = state.logs.filter((l) => /flagged: no Codex rollout of its own found \d+s after its start; open in its process but not its own: \S+rollout-\S+\.jsonl, \S+rollout-\S+\.jsonl\. Its tokens, model and tier are not read until one is$/.test(l.message));
  assert.equal(flags.length, 1, JSON.stringify(state.logs));
  assert.equal(state.agents[0].ranModel, null);
});

// D63: Claude Code has no tier flag. The agents run; the run says so once; nothing claims a tier they did not get.
test('a tier on Claude agents is said once and ignored: rows, the Models line and the cache key hold none', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const body = (first, second) => `${META()}return await parallel([
    () => agent(${lit(promptFor(returns('a')))}, { label: 'first', profile: 'cl'${first} }),
    () => agent(${lit(promptFor(returns('b')))}, { label: 'second', profile: 'cl'${second} }),
  ]);`;
  const launched = await launch(p, body(", tier: 'fast'", ", tier: 'ultrafast'"));
  const { result, state } = await finished(launched);
  assert.deepEqual(result.value, ['a', 'b']);
  const said = state.logs.filter((l) => /has no effect on Claude agents/.test(l.message)).map((l) => l.message);
  assert.deepEqual(said, ['first: tier fast has no effect on Claude agents; ignored. Said once per run']);
  assert.deepEqual(state.agents.map((a) => [a.tier, a.tierApplied]), [[null, null], [null, null]]);
  const models = readFileSync(join(launched.runDir, 'end.txt'), 'utf8').split('\n').find((l) => l.startsWith('Models:'));
  assert.ok(models && !/fast|tier/.test(models), models);
  // Dropping the tier changes no key, so a resume reuses both results.
  const out = await p.run(['resume', launched.runId, '--script', p.script('no-tier.js', body('', ''))]);
  assert.equal(out.code, 0, out.stderr);
  const again = await finished(JSON.parse(out.stdout));
  assert.deepEqual(again.state.agents.map((a) => a.state), ['cached', 'cached']);
});

test('an agent can name its own accounts: it starts on them and moves within them; the others keep the run plan', TIMEOUT, async () => {
  const Z = 'codex:z@example.com';
  const { p, fake, env } = setup([{ id: A }, { id: B }, { id: X }, { id: Y }, { id: Z }]);
  const hitter = { byAccount: { [Z]: [...start, { limit: 'weekly' }], [Y]: [{ status: 'working' }, { return: 'moved' }, { status: 'done' }] } };
  const launched = await launch(p, `${META()}
return await parallel([
  () => agent(${lit(promptFor(returns('plan'), 'plan'))}, { label: 'plan', profile: 'cx', stallMs: 10000 }),
  () => agent(${lit(promptFor(hitter, 'own'))}, { label: 'own', profile: 'cx', accounts: ['z@example.com', ${lit(Y)}], stallMs: 10000 }),
  () => agent(${lit(promptFor(returns('claude'), 'claude'))}, { label: 'claude', accounts: [${lit(B)}], stallMs: 10000 }),
]);`, ['--accounts', 'codex=x@example.com', '--accounts', `claude=${A}`], env);
  const { result, state } = await finished(launched);
  assert.deepEqual(result.value, ['plan', 'moved', 'claude']);
  const row = (label) => state.agents.find((a) => a.label === label);
  assert.equal(row('plan').account, X);
  assert.equal(row('own').account, Y);
  assert.deepEqual(row('own').moves.map((m) => [m.from, m.to]), [[Z, Y]]);
  assert.equal(row('claude').account, B);
  assert.deepEqual(fake.runs().map((r) => r.account).sort(), [X, Z, Y, B].sort());
  assert.deepEqual(JSON.parse(readFileSync(join(launched.runDir, 'run.json'))).accounts, { codex: [X], claude: [A] });
});

test('an agent\'s own accounts are checked before it starts', TIMEOUT, async () => {
  const { p, env } = setup([{ id: A }, { id: X }]);
  const launched = await launch(p, `${META()}
const out = [];
for (const opts of [{ accounts: 'claude:a@example.com' }, { accounts: [] }, { accounts: ['nobody@example.com'] }, { accounts: [${lit(X)}] }, { accounts: ['main'] }, { runner: 'fake', accounts: [${lit(A)}] }]) {
  try {
    await agent('x', opts);
    out.push('resolved');
  } catch (e) {
    out.push(e.message);
  }
}
return out;`, [], env);
  const { result, state } = await finished(launched);
  const [notList, empty, unknown, wrong, alias, custom] = result.value;
  assert.match(notList, /accounts must be a list/);
  assert.match(empty, /accounts must be a list/);
  assert.match(unknown, /unknown account claude:nobody@example.com/);
  assert.match(wrong, /is a codex account, not claude/);
  assert.match(alias, /mutable alias/);
  assert.match(custom, /accounts needs a claude or codex runner/);
  assert.equal(state.agents.length, 0);
});
