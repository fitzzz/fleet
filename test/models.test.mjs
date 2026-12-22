// The model catalog (D89): what it holds, each CLI's listing parsed from saved real output, the flag on an unknown
// model, and the nightly refresh writing only when something changed. Then the model guide's lookups, version 2
// (fleet models --kind and fleet models <id>, PLAN section 7), on the seed's boards and picks.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { loadConfig, resolveProfile } from '../src/config.mjs';
import { BUILTIN_STEP_DOWN, FALLBACK_MODELS } from '../src/lead.mjs';
import { scanAgentModels } from '../src/meta.mjs';
import { RUNNERS, closestModels, discoverAll, knownModel, mergeCatalog, modelFlag, newsMessage, parseAgyModels, parseClaudeBinary, parseCodexModels, parseMuseCatalog, readCatalog, spokenNames } from '../src/models.mjs';
import { refresh } from '../src/models-refresh.mjs';
import { successorMap } from '../src/successors.mjs';
import { tempDir } from './tmp.mjs';

const here = import.meta.dirname;
const fixture = (name) => join(here, 'fixtures', 'models', name);
const read = (name) => readFileSync(fixture(name), 'utf8');
const catalog = readCatalog(join(here, '..', 'models', 'catalog.json'));
const byId = (list) => Object.fromEntries(list.map((m) => [m.id, m]));
const FLEET = join(here, '..', 'bin', 'fleet');

test('the committed catalog has every runner, keyed by exact id, with where it was found', () => {
  assert.ok(catalog);
  for (const runner of RUNNERS) {
    const entry = catalog.runners[runner];
    assert.ok(entry.command && entry.version, runner);
    for (const [id, m] of Object.entries(entry.models)) {
      assert.match(id, /^[a-z0-9][a-z0-9.-]*$/, id);
      assert.ok(Array.isArray(m.efforts) && Array.isArray(m.tiers) && Array.isArray(m.spoken) && m.firstSeen, id);
    }
  }
});

test('the catalog holds every model fleet names by default, live and listed', () => {
  const named = [];
  for (const [from, to] of Object.entries(BUILTIN_STEP_DOWN)) {
    named.push([from.startsWith('claude') ? 'claude' : from.startsWith('gpt') ? 'codex' : 'muse', from], [to.startsWith('claude') ? 'claude' : to.startsWith('gpt') ? 'codex' : 'muse', to]);
  }
  for (const [runner, model] of Object.entries(FALLBACK_MODELS)) named.push([runner, model]);
  const profiles = loadConfig('/nonexistent/config.json').profiles;
  for (const p of Object.values(profiles)) named.push([p.runner, p.model, p.effort, p.tier]);
  assert.ok(named.length >= 10);
  for (const [runner, model, effort, tier] of named) {
    const m = catalog.runners[runner].models[model];
    assert.ok(m, `${runner} ${model} is not in the catalog`);
    assert.ok(!m.removed && m.listed, `${runner} ${model} is removed or unlisted`);
    if (effort && runner !== 'agy') assert.ok(m.efforts.includes(effort), `${model} has no effort ${effort}`);
    if (tier) assert.ok(m.tiers.includes(tier), `${model} has no tier ${tier}`);
  }
});

test('the names Fitz said map to their ids', () => {
  assert.ok(catalog.runners.codex.models['gpt-6.1-terra'].spoken.includes('terra 6.1'));
  assert.ok(catalog.runners.claude.models['claude-fable-5-2'].spoken.includes('fable 5.2'));
  assert.ok(catalog.runners.muse.models['muse-wonder-full-1.0'].spoken.includes('full wonder'));
});

test('spoken names come from the name in both word orders', () => {
  assert.deepEqual(spokenNames('GPT-6.1-Sol'), ['gpt 6.1 sol', '6.1 sol', 'sol 6.1']);
  assert.ok(spokenNames('Fable 5.2').includes('fable 5.2'));
});

test('agy: models parsed from the saved `agy models` output, the effort being the last word of the id', () => {
  const models = byId(parseAgyModels(read('agy-models.txt')));
  assert.equal(Object.keys(models).length, 16);
  assert.deepEqual(models['gemini-4-carbon-medium'], { id: 'gemini-4-carbon-medium', name: 'Gemini 4 Carbon (Medium)', efforts: ['medium'], defaultEffort: 'medium', tiers: [], listed: true });
  assert.equal(models['gemini-3.8-flash-low'].defaultEffort, 'low');
  assert.ok(models['claude-opus-5-5-high'] && models['gpt-oss-120b-medium']);
  assert.deepEqual(parseAgyModels('Fetching available models...\n'), []);
});

// 2026-12-11: a bare agy found first on a lead's PATH was mise's own binary, which bypasses the account bridge to the pool.
test('the catalog asks agy through the configured command, else plain agy', async () => {
  const called = [];
  const run = (cmd, args) => { called.push([cmd, ...args].join(' ')); return { status: 0, stdout: args[0] === '--version' ? '1.5.29\n' : 'Fetching available models...\ngemini-4-neon-high\tGemini 4 Neon (High)\n', stderr: '' }; };
  const found = await discoverAll({ run, only: ['agy'], commands: { agy: '/home/u/.local/bin/agy' } });
  assert.equal(found.agy.version, 'agy 1.5.29', JSON.stringify(found));
  assert.deepEqual(called, ['/home/u/.local/bin/agy --version', '/home/u/.local/bin/agy models']);
  called.length = 0;
  await discoverAll({ run, only: ['agy'] });
  assert.deepEqual(called, ['agy --version', 'agy models']);
});

