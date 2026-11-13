// Accounts on the proxy's pool (D66): "accounts": "pool" in config.json. Through the fake agent and a fake status
// command, never the real proxy or its status command, and a fake agent-accounts that records any call made to it.
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { META, claudeTranscript, fakeAccounts, finished, git, launch, project, promptFor, readLines, returns, until } from './harness.mjs';

const TIMEOUT = { timeout: 180000 };
const lit = (value) => JSON.stringify(value);
const start = [{ status: 'idle' }, { status: 'working' }];
const logged = (state, pattern) => state.logs.some((l) => pattern.test(l.message));
const waited = 'Your session stopped at a usage limit and waited for it to reset. Continue where you left off, and deliver your result with the same command.';
const COOLING = (model) => `All credentials for model ${model} are cooling down (last error: {"type": "error", "error": {"type": "rate_limit_error", "message": "account B quota exhausted"}})`;

// A status command that prints what the test last wrote, or fails when it wrote nothing; it records each call. And an
// agent-accounts that records any call at all, MCP listings included, and does nothing.
function poolProject({ config = {}, ...options } = {}) {
  const p = project({ vendors: true, ...options, config: { accounts: 'pool', ...config } });
  const status = join(p.dir, 'pool-status');
  writeFileSync(status, `#!/bin/sh\necho "$@" >> ${p.dir}/pool-status.calls\n[ -e ${p.dir}/pool-status.json ] || { echo "the proxy is not running" >&2; exit 3; }\nexec cat ${p.dir}/pool-status.json\n`);
  chmodSync(status, 0o755);
  const accounts = join(p.dir, 'agent-accounts');
  writeFileSync(accounts, `#!/bin/sh\necho "$@" >> ${p.dir}/agent-accounts.calls\nexit 1\n`);
  chmodSync(accounts, 0o755);
  // The config the project wrote, with the status command and a roots file of this project's own.
  const file = join(p.env.XDG_CONFIG_HOME, 'swarm', 'config.json');
  const written = JSON.parse(readFileSync(file, 'utf8'));
  written.pool = { statusCommand: status, codexWorktreeRoots: join(p.dir, 'roots.json'), ...config.pool };
  writeFileSync(file, JSON.stringify(written));
  return {
    p,
    accountsCalls: () => (existsSync(join(p.dir, 'agent-accounts.calls')) ? readFileSync(join(p.dir, 'agent-accounts.calls'), 'utf8') : ''),
    env: { env: { SWARM_AGENT_ACCOUNTS: accounts } },
    setStatus: (doc) => writeFileSync(join(p.dir, 'pool-status.json'), JSON.stringify(doc)),
    statusCalls: () => (existsSync(join(p.dir, 'pool-status.calls')) ? readFileSync(join(p.dir, 'pool-status.calls'), 'utf8').trim().split('\n') : []),
  };
}

const provider = (over = {}) => ({ accounts_total: 2, accounts_usable: 2, exhausted: false, earliest_reset: null, reason: 'available', quota_observed_at: new Date().toISOString(), ...over });
const statusDoc = ({ claude = {}, codex = {}, models = {} } = {}) => ({ schema_version: 1, generated_at: new Date().toISOString(), live: true, providers: { claude: provider(claude), codex: provider(codex) }, models });
const usedUp = (ms) => ({ accounts_usable: 0, exhausted: true, earliest_reset: new Date(Date.now() + ms).toISOString(), reason: 'quota' });

