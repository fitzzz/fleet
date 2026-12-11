// Accounts on the proxy's pool (D66): "accounts": "pool" in config.json. Through the fake agent and a fake status
// command, never the real proxy or its status command, and a fake agent-accounts that records any call made to it.
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { FAKE, META, claudeTranscript, enginePid, fakeAccounts, finished, git, launch, project, promptFor, readJournal, readLines, returns, turn, until } from './harness.mjs';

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
  const file = join(p.env.XDG_CONFIG_HOME, 'fleet', 'config.json');
  const written = JSON.parse(readFileSync(file, 'utf8'));
  written.pool = { statusCommand: status, codexWorktreeRoots: join(p.dir, 'roots.json'), ...config.pool };
  writeFileSync(file, JSON.stringify(written));
  return {
    p,
    accountsCalls: () => (existsSync(join(p.dir, 'agent-accounts.calls')) ? readFileSync(join(p.dir, 'agent-accounts.calls'), 'utf8') : ''),
    env: { env: { FLEET_AGENT_ACCOUNTS: accounts } },
    setStatus: (doc) => writeFileSync(join(p.dir, 'pool-status.json'), JSON.stringify(doc)),
    statusCalls: () => (existsSync(join(p.dir, 'pool-status.calls')) ? readFileSync(join(p.dir, 'pool-status.calls'), 'utf8').trim().split('\n') : []),
  };
}

const provider = (over = {}) => ({ accounts_total: 2, accounts_usable: 2, exhausted: false, earliest_reset: null, reason: 'available', quota_observed_at: new Date().toISOString(), ...over });
const statusDoc = ({ claude = {}, codex = {}, antigravity = {}, models = {} } = {}) => ({ schema_version: 1, generated_at: new Date().toISOString(), live: true, providers: { claude: provider(claude), codex: provider(codex), antigravity: provider(antigravity) }, models });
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
  assert.match(run.notice, /Accounts: claude, codex and agy on the pool, which picks the account for each request; the accounts named are ignored/);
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

// Fitz, 2026-11-20: "thats supposed to be for ultrafast mode". Standard is what every account serves: never flagged.
test('pool: a Codex agent that asks for the standard tier is not flagged', TIMEOUT, async () => {
  const { p, env } = poolProject();
  const script = `${META()}return await agent(${lit(promptFor(returns('std')))}, { label: 'cx', profile: 'cx', model: 'gpt-6.1-terra', effort: 'low', tier: 'standard', stallMs: 10000 });`;
  const { result, state } = await finished(await launch(p, script, [], env));
  assert.equal(result.value, 'std');
  assert.ok(!state.logs.some((l) => /not guaranteed/.test(l.message)), JSON.stringify(state.logs));
});

