// The model catalog (D89): what it holds, each CLI's listing parsed from saved real output, the flag on an unknown
// model, and the nightly refresh writing only when something changed.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadConfig } from '../src/agents.mjs';
import { BUILTIN_STEP_DOWN, FALLBACK_MODELS } from '../src/lead.mjs';
import { scanAgentModels } from '../src/meta.mjs';
import { RUNNERS, closestModels, knownModel, mergeCatalog, modelFlag, newsMessage, parseAgyModels, parseClaudeBinary, parseCodexModels, parseMuseCatalog, readCatalog, spokenNames } from '../src/models.mjs';
import { refresh } from '../src/models-refresh.mjs';

const here = import.meta.dirname;
const fixture = (name) => join(here, 'fixtures', 'models', name);
const read = (name) => readFileSync(fixture(name), 'utf8');
const catalog = readCatalog(join(here, '..', 'models', 'catalog.json'));
const byId = (list) => Object.fromEntries(list.map((m) => [m.id, m]));
const SWARM = join(here, '..', 'bin', 'swarm');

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

test('the catalog holds every model swarm names by default, live and listed', () => {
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
  const dir = mkdtempSync(join(tmpdir(), 'mc'));
  try {
    const path = join(dir, 's.js');
    writeFileSync(path, script);
    const out = execFileSync(SWARM, ['check', path], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const result = JSON.parse(out);
    assert.equal(result.ok, true);
    assert.equal(result.flagged.length, 2);
    assert.match(result.flagged[0], /^line 2: flagged: model "gpt-6\.1-teraa"/);
    assert.match(result.flagged[1], /^line 4: flagged: model "muse-wonder-2\.0"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('swarm models prints the catalog and --json; unlisted ones and agy\'s Claude and GPT models only with --all', () => {
  const text = execFileSync(SWARM, ['models'], { encoding: 'utf8' });
  assert.match(text, /gpt-6\.1-terra .*say: .*terra 6\.1/);
  assert.doesNotMatch(text, /claude-opus-5-5-low/);
  assert.doesNotMatch(text, /muse-image-1\.0/);
  assert.doesNotMatch(text, /\bultra\b/);
  const all = execFileSync(SWARM, ['models', '--all', '--runner', 'agy'], { encoding: 'utf8' });
  assert.match(all, /claude-opus-5-5-low/);
  const json = JSON.parse(execFileSync(SWARM, ['models', '--json', '--runner', 'codex'], { encoding: 'utf8' }));
  assert.deepEqual(Object.keys(json.runners), ['codex']);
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
  const root = mkdtempSync(join(tmpdir(), 'mr'));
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
process.env.GIT_AUTHOR_NAME = process.env.GIT_COMMITTER_NAME = 'swarm test';
process.env.GIT_AUTHOR_EMAIL = process.env.GIT_COMMITTER_EMAIL = 'swarm-test@example.invalid';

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
    const result = await refresh({ ...options, test: (cwd) => (ran.push(cwd), { status: 0, stdout: '', stderr: '' }), discover: () => ({ codex: listing('gpt-1', 'gpt-2') }) });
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
    const head = git(repo, 'rev-parse', 'HEAD');
    const discover = () => ({ codex: listing('gpt-1', 'gpt-2') });
    assert.equal((await refresh({ ...options, discover, test: () => ({ status: 1, stdout: 'not ok', stderr: '' }) })).outcome, 'tests-failed');
    assert.equal(git(repo, 'rev-parse', 'HEAD'), head);
    assert.match(readFileSync(options.logFile, 'utf8'), /catalog tests failed, so nothing was committed/);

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
  assert.equal(news.title, 'swarm: 3 new, 1 removed models');
  assert.equal(news.body, 'codex: new gpt-9\nagy: no longer listed gemini-1\nmuse: new muse-a, muse-b\nNo performance data exists for the new ones yet. To gather it: /swarm-model-research in a swarm lead; nothing starts by itself.');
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
    assert.equal(stand.posts[0].title, 'swarm: 1 new, 1 removed models');
    assert.equal(stand.posts[0].body, 'codex: new gpt-3\ncodex: no longer listed gpt-2\nNo performance data exists for the new ones yet. To gather it: /swarm-model-research in a swarm lead; nothing starts by itself.');
    assert.match(readFileSync(options.logFile, 'utf8'), /ntfy push sent: swarm: 1 new, 1 removed models: codex: new gpt-3 \| codex: no longer listed gpt-2/);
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
    assert.match(readFileSync(options.logFile, 'utf8'), /ntfy push not sent: .*: swarm: 1 new model\b/);
    assert.ok(JSON.parse(readFileSync(join(repo, 'models', 'catalog.json'), 'utf8')).runners.codex.models['gpt-5']);
  } finally {
    stand.close();
    rmSync(root, { recursive: true, force: true });
  }
});