test('pool: agent-accounts is never called, named accounts are flagged and ignored, and the argv is the bare vendor\'s', TIMEOUT, async () => {
  const { p, accountsCalls, env } = poolProject();
  const seen = p.scratch('account');
  const memory = p.scratch('memory');
  const orgMemory = p.scratch('org-memory');
  const codexMemory = p.scratch('codex-memory');
  const script = `${META()}return await parallel([
    () => agent(${lit(promptFor(returns('claude here', { account: seen }, { envTo: memory, envName: 'CLAUDE_CODE_DISABLE_AUTO_MEMORY' }, { envTo: orgMemory, envName: 'CLAUDE_CODE_DISABLE_ORG_MEMORY' })))}, { label: 'cl', model: 'haiku', effort: 'low', accounts: ['b@example.com'], stallMs: 10000 }),
    () => agent(${lit(promptFor(returns('codex here', { envTo: codexMemory, envName: 'CLAUDE_CODE_DISABLE_AUTO_MEMORY' })))}, { label: 'cx', profile: 'cx', model: 'gpt-6.1-terra', effort: 'low', stallMs: 10000 }),
  ]);`;
  const launched = await launch(p, script, ['--accounts', 'claude=a@example.com'], env);
  const { result, state } = await finished(launched);
  assert.deepEqual(result.value, ['claude here', 'codex here']);
  assert.equal(accountsCalls(), '', 'no list read, no run, for agents or for Codex\'s MCP listing');
  assert.equal(readFileSync(seen, 'utf8').trim(), 'null', 'no AGENT_ACCOUNTS_ID');
  assert.equal(readFileSync(memory, 'utf8').trim(), '1', 'a Claude worker runs with auto-memory off (D69)');
  assert.equal(readFileSync(orgMemory, 'utf8').trim(), '1', 'and org memory off (D69)');
  assert.equal(readFileSync(codexMemory, 'utf8').trim(), 'null', 'a Codex worker is not given the Claude switch');
  assert.deepEqual(state.agents.map((a) => a.account), [null, null]);
  assert.equal(state.accountSource, 'pool');
  assert.ok(logged(state, /^accounts: flagged: claude=claude:a@example\.com named for this run ignored; on the pool the proxy picks the account/), JSON.stringify(state.logs));
  assert.ok(logged(state, /^agent\(\): flagged: accounts b@example\.com ignored; on the pool/), JSON.stringify(state.logs));
  const run = JSON.parse(readFileSync(join(launched.runDir, 'run.json')));
  assert.equal(run.accountSource, 'pool');
  assert.deepEqual(run.accounts, {});
  assert.deepEqual(run.namedAccounts, { claude: ['claude:a@example.com'] }, 'kept for a launch back on agent-accounts');
  assert.match(run.notice, /Accounts: claude and codex on the pool, which picks the account for each request; the accounts named are ignored/);
  const starts = readLines(join(p.dir, 'argv.jsonl'));
  assert.ok(starts.every((s) => !s.argv.includes('--account')));
  const codexStart = starts.find((s) => s.as === 'codex' && !s.argv.includes('mcp'));
  assert.ok(codexStart.argv.join(' ').includes('--disable memories'), `a Codex worker runs with its memories off (D69): ${codexStart.argv.join(' ')}`);
  assert.equal(JSON.parse((await p.run(['status', launched.runId, '--json'])).stdout).accountSource, 'pool');
});

// On the pool a tier is asked for, not guaranteed (Fitz, 2026-11-10, D68): said once per run, and the agents still run.
test('pool: a Codex tier is flagged once as asked, not guaranteed, and its agents run', TIMEOUT, async () => {
  const { p, env } = poolProject();
  const script = `${META()}return await parallel([1, 2].map((n) => () =>
    agent(${lit(promptFor(returns('fast')))} + n, { label: 'cx' + n, profile: 'cx', model: 'gpt-6.1-terra', effort: 'low', tier: 'ultrafast', stallMs: 10000 })));`;
  const { result, state } = await finished(await launch(p, script, [], env));
  assert.deepEqual(result.value, ['fast', 'fast']);
  const said = state.logs.filter((l) => /^cx\d: flagged: tier ultrafast asked, not guaranteed: on the pool the proxy picks the account for each request/.test(l.message));
  assert.equal(said.length, 1, JSON.stringify(state.logs));
  assert.deepEqual(state.agents.map((a) => a.tier), ['ultrafast', 'ultrafast']);
});

test('pool: a Claude limit waits for the pool\'s earliest reset, then the same conversation carries on', TIMEOUT, async () => {
  const { p, env, setStatus, statusCalls } = poolProject();
  setStatus(statusDoc({ claude: usedUp(3000) }));
  const scenario = {
    fresh: [...start, { say: 'remember PEBBLE' }, { poolLimit: { text: `${COOLING('claude-haiku-4-5')} (reset after 2m8s)` } }, { status: 'done' }, { status: 'idle' }],
    resume: [{ status: 'working' }, { return: 'PEBBLE' }, { status: 'done' }],
  };
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(scenario))}, { label: 'w', model: 'haiku', effort: 'low', stallMs: 10000 });`, [], env);
  const { result, state, events, journal } = await finished(launched);
  assert.equal(result.value, 'PEBBLE');
  assert.ok(logged(state, /^\[w\] usage limit on the claude pool: API Error: 429/), JSON.stringify(state.logs));
  assert.ok(logged(state, /^\[w\] the pool status says its claude accounts are used up until /), JSON.stringify(state.logs));
  assert.ok(logged(state, /^\[w\] the claude pool is at a usage limit; waiting until /), JSON.stringify(state.logs));
  assert.ok(events.some((e) => e.type === 'agent' && e.state === 'limit'));
  assert.deepEqual(statusCalls(), ['--json']);
  const row = state.agents[0];
  assert.equal(row.attempt, 1, 'a limit costs no attempt');
  assert.deepEqual(row.moves, []);
  assert.equal(row.account, null);
  const started = journal.filter((r) => r.type === 'started');
  assert.equal(started.length, 2);
  const [first, second] = readLines(join(p.dir, 'argv.jsonl')).filter((s) => s.as === 'claude');
  const session = first.argv[first.argv.indexOf('--session-id') + 1];
  assert.equal(second.argv[second.argv.indexOf('--resume') + 1], session);
  assert.equal(second.argv.at(-1), waited);
  assert.ok(claudeTranscript(p, session).includes(waited));
});

test('pool: a Codex limit that is one model\'s waits for that model\'s reset, and resumes its thread', TIMEOUT, async () => {
  const { p, env, setStatus } = poolProject();
  const terra = { 'gpt-6.1-terra': { model: 'gpt-6.1-terra', providers: { codex: usedUp(3000) } } };
  setStatus(statusDoc({ models: terra }));
  const text = 'You’ve hit your usage limit. Visit https://chatgpt.com/settings/usage to purchase more credits or try again at 2:07 PM.';
  const scenario = { fresh: [...start, { poolLimit: { text } }, { status: 'done' }, { status: 'idle' }], resume: [{ status: 'working' }, { return: 'carried on' }, { status: 'done' }] };
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(scenario))}, { label: 'x', profile: 'cx', model: 'gpt-6.1-terra', effort: 'low', stallMs: 10000 });`, [], env);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'carried on');
  assert.ok(logged(state, /^\[x\] usage limit on the codex pool: You’ve hit your usage limit/), JSON.stringify(state.logs));
  assert.ok(logged(state, /^\[x\] the pool status says its codex accounts for gpt-6\.1-terra are used up until /), JSON.stringify(state.logs));
  const [first, second] = readLines(join(p.dir, 'argv.jsonl')).filter((s) => s.as === 'codex' && !s.argv.includes('mcp'));
  assert.equal(first.argv.includes('resume'), false);
  assert.equal(second.argv[0], 'resume');
  assert.equal(second.argv.at(-1), waited);
});