// Fitz, 2026-12-11 (D155): agy runs on the pool too, so its quota message waits on the pool's antigravity reset.
test('pool: an agy quota message waits for the pool\'s antigravity reset, then the same conversation carries on', TIMEOUT, async () => {
  const { p, env, setStatus } = poolProject();
  setStatus(statusDoc({ antigravity: usedUp(3000) }));
  const QUOTA = 'Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 29h44m11s.';
  const scenario = {
    fresh: [...start, { say: 'remember HERON' }, { apiError: 'quota', text: QUOTA }, { status: 'done' }, { status: 'idle' }],
    resume: [{ status: 'working' }, { return: 'HERON' }, { status: 'done' }],
  };
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(scenario))}, { label: 'g', runner: 'agy', stallMs: 10000 });`, [], env);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'HERON', JSON.stringify(state.logs));
  assert.ok(logged(state, /^\[g\] usage limit on the agy pool: Individual quota reached/), JSON.stringify(state.logs));
  assert.ok(logged(state, /^\[g\] the pool status says its agy accounts are used up until /), JSON.stringify(state.logs));
  assert.ok(!logged(state, /^\[g\] API error:/), 'not continued as an API error');
  assert.equal(state.agents[0].attempt, 1, 'a limit costs no attempt');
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
  const file = join(p.env.XDG_CONFIG_HOME, 'fleet', 'config.json');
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
  const legacyFile = join(p.env.XDG_CONFIG_HOME, 'swarm', 'config.json');
  writeFileSync(join(old.runDir, 'run.json'), JSON.stringify({ ...runJson(old), configPath: legacyFile }));
  setSource('pool');
  const stayed = await carryOn(old);
  assert.equal(runJson(old).accountSource, undefined);
  assert.equal(stayed.state.accountSource, undefined);
  assert.equal(runJson(old).configPath, file);
  assert.ok(stayed.state.logs.some(({ message }) => message.includes(legacyFile) && message.includes(file)));
  assert.match(runJson(old).notice, /Accounts: claude native login; codex native login/);
  // Begun on the pool: stays on it once the config goes back.
  const fresh = await launch(p, `${META()}return await agent(${lit(promptFor(returns('twice')))}, { label: 'b', model: 'haiku', effort: 'low', stallMs: 10000 });`, [], env);
  await finished(fresh);
  assert.equal(runJson(fresh).accountSource, 'pool');
  setSource('agent-accounts');
  const kept = await carryOn(fresh);
  assert.equal(runJson(fresh).accountSource, 'pool');
  assert.equal(kept.state.accountSource, 'pool');
  assert.match(runJson(fresh).notice, /^fleet resumed workflow[\s\S]*Accounts: claude, codex and agy on the pool, which picks the account for each request$/m);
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

// --- A run on named accounts while the config says pool (D119): fleet run --named-accounts --accounts P=ID. The
// fake agent-accounts the account tests use stands in for agent-accounts; the pool's status command must not be read.
const A = 'claude:a@example.com';
const A2 = 'claude:a2@example.com';
const B = 'claude:b@example.com';
const X = 'codex:x@example.com';
const named = (accounts, recovery = {}) => {
  const pool = poolProject({ recovery });
  const fake = fakeAccounts(pool.p, accounts);
  const file = join(pool.p.env.XDG_CONFIG_HOME, 'fleet', 'config.json');
  const setSource = (source) => writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), accounts: source }));
  return { ...pool, fake, setSource, env: { env: fake.env } };
};
const runJson = (launched) => JSON.parse(readFileSync(join(launched.runDir, 'run.json'), 'utf8'));
const runDirs = (p) => (existsSync(p.runsRoot) ? readdirSync(p.runsRoot) : []);
const NAMED = ['--named-accounts', '--accounts', `claude=${A}`, '--accounts', `codex=${X}`];
const NAMED_A_A2 = ['--named-accounts', '--accounts', `claude=${A},${A2}`, '--accounts', `codex=${X}`];
const one = (label, value, more = '') => `agent(${lit(promptFor(returns(value)))}, { label: ${lit(label)}, model: 'haiku', effort: 'low', stallMs: 10000${more} })`;
// Nothing a lead reads in named mode names the backend or shows an --accounts example (D93).
const neutral = (text) => {
  assert.doesNotMatch(text, /agent[-_ ]accounts/i);
  assert.doesNotMatch(text, /--accounts \w+=/);
};

test('named accounts: with the config on pool, --named-accounts runs each agent on the account named, never the pool, and agent()\'s accounts are honoured', TIMEOUT, async () => {
  const { p, fake, env, statusCalls } = named([{ id: A }, { id: A2 }, { id: X }]);
  const both = `${META()}return await parallel([
  () => ${one('cl', 'claude here')},
  () => agent(${lit(promptFor(returns('codex here')))}, { label: 'cx', profile: 'cx', model: 'gpt-6.1-terra', effort: 'low', stallMs: 10000 }),
  () => ${one('own', 'own list', ", accounts: ['a2@example.com']")},
]);`;
  const launched = await launch(p, both, NAMED_A_A2, env);
  const { result, state } = await finished(launched);
  assert.deepEqual(result.value, ['claude here', 'codex here', 'own list']);
  const run = runJson(launched);
  assert.equal(run.accountSource, 'named');
  assert.deepEqual(run.namedAccounts, { claude: [A, A2], codex: [X] });
  assert.deepEqual(state.agents.map((a) => [a.label, a.account]), [['cl', A], ['cx', X], ['own', A2]]);
  assert.deepEqual(fake.runs().map((r) => `${r.provider} ${r.account}`).sort(), [`claude ${A}`, `claude ${A2}`, `codex ${X}`].sort());
  assert.deepEqual(statusCalls(), []);
  assert.match(run.notice, new RegExp(`Accounts: claude=${A},${A2} \\(named, not the pool\\); codex=${X} \\(named, not the pool\\)`));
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
  // On a named run agent()'s own list may name only the run's own accounts: B, though it can start, is refused.
  fake.relist([{ id: A }, { id: B }, { id: X }]);
  const own = await launch(p, `${META()}try { await agent('p', { label: 'b', model: 'haiku', accounts: ['b@example.com'] }); return 'started'; } catch (e) { return e.message; }`, NAMED, env);
  const { result } = await finished(own);
  assert.equal(result.value, `agent(): accounts ${B} not named for this run (claude: ${A}); a run on named accounts runs only on the accounts it names`);
  neutral(result.value);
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
  assert.match(state.agents[0].error, new RegExp(`launch on ${A} exited 2: the account launcher: paused for maintenance; a run on named accounts does not move to another account`));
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
  const launched = await launch(p, script(['a@example.com']), NAMED_A_A2, env);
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
  assert.match(out.stderr, /--named-accounts: name at least one account with --accounts or a plan in config\.json \(fleet help run\)/);
  neutral(out.stderr);
  assert.deepEqual([runDirs(p), fake.runs()], [[], []]);
  setSource({ claude: [A], codex: [X] });
  const launched = await launch(p, `${META()}return await ${one('a', 'from the plan')};`, ['--named-accounts'], env);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'from the plan');
  assert.equal(runJson(launched).accountSource, 'named');
  assert.equal(state.agents[0].account, A);
});

// D119, second review: a result harvested after the engine died keeps the account and the tier it ran on, as a result
// journaled as usual does; a resume whose list no longer holds that account runs it again, and so does a stored result
// that does not say where it ran (an older journal).
const killEngine = async (launched) => {
  const engine = enginePid(launched);
  process.kill(engine, 'SIGKILL');
  await until(() => {
    try {
      process.kill(engine, 0);
      return false;
    } catch {
      return true;
    }
  }, 'the engine to die');
};
const harvestable = async (launched, index, gate) => {
  const engine = enginePid(launched);
  process.kill(engine, 'SIGSTOP');
  writeFileSync(gate, 'go');
  await until(() => existsSync(join(launched.runDir, 'agents', String(index), 'result.json')), 'the return');
  assert.ok(!readJournal(launched.runDir).some((r) => r.type === 'result' && r.index === index), 'the engine must not have seen it');
  await killEngine(launched);
};

test('named accounts: cached and harvested rows keep the account and the tier they ran on', TIMEOUT, async () => {
  const { p, env } = named([{ id: A }, { id: X }]);
  const gate = p.scratch('gate');
  const cx = (label, steps) => `agent(${lit(promptFor(steps, label))}, { label: ${lit(label)}, profile: 'cx', tier: 'ultrafast', stallMs: 0 })`;
  const script = `${META()}const a = await ${cx('journaled', returns('a', { appliedTier: 'default' }, { sleep: 1500 }))};
