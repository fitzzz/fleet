import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, rmdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { sweep } from '../src/notify.mjs';
import { META, SWARM, agentTerminals, finished, hc, hcJson, project, promptFor, readJournal, returns, startedSinceResume } from './harness.mjs';

const TIMEOUT = { timeout: 180000 };
const FLEET = join(import.meta.dirname, '..', 'bin', 'fleet');
const lit = (value) => JSON.stringify(value);

const runBin = (bin, args, { env = {}, input = '', cwd } = {}) => new Promise((resolve) => {
  const child = execFile(bin, args, { env: { ...process.env, ...env }, cwd }, (err, stdout, stderr) => resolve({ code: err ? (err.code ?? 1) : 0, stdout, stderr }));
  child.stdin.end(input);
});

test('bin/fleet and bin/swarm share Fleet help, version and errors', async () => {
  const [fleet, swarm] = await Promise.all([runBin(FLEET, ['--version']), runBin(SWARM, ['--version'])]);
  assert.equal(fleet.stdout, swarm.stdout);
  const help = (await runBin(FLEET, ['--help'])).stdout;
  assert.match(help, /^fleet \S+: dynamic workflows/);
  assert.equal((await runBin(SWARM, ['--help'])).stdout, help);
  assert.match((await runBin(FLEET, ['help', 'amend'])).stdout, /^usage: fleet amend <runId>/);
  const unknownFleet = await runBin(FLEET, ['nope']);
  const unknownSwarm = await runBin(SWARM, ['nope']);
  assert.equal(unknownFleet.code, 1);
  assert.match(unknownFleet.stderr, /^fleet: unknown command "nope"/);
  assert.match(unknownSwarm.stderr, /^fleet: unknown command "nope"/);
});

test('return reads FLEET_ settings, SWARM_ ones, and FLEET_ first when both are set', async () => {
  const p = project();
  const runDir = p.scratch('run');
  for (const call of ['0', '1', '2']) mkdirSync(join(runDir, 'agents', call), { recursive: true });
  const ret = (bin, env, text) => runBin(bin, ['return'], { env, input: text });
  assert.equal((await ret(FLEET, { FLEET_RUN_DIR: runDir, FLEET_CALL: '0', FLEET_ATTEMPT: '1' }, 'new names')).code, 0);
  assert.equal((await ret(SWARM, { SWARM_RUN_DIR: runDir, SWARM_CALL: '1', SWARM_ATTEMPT: '1' }, 'old names')).code, 0);
  assert.equal((await ret(SWARM, { FLEET_RUN_DIR: runDir, FLEET_CALL: '2', FLEET_ATTEMPT: '2', SWARM_RUN_DIR: '/nowhere', SWARM_CALL: '9', SWARM_ATTEMPT: '9' }, 'both')).code, 0);
  const result = (call) => JSON.parse(readFileSync(join(runDir, 'agents', call, 'result.json'), 'utf8'));
  assert.deepEqual([result('0').value, result('1').value, result('2').value], ['new names', 'old names', 'both']);
  assert.equal(result('2').attempt, 2);
  const outside = await ret(FLEET, {}, 'x');
  assert.equal(outside.code, 1);
  assert.match(outside.stderr, /^fleet: fleet return works only from inside a workflow agent/);

  writeFileSync(join(runDir, 'agents', '1', 'schema.json'), '{"type":"object"}');
  const rejected = await ret(SWARM, { SWARM_RUN_DIR: runDir, SWARM_CALL: '1', SWARM_ATTEMPT: '1' }, 'bad');
  assert.equal(rejected.code, 1);
  assert.match(rejected.stderr, /Fix it and call: .*\/bin\/swarm return --json/);
});

test('state and config prefer Fleet data and recognize legacy directories and migration symlinks', async () => {
  const fresh = project();
  const freshPaths = JSON.parse((await runBin(FLEET, ['paths', '--json'], { env: { ...fresh.env, XDG_CONFIG_HOME: fresh.scratch('empty-config') } })).stdout);
  assert.equal(freshPaths.runs, join(fresh.env.XDG_STATE_HOME, 'fleet', 'runs'));
  assert.equal(freshPaths.config, join(fresh.scratch('empty-config'), 'fleet', 'config.json'));

  const p = project({ legacyPaths: true });
  const paths = async () => JSON.parse((await runBin(FLEET, ['paths', '--json'], { env: p.env })).stdout);
  const state = p.env.XDG_STATE_HOME;
  const config = p.env.XDG_CONFIG_HOME;
  mkdirSync(p.runsRoot, { recursive: true });
  mkdirSync(join(config, 'swarm', 'workflows'));
  writeFileSync(join(config, 'swarm', 'workflows', 'broken.js'), 'not valid JavaScript');
  assert.equal((await paths()).runs, p.runsRoot);
  assert.equal((await paths()).config, join(config, 'swarm', 'config.json'));
  // An empty fleet folder (a stray mkdir) changes nothing: only one that holds runs/ or config.json is used.
  mkdirSync(join(state, 'fleet'), { recursive: true });
  mkdirSync(join(config, 'fleet'), { recursive: true });
  assert.equal((await paths()).runs, join(state, 'swarm', 'runs'));
  assert.equal((await paths()).config, join(config, 'swarm', 'config.json'));
  for (const dir of [state, config]) {
    rmdirSync(join(dir, 'fleet'));
    renameSync(join(dir, 'swarm'), join(dir, 'fleet'));
    symlinkSync('fleet', join(dir, 'swarm'));
  }
  const oldConfig = join(config, 'swarm', 'config.json');
  assert.equal(readFileSync(oldConfig, 'utf8'), readFileSync(join(config, 'fleet', 'config.json'), 'utf8'));
  assert.equal((await paths()).runs, join(state, 'fleet', 'runs'));
  assert.equal((await paths()).config, join(config, 'fleet', 'config.json'));
  const { broken } = JSON.parse((await p.run(['saved', '--json'])).stdout);
  assert.deepEqual(broken.filter((w) => w.name === 'broken').map((w) => w.path), [join(config, 'fleet', 'workflows', 'broken.js')]);
});