test('pool: with no status, the reset the transcript gave; with neither, the agent ends as on a native login, saying why', TIMEOUT, async () => {
  const { p, env } = poolProject();
  const steps = (text) => [...start, { poolLimit: { text, retries: 1 } }, { status: 'done' }, { status: 'idle' }];
  const timed = { fresh: steps(`${COOLING('claude-haiku-4-5')} (reset after 1s)`), resume: [{ status: 'working' }, { return: 'after the reset' }, { status: 'done' }] };
  const launched = await launch(p, `${META()}return await parallel([
    () => agent(${lit(promptFor(timed))}, { label: 'timed', model: 'haiku', effort: 'low', stallMs: 10000 }),
    () => agent(${lit(promptFor(steps(COOLING('claude-haiku-4-5')), 'untimed'))}, { label: 'untimed', model: 'haiku', effort: 'low', stallMs: 10000 }),
  ]);`, [], env);
  const { result, state } = await finished(launched);
  assert.deepEqual(result.value, ['after the reset', null]);
  assert.ok(logged(state, /^\[timed\] could not read the pool status: \S+ --json failed: the proxy is not running; waiting for the reset its transcript gave, /), JSON.stringify(state.logs));
  assert.ok(logged(state, /^\[untimed\] could not read the pool status: .*, and its transcript gave no reset$/), JSON.stringify(state.logs));
  assert.ok(logged(state, /^\[untimed\] failed: usage limit: no account left and no known reset$/), JSON.stringify(state.logs));
});

test('pool: a Codex agent in a linked worktree of a listed repository may write its metadata; readOnly and other folders get nothing', TIMEOUT, async () => {
  const { p, env } = poolProject();
  git(p.work, 'init', '-q', '-b', 'main');
  git(p.work, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'first');
  const linked = join(p.dir, 'linked');
  git(p.work, 'worktree', 'add', '-q', '-b', 'side', linked);
  const metadata = join(p.work, '.git', 'worktrees', 'linked');
  const grants = () => readLines(join(p.dir, 'argv.jsonl')).filter((s) => s.as === 'codex' && !s.argv.includes('mcp')).map((s) => s.argv.flatMap((a, i, all) => (all[i - 1] === '--add-dir' && a.includes('.git') ? [a] : [])));
  const run = async (opts) => {
    const launched = await launch(p, `${META()}return await agent(${lit(promptFor(returns('ok')))}, ${lit({ profile: 'cx', model: 'gpt-6.1-terra', effort: 'low', stallMs: 10000, ...opts })});`, [], env);
    const { result, state } = await finished(launched);
    assert.equal(result.value, 'ok');
    return state;
  };
  const missing = await run({ cwd: linked });
  assert.ok(logged(missing, /^pool: no Codex agent gets git metadata in its worktree: \S+roots\.json does not exist$/), JSON.stringify(missing.logs));
  writeFileSync(join(p.dir, 'roots.json'), JSON.stringify({ schema_version: 1, git_common_dirs: [join(p.work, '.git')], scope: 'test' }));
  await run({ cwd: linked });
  await run({ cwd: linked, readOnly: true });
  await run({ cwd: p.work });
  mkdirSync(join(p.dir, 'elsewhere'));
  await run({ cwd: join(p.dir, 'elsewhere') });
  assert.deepEqual(grants(), [[], [metadata], [], [], []]);
});