const b = await ${cx('harvested', turn({ appliedTier: 'default' }, { sleep: 1500 }, { waitFile: gate }, { return: 'b' }))};
return [a, b];`;
  const launched = await launch(p, script, NAMED, env);
  await until(() => readJournal(launched.runDir).some((r) => r.type === 'tier' && r.index === 1), 'the second agent\'s tier in the journal');
  await harvestable(launched, 1, gate);
  const out = await p.run(['resume', launched.runId], env);
  assert.equal(out.code, 0, out.stderr);
  const { result, state, journal } = await finished(JSON.parse(out.stdout));
  assert.deepEqual(result.value, ['a', 'b']);
  assert.deepEqual(state.agents.map((a) => [a.label, a.state, a.account, a.tierApplied]), [['journaled', 'cached', X, 'standard'], ['harvested', 'cached', X, 'standard']]);
  assert.ok(journal.some((r) => r.type === 'result' && r.harvested && r.account === X && r.tierApplied === 'standard'), JSON.stringify(journal));
  const view = JSON.parse((await p.run(['status', launched.runId, '--json'])).stdout);
  assert.deepEqual(view.agents.map((row) => [row.account, row.tierApplied]), [[X, 'standard'], [X, 'standard']]);
});

test('named accounts: a result harvested on A, or one that does not say where it ran, runs again when the list no longer allows it', TIMEOUT, async () => {
  const { p, fake, env } = named([{ id: A }, { id: A2 }, { id: X }]);
  const gate = p.scratch('gate');
  const script = (account) => `${META()}return await agent(${lit(promptFor(turn({ waitFile: gate }, { return: 'done' })))}, { label: 'h', model: 'haiku', effort: 'low', stallMs: 0, accounts: [${lit(account)}] });`;
  const launched = await launch(p, script('a@example.com'), NAMED_A_A2, env);
  await until(() => fake.runs().length === 1, 'the agent to start');
  await harvestable(launched, 0, gate);
  const out = await p.run(['resume', launched.runId, '--script', p.script('a2.js', script('a2@example.com'))], env);
  assert.equal(out.code, 0, out.stderr);
  const moved = await finished(JSON.parse(out.stdout));
  assert.equal(moved.result.value, 'done');
  assert.ok(moved.journal.some((r) => r.type === 'result' && r.harvested && r.account === A), JSON.stringify(moved.journal));
  assert.deepEqual(fake.runs().map((r) => r.account), [A, A2]);
  assert.ok(moved.state.logs.some((l) => l.message === `h: its stored result ran on ${A}, which is not among its accounts now (${A2}), so it runs again`), JSON.stringify(moved.state.logs));
  // A journal from before rows named their account: the result is not reused on a named run.
  const file = join(launched.runDir, 'journal.jsonl');
  writeFileSync(file, readLines(file).map((r) => JSON.stringify(r.type === 'result' ? { ...r, account: undefined } : r)).join('\n') + '\n');
  const again = await p.run(['resume', launched.runId, '--script', p.script('a2b.js', script('a2@example.com'))], env);
  assert.equal(again.code, 0, again.stderr);
  const rerun = await finished(JSON.parse(again.stdout));
  assert.ok(rerun.state.logs.some((l) => l.message === 'h: its stored result does not say which account it ran on, so it runs again'), JSON.stringify(rerun.state.logs));
  assert.deepEqual(fake.runs().map((r) => r.account), [A, A2, A2]);
});

// D119, second review: a login the vendor rejects fails a named agent with the vendor's words, with one account named or
// two; no other is started. The plain route's rotation (e2e-accounts, 'a rejected login ... moves too') is unchanged.
test('named accounts: a rejected login fails the agent in the vendor\'s words, never moving it, with one account named or two', TIMEOUT, async () => {
  for (const login of ['expired', 'absent']) {
    for (const list of [[A], [A, B]]) {
      const { p, fake, env } = named([{ id: A }, { id: B }, { id: X }]);
      const scenario = { byAccount: { [A]: [...start, { login }], [B]: returns('never') } };
      const launched = await launch(p, `${META()}return { v: await agent(${lit(promptFor(scenario))}, { label: 'l', model: 'haiku', effort: 'low', stallMs: 10000 }) };`, ['--named-accounts', '--accounts', `claude=${list.join(',')}`], env);
      const { result, state } = await finished(launched);
      const what = `${login}, ${list.length} named`;
      assert.deepEqual(result.value, { v: null }, what);
      assert.equal(state.agents[0].state, 'failed', what);
      assert.match(state.agents[0].error, new RegExp(`^login rejected on ${A}: .*Please run /login.*; a run on named accounts does not move to another account$`), what);
      neutral(state.agents[0].error);
      assert.deepEqual(fake.runs().map((r) => r.account), [A], what);
    }
  }
});

// D119, second review (D93): on a named run the launcher's failures, and its refusals, are said without its name or path.
test('named accounts: a missing or failing launcher, and a launcher refusal in its own words, are said without its name', TIMEOUT, async () => {
  const { p, fake, env } = named([{ id: A }, { id: X }]);
  const script = p.script('s.js', `${META()}return { v: await ${one('r', 'never')} };`);
  // Missing: named outright and not there, or not on PATH. Each is 'not found', not a list that failed (round 3).
  const missing = await p.run(['run', script, ...NAMED], { env: { FLEET_AGENT_ACCOUNTS: join(p.dir, 'no-such', 'agent-accounts') } });
  assert.notEqual(missing.code, 0);
  assert.equal(missing.stderr, 'fleet: the account launcher was not found\n');
  const nodeDir = dirname(process.execPath);
  assert.ok(!existsSync(join(nodeDir, 'agent-accounts')), 'the PATH below must not hold a launcher');
  const offPath = await p.run(['run', script, ...NAMED], { env: { FLEET_AGENT_ACCOUNTS: '', PATH: nodeDir } });
  assert.notEqual(offPath.code, 0);
  assert.equal(offPath.stderr, 'fleet: the account launcher was not found\n');
  const broken = join(p.dir, 'broken', 'agent-accounts');
  mkdirSync(join(p.dir, 'broken'));
  writeFileSync(broken, '#!/bin/sh\necho "agent-accounts: the cache is locked" >&2\nexit 1\n');
  chmodSync(broken, 0o755);
  const failing = await p.run(['run', script, ...NAMED], { env: { FLEET_AGENT_ACCOUNTS: broken } });
  assert.notEqual(failing.code, 0);
  assert.match(failing.stderr, /the account launcher's list could not be read: failed: the account launcher: the cache is locked/);
  neutral(failing.stderr);
  assert.deepEqual(runDirs(p), []);
  fake.refuse(A, 'account paused by /home/u/bin/agent-accounts');
  const { state } = await finished(await launch(p, `${META()}return { v: await ${one('r', 'never')} };`, NAMED, env));
  assert.match(state.agents[0].error, /launch on .* exited 2: the account launcher: account paused by the account launcher; a run on named accounts does not move to another account/);
  neutral(state.agents[0].error);
});

// D119, second review: a named run is held to the accounts it names: agent()'s own list may name only those, and a custom
// runner for Claude or Codex, which starts on its own login, is refused.
test('named accounts: agent()\'s own accounts must be the run\'s, and a custom Claude runner is refused', TIMEOUT, async () => {
  const { p, fake, env } = named([{ id: A }, { id: A2 }, { id: X }]);
  const cfgPath = join(p.env.XDG_CONFIG_HOME, 'fleet', 'config.json');
  const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
  cfg.runners.mine = { kind: 'custom', transcript: 'claude', command: [FAKE, '--as', 'claude', '--fake-root', p.dir] };
  writeFileSync(cfgPath, JSON.stringify(cfg));
  const { result } = await finished(await launch(p, `${META()}const tried = async (opts) => { try { await agent('p', { model: 'haiku', ...opts }); return 'started'; } catch (e) { return e.message; } };