test('saved workflows use Fleet names and both spellings resolve to the same workflow', TIMEOUT, async () => {
  const p = project();
  const config = p.env.XDG_CONFIG_HOME;
  const saved = (dir, name, description) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${name}.js`), `export const meta = { name: ${lit(name)}, description: ${lit(description)} };\nreturn 1;`);
  };
  saved(join(config, 'swarm', 'workflows'), 'swarm-old-only', 'from legacy directory');
  saved(join(config, 'swarm', 'workflows'), 'swarm-both', 'from legacy directory');
  saved(join(config, 'fleet', 'workflows'), 'fleet-both', 'from Fleet directory');
  saved(join(config, 'fleet', 'workflows'), 'swarm-both', 'earlier name in the same directory');
  const listed = JSON.parse((await runBin(SWARM, ['saved', '--json'], { env: p.env, cwd: p.work })).stdout);
  const user = Object.fromEntries((listed.workflows ?? listed).filter((w) => w.source === 'user').map((w) => [w.name, w.description]));
  assert.deepEqual(user, { 'fleet-both': 'from Fleet directory', 'fleet-old-only': 'from legacy directory' });
  for (const name of ['fleet-old-only', 'swarm-old-only']) {
    const run = await runBin(SWARM, ['run', name, '--wait'], { env: p.env, cwd: p.work });
    assert.equal(run.code, 0, run.stderr);
    assert.equal(run.stdout.trim(), '1');
    assert.match(run.stderr, /fleet started workflow "fleet-old-only"/);
  }
});

test('FLEET_DISABLE switches it off as SWARM_DISABLE does', async () => {
  const p = project();
  const path = p.script('s.js', `${META()}return 1;`);
  for (const env of [{ FLEET_DISABLE: '1' }, { SWARM_DISABLE: '1' }]) {
    const out = await runBin(FLEET, ['run', path], { env: { ...p.env, ...env }, cwd: p.work });
    assert.equal(out.code, 1);
    assert.match(out.stderr, /switched off here/);
  }
});

test('a run started as fleet gives its agents both names of each setting and uses Fleet engine labels', TIMEOUT, async () => {
  const p = project();
  const dump = p.scratch('env');
  const gate = p.scratch('release');
  const source = `${META()}return await agent(${lit(promptFor([{ waitFile: gate }, { sh: `env | grep -E '^(FLEET|SWARM)_(RUN_DIR|CALL|ATTEMPT)=' | sort > ${dump}` }, ...returns('done')]))}, { label: 'a' });`;
  // Keep the agent terminal so the original launch can be inspected after it returns.
  const out = await runBin(FLEET, ['run', p.script('f.js', source), '--keep-agents'], { env: p.env, cwd: p.work });
  assert.equal(out.code, 0, out.stderr);
  const launched = JSON.parse(out.stdout);
  const engine = await hcJson(['get', launched.terminal]);
  assert.equal(engine.labels['fleet.run'], launched.runId);
  assert.equal(engine.labels['fleet.role'], 'engine');
  assert.equal(engine.labels['swarm.run'], undefined);
  assert.equal(engine.labels['swarm.role'], undefined);
  writeFileSync(gate, 'go');
  const first = await finished(launched);
  assert.equal(first.result.value, 'done');
  const env = Object.fromEntries(readFileSync(dump, 'utf8').trim().split('\n').map((line) => line.split(/=(.*)/s).slice(0, 2)));
  for (const name of ['RUN_DIR', 'CALL', 'ATTEMPT']) assert.equal(env[`FLEET_${name}`], env[`SWARM_${name}`], name);
  assert.equal(env.SWARM_RUN_DIR, launched.runDir);
  const terminals = await agentTerminals(launched.runId, true);
  assert.ok(terminals.length >= 1);

  const alias = (args) => runBin(SWARM, args, { env: p.env, cwd: p.work });
  assert.equal((await alias(['status', launched.runId])).code, 0);
  const again = await alias(['resume', launched.runId]);
  assert.equal(again.code, 0, again.stderr);
  const second = await finished(JSON.parse(again.stdout));
  assert.equal(second.result.value, 'done');
  assert.deepEqual(startedSinceResume(readJournal(launched.runDir)), []);
  for (const t of terminals) await hc(['kill', t.address]);
});

test('sweep finds terminals with legacy labels, Fleet labels, or both', TIMEOUT, async () => {
  const p = project();
  const engine = 't999999';
  const labels = ['fleet.engine', 'swarm.engine'].map((key) => `${key}=${engine}`);
  const start = async (values) => (await hcJson([
    'run', '--bg', '--no-notify', ...values.flatMap((label) => ['--label', label]), '--', 'sleep', '600',
  ])).address;
  const terminals = [await start([labels[0]]), await start([labels[1]]), await start(labels)];
  await sweep(p.dir, engine);
  const { terminals: remaining } = await hcJson(['ls', '--all']);
  assert.ok(terminals.every((address) => !remaining.some((t) => t.address === address)));
});