test('pool: a status that says an account can serve is waited on briefly, at most twice, so a limit that keeps coming back ends', TIMEOUT, async () => {
  const { p, env, setStatus } = poolProject();
  setStatus(statusDoc());
  const limited = [...start, { poolLimit: { text: COOLING('claude-haiku-4-5'), retries: 0 } }, { status: 'done' }, { status: 'idle' }];
  const launched = await launch(p, `${META()}return { v: await agent(${lit(promptFor({ fresh: limited, resume: limited }))}, { label: 'r', model: 'claude-haiku-4-5', effort: 'low', stallMs: 10000 }) };`, [], env);
  const { result, state } = await finished(launched);
  assert.deepEqual(result.value, { v: null });
  assert.equal(state.logs.filter((l) => /^\[r\] the pool status says 2 of 2 claude accounts can serve claude-haiku-4-5; trying again at /.test(l.message)).length, 3, JSON.stringify(state.logs));
  assert.ok(logged(state, /^\[r\] failed: usage limit: no account left and this run already waited for 2 resets$/), JSON.stringify(state.logs));
  assert.equal(readLines(join(p.dir, 'argv.jsonl')).filter((s) => s.as === 'claude').length, 3);
});

test('pool: a status that is not live is not a used-up pool: with no reset in the transcript, its retry hint is waited, once a limit', TIMEOUT, async () => {
  const { p, env, setStatus } = poolProject();
  const unknown = { accounts_total: null, accounts_usable: null, exhausted: false, earliest_reset: null, reason: 'unavailable', quota_observed_at: null };
  setStatus({ schema_version: 1, generated_at: new Date().toISOString(), live: false, management_reachable: false, error: 'pool_status_unavailable', retry_after_seconds: 1, providers: { claude: unknown, codex: unknown }, models: {} });
  const scenario = { fresh: [...start, { poolLimit: { text: COOLING('claude-haiku-4-5'), retries: 1 } }, { status: 'done' }, { status: 'idle' }], resume: [{ status: 'working' }, { return: 'after the hint' }, { status: 'done' }] };
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(scenario))}, { label: 'h', model: 'haiku', effort: 'low', stallMs: 10000 });`, [], env);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'after the hint');
  const told = state.logs.filter((l) => /^\[h\] the pool status is not live \(pool_status_unavailable\), and its transcript gave no reset; trying again at /.test(l.message));
  assert.equal(told.length, 1, JSON.stringify(state.logs));
  assert.ok(logged(state, /^\[h\] the claude pool is at a usage limit; waiting until /));
});

test('pool: a resume keeps where its run\'s accounts came from, whatever the config says now, both ways', TIMEOUT, async () => {
  const { p, env } = poolProject();
  const file = join(p.env.XDG_CONFIG_HOME, 'swarm', 'config.json');
  const setSource = (accounts) => writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), accounts }));
  const carryOn = async (launched) => {
    const out = await p.run(['resume', launched.runId], env);
    assert.equal(out.code, 0, out.stderr);
    return finished(JSON.parse(out.stdout));
  };
  const runJson = (launched) => JSON.parse(readFileSync(join(launched.runDir, 'run.json')));
  // Begun before the switch: stays off the pool once the config names it.
  setSource(null);
  const old = await launch(p, `${META()}return await agent(${lit(promptFor(returns('once')))}, { label: 'a', model: 'haiku', effort: 'low', stallMs: 10000 });`, [], env);
  await finished(old);
  assert.equal(runJson(old).accountSource, undefined);
  setSource('pool');
  const stayed = await carryOn(old);
  assert.equal(runJson(old).accountSource, undefined);
  assert.equal(stayed.state.accountSource, undefined);
  assert.match(runJson(old).notice, /Accounts: claude native login; codex native login/);
  // Begun on the pool: stays on it once the config goes back.
  const fresh = await launch(p, `${META()}return await agent(${lit(promptFor(returns('twice')))}, { label: 'b', model: 'haiku', effort: 'low', stallMs: 10000 });`, [], env);
  await finished(fresh);
  assert.equal(runJson(fresh).accountSource, 'pool');
  setSource('agent-accounts');
  const kept = await carryOn(fresh);
  assert.equal(runJson(fresh).accountSource, 'pool');
  assert.equal(kept.state.accountSource, 'pool');
  assert.match(runJson(fresh).notice, /^swarm resumed workflow[\s\S]*Accounts: claude and codex on the pool, which picks the account for each request$/m);
});

// D77: run wf_c27ca1d429f4, where the proxy restarted under three Codex agents. Each turn ended with Codex's error,
// hc said status error, and the pool status said live=false with retry_after_seconds.
const CONTINUE = 'Your session stopped because of an API error, and waited for it to clear. Continue where you left off, and deliver your result with the same command.';
const UNKNOWN = 'unknown provider for model gpt-6.1-terra';
const restarting = { schema_version: 1, generated_at: new Date().toISOString(), live: false, management_reachable: true, retry_after_seconds: 1, providers: { claude: provider(), codex: provider() }, models: {} };
const unknownTurn = [...start, { turnError: UNKNOWN, info: 'model_not_found' }, { status: 'error', msg: UNKNOWN }];

test('pool: a Codex turn ended by a restarting proxy waits the status\'s retry_after_seconds and continues its thread', TIMEOUT, async () => {
  const { p, env, setStatus } = poolProject();
  setStatus(restarting);
  const scenario = { fresh: unknownTurn, resume: [{ status: 'working' }, { return: 'carried on' }, { status: 'done' }] };
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(scenario))}, { label: 'x', profile: 'cx', model: 'gpt-6.1-terra', effort: 'low', stallMs: 10000 });`, [], env);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'carried on');
  assert.ok(logged(state, new RegExp(`^\\[x\\] API error: ${UNKNOWN}\\. Waiting 1s, then continuing \\(continue 1 of 5 in a row\\)$`)), JSON.stringify(state.logs));
  const [first, second] = readLines(join(p.dir, 'argv.jsonl')).filter((s) => s.as === 'codex' && !s.argv.includes('mcp'));
  assert.equal(first.argv.includes('resume'), false);
  assert.equal(second.argv[0], 'resume');
  assert.equal(second.argv.at(-1), CONTINUE);
});