return [await tried({ label: 'out', accounts: ['a2@example.com'] }), await tried({ label: 'custom', runner: 'mine' })];`, NAMED, env));
  assert.deepEqual(result.value, [
    `agent(): accounts ${A2} not named for this run (claude: ${A}); a run on named accounts runs only on the accounts it names`,
    'agent(): mine is a custom runner for claude, which starts on its own login; a run on named accounts starts claude agents only on the accounts it names',
  ]);
  for (const message of result.value) neutral(message);
  assert.deepEqual(fake.runs(), []);
});

// D119, second review: whether an agent's own account can start is asked at its start, of the list then, not of the
// list the launch read: one turned unstartable is refused, and once repaired it starts.
test('named accounts: an agent\'s own account is checked at its start against the list then, both ways', TIMEOUT, async () => {
  const { p, fake, env } = named([{ id: A }, { id: B }, { id: X }], { listMemoMs: 0 });
  const [gate1, gate2] = [p.scratch('gate1'), p.scratch('gate2')];
  // The gates run on the run's list, [A, B]: g2 starts on A while B cannot start, as nothing is replaced.
  const held = (label, gate) => `agent(${lit(promptFor(turn({ waitFile: gate }, { return: label })))}, { label: ${lit(label)}, model: 'haiku', effort: 'low', stallMs: 0 })`;
  const onB = (label) => `agent(${lit(promptFor(returns(label)))}, { label: ${lit(label)}, model: 'haiku', effort: 'low', stallMs: 10000, accounts: ['b@example.com'] })`;
  const launched = await launch(p, `${META()}await ${held('g1', gate1)};