test('codex: models, efforts, default, tiers and hidden ones from the saved `codex debug models`', () => {
  const models = byId(parseCodexModels(JSON.parse(read('codex-debug-models.json'))));
  assert.equal(Object.keys(models).length, 12);
  const sol = models['gpt-6.1-sol'];
  assert.deepEqual(sol.efforts, ['low', 'medium', 'high', 'xhigh', 'max', 'ultra']);
  assert.deepEqual(sol.tiers, ['fast', 'ultrafast']);
  assert.equal(sol.defaultEffort, 'low');
  assert.deepEqual(models['gpt-6.1-terra'].tiers, ['fast']);
  assert.deepEqual(models['gpt-6-luna'].efforts, ['low', 'medium', 'high', 'xhigh', 'max']);
  assert.equal(models['gpt-daybreak-red-latest'].listed, false);
  assert.throws(() => parseCodexModels({}), /no models array/);
});

test('muse: models from the saved catalog cache, hidden contributor rows unlisted, with release dates', () => {
  const models = byId(parseMuseCatalog(JSON.parse(read('muse-model-catalog.json'))));
  assert.equal(Object.keys(models).length, 10);
  assert.equal(models['muse-wonder-full-1.0'].listed, true);
  assert.equal(models['muse-wonder-full-1.0'].released, '2026-10-12');
  assert.deepEqual(models['muse-wonder-full-1.0'].efforts, ['minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
  assert.deepEqual(models['muse-spark-1.2'].efforts, ['minimal', 'low', 'medium', 'high', 'xhigh']);
  assert.equal(models['muse-wonder-1.0-contributor'].listed, false);
  assert.equal(models['muse-image-1.0'].listed, false);
  assert.deepEqual(models['muse-image-1.0'].efforts, []);
});

test('claude: the model table and the picker read from an excerpt of the real program, with its --help efforts', () => {
  const models = byId(parseClaudeBinary(fixture('claude-binary-excerpt.bin'), read('claude-help.txt')));
  assert.equal(Object.keys(models).length, 24);
  assert.equal(models['claude-opus-5-5'].defaultEffort, 'medium');
  assert.deepEqual(models['claude-opus-5-5'].accepts, ['opus']);
  assert.deepEqual(models['claude-opus-5-5'].efforts, ['low', 'medium', 'high', 'xhigh', 'max']);
  // From the picker: 4.6 has no xhigh. Fable 5.2 is not in the picker, so its efforts are --help's.
  assert.deepEqual(models['claude-opus-4-6'].efforts, ['low', 'medium', 'high', 'max']);
  assert.deepEqual(models['claude-fable-5-2'].efforts, ['low', 'medium', 'high', 'xhigh', 'max']);
  assert.deepEqual(models['claude-fable-5-2'].accepts, ['fable']);
  assert.deepEqual(models['claude-haiku-4-5'].accepts, ['claude-haiku-4-5-20251001']);
  assert.equal(models['claude-3-7-sonnet'].listed, false);
  assert.throws(() => parseClaudeBinary(fixture('agy-models.txt')), /no model table/);
});

test('Claude discovery uses a local proxy listing when the binary has no table and adds only newer versions of known lines', async () => {
  const requests = [];
  const models = ['claude-opus-7-3', 'claude-opus-4-2', 'claude-opus-7-3-20261222', 'claude-opus-20261222',
    'claude-opus-7-3[1m]', 'claude-newline-7-3', 'gpt-7-sol'];
  const server = createServer((req, res) => {
    requests.push([req.url, req.headers.authorization]);
    res.end(JSON.stringify({ data: models.map((id) => ({ id })) }));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const dir = tempDir('claude-proxy');
  const keyFile = join(dir, 'keys.json');
  const options = {
    only: ['claude'],
    run: (_cmd, args) => ({ status: 0, stdout: args[0] === '--version' ? '2.1.355 (Claude Code)' : read('claude-help.txt') }),
    env: { FLEET_CLAUDE_BINARY: fixture('claude-binary-excerpt.bin') },
    claudeProxy: { port: server.address().port, keyFile },
  };
  try {
    const native = await discoverAll(options);
    assert.equal(requests.length, 0);
    const old = mergeCatalog(null, native, '2026-11-12').catalog;
    const discover = () => discoverAll({ ...options, env: { FLEET_CLAUDE_BINARY: fixture('agy-models.txt') } });
    const missing = mergeCatalog(old, await discover());
    assert.equal(requests.length, 0);
    assert.equal(missing.changed, false);
    assert.deepEqual(missing.catalog, old);
    assert.match(missing.notes.join(' '), /not refreshed: no model table.*CLIProxyAPI client key file is missing/);

    writeFileSync(keyFile, '{}');
    const noClient = mergeCatalog(old, await discover());
    assert.equal(requests.length, 0);
    assert.equal(noClient.changed, false);
    assert.match(noClient.notes.join(' '), /not refreshed: no model table.*CLIProxyAPI client key is missing/);

    writeFileSync(keyFile, JSON.stringify({ client: 'fixture-key' }));
    const found = await discover();
    assert.deepEqual(requests, [['/v1/models', 'Bearer fixture-key']]);
    const merged = mergeCatalog(old, found, '2026-12-22');
    const prior = old.runners.claude.models;
    const updated = merged.catalog.runners.claude.models;
    const successor = 'claude-opus-7-3';
    assert.deepEqual(merged.added, { claude: [successor] });
    assert.deepEqual(merged.removed, {});
    assert.deepEqual(merged.switched, { claude: [{ model: successor, of: 'claude-opus-5-5' }] });
    assert.deepEqual(updated[successor], {
      name: 'Opus 7.3', efforts: prior['claude-opus-5-5'].efforts, defaultEffort: prior['claude-opus-5-5'].defaultEffort,
      tiers: prior['claude-opus-5-5'].tiers, listed: true, source: 'CLIProxyAPI /v1/models',
      spoken: ['opus 7.3', '7.3 opus', 'opus'], firstSeen: '2026-12-22',
    });
    assert.deepEqual(updated['claude-opus-5-5'], { ...prior['claude-opus-5-5'], spoken: ['opus 5.5', '5.5 opus'] });
    for (const [id, model] of Object.entries(prior)) {
      if (id !== 'claude-opus-5-5') assert.deepEqual(updated[id], model, id);
    }
    const repeated = mergeCatalog(merged.catalog, found, '2026-12-23');
    assert.equal(repeated.changed, false);
    assert.match(repeated.notes.join(' '), /no new same-line successors/);
    const config = { ...loadConfig(join(dir, 'config.json')), successors: successorMap(merged.catalog) };
    assert.equal(resolveProfile({ runner: 'claude' }, config).model, successor);
    assert.equal(resolveProfile({ model: 'claude-opus-5-5' }, config).model, 'claude-opus-5-5');

    await new Promise((done, reject) => server.close((err) => err ? reject(err) : done()));
    const down = mergeCatalog(merged.catalog, await discover());
    assert.equal(down.changed, false);
    assert.deepEqual(down.catalog, merged.catalog);
    assert.match(down.notes.join(' '), /not refreshed: no model table.*CLIProxyAPI model list is unreachable/);
  } finally {
    server.close();
  }
});

test('a model the runner does not have is flagged with the closest ids; one it has, in any form it takes, is not', () => {
  assert.match(modelFlag(catalog, 'codex', 'gpt-6.1-teraa'), /^flagged: model "gpt-6\.1-teraa" is not in the codex model catalog.*closest: gpt-6\.1-terra/);
  assert.deepEqual(closestModels(catalog, 'muse', 'muse-wonder-2.0').slice(0, 1), ['muse-wonder-1.0']);
  for (const [runner, model] of [['codex', 'gpt-6.1-terra'], ['claude', 'opus'], ['claude', 'claude-opus-5-5[1m]'], ['claude', 'claude-haiku-4-5-20251001'], ['agy', 'gemini-4-carbon'], ['agy', 'gemini-4-carbon-high'], ['muse', 'muse-wonder-full-1.0']]) {
    assert.equal(modelFlag(catalog, runner, model), null, `${runner} ${model}`);
  }
  assert.equal(modelFlag(catalog, 'mycustom', 'whatever'), null);
  assert.equal(modelFlag(null, 'codex', 'whatever'), null);
  const gone = mergeCatalog(catalog, { codex: { command: 'c', version: 'v', models: [] } }, '2027-01-01').catalog;
  assert.equal(knownModel(gone, 'codex', 'gpt-6.1-sol'), false);
});

test('the script scan sees only literal models, and a run flags them without refusing', () => {
  const script = [
    "export const meta = { name: 'x', description: 'y' };",
    "const a = await agent('p', { runner: 'codex', model: 'gpt-6.1-teraa' });",
    "const b = await agent('p', { model: 'claude-opus-5-5' });",
    'const c = await agent(`p`, { model: `muse-wonder-2.0` });',
    "const d = await agent('p', { model: someVariable });",
    "const e = await agent('p', { profile: 'sol', model: 'gpt-nope' });",
    "const f = await agent('p', { runner: 'agy', model: 'gemini-4-carbon-high' });",
  ].join('\n');
  assert.deepEqual(scanAgentModels(script), [
    { line: 2, runner: 'codex', model: 'gpt-6.1-teraa' },
    { line: 3, runner: null, model: 'claude-opus-5-5' },
    { line: 4, runner: null, model: 'muse-wonder-2.0' },
    { line: 7, runner: 'agy', model: 'gemini-4-carbon-high' },
  ]);
  const dir = tempDir('mc');
  try {
    const path = join(dir, 's.js');
    writeFileSync(path, script);
    const out = execFileSync(FLEET, ['check', path], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const result = JSON.parse(out);
    assert.equal(result.ok, true);
    assert.equal(result.flagged.length, 2);
    assert.match(result.flagged[0], /^line 2: flagged: model "gpt-6\.1-teraa"/);
    assert.match(result.flagged[1], /^line 4: flagged: model "muse-wonder-2\.0"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('fleet models prints the catalog and --json; unlisted ones and agy\'s Claude and GPT models only with --all', () => {
  const text = execFileSync(FLEET, ['models'], { encoding: 'utf8' });
  assert.match(text, /gpt-6\.1-terra .*say: .*terra 6\.1/);
  assert.doesNotMatch(text, /claude-opus-5-5-low/);
  assert.doesNotMatch(text, /muse-image-1\.0/);
  assert.doesNotMatch(text, /\bultra\b/);
  const all = execFileSync(FLEET, ['models', '--all', '--runner', 'agy'], { encoding: 'utf8' });
  assert.match(all, /claude-opus-5-5-low/);
  const json = JSON.parse(execFileSync(FLEET, ['models', '--json', '--runner', 'codex'], { encoding: 'utf8' }));
  assert.deepEqual(Object.keys(json.runners), ['codex']);
  assert.ok(json.runners.codex.fleetEfforts.includes('medium'));
  assert.deepEqual(json.runners.codex.swarmEfforts, json.runners.codex.fleetEfforts);
  assert.ok(json.runners.codex.models['gpt-6.1-sol'].efforts.includes('ultra'));
  assert.ok(!json.runners.codex.models['codex-auto-review']);
});

test('merging keeps first-seen dates and spoken names, marks a vanished model removed, and keeps a runner whose listing failed', () => {
  const listing = (...ids) => ({ command: 'c', version: 'v1', models: ids.map((id) => ({ id, name: id.toUpperCase(), efforts: ['low'], defaultEffort: 'low', tiers: [], listed: true })) });
  const first = mergeCatalog(null, { codex: listing('gpt-1', 'gpt-2') }, '2026-01-01');
  assert.equal(first.changed, true);
  first.catalog.runners.codex.models['gpt-1'].spoken.push('by hand');
  const same = mergeCatalog(first.catalog, { codex: { ...listing('gpt-1', 'gpt-2'), version: 'v2' } }, '2026-02-02');
  assert.equal(same.changed, false);
  assert.equal(same.catalog.runners.codex.version, 'v1');
  const next = mergeCatalog(first.catalog, { codex: listing('gpt-2', 'gpt-3'), muse: { error: 'down' } }, '2026-03-03');
  assert.equal(next.changed, true);
  assert.equal(next.catalog.runners.codex.models['gpt-3'].firstSeen, '2026-03-03');
  assert.equal(next.catalog.runners.codex.models['gpt-2'].firstSeen, '2026-01-01');
  assert.equal(next.catalog.runners.codex.models['gpt-1'].removed, '2026-03-03');
  assert.ok(next.catalog.runners.codex.models['gpt-1'].spoken.includes('by hand'));
  assert.match(next.notes.join(' '), /no longer listed gpt-1/);
  const back = mergeCatalog(next.catalog, { codex: listing('gpt-1', 'gpt-2', 'gpt-3') }, '2026-04-04');
  assert.equal(back.catalog.runners.codex.models['gpt-1'].removed, undefined);
  const failed = mergeCatalog(next.catalog, { codex: { error: 'codex is down' } }, '2026-05-05');
  assert.equal(failed.changed, false);
  assert.match(failed.notes[0], /codex: not refreshed: codex is down/);
});

// The nightly refresh, in a throwaway repository whose main checkout must never be half-written.
function repoWith(catalogDoc) {
  const root = tempDir('mr');
  const repo = join(root, 'repo');
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
  mkdirSync(join(repo, 'models'), { recursive: true });
  git(repo, 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'models', 'catalog.json'), `${JSON.stringify(catalogDoc, null, 2)}\n`);
  writeFileSync(join(repo, 'other.txt'), 'x\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'first');
  return { root, repo, git, options: { repo, worktree: join(root, 'wt'), logFile: join(root, 'log', 'refresh.log'), push: false, test: () => ({ status: 0, stdout: '', stderr: '' }), date: '2026-06-06' } };
}
const listing = (...ids) => ({ command: 'c', version: 'v1', models: ids.map((id) => ({ id, name: id, efforts: ['low'], defaultEffort: 'low', tiers: [], listed: true })) });
const seed = (...ids) => mergeCatalog(null, { codex: listing(...ids) }, '2026-01-01').catalog;
process.env.GIT_AUTHOR_NAME = process.env.GIT_COMMITTER_NAME = 'fleet test';
process.env.GIT_AUTHOR_EMAIL = process.env.GIT_COMMITTER_EMAIL = 'fleet-test@example.invalid';

test('both nightly refresh entry points use Fleet diagnostics and preserve the exit status', () => {
  const dir = tempDir('mr');
  try {
    mkdirSync(join(dir, 'bin'));
    mkdirSync(join(dir, 'src'));
    writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
    writeFileSync(join(dir, 'src', 'models-refresh.mjs'), 'export const refresh = async () => ({ outcome: "failed", error: "fixture failure" });');
    for (const name of ['fleet-models-refresh', 'swarm-models-refresh']) {
      copyFileSync(join(dirname(FLEET), name), join(dir, 'bin', name));
    }
    for (const name of ['fleet-models-refresh', 'swarm-models-refresh']) {
      const result = spawnSync(process.execPath, [join(dir, 'bin', name)], { encoding: 'utf8' });
      assert.equal(result.status, 1, name);
      assert.equal(result.stderr, 'fleet-models-refresh: fixture failure\n', name);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('nightly refresh uses the Fleet worktree on a fresh install and can reuse a legacy checkout of its branch', () => {
  for (const namespace of ['fleet', 'swarm']) {
    const { root, repo, git, options } = repoWith(seed('gpt-1'));
    try {
      const worktree = join(root, '.herdr', 'worktrees', namespace, 'models-nightly');
      if (namespace === 'swarm') {
        mkdirSync(dirname(worktree), { recursive: true });
        git(repo, 'worktree', 'add', '-b', 'models-nightly', worktree, 'main');
      }
      const result = spawnSync(process.execPath, ['--input-type=module', '--eval', [
        "import { refresh } from './src/models-refresh.mjs';",
        'const { repo, logFile, found } = JSON.parse(process.argv[1]);',
        "console.log(JSON.stringify(await refresh({ repo, logFile, push: false, ntfy: () => null, test: () => ({ status: 0 }), discover: () => found })));",
      ].join('\n'), JSON.stringify({ repo, logFile: options.logFile, found: { codex: listing('gpt-1', 'gpt-2') } })], {
        cwd: join(here, '..'),
        env: { ...process.env, HOME: root },
        encoding: 'utf8',
      });
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(JSON.parse(result.stdout), { outcome: 'applied' }, readFileSync(options.logFile, 'utf8'));
      assert.ok(existsSync(join(worktree, 'models', 'catalog.json')));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test('refresh: nothing changed means no worktree, no commit and no write', async () => {
  const { root, repo, git, options } = repoWith(seed('gpt-1'));
  try {
    const head = git(repo, 'rev-parse', 'HEAD');
    assert.deepEqual(await refresh({ ...options, discover: () => ({ codex: listing('gpt-1') }) }), { outcome: 'unchanged' });
    assert.equal(git(repo, 'rev-parse', 'HEAD'), head);
    assert.equal(existsSync(options.worktree), false);
    assert.match(readFileSync(options.logFile, 'utf8'), /no model changed; nothing written/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('refresh: a new model is committed alone from its own worktree and main fast-forwards to it', async () => {
  const { root, repo, git, options } = repoWith(seed('gpt-1'));
  try {
    const ran = [];
    const result = await refresh({ ...options, test: (cwd) => (ran.push(cwd), { status: 0, stdout: '', stderr: '' }), discover: async () => ({ codex: listing('gpt-1', 'gpt-2') }) });
    assert.deepEqual(result, { outcome: 'applied' });
    assert.deepEqual(ran, [options.worktree]);
    assert.equal(git(repo, 'show', '--name-only', '--format=', 'HEAD').trim(), 'models/catalog.json');
    assert.ok(JSON.parse(readFileSync(join(repo, 'models', 'catalog.json'), 'utf8')).runners.codex.models['gpt-2']);
    assert.match(git(repo, 'log', '-1', '--format=%s%n%b'), /models: refresh the catalog \(codex: new gpt-2\)/);
    const log = readFileSync(options.logFile, 'utf8');
    assert.match(log, /committed [0-9a-f]+: codex: new gpt-2/);
    assert.match(log, /main fast-forwarded/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('refresh: failing tests commit nothing; a main checkout with edits, or on another branch, is not moved', async () => {
  const { root, repo, git, options } = repoWith(seed('gpt-1'));
  try {
    writeFileSync(join(repo, 'package.json'), JSON.stringify({ scripts: {
      test: 'node -e "process.exit(0)"',
      verify: 'node -e "console.error(\'verification fixture failed\'); process.exit(1)"',
    } }));
    git(repo, 'add', 'package.json');
    git(repo, 'commit', '-qm', 'verification fixture');
    const head = git(repo, 'rev-parse', 'HEAD');
    const discover = () => ({ codex: listing('gpt-1', 'gpt-2') });
    let notices = 0;
    const { worktree, logFile } = options;
    const result = await refresh({ repo, worktree, logFile, push: false, discover, ntfy: () => 'https://ntfy.invalid/t', notify: async () => (++notices, null) });
    assert.equal(result.outcome, 'tests-failed');
    assert.match(result.error, /npm run verify failed/);
    assert.equal(git(repo, 'rev-parse', 'HEAD'), head);
    assert.equal(git(options.worktree, 'rev-parse', 'HEAD'), head);
    assert.match(readFileSync(options.logFile, 'utf8'), /verification fixture failed/);
    assert.equal(notices, 0);

    writeFileSync(join(repo, 'other.txt'), 'an edit in progress\n');
    assert.equal((await refresh({ ...options, discover })).outcome, 'committed');
    assert.equal(git(repo, 'rev-parse', 'HEAD'), head);
    assert.equal(readFileSync(join(repo, 'other.txt'), 'utf8'), 'an edit in progress\n');
    assert.match(readFileSync(options.logFile, 'utf8'), /uncommitted edits; main was not moved/);

    git(repo, 'checkout', '-q', '.');
    git(repo, 'checkout', '-q', '-b', 'side');
    assert.equal((await refresh({ ...options, discover })).outcome, 'committed');
    assert.equal(git(repo, 'rev-parse', 'main'), head);
    assert.match(readFileSync(options.logFile, 'utf8'), /on side, not main/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// A stand-in for ntfy on this machine; nothing here reaches ntfy.sh.
async function ntfyStand() {
  const posts = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => { posts.push({ title: req.headers.title, tags: req.headers.tags, body }); res.end('ok'); });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return { url: `http://127.0.0.1:${server.address().port}/t`, posts, close: () => server.close() };
}

test('the news names each new and removed model per runner, says nothing is measured for them, and how to gather it for new ones', () => {
  assert.equal(newsMessage({}, {}), null);
  const news = newsMessage({ codex: ['gpt-9'], muse: ['muse-a', 'muse-b'] }, { agy: ['gemini-1'] });
  assert.equal(news.title, 'fleet: 3 new, 1 removed models');
  assert.equal(news.body, 'codex: new gpt-9\nagy: no longer listed gemini-1\nmuse: new muse-a, muse-b\nNo performance data exists for the new ones yet. To gather it: /fleet-model-research in a fleet lead; nothing starts by itself.');
  assert.equal(newsMessage({}, { agy: ['gemini-1'] }).body, 'agy: no longer listed gemini-1\nNo performance data exists for them yet.');
  assert.equal(mergeCatalog(null, { codex: listing('gpt-1') }, '2026-01-01').added.codex, undefined);
});

test('refresh: one ntfy push when models were added or removed, none when nothing changed, and the failure of a push is only logged', async () => {
  const stand = await ntfyStand();
  const { root, repo, options } = repoWith(seed('gpt-1', 'gpt-2'));
  try {
    const config = { ...options, ntfy: () => stand.url };
    await refresh({ ...config, discover: () => ({ codex: listing('gpt-1', 'gpt-2') }) });
    assert.equal(stand.posts.length, 0);
    assert.equal((await refresh({ ...config, discover: () => ({ codex: listing('gpt-1', 'gpt-3') }) })).outcome, 'applied');
    assert.equal(stand.posts.length, 1);
    assert.equal(stand.posts[0].title, 'fleet: 1 new, 1 removed models');
    assert.equal(stand.posts[0].body, 'codex: new gpt-3\ncodex: no longer listed gpt-2\nNo performance data exists for the new ones yet. To gather it: /fleet-model-research in a fleet lead; nothing starts by itself.');
    assert.match(readFileSync(options.logFile, 'utf8'), /ntfy push sent: fleet: 1 new, 1 removed models: codex: new gpt-3 \| codex: no longer listed gpt-2/);
    // Only effort changes: a change, but no model came or went, so no push.
    const changed = listing('gpt-1', 'gpt-3');
    changed.models[0].efforts = ['low', 'high'];
    await refresh({ ...config, discover: () => ({ codex: changed }) });
    assert.equal(stand.posts.length, 1);
    // No url, then an unreachable one: logged, and the catalog is applied all the same.
    assert.equal((await refresh({ ...config, ntfy: () => null, discover: () => ({ codex: listing('gpt-1', 'gpt-3', 'gpt-4') }) })).outcome, 'applied');
    assert.match(readFileSync(options.logFile, 'utf8'), /ntfy push not sent: no ntfy url/);
    stand.close();
    assert.equal((await refresh({ ...config, discover: () => ({ codex: listing('gpt-1', 'gpt-3', 'gpt-4', 'gpt-5') }) })).outcome, 'applied');
    assert.match(readFileSync(options.logFile, 'utf8'), /ntfy push not sent: .*: fleet: 1 new model\b/);
    assert.ok(JSON.parse(readFileSync(join(repo, 'models', 'catalog.json'), 'utf8')).runners.codex.models['gpt-5']);
  } finally {
    stand.close();
    rmSync(root, { recursive: true, force: true });
  }
});

// --- fleet models --kind and fleet models <id> (model guide version 2, PLAN section 7). The fixture folder holds the
// seed's boards.json and picks.json as they are, and its measures with four boards kept whole (aa-index, bughunt,
// theo-8pr, livebench-design). models-kind-*.txt are the plan's examples (made by its kindview.py from the seed).
const GUIDE_DIR = join(here, 'fixtures', 'models-v2');
// The catalog as the seed knew it: a model first seen after its data would move its picks to a newer model of the line
// (D132), which the plan's examples predate.
const SEED_CATALOG = join(tempDir('mk'), 'catalog.json');
writeFileSync(SEED_CATALOG, JSON.stringify({ ...catalog, runners: Object.fromEntries(Object.entries(catalog.runners).map(([r, v]) => [r, { ...v, models: Object.fromEntries(Object.entries(v.models).filter(([, m]) => m.firstSeen <= '2026-11-12')) }])) }));
const models = (...argv) => {
  const env = { ...process.env, FLEET_MODELS_DIR: GUIDE_DIR, FLEET_MODEL_CATALOG: SEED_CATALOG };
  delete env.MUSE_SESSION_ID;
  return spawnSync(FLEET, ['models', ...argv], { env, encoding: 'utf8' });
};
const ok = (got) => {
  assert.equal(got.status, 0, got.stderr);
  return got.stdout;
};
const byKind = (kind, ...more) => ok(models('--kind', kind, ...more)).replaceAll(join(GUIDE_DIR, 'picks.json'), 'models/picks.json');

test('fleet models --kind prints the plan\'s three examples: picks with their deltas and reasons, then ladder, near and spot boards', () => {
  for (const kind of ['general', 'review', 'verify']) assert.equal(byKind(kind), read(join('..', 'models-v2', `models-kind-${kind}.txt`)), kind);
  const review = byKind('review');
  // A ladder board sets each effort against the same model's medium; a spot board has no such column.
  assert.match(review, /\n {2}claude-opus-5-5 +high +31\.7 +\$22\.25 +24m +\+1\.4 for 1\.4x \$, 1\.4x min +bm-1338 bm-1340 bm-1339\n/);
  assert.match(review, /Theo: 8-PR code review \(theo-8pr\): .* Top efforts only: cross-checks the model, says nothing about effort\./);
  const spot = review.slice(review.indexOf('Theo: 8-PR'));
  assert.match(spot, /\n {2}model +effort +score +dollars +minutes +rows \(score cost time\)\n/);
  assert.match(review, /^ {13}because: Terra 6\.1 fixes 7\.3 bugs/m);
  const verify = byKind('verify');
  assert.match(verify, /\n\nNo board measures verify at every effort\. Effort is decided on the composite index: fleet models --kind general\.\n/);
  assert.match(verify, /Not this kind of work: shown for reference, decides nothing\./);
  // A kind with no board at all: its picks, the fallback line and the closing note.
  const judge = byKind('judge');
  // The row in the guide's words (the renderer `fleet --skill models <kind>` uses, D118), then each pick's cell.
  assert.match(judge, /^Picks for judge \(models\/picks\.json, data of 2026-11-12\):\n {2}Start here: Two judges of different vendors, .*\n {2}Step up when a miss is costly: .*\n {2}Cheaper, for routine or bulk: .*\n {2}Does not pay: .*\n {2}Evidence, weak: .*\nEach pick's cell:\n {2}Start here: gpt-6\.1-sol medium \(no board: not measured on this kind\)\n/);
  assert.match(judge, /\n {2}Step up: none\n {2}Cheaper: gpt-6\.1-terra low \(no board: not measured on this kind\)\n {2}Does not pay: none listed\n\n/);
  assert.match(judge, /\n\nNo board measures judge at every effort\. .*\n\nscore · dollars · minutes are for one benchmark task/);
  // A board whose cells have no effort: '-' for it, and no "null" in a beaten-by mark.
  const plan = byKind('plan');
  assert.match(plan, /\n {2}claude-haiku-5-5 +- +79\.3 +- +- +bm-1591 - - +beaten by claude-opus-5-5\n/);
  assert.doesNotMatch(plan, /null/);
  const bad = models('--kind', 'coding');
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /unknown kind "coding"\. Known: plan, implement, large-repo/);
});

test('fleet models --kind shows only the families the guide names that fleet offers; --all shows every cell', () => {
  const review = byKind('review');
  assert.match(review, /\n {2}51 more cell\(s\), of models the guide does not name or fleet does not offer: --all shows them\.\n/);
  assert.doesNotMatch(review, /\n {2}claude-fable-5 /, 'an older Fable the guide does not name');
  assert.doesNotMatch(review, /\n {2}gemini-4-argon-high /, 'a model fleet does not list');
  const all = byKind('review', '--all');
  assert.doesNotMatch(all, /more cell\(s\)/);
  assert.match(all, /\n {2}claude-fable-5 +high +24\.0 +\$74\.52 +31m .* +beaten by claude-fable-5-2 medium\n/);
  assert.match(all, /\n {2}gemini-4-argon-high +high /);
  const bughunt = JSON.parse(ok(models('--kind', 'review', '--json'))).boards[0];
  assert.deepEqual([bughunt.cellCount, bughunt.hidden, bughunt.cells.length], [88, 51, 37]);
  const named = new Set(bughunt.cells.map((c) => c.family));
  assert.deepEqual([...named], ['claude-fable-5-2', 'claude-haiku-5-5', 'claude-opus-5-5', 'claude-sonnet-5-5', 'gemini-4-carbon', 'gpt-6-astra', 'gpt-6.1-sol', 'gpt-6.1-terra']);
  const every = JSON.parse(ok(models('--kind', 'review', '--json', '--all'))).boards[0];
  assert.deepEqual([every.hidden, every.cells.length], [0, 88]);
});

test('fleet models --kind --json carries each board with its role, each cell with step, dominatedBy and Q E S, and the picks filled', () => {
  const review = JSON.parse(ok(models('--kind', 'review', '--json')));
  assert.equal(review.kind, 'review');
  assert.equal(review.asOf, '2026-11-12');
  assert.equal(review.picksAsOf, '2026-11-12');
  assert.equal(review.fallback, null);
  assert.deepEqual(review.boards.map((b) => [b.id, b.role]), [['bughunt', 'ladder'], ['theo-8pr', 'spot']]);
  const bughunt = review.boards[0];
  assert.equal(bughunt.name, 'Bug Hunt');
  assert.deepEqual(bughunt.axes, ['quality', 'cost', 'minutes']);
  assert.equal(bughunt.conflicts.length, 3);
  const cell = (model, effort) => bughunt.cells.find((c) => c.model === model && c.effort === effort);
  const opusHigh = cell('claude-opus-5-5', 'high');
  assert.deepEqual(Object.keys(opusHigh).filter((k) => ['step', 'dominatedBy', 'q', 'e', 's', 'sum', 'pick'].includes(k)).sort(), ['dominatedBy', 'e', 'pick', 'q', 's', 'step', 'sum']);
  assert.equal(opusHigh.step.points.toFixed(1), '1.4');
  assert.equal(opusHigh.pick, false);
  assert.equal(cell('claude-opus-5-5', 'medium').step, null);
  assert.equal(cell('claude-opus-5-5', 'medium').pick, true);
  assert.deepEqual(cell('claude-opus-5-5', 'xhigh').dominatedBy, { model: 'claude-fable-5-2', effort: 'medium' });
  assert.equal(cell('gpt-6.1-terra', 'max').pick, true);
  // The picks as picks.json has them, every filled field included.
  assert.deepEqual(review.picks.stepUp.cells.map((c) => `${c.model} ${c.effort}`), ['claude-fable-5-2 medium', 'gpt-6.1-terra max', 'gemini-4-carbon-medium medium']);
  assert.deepEqual(review.picks.stepUp.cells[1].delta, { points: 11.7, cost: 2.20455, time: 1.25168 });
  assert.match(review.picks.stepUp.cells[1].because, /^Terra 6\.1 fixes/);
  assert.equal(JSON.parse(ok(models('--kind', 'verify', '--json'))).fallback, 'aa-index');
  assert.deepEqual(JSON.parse(ok(models('--kind', 'judge', '--json'))).boards, []);
});

test('fleet models --kind --scores adds the Q E S column and each board\'s anchors, and says they choose nothing', () => {
  const plain = byKind('review');
  assert.doesNotMatch(plain, /Q E S {2}/);
  assert.match(plain, /--scores adds the 1 to 10 Q E S columns\.\n$/);
  const scored = byKind('review', '--scores');
  assert.match(scored, /\n {2}Q is tenths of the best planted bugs fixed \(58\.0\); E is 5 at the median estimated or billed cost per run \(\$11\.25\); S is 5 at the median wall time per run \(39\.1 min\)\. One point per doubling\.\n/);
  assert.match(scored, /\n {2}model +effort +score +dollars +minutes +Q E S +against its medium +rows \(score cost time\)\n/);
  assert.match(scored, /\n {2}claude-fable-5-2 +max +58\.0 +\$140 +143m +10 1 3 +\+16\.5 for 5\.3x \$, 7\.2x min +bm-1177/);
  assert.match(scored, /Q, E and S are 1 to 10 on that board only and choose nothing: compare them within a board, never across boards\.\n$/);
  // The picks are as without --scores, and each board gains one line, its anchors.
  const picks = (text) => text.slice(0, text.indexOf('\n\n'));
  assert.equal(picks(scored), picks(plain));
  assert.equal(scored.split('\n').length, plain.split('\n').length + 2);
});

test('fleet models <id> shows score · $ · min per board and effort with each board\'s roles, and the kinds whose picks name it', () => {
  const terra = ok(models('gpt-6.1-terra'));
  assert.match(terra, /^gpt-6\.1-terra {2}\(codex\)\n/);
  assert.match(terra, /\n {2}board +kinds +low +medium +high +xhigh +max +no effort\n/);
  assert.match(terra, /\n {2}Bug Hunt \(bughunt\) +review ladder, verify near +6\.0 · \$0\.30 · 10m +7\.3 · \$0\.31 · 9\.6m +9\.7 · \$0\.56 · 13m +11\.3 · \$0\.75 · 16m +40\.7 · \$3\.88 · 37m\n/);
  assert.match(terra, /\n {2}LiveBench design \(livebench-design\) +plan spot +79\.7\n/);
  assert.doesNotMatch(terra, /Q\d+ E\d+ S\d+/);
  assert.match(terra, /\nStep up for:\n {2}review: gpt-6\.1-terra max 40\.7 · \$3\.88 · 37m, \+11\.7 for 2\.2x \$, 1\.3x min over gpt-6\.1-sol medium \(bughunt\)\n {7}because: Terra 6\.1 fixes/);
  assert.match(terra, /\nCheaper for:\n {2}general: gpt-6\.1-terra medium 38\.2 · \$0\.17 · 2\.7m, -8\.2 for 0\.5x \$, 0\.6x min over gpt-6\.1-sol medium \(aa-index\)\n/);
  assert.match(terra, /\nStart pick for: no kind\n/);
  assert.match(terra, /\nDoes not pay for: no kind\n$/);
  const scored = ok(models('gpt-6.1-terra', '--scores'));
  assert.match(scored, / 11\.3 · \$0\.75 · 16m {2}Q2 E9 S6 +40\.7 · \$3\.88 · 37m {2}Q7 E7 S5\n/);
  assert.match(scored, / Q E S are 1 to 10 on that board only\./);
  assert.match(ok(models('opus')), /\nDoes not pay for:\n {2}general: claude-opus-5-5 max 59\.1 · \$10\.04 · 25m, \+1\.7 for 1\.7x \$, 1\.6x min over claude-opus-5-5 xhigh \(aa-index\)\n/);
  const opus = ok(models('opus'));
  assert.match(opus, /^claude-opus-5-5 {2}\(claude\), asked as opus\n/);
  assert.match(opus, /\nStart pick for:\n {2}general: claude-opus-5-5 medium 48\.2 · \$2\.45 · 7\.1m \(aa-index\)\n/);
  assert.match(opus, /\n {2}verify: claude-opus-5-5 medium \(no board: not measured on this kind\)\n/);
  const json = JSON.parse(ok(models('gemini-4-carbon-medium', '--json')));
  assert.equal(json.runner, 'agy');
  const index = json.boards.find((b) => b.id === 'aa-index');
  assert.deepEqual(index.roles, [{ kind: 'general', role: 'ladder' }]);
  assert.equal(index.efforts.medium.q, 9);
  assert.equal(index.efforts.low, null);
  assert.deepEqual(Object.keys(json.picks), ['start', 'stepUp', 'cheaper', 'avoid']);
  assert.deepEqual(json.picks.stepUp.map((c) => [c.kind, c.board, c.effort]), [['review', 'bughunt', 'medium']]);
  const unknown = models('gpt-99');
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /unknown model "gpt-99"/);
  const two = models('opus', '--gaps');
  assert.equal(two.status, 1);
  assert.match(two.stderr, /give one of --summary, --kind, --row, --gaps or a model id/);
});