test('pool: a model the pool does not know, said twice in a row while it is live, fails at the second, flagged', TIMEOUT, async () => {
  const { p, env, setStatus } = poolProject();
  setStatus(statusDoc());
  const launched = await launch(p, `${META()}return { v: await agent(${lit(promptFor({ fresh: unknownTurn, resume: unknownTurn }))}, { label: 'typo', profile: 'cx', model: 'gpt-6.1-terra', effort: 'low', stallMs: 10000 }) };`, [], env);
  const { result, state } = await finished(launched);
  assert.deepEqual(result.value, { v: null });
  const why = `${UNKNOWN} (said twice in a row while the pool was live, so it is not a model the pool serves)`;
  assert.equal(state.agents[0].error, why);
  assert.ok(logged(state, /^\[typo\] API error: .* \(continue 1 of 5 in a row\)$/), JSON.stringify(state.logs));
  assert.ok(logged(state, new RegExp(`^typo: flagged: gave up: ${UNKNOWN}`)), JSON.stringify(state.logs));
  assert.equal(readLines(join(p.dir, 'argv.jsonl')).filter((s) => s.as === 'codex' && !s.argv.includes('mcp')).length, 2, JSON.stringify(state.logs));
});

// --- A run on named accounts while the config says pool (D119): swarm run --named-accounts --accounts P=ID. The
// fake agent-accounts the account tests use stands in for agent-accounts; the pool's status command must not be read.
const A = 'claude:a@example.com';
const A2 = 'claude:a2@example.com';
const B = 'claude:b@example.com';
const X = 'codex:x@example.com';
const named = (accounts, recovery = {}) => {
  const pool = poolProject({ recovery });
  const fake = fakeAccounts(pool.p, accounts);
  const file = join(pool.p.env.XDG_CONFIG_HOME, 'swarm', 'config.json');
  const setSource = (source) => writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), accounts: source }));
  return { ...pool, fake, setSource, env: { env: fake.env } };
};
const runJson = (launched) => JSON.parse(readFileSync(join(launched.runDir, 'run.json'), 'utf8'));
const runDirs = (p) => (existsSync(p.runsRoot) ? readdirSync(p.runsRoot) : []);
const NAMED = ['--named-accounts', '--accounts', `claude=${A}`, '--accounts', `codex=${X}`];
const one = (label, value, more = '') => `agent(${lit(promptFor(returns(value)))}, { label: ${lit(label)}, model: 'haiku', effort: 'low', stallMs: 10000${more} })`;
// Nothing a lead reads in named mode names the backend or shows an --accounts example (D93).
const neutral = (text) => {
  assert.doesNotMatch(text, /agent-accounts/i);
  assert.doesNotMatch(text, /--accounts \w+=/);
};