let first;
try { first = await ${onB('b1')}; } catch (e) { first = e.message; }
await ${held('g2', gate2)};
return { first, second: await ${onB('b2')} };`, ['--named-accounts', '--accounts', `claude=${A},${B}`], env);
  await until(() => fake.runs().length === 1, 'g1 to start');
  fake.relist([{ id: A }, { id: B, spawnable: false }, { id: X }]);
  writeFileSync(gate1, 'go');
  await until(() => fake.runs().length === 2, 'g2 to start');
  fake.relist([{ id: A }, { id: B }, { id: X }]);
  writeFileSync(gate2, 'go');
  const { result } = await finished(launched);
  assert.match(result.value.first, new RegExp(`${B} cannot start \\(spawnable is false\\); a run on named accounts does not put another in its place`));
  assert.equal(result.value.second, 'b2');
  assert.deepEqual(fake.runs().map((r) => r.account), [A, A, B]);
});

// D119 (fleet's lead, after round 2): with [A, B] and B unable to start, an agent's move within the list at A's usage
// limit comes to B and is refused with the reason, never waiting on A or starting B.
test('named accounts: a move within the list at a usage limit to an account that cannot start fails the agent with the reason', TIMEOUT, async () => {
  const { p, fake, env } = named([{ id: A }, { id: B }, { id: X }], { listMemoMs: 0 });
  const gate = p.scratch('gate');
  const scenario = { byAccount: { [A]: [...start, { waitFile: gate }, { limit: 'model' }], [B]: returns('never') } };
  const launched = await launch(p, `${META()}try { return await agent(${lit(promptFor(scenario))}, { label: 'm', model: 'haiku', effort: 'low', stallMs: 0 }); } catch (e) { return e.message; }`, ['--named-accounts', '--accounts', `claude=${A},${B}`], env);
  await until(() => fake.runs().length === 1, 'the agent to start on A');
  fake.relist([{ id: A }, { id: B, spawnable: false }, { id: X }]);
  writeFileSync(gate, 'go');
  const { result, state } = await finished(launched);
  assert.match(result.value, new RegExp(`${B} cannot start \\(spawnable is false\\); a run on named accounts does not put another in its place`));
  neutral(result.value);
  assert.equal(state.agents[0].state, 'failed');
  assert.deepEqual(fake.runs().map((r) => r.account), [A]);
});

// D119, second review: a refusal at the selector or the catalog makes agent() throw; a launcher refusal returns null.
// parallel() turns both into null, so an eval cell is a gap either way.
test('named accounts: a refusal at the selector throws, one by the launcher returns null, and parallel() makes both null', TIMEOUT, async () => {
  const { p, fake, env } = named([{ id: A }, { id: X }]);
  fake.refuse(A, 'paused');
  const cx = (label) => `agent(${lit(promptFor(returns('never')))}, { label: ${lit(label)}, profile: 'cx', model: 'gpt-6.1-terra', effort: 'low', stallMs: 10000 })`;
  const { result } = await finished(await launch(p, `${META()}const direct = {};