test('named accounts: with the config on pool, --named-accounts runs each agent on the account named, never the pool, and agent()\'s accounts are honoured', TIMEOUT, async () => {
  const { p, fake, env, statusCalls } = named([{ id: A }, { id: A2 }, { id: X }]);
  const both = `${META()}return await parallel([
  () => ${one('cl', 'claude here')},
  () => agent(${lit(promptFor(returns('codex here')))}, { label: 'cx', profile: 'cx', model: 'gpt-6.1-terra', effort: 'low', stallMs: 10000 }),
  () => ${one('own', 'own list', ", accounts: ['a2@example.com']")},
]);`;
  const launched = await launch(p, both, NAMED, env);
  const { result, state } = await finished(launched);
  assert.deepEqual(result.value, ['claude here', 'codex here', 'own list']);
  const run = runJson(launched);
  assert.equal(run.accountSource, 'named');
  assert.deepEqual(run.namedAccounts, { claude: [A], codex: [X] });
  assert.deepEqual(state.agents.map((a) => [a.label, a.account]), [['cl', A], ['cx', X], ['own', A2]]);
  assert.deepEqual(fake.runs().map((r) => `${r.provider} ${r.account}`).sort(), [`claude ${A}`, `claude ${A2}`, `codex ${X}`].sort());
  assert.deepEqual(statusCalls(), []);
  assert.match(run.notice, new RegExp(`Accounts: claude=${A} \\(named, not the pool\\); codex=${X} \\(named, not the pool\\)`));
  neutral(run.notice);
  assert.ok(!state.logs.some((l) => /ignored|flagged/.test(l.message)), JSON.stringify(state.logs));
});

test('named accounts: fixed at launch; each resume with work left starts on the named account, whatever the config says, and a pool run stays on the pool', TIMEOUT, async () => {
  const { p, fake, env, setSource, statusCalls } = named([{ id: A }, { id: X }]);
  const steps = ['first'];
  const script = () => `${META()}${steps.map((label) => `await ${one(label, label)};`).join('\n')}\nreturn ${lit(steps.at(-1))};`;
  const launched = await launch(p, script(), NAMED, env);
  await finished(launched);
  for (const source of ['pool', 'agent-accounts', 'pool']) {
    setSource(source);
    steps.push(`after ${source} ${steps.length}`);
    const before = fake.runs().length;
    const out = await p.run(['resume', launched.runId, '--script', p.script(`r${steps.length}.js`, script())], env);
    assert.equal(out.code, 0, out.stderr);
    const { result, state } = await finished(JSON.parse(out.stdout));
    assert.equal(result.value, steps.at(-1));
    assert.equal(runJson(launched).accountSource, 'named', source);
    // The earlier steps are reused; the new one is a new start, on A.
    assert.deepEqual(fake.runs().slice(before).map((r) => r.account), [A], source);
    assert.ok(state.agents.every((a) => a.account === A), JSON.stringify(state.agents.map((a) => [a.label, a.state, a.account])));
    assert.deepEqual(statusCalls(), [], source);
  }
  // A pool run resumed with work left under a config that is not pool stays on the pool: no start goes to the launcher.
  setSource('pool');
  const poolSteps = ['p1'];
  const poolScript = () => `${META()}${poolSteps.map((label) => `await ${one(label, label)};`).join('\n')}\nreturn ${lit(poolSteps.at(-1))};`;
  const pooled = await launch(p, poolScript(), [], env);
  await finished(pooled);
  setSource('agent-accounts');
  poolSteps.push('p2');
  const before = fake.runs().length;
  const out = await p.run(['resume', pooled.runId, '--script', p.script('pr.js', poolScript())], env);
  assert.equal(out.code, 0, out.stderr);
  const { result } = await finished(JSON.parse(out.stdout));
  assert.equal(result.value, 'p2');
  assert.equal(runJson(pooled).accountSource, 'pool');
  assert.equal(fake.runs().length, before);
});

test('named accounts: one that cannot start is refused at launch, at resume and in agent(), never put in another\'s place; the plain route still passes it over', TIMEOUT, async () => {
  const { p, fake, env, setSource } = named([{ id: A, spawnable: false }, { id: B }, { id: X }]);
  const script = `${META()}return await ${one('a', 'done')};`;
  const refused = await p.run(['run', p.script('refused.js', script), ...NAMED], env);
  assert.notEqual(refused.code, 0);
  assert.match(refused.stderr, new RegExp(`accounts: ${A} cannot start \\(spawnable is false\\); a run on named accounts does not put another in its place`));
  neutral(refused.stderr);
  assert.deepEqual([runDirs(p), fake.runs()], [[], []], 'no run made, nothing started');
  // An unknown account named is refused in the same words for a lead.
  const unknown = await p.run(['run', p.script('unknown.js', script), '--named-accounts', '--accounts', 'claude=nobody@example.com'], env);
  assert.notEqual(unknown.code, 0);
  assert.match(unknown.stderr, /accounts: unknown account claude:nobody@example\.com: the account launcher does not list it/);
  neutral(unknown.stderr);
  // The plain route, on a config that is not pool, keeps its way: such an account is passed over, with a line.
  setSource('agent-accounts');
  const plain = await launch(p, script, ['--accounts', `claude=${A},${B}`], env);
  const { state: plainState } = await finished(plain);
  assert.equal(plainState.agents[0].account, B);
  assert.ok(plainState.logs.some((l) => l.message === `accounts: skipping ${A}: spawnable is false`), JSON.stringify(plainState.logs));
  setSource('pool');
  // On a named run that started on a good account, agent()'s own list is held to the same rule.
  fake.relist([{ id: A }, { id: B, spawnable: false }, { id: X }]);
  const own = await launch(p, `${META()}try { await agent('p', { label: 'b', model: 'haiku', accounts: ['b@example.com'] }); return 'started'; } catch (e) { return e.message; }`, NAMED, env);
  const { result } = await finished(own);
  assert.match(result.value, new RegExp(`${B} cannot start \\(spawnable is false\\)`));
  // A named run whose account can no longer start is not resumed on another.
  const good = await launch(p, script, NAMED, env);
  await finished(good);
  fake.relist([{ id: A, login: 'needs_reauth' }, { id: B }, { id: X }]);
  const resumed = await p.run(['resume', good.runId], env);
  assert.notEqual(resumed.code, 0);
  assert.match(resumed.stderr, new RegExp(`${A} cannot start \\(its login needs reauth\\)`));
  assert.deepEqual(fake.runs().filter((r) => r.account === B).length, 1, 'B ran only on the plain route');
});

test('named accounts: after launch, a launcher refusal or an account turned unstartable fails the agent with the reason, never moving it to another', TIMEOUT, async () => {
  const { p, fake, env } = named([{ id: A }, { id: A2 }, { id: X }], { listMemoMs: 0 });
  const LIST = ['--named-accounts', '--accounts', `claude=${A},${A2}`];
  // The launcher refuses A: the agent fails, and A2 is never started.
  fake.refuse(A, 'paused for maintenance');
  const refused = await launch(p, `${META()}return { v: await ${one('r', 'never')} };`, LIST, env);
  const { result, state } = await finished(refused);
  assert.deepEqual(result.value, { v: null });
  assert.equal(state.agents[0].state, 'failed');
  assert.match(state.agents[0].error, new RegExp(`launch on ${A} exited 78: .*paused for maintenance.*; a run on named accounts does not move to another account`));
  // The launcher records only what it started: nothing, and A2 was never tried.
  assert.deepEqual(fake.runs(), []);
  // A turns unstartable after the launch's check, while the run waits at a gate: the next agent fails, A2 untouched.
  rmSync(join(fake.dir, 'refuse', A));
  const gate = p.scratch('gate');
  const gated = await launch(p, `${META()}await agent(${lit(promptFor([...start, { waitFile: gate }, { return: 'held' }, { status: 'done' }]))}, { label: 'g', model: 'haiku', effort: 'low', stallMs: 0 });
return { v: await ${one('after', 'never')} };`, LIST, env);
  await until(() => fake.runs().length === 1, 'the gated agent to start');
  fake.relist([{ id: A, spawnable: false }, { id: A2 }, { id: X }]);
  writeFileSync(gate, 'go');
  const late = await finished(gated);
  // Refused at its start, as a plan none of whose accounts can start is: agent() throws, so the run fails, saying why.
  assert.equal(late.result.status, 'failed');
  assert.match(late.result.error, /after: accounts: .* cannot start/);
  const after = late.state.agents.find((a) => a.label === 'after');
  assert.equal(after.state, 'failed');
  assert.match(after.error, new RegExp(`${A} cannot start \\(spawnable is false\\); a run on named accounts does not put another in its place`));
  assert.ok(!fake.runs().some((r) => r.account === A2), JSON.stringify(fake.runs()));
});