try { direct.launcher = await ${one('l1', 'never')}; } catch (e) { direct.launcher = 'threw: ' + e.message; }
try { direct.selector = await ${cx('s1')}; } catch (e) { direct.selector = 'threw: ' + e.message; }
const fanned = await parallel([() => ${one('l2', 'never')}, () => ${cx('s2')}]);
return { direct, fanned };`, ['--named-accounts', '--accounts', `claude=${A}`], env));
  assert.equal(result.value.direct.launcher, null);
  assert.match(result.value.direct.selector, /^threw: .*no codex account is named for this run/);
  assert.deepEqual(result.value.fanned, [null, null]);
});

// D119, round 3: a refresh of the launcher's list that fails after launch keeps the last list, and says so in neutral
// words on a named run (D93).
test('named accounts: a list refresh that fails after launch is logged without the launcher\'s name or path', TIMEOUT, async () => {
  const { p, fake, env } = named([{ id: A }, { id: X }], { listMemoMs: 0 });
  fake.failAfter(1);
  const { result, state } = await finished(await launch(p, `${META()}return await ${one('a', 'on the last list')};`, NAMED, env));
  assert.equal(result.value, 'on the last list');
  assert.ok(logged(state, /^accounts: keeping the last list: the account launcher's list could not be read: failed: boom$/), JSON.stringify(state.logs));
  for (const line of state.logs) neutral(line.message);
});

// D119, round 3: on Codex's own path, a launcher refusal during the MCP listing before a start ends the agent as one at
// the launch does: null, the reason in neutral words, no retries, and no other account asked.
test('named accounts: a Codex launcher refusal during its MCP listing ends the agent with null, the reason, and no other account', TIMEOUT, async () => {
  const Y = 'codex:y@example.com';
  const { p, fake, env } = named([{ id: A }, { id: X }, { id: Y }]);
  fake.refuse(X, 'paused by /home/u/bin/agent-accounts');
  const { result, state } = await finished(await launch(p, `${META()}try { return { v: await agent(${lit(promptFor(returns('never')))}, { label: 'cx', profile: 'cx', model: 'gpt-6.1-terra', effort: 'low', stallMs: 10000 }) }; } catch (e) { return { threw: e.message }; }`, ['--named-accounts', '--accounts', `codex=${X},${Y}`], env));
  assert.deepEqual(result.value, { v: null });
  const row = state.agents[0];
  assert.equal(row.state, 'failed');
  assert.equal(row.attempt, 1);
  assert.match(row.error, new RegExp(`^launch on ${X} exited 2: the account launcher: paused by the account launcher; a run on named accounts does not move to another account$`));
  neutral(row.error);
  for (const line of state.logs) neutral(line.message);
  assert.ok(!logged(state, /could not start/), JSON.stringify(state.logs));
  assert.deepEqual([...new Set(fake.asked())], [X]);
  assert.deepEqual(fake.runs(), []);
});

// D119, round 3: a harvested result takes the tier of the start that produced it. A retry that sees the same tier again
// journals it for its own attempt; a move to another account whose start sees no tier gives none.
test('named accounts: a harvested result keeps the tier of its own start, after a retry and after a move', TIMEOUT, async () => {
  const Y = 'codex:y@example.com';
  const cx = (steps) => `agent(${lit(promptFor(steps))}, { label: 't', profile: 'cx', tier: 'ultrafast', stallMs: 0 })`;
  // A retry that sees the same tier: attempt 1 ends without a return, attempt 2 sees the tier again and is harvested.
  {
    const { p, env } = named([{ id: X }]);
    const gate = p.scratch('gate');
    const steps = { attempts: { 1: [...start, { appliedTier: 'default' }, { sleep: 1500 }, { exit: 0 }], 2: turn({ appliedTier: 'default' }, { sleep: 1500 }, { waitFile: gate }, { return: 'retried' }) } };
    const launched = await launch(p, `${META()}return await ${cx(steps)};`, ['--named-accounts', '--accounts', `codex=${X}`], env);
    await until(() => readJournal(launched.runDir).some((r) => r.type === 'tier' && r.attempt === 2), 'the second attempt\'s tier in the journal');
    await harvestable(launched, 0, gate);
    const out = await p.run(['resume', launched.runId], env);
    assert.equal(out.code, 0, out.stderr);
    const { result, journal } = await finished(JSON.parse(out.stdout));
    assert.equal(result.value, 'retried');
    const harvested = journal.find((r) => r.type === 'result' && r.harvested);
    assert.deepEqual([harvested.attempt, harvested.account, harvested.tierApplied], [2, X, 'standard']);
  }
  // A move within the list at a usage limit, in the same attempt: B's start sees no tier, so the harvested row has none.
  {
    const { p, fake, env } = named([{ id: X }, { id: Y }]);
    const gate = p.scratch('gate');
    const steps = { byAccount: { [X]: [...start, { appliedTier: 'default' }, { sleep: 1500 }, { limit: 'reached' }], [Y]: [{ status: 'working' }, { waitFile: gate }, { return: 'moved' }, { status: 'done' }] } };
    const launched = await launch(p, `${META()}return await ${cx(steps)};`, ['--named-accounts', '--accounts', `codex=${X},${Y}`], env);
    await until(() => fake.runs().length === 2, 'the move to Y');
    assert.ok(readJournal(launched.runDir).some((r) => r.type === 'tier' && r.attempt === 1), 'X\'s start saw its tier');
    await harvestable(launched, 0, gate);
    const out = await p.run(['resume', launched.runId], env);
    assert.equal(out.code, 0, out.stderr);
    const { result, journal } = await finished(JSON.parse(out.stdout));
    assert.equal(result.value, 'moved');
    const harvested = journal.find((r) => r.type === 'result' && r.harvested);
    assert.deepEqual([harvested.attempt, harvested.account, harvested.tierApplied], [1, Y, null]);
  }
});

// D119, round 3: a helper is Claude on the run's own Claude accounts. Its stored result, when its asker was cut off and
// runs again, is reused only if it names one of them; one outside them, or one that names none, runs again.
test('named accounts: a cut-off asker\'s helper result is reused only for an account the run names', TIMEOUT, async () => {
  for (const edit of ['none', 'outside', 'missing']) {
    const { p, fake, env } = named([{ id: A }, { id: X }]);
    const gate = p.scratch('gate');
    const q = { steps: returns('helped'), tag: 'q' };
    const asker = `${META()}return await agent(${lit(promptFor(turn({ askHelpers: [q] }, { waitFile: gate }, { return: 'asker done' })))}, { profile: 'fake', label: 'ask', helpers: true, stallMs: 0 });`;
    const launched = await launch(p, asker, NAMED, env);
    const helperKeys = () => new Set(readJournal(launched.runDir).filter((r) => r.type === 'starting' && r.parentKey).map((r) => r.key));
    await until(() => readJournal(launched.runDir).some((r) => r.type === 'result' && helperKeys().has(r.key)), 'the helper\'s result');
    await killEngine(launched);
    const file = join(launched.runDir, 'journal.jsonl');
    const keys = helperKeys();
    const changed = (r) => (r.type !== 'result' || !keys.has(r.key) ? r : edit === 'outside' ? { ...r, account: 'claude:z@example.com' } : edit === 'missing' ? { ...r, account: undefined } : r);
    writeFileSync(file, readLines(file).map((r) => JSON.stringify(changed(r))).join('\n') + '\n');
    writeFileSync(gate, 'go');
    const before = fake.runs().length;
    const out = await p.run(['resume', launched.runId], env);
    assert.equal(out.code, 0, out.stderr);
    const { result, state } = await finished(JSON.parse(out.stdout));
    assert.equal(result.value, 'asker done', edit);
    const again = fake.runs().slice(before).filter((r) => r.provider === 'claude').map((r) => r.account);
    assert.deepEqual(again, edit === 'none' ? [] : [A], edit);
    const said = state.logs.filter((l) => l.message.startsWith('ask/helper-1: its stored result')).map((l) => l.message);
    assert.deepEqual(said, {
      none: [],
      outside: [`ask/helper-1: its stored result ran on claude:z@example.com, which is not among its accounts now (${A}), so it runs again`],
      missing: ['ask/helper-1: its stored result does not say which account it ran on, so it runs again'],
    }[edit], edit);
  }
});

// D119, round 4: only the launcher's own refusal (exit 2 and its "agent-accounts: " line) ends a named agent. Codex's own
// MCP listing that fails is retried on the same account, and so is a program that exits early at the terminal.
test('named accounts: Codex\'s own listing failing once, and a program exiting early, start again on the same account', TIMEOUT, async () => {
  const Y = 'codex:y@example.com';
  const { p, fake, env } = named([{ id: A }, { id: X }, { id: Y }]);
  writeFileSync(join(p.dir, 'mcp-fail-once'), '');
  const cx = `agent(${lit(promptFor(returns('listed')))}, { label: 'cx', profile: 'cx', model: 'gpt-6.1-terra', effort: 'low', stallMs: 10000 })`;
  // As in e2e-edges' early exit on every account: Codex printing an error and exiting before it does anything.
  const early = `agent(${lit(promptFor({ attempts: { 1: [{ print: 'Error: it fell over' }, { exit: 1 }], 2: returns('second') } }))}, { label: 'early', profile: 'cx', model: 'gpt-6.1-terra', effort: 'low', stallMs: 10000 })`;
  const { result, state } = await finished(await launch(p, `${META()}return [await ${cx}, await ${early}];`, ['--named-accounts', '--accounts', `codex=${X},${Y}`], env));
  assert.deepEqual(result.value, ['listed', 'second']);
  assert.ok(existsSync(join(p.dir, 'mcp-fail-once.used')), 'the listing failed once');
  assert.ok(logged(state, /^cx: could not start: could not list Codex's MCP servers: /), JSON.stringify(state.logs));
  assert.ok(logged(state, /^early: terminal ended without a return \(exited 1\); /), JSON.stringify(state.logs));
  assert.deepEqual(state.agents.map((a) => [a.label, a.account, a.attempt]), [['cx', X, 2], ['early', X, 2]]);
  assert.deepEqual([...new Set(fake.asked())], [X]);
  for (const line of state.logs) neutral(line.message);
});

// D119, round 4: the launcher gone after the run's first read: a Codex start's MCP listing cannot run it, and the named
// agent ends with null and a neutral reason, with no retries and no other account.
test('named accounts: a launcher gone before a Codex start ends that agent with null, "the account launcher was not found"', TIMEOUT, async () => {
  const { p, fake, env } = named([{ id: A }, { id: X }]);
  const gate = p.scratch('gate');
  const launched = await launch(p, `${META()}const g = await agent(${lit(promptFor(turn({ waitFile: gate }, { return: 'g' })))}, { label: 'g', model: 'haiku', effort: 'low', stallMs: 0 });
let cx;
try { cx = await agent(${lit(promptFor(returns('never')))}, { label: 'cx', profile: 'cx', model: 'gpt-6.1-terra', effort: 'low', stallMs: 10000 }); } catch (e) { cx = 'threw: ' + e.message; }
return { g, cx };`, NAMED, env);
  await until(() => fake.runs().length === 1, 'g to start');
  rmSync(fake.env.FLEET_AGENT_ACCOUNTS);
  writeFileSync(gate, 'go');
  const { result, state } = await finished(launched);
  assert.deepEqual(result.value, { g: 'g', cx: null });
  const row = state.agents.find((a) => a.label === 'cx');
  assert.deepEqual([row.state, row.attempt, row.error], ['failed', 1, 'the account launcher was not found']);
  assert.ok(!logged(state, /could not start/), JSON.stringify(state.logs));
  for (const line of state.logs) neutral(line.message);
});

// D119, round 4: a live result, like a harvested one, carries the tier of the start that produced it: after a move whose
// new start saw no tier, none.
test('named accounts: a live return after a move whose start saw no tier journals no tier', TIMEOUT, async () => {
  const Y = 'codex:y@example.com';
  const { p, env } = named([{ id: X }, { id: Y }]);
  const steps = { byAccount: { [X]: [...start, { appliedTier: 'default' }, { sleep: 1500 }, { limit: 'reached' }], [Y]: [{ status: 'working' }, { return: 'moved' }, { status: 'done' }] } };
  const { result, journal } = await finished(await launch(p, `${META()}return await agent(${lit(promptFor(steps))}, { label: 't', profile: 'cx', tier: 'ultrafast', stallMs: 10000 });`, ['--named-accounts', '--accounts', `codex=${X},${Y}`], env));
  assert.equal(result.value, 'moved');
  assert.ok(journal.some((r) => r.type === 'tier' && r.tierApplied === 'standard'), 'X\'s start saw its tier');
  const row = journal.find((r) => r.type === 'result');
  assert.deepEqual([row.harvested ?? false, row.account, row.tierApplied], [false, Y, null]);
});

// D119, round 4: a stored asker result is reused on a named run only if every helper result it brings back ran on one of
// the run's Claude accounts; otherwise the asker runs again, and so its helper.
test('named accounts: a cached asker whose helper result names no account, or one outside the run\'s, runs again', TIMEOUT, async () => {
  for (const edit of ['none', 'outside', 'missing']) {
    const { p, fake, env } = named([{ id: A }, { id: X }]);
    const q = { steps: returns('helped'), tag: 'q' };
    const launched = await launch(p, `${META()}return await agent(${lit(promptFor(turn({ askHelpers: [q] }, { return: 'asker done' })))}, { profile: 'fake', label: 'ask', helpers: true, stallMs: 10000 });`, NAMED, env);
    await finished(launched);
    const file = join(launched.runDir, 'journal.jsonl');
    const keys = new Set(readLines(file).filter((r) => r.type === 'starting' && r.parentKey).map((r) => r.key));
    const changed = (r) => (r.type !== 'result' || !keys.has(r.key) ? r : edit === 'outside' ? { ...r, account: 'claude:z@example.com' } : edit === 'missing' ? { ...r, account: undefined } : r);
    writeFileSync(file, readLines(file).map((r) => JSON.stringify(changed(r))).join('\n') + '\n');
    const before = fake.runs().length;
    const out = await p.run(['resume', launched.runId], env);
    assert.equal(out.code, 0, out.stderr);
    const { result, state } = await finished(JSON.parse(out.stdout));
    assert.equal(result.value, 'asker done', edit);
    assert.equal(state.agents.find((a) => a.label === 'ask').state, edit === 'none' ? 'cached' : 'done', edit);
    assert.deepEqual(fake.runs().slice(before).map((r) => r.account), edit === 'none' ? [] : [A], edit);
    const said = state.logs.filter((l) => l.message.startsWith('ask: a helper result')).map((l) => l.message);
    assert.deepEqual(said, {
      none: [],
      outside: [`ask: a helper result its stored result brings back ran on claude:z@example.com, which is not among the run's Claude accounts (${A}), so it runs again`],
      missing: ['ask: a helper result its stored result brings back does not say which account it ran on, so it runs again'],
    }[edit], edit);
  }
});

// D119, round 4: FLEET_AGENT_ACCOUNTS given as a bare name is looked up on PATH, as running it would be.
test('named accounts: a launcher named by a bare name is found on PATH', TIMEOUT, async () => {
  const { p, fake } = named([{ id: A }, { id: X }]);
  const env = { env: { FLEET_AGENT_ACCOUNTS: 'agent-accounts', PATH: `${dirname(fake.env.FLEET_AGENT_ACCOUNTS)}:${process.env.PATH}` } };
  const launched = await launch(p, `${META()}return await ${one('a', 'found')};`, NAMED, env);
  const { result } = await finished(launched);
  assert.equal(result.value, 'found');
  assert.equal(runJson(launched).agentAccountsPath, fake.env.FLEET_AGENT_ACCOUNTS);
  assert.deepEqual(fake.runs().map((r) => r.account), [A]);
});