test('named accounts: an agent whose list is one account waits for its reset at a usage limit, never moves, and is told it waited', TIMEOUT, async () => {
  const resetsAt = new Date(Date.now() + 1500).toISOString();
  const { p, fake, env } = named([{ id: A, windows: [{ kind: 'weekly', label: '7d', used_percent: 100, resets_at: resetsAt }] }, { id: B }, { id: X }]);
  const scenario = { fresh: [...start, { limit: 'model' }], resume: [{ status: 'working' }, { return: 'after the reset' }, { status: 'done' }] };
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(scenario))}, { label: 'w', model: 'haiku', effort: 'low', stallMs: 10000 });`, NAMED, env);
  const { result, state, events } = await finished(launched);
  assert.equal(result.value, 'after the reset');
  assert.equal(state.agents[0].account, A);
  assert.deepEqual(state.agents[0].moves, []);
  // B could start the whole time, and was never used: the wait was for A's own reset.
  const runs = fake.runs();
  assert.deepEqual(runs.map((r) => r.account), [A, A]);
  // Back on the same account it is told it waited, not that it moved.
  assert.equal(runs[1].argv.at(-1), waited);
  const states = events.filter((e) => e.type === 'agent' && e.label === 'w').map((e) => e.state);
  assert.ok(states.includes('limit') && states.at(-1) === 'done', states.join(' '));
  const wait = state.logs.find((l) => l.message.startsWith('[w] no claude account left; waiting until '));
  assert.ok(wait, JSON.stringify(state.logs));
  assert.ok(Date.parse(wait.message.split('waiting until ')[1]) >= Date.parse(resetsAt), wait.message);
});

test('named accounts: one account whose reset is 48 h away fails the agent with the reason, and another never starts', TIMEOUT, async () => {
  const { p, fake, env } = named([{ id: A, windows: [{ kind: 'weekly', label: '7d', used_percent: 100, resets_at: new Date(Date.now() + 48 * 3600000).toISOString() }] }, { id: B }, { id: X }]);
  const scenario = { fresh: [...start, { limit: 'model' }], resume: [{ status: 'working' }, { return: 'never' }, { status: 'done' }] };
  const launched = await launch(p, `${META()}return { v: await agent(${lit(promptFor(scenario))}, { label: 'far', model: 'haiku', effort: 'low', stallMs: 10000 }) };`, NAMED, env);
  const { result, state } = await finished(launched);
  assert.deepEqual(result.value, { v: null });
  assert.equal(state.agents[0].state, 'failed');
  assert.match(state.agents[0].error, /is over 24 h away/);
  assert.deepEqual(fake.runs().map((r) => r.account), [A]);
});

test('named accounts: a stored result is reused only for an account in the agent\'s list now, and a resumed row keeps its account', TIMEOUT, async () => {
  const { p, fake, env } = named([{ id: A }, { id: A2 }, { id: X }]);
  const script = (accounts, more = '') => `${META()}const a = await ${one('a', 'from a', `, accounts: ${lit(accounts)}`)};${more}\nreturn a;`;
  const launched = await launch(p, script(['a@example.com']), NAMED, env);
  await finished(launched);
  // The same call, now asking for A2: it runs again, on A2.
  const out = await p.run(['resume', launched.runId, '--script', p.script('a2.js', script(['a2@example.com']))], env);
  assert.equal(out.code, 0, out.stderr);
  const moved = await finished(JSON.parse(out.stdout));
  assert.deepEqual(fake.runs().map((r) => r.account), [A, A2]);
  assert.ok(moved.state.logs.some((l) => l.message === `a: its stored result ran on ${A}, which is not among its accounts now (${A2}), so it runs again`), JSON.stringify(moved.state.logs));
  // Resumed with one row reused and one new: both rows say where they ran, in status --json too.
  const again = await p.run(['resume', launched.runId, '--script', p.script('b.js', script(['a2@example.com'], `\nawait ${one('b', 'from b')};`))], env);
  assert.equal(again.code, 0, again.stderr);
  const both = await finished(JSON.parse(again.stdout));
  assert.deepEqual(both.state.agents.map((a) => [a.label, a.state, a.account]), [['a', 'cached', A2], ['b', 'done', A]]);
  const view = JSON.parse((await p.run(['status', launched.runId, '--json'])).stdout);
  assert.deepEqual(view.agents.map((row) => row.account), [A2, A]);
  assert.equal(fake.runs().length, 3);
});

test('named accounts: a provider with none named does not start its agents; the notice says named only for the ones named', TIMEOUT, async () => {
  const { p, fake, env } = named([{ id: A }, { id: X }]);
  const launched = await launch(p, `${META()}return await parallel([
  () => ${one('cl', 'claude here')},
  () => agent(${lit(promptFor(returns('never')))}, { label: 'cx', profile: 'cx', model: 'gpt-6.1-terra', effort: 'low', stallMs: 10000 }),
]);`, ['--named-accounts', '--accounts', `claude=${A}`], env);
  const { result, state } = await finished(launched);
  assert.deepEqual(result.value, ['claude here', null]);
  const cx = state.agents.find((a) => a.label === 'cx');
  assert.equal(cx.state, 'failed');
  assert.match(cx.error, /no codex account is named for this run: a run on named accounts starts codex agents only on accounts named with --accounts/);
  assert.deepEqual(fake.runs().map((r) => r.account), [A]);
  const notice = runJson(launched).notice;
  assert.match(notice, new RegExp(`Accounts: claude=${A} \\(named, not the pool\\); codex none named, so its agents do not start`));
  neutral(notice);
  neutral(cx.error);
});

test('named accounts: the accounts may come from a plan in config.json; with none named it is a usage error that starts nothing', TIMEOUT, async () => {
  const { p, fake, env, setSource } = named([{ id: A }, { id: X }]);
  const out = await p.run(['run', p.script('none.js', `${META()}return 1;`), '--named-accounts'], env);
  assert.notEqual(out.code, 0);
  assert.match(out.stderr, /--named-accounts needs the accounts to run on: --accounts claude=<id> and\/or --accounts codex=<id>/);
  assert.deepEqual([runDirs(p), fake.runs()], [[], []]);
  setSource({ claude: [A], codex: [X] });
  const launched = await launch(p, `${META()}return await ${one('a', 'from the plan')};`, ['--named-accounts'], env);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'from the plan');
  assert.equal(runJson(launched).accountSource, 'named');
  assert.equal(state.agents[0].account, A);
});
