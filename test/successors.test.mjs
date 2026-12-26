// D132: a newer model of the same line replaces the old one wherever fleet chooses a model. The line and version read
// over every id of the real catalog; the defaults, the step-down and profiles with and without a successor; a model a
// call names kept; the effort and tier fit on a fake catalog; the picks as the guide prints them; the nightly message.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadConfig, resolveProfile } from '../src/config.mjs';
import { BUILTIN_STEP_DOWN, FALLBACK_MODELS, leadDefault } from '../src/lead.mjs';
import { column, currentPicks, kindRow } from '../src/model-guide.mjs';
import { kindFlag } from '../src/kinds.mjs';
import { mergeCatalog, newsMessage, readCatalog } from '../src/models.mjs';
import { refresh } from '../src/models-refresh.mjs';
import { compareVersions, fitToSuccessor, lineOf, newest, successorMap, successorOf } from '../src/successors.mjs';
import { tempDir } from './tmp.mjs';

const ROOT = join(import.meta.dirname, '..');
const FLEET = join(ROOT, 'bin', 'fleet');
const REAL = readCatalog(join(ROOT, 'models', 'catalog.json'));
const PICKS = JSON.parse(readFileSync(join(ROOT, 'models', 'picks.json'), 'utf8'));
process.env.GIT_AUTHOR_NAME = process.env.GIT_COMMITTER_NAME = 'fleet test';
process.env.GIT_AUTHOR_EMAIL = process.env.GIT_COMMITTER_EMAIL = 'fleet-test@example.invalid';

// A catalog of the given ids per runner; an id ending in "!" is hidden.
const entry = (over = {}) => ({ name: 'x', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: null, tiers: [], listed: true, spoken: [], firstSeen: '2026-01-01', ...over });
function fake(spec) {
  const runners = {};
  for (const [runner, ids] of Object.entries(spec)) {
    runners[runner] = { command: 'c', version: 'v', models: {} };
    for (const item of ids) {
      const [id, over] = Array.isArray(item) ? item : [item, {}];
      runners[runner].models[id.replace(/!$/, '')] = entry({ ...over, ...(id.endsWith('!') ? { listed: false } : {}) });
    }
  }
  return { schema: 1, runners };
}

// An id with no number in it has no version, so no line: nothing newer can be told from it (codex-auto-review,
// gemini-pro-orchestrator, agy's gemini-helium-high of 2026-12-24). The nightly refresh adds whatever the vendors list,
// so such ids come and go without a change here. Ids of the real catalog that have a number and still no line, by
// design: no family after the version, or an effort or size where the line would be.
const unversioned = (id) => !/\d/.test(id);
const NO_LINE = new Set(['gpt-5.5', 'claude-opus-5-5-low', 'claude-opus-5-5-medium', 'claude-opus-5-5-high', 'claude-sonnet-5-5-low',
  'claude-sonnet-5-5-medium', 'claude-sonnet-5-5-high', 'gpt-oss-120b-medium', 'assetgen-nano-1.0', 'assetgen-pro-1.0']);

test('every id of the real catalog has a line and version, or is one of the known ids without one', () => {
  for (const [runner, r] of Object.entries(REAL.runners)) {
    for (const id of Object.keys(r.models)) {
      const line = lineOf(runner, id);
      if (unversioned(id)) assert.equal(line, null, `${runner} ${id} has no version, so no line`);
      else if (NO_LINE.has(id)) assert.equal(line, null, `${runner} ${id} should have no line`);
      else assert.ok(line && line.version.every(Number.isFinite), `${runner} ${id} has no line`);
    }
  }
  assert.deepEqual(lineOf('codex', 'gpt-6.1-sol'), { line: 'gpt-sol', version: [6, 1] });
  assert.deepEqual(lineOf('codex', 'gpt-6-astra'), { line: 'gpt-astra', version: [6, 0] });
  assert.deepEqual(lineOf('claude', 'claude-opus-5-5'), { line: 'claude-opus', version: [5, 5] });
  assert.deepEqual(lineOf('claude', 'claude-3-5-sonnet'), { line: 'claude-sonnet', version: [3, 5] });
  assert.deepEqual(lineOf('agy', 'gemini-4-carbon-medium'), { line: 'gemini-carbon', version: [4, 0], effort: 'medium' });
  assert.deepEqual(lineOf('muse', 'muse-wonder-full-1.0'), { line: 'muse-wonder-full', version: [1, 0] });
  assert.equal(lineOf('muse', 'muse-spark-1.3-contributor').line, 'muse-spark-contributor');
  assert.equal(lineOf('agy', 'gemini-helium-high'), null);
  assert.equal(successorOf(fake({ agy: ['gemini-helium-high', 'gemini-helium-xhigh', 'gemini-4-carbon-medium'] }), 'agy', 'gemini-helium-high'), null);
  assert.ok(compareVersions([6, 2], [6, 1]) > 0 && compareVersions([6, 0], [5, 6]) > 0 && compareVersions([5], [5, 0]) === 0);
});

test('on the real catalog a successor is listed, of the same line, newer, and the newest', () => {
  for (const [runner, r] of Object.entries(REAL.runners)) {
    const listed = Object.entries(r.models)
      .filter(([, m]) => m.listed !== false && !m.removed)
      .map(([id]) => lineOf(runner, id))
      .filter(Boolean);
    for (const id of Object.keys(r.models)) {
      const own = lineOf(runner, id);
      const newestVersion = listed.filter((line) => line.line === own?.line)
        .reduce((top, line) => compareVersions(line.version, top) > 0 ? line.version : top, own?.version);
      const s = successorOf(REAL, runner, id);
      assert.equal(Boolean(s), Boolean(own && compareVersions(newestVersion, own.version) > 0), id);
      if (!s) continue;
      const next = lineOf(runner, s.model);
      assert.equal(next.line, own.line, id);
      assert.equal(compareVersions(next.version, newestVersion), 0, id);
      const candidates = Object.entries(r.models).filter(([key]) => key === s.model || (runner === 'agy' && !next.effort && key.startsWith(`${s.model}-`)));
      assert.ok(candidates.some(([, m]) => m.listed !== false && !m.removed), `${id} -> ${s.model} is not listed`);
      assert.equal(successorOf(REAL, runner, s.model), null, `${s.model} is not its line's newest`);
    }
  }
});

test('Codex retains the stated 6.2 tiers and gives the bare Sol name to the newest Sol', () => {
  // Both 6.2 models offer ultrafast (Fitz, 2026-11-18), as 6.1 does.
  const codex = REAL.runners.codex.models;
  for (const id of ['gpt-6.2-sol', 'gpt-6.2-astra']) {
    for (const tier of ['fast', 'ultrafast']) assert.ok(codex[id].tiers.includes(tier), `${id}: ${tier}`);
  }
  assert.deepEqual(Object.keys(codex).filter((id) => codex[id].spoken.includes('sol')), [newest(REAL, 'codex', 'gpt-6.1-sol')]);
});

test("Codex's own upgrade field agrees within a line, and its moves across lines are not this rule's", () => {
  const codex = REAL.runners.codex.models;
  const upgrades = Object.entries(codex).filter(([, m]) => m.upgrade);
  assert.ok(upgrades.length, 'the catalog keeps Codex\'s upgrade field');
  const across = [];
  for (const [id, m] of upgrades) {
    const own = lineOf('codex', id);
    if (own?.line === lineOf('codex', m.upgrade)?.line) {
      const s = successorOf(REAL, 'codex', id);
      assert.ok(s && compareVersions(lineOf('codex', s.model).version, lineOf('codex', m.upgrade).version) >= 0, `${id}: Codex says ${m.upgrade}, the rule ${s?.model}`);
    } else across.push(id);
  }
  assert.deepEqual(across.sort(), ['gpt-5.5', 'gpt-5.6-terra']);
});

test('only listed models count: a hidden or removed newer model is no successor', () => {
  const cat = fake({ codex: ['gpt-6-sol', 'gpt-7-sol!', ['gpt-8-sol', { removed: '2026-02-02' }]] });
  assert.equal(successorOf(cat, 'codex', 'gpt-6-sol'), null);
  assert.equal(successorOf(fake({ codex: ['gpt-6-sol', 'gpt-7-sol'] }), 'codex', 'gpt-6-sol').model, 'gpt-7-sol');
});

test('agy keeps the effort in the id, or takes the closest the newer version has', () => {
  const cat = fake({ agy: [['gemini-4-carbon-medium', { efforts: ['medium'] }], ['gemini-5-carbon-low', { efforts: ['low'] }], ['gemini-5-carbon-high', { efforts: ['high'] }], ['gemini-5-carbon-medium', { efforts: ['medium'] }]] });
  assert.deepEqual(successorOf(cat, 'agy', 'gemini-4-carbon-medium'), { model: 'gemini-5-carbon-medium', of: 'gemini-4-carbon-medium' });
  const noMedium = fake({ agy: [['gemini-4-carbon-medium', { efforts: ['medium'] }], ['gemini-5-carbon-high', { efforts: ['high'] }], ['gemini-5-carbon-low', { efforts: ['low'] }]] });
  assert.deepEqual(successorOf(noMedium, 'agy', 'gemini-4-carbon-medium'), { model: 'gemini-5-carbon-low', of: 'gemini-4-carbon-medium', effort: 'medium' });
  assert.equal(successorOf(cat, 'agy', 'gemini-4-carbon').model, 'gemini-5-carbon');
});

const OLD = fake({ claude: ['claude-opus-5-5', 'claude-fable-5-1', 'claude-fable-5-2'], codex: [['gpt-6.1-sol', { tiers: ['fast', 'ultrafast'] }], ['gpt-6-astra', { tiers: ['fast', 'ultrafast'] }]], agy: [['gemini-4-carbon-medium', { efforts: ['medium'] }]], muse: ['muse-wonder-1.0'] });
const NEW = fake({ ...Object.fromEntries(Object.entries(OLD.runners).map(([r, v]) => [r, Object.keys(v.models).map((id) => [id, v.models[id]])])),
  codex: [['gpt-6.1-sol', { tiers: ['fast', 'ultrafast'] }], ['gpt-6-astra', { tiers: ['fast', 'ultrafast'] }], ['gpt-6.2-sol', { tiers: ['fast', 'ultrafast'] }], ['gpt-6.2-astra', { tiers: ['fast', 'ultrafast'] }]] });

test('the step-down and the lead default, with and without a successor in the catalog', () => {
  const config = { stepDown: {} };
  const lead = (vendor, model, cat) => leadDefault({ vendor, model }, config, cat);
  assert.deepEqual(lead('codex', 'gpt-6.2-astra', NEW), { runner: 'codex', model: 'gpt-6.2-sol' });
  assert.deepEqual(lead('codex', 'gpt-6-astra', NEW), { runner: 'codex', model: 'gpt-6.2-sol' });
  assert.deepEqual(lead('codex', 'gpt-6.1-sol', NEW), { runner: 'codex', model: 'gpt-6.2-sol', successorOf: 'gpt-6.1-sol' });
  assert.deepEqual(lead('codex', 'gpt-6.1-sol', OLD), { runner: 'codex', model: 'gpt-6.1-sol' });
  assert.deepEqual(lead('claude', 'claude-fable-5-1', NEW), { runner: 'claude', model: 'claude-opus-5-5' });
  assert.deepEqual(lead('agy', 'gemini-4-carbon-high', NEW), { runner: 'agy', model: 'gemini-4-carbon-medium' });
  // A Sol 7 in the catalog: the step-down's target moves with it, and an Astra 7 lead steps down too.
  const seven = fake({ codex: ['gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-7-sol', 'gpt-7-astra'] });
  assert.deepEqual(lead('codex', 'gpt-7-astra', seven), { runner: 'codex', model: 'gpt-7-sol', successorOf: 'gpt-6.2-sol' });
  // A person's own step-down entry for a line wins over the built-in one.
  assert.deepEqual(leadDefault({ vendor: 'codex', model: 'gpt-6-astra' }, { stepDown: { 'gpt-6-astra': 'gpt-6.1-terra' } }, NEW), { runner: 'codex', model: 'gpt-6.1-terra' });
  assert.equal(BUILTIN_STEP_DOWN['gpt-6.2-astra'], 'gpt-6.2-sol');
  assert.equal(FALLBACK_MODELS.codex, 'gpt-6.2-sol');
});

test('profiles and the fallback run the successor; a model the call names is kept; no map, no change', () => {
  const base = loadConfig(join(tempDir('succ'), 'none.json'));
  const config = { ...base, profiles: { ...base.profiles, old: { runner: 'codex', model: 'gpt-6.1-sol', effort: 'high', tier: 'ultrafast' } }, successors: successorMap(NEW) };
  const viaProfile = resolveProfile({ profile: 'old' }, config);
  assert.equal(viaProfile.model, 'gpt-6.2-sol');
  assert.equal(viaProfile.successorOf, 'gpt-6.1-sol');
  assert.equal(viaProfile.effort, 'high');
  assert.equal(viaProfile.tier, 'ultrafast');
  assert.equal(viaProfile.successorNotes, undefined);
  assert.equal(resolveProfile({ profile: 'old', model: 'gpt-6.1-sol' }, config).model, 'gpt-6.1-sol');
  assert.equal(resolveProfile({ model: 'gpt-6.1-sol' }, config).model, 'gpt-6.1-sol');
  assert.equal(resolveProfile({ model: 'gpt-6.1-sol' }, config).successorOf, undefined);
  // The lead default a launch recorded is already the newest; another vendor's fallback is moved by the map.
  const withLead = { ...config, leadDefault: { runner: 'claude', model: 'claude-opus-5-5' }, successors: successorMap(fake({ codex: ['gpt-6.2-sol', 'gpt-7-sol'] })) };
  assert.equal(resolveProfile({ runner: 'codex' }, withLead).model, 'gpt-7-sol');
  assert.equal(resolveProfile({}, withLead).model, 'claude-opus-5-5');
  assert.equal(resolveProfile({ profile: 'old' }, { ...config, successors: null }).model, 'gpt-6.1-sol');
});

test('a successor without the tier or effort used gets its closest, and says so (fake catalog)', () => {
  const cat = fake({ codex: [['gpt-6.1-sol', { tiers: ['fast', 'ultrafast'] }], ['gpt-6.2-sol', { efforts: ['low', 'medium', 'high'], tiers: ['fast'] }]] });
  const base = loadConfig(join(tempDir('succ'), 'none.json'));
  const config = { ...base, profiles: { old: { runner: 'codex', model: 'gpt-6.1-sol', effort: 'max', tier: 'ultrafast' } }, successors: successorMap(cat) };
  const r = resolveProfile({ profile: 'old' }, config);
  assert.deepEqual([r.model, r.effort, r.tier], ['gpt-6.2-sol', 'high', 'fast']);
  assert.deepEqual(r.successorNotes, ['effort high, the closest it has to max', 'tier fast, the closest it has to ultrafast']);
  assert.deepEqual(fitToSuccessor({ efforts: ['low', 'high'], tiers: [] }, { effort: 'medium', tier: 'standard' }), { effort: 'low', tier: 'standard', notes: ['effort low, the closest it has to medium'] });
});

// Since the research run of 2026-11-18 the committed picks name the 6.2 models on their own cells, so the picks as
// they were before, on Sol 6.1 and Astra 6, are set up here from them.
const predecessorPicks = () => {
  const old = structuredClone(PICKS);
  // general's start names Sol for every lead (D139): its first cell.
  old.kinds.find((k) => k.kind === 'general').start.cells[0].model = 'gpt-6.1-sol';
  const plan = old.kinds.find((k) => k.kind === 'plan');
  // Codex leads' step up is its second cell (D140: the contest's asides beside it are gone).
  plan.stepUp.cells[1].model = 'gpt-6-astra';
  return old;
};

test('the guide prints a moved pick as an unmeasured successor, never with its own numbers', () => {
  const old = predecessorPicks();
  const shown = currentPicks(old, NEW);
  const general = kindRow(shown, 'general').columns.find((c) => c.col === 'start').text;
  assert.match(general, /^`gpt-6\.2-sol` medium, unmeasured successor of `gpt-6\.1-sol` \(its numbers: [\d.]+ · \$[\d.]+ · [\d.]+m\)/);
  const plan = kindRow(shown, 'plan').columns.find((c) => c.col === 'stepUp').text;
  assert.match(plan, /`gpt-6\.2-astra` xhigh \(unmeasured successor of `gpt-6-astra`\)/);
  // Its delta is the old model's, and says so.
  assert.match(plan, /index \+[\d.]+ for [\d.]+x \$, [\d.]+x min \(`gpt-6-astra`'s\)/);
  // Not moved: the measurements (does not pay, asides of other models), and picks.json itself.
  assert.match(kindRow(shown, 'implement').columns.find((c) => c.col === 'avoid').text, /Astra 6 low to max/);
  assert.equal(old.kinds.find((k) => k.kind === 'general').start.cells[0].model, 'gpt-6.1-sol');
  // A step on either model is no flag: the pick names both.
  assert.equal(kindFlag(shown, NEW, 'plan', 'gpt-6.2-astra', 'xhigh'), null);
  assert.equal(kindFlag(shown, NEW, 'plan', 'gpt-6-astra', 'xhigh'), null);
});

test('a pick with its successor measured on its board takes those numbers; keep leaves a pick alone', () => {
  const picks = { schema: 2, kinds: [{ kind: 'general', label: 'g', evidence: { strength: 'weak', text: 'e' },
    start: { text: '{0:b}', cells: [{ model: 'gpt-6.1-sol', effort: 'medium', board: 'b1', quality: 50, cost: 1, minutes: 2, decimals: 1, rows: { quality: 'x-1' } }] },
    stepUp: { text: '{0} {0:d}', cells: [{ model: 'gpt-6.1-sol', effort: 'high', board: 'b1', vs: { model: 'gpt-6.1-sol', effort: 'medium' }, quality: 52, cost: 2, minutes: 3, decimals: 1, delta: { points: 2, cost: 2, time: 1.5 } }] },
    cheaper: { text: '{0:b}', cells: [{ model: 'gpt-6.1-sol', effort: 'low', board: 'b1', quality: 40, cost: 0.5, minutes: 1, decimals: 1, keep: 'measured faster than 6.2 on this board' }] },
    avoid: { text: 'none', cells: [] } }] };
  const measures = { boards: { b1: { decimals: 1, cells: [
    { model: 'gpt-6.1-sol', effort: 'medium', quality: 50, cost: 1, minutes: 2, rows: { quality: 'x-1' } },
    { model: 'gpt-6.2-sol', effort: 'medium', quality: 60, cost: 0.8, minutes: 1.5, rows: { quality: 'x-2' } },
    { model: 'gpt-6.2-sol', effort: 'high', quality: 63, cost: 1.6, minutes: 3, rows: { quality: 'x-3' } }] } } };
  const cat = fake({ codex: ['gpt-6.1-sol', 'gpt-6.2-sol'] });
  const k = currentPicks(picks, cat, measures).kinds[0];
  assert.equal(column(k.start), '`gpt-6.2-sol` medium 60.0 · $0.80 · 1.5m (successor of `gpt-6.1-sol`)');
  assert.equal(column(k.stepUp), '`gpt-6.2-sol` high (successor of `gpt-6.1-sol`) +3.0 for 2.0x $, 2.0x min');
  assert.equal(column(k.cheaper), '`gpt-6.1-sol` low 40.0 · $0.50 · 1.0m');
  // Without the measures, the same picks read unmeasured.
  assert.equal(column(currentPicks(picks, cat).kinds[0].start), '`gpt-6.2-sol` medium, unmeasured successor of `gpt-6.1-sol` (its numbers: 50.0 · $1.00 · 2.0m)');
  assert.equal(column(currentPicks(picks, cat).kinds[0].stepUp), '`gpt-6.2-sol` high (unmeasured successor of `gpt-6.1-sol`) +2.0 for 2.0x $, 1.5x min (`gpt-6.1-sol`\'s)');
});

test('fleet check says a newer model exists for a model a script names', () => {
  const dir = tempDir('succ');
  try {
    const path = join(dir, 'w.js');
    writeFileSync(path, "export const meta = { name: 't', description: 'd' };\nawait agent('a', { model: 'gpt-6.1-sol', kind: 'general' });\nawait agent('b', { kind: 'general' });\n");
    // Use a fixed catalog and strip its successors' measurements to exercise the unmeasured hint.
    const models = join(dir, 'models');
    cpSync(join(ROOT, 'models'), models, { recursive: true });
    writeFileSync(join(models, 'catalog.json'), JSON.stringify(NEW));
    const measures = JSON.parse(readFileSync(join(models, 'measures.json'), 'utf8'));
    for (const board of Object.values(measures.boards)) board.cells = board.cells.filter((c) => !c.model.startsWith('gpt-6.2-'));
    writeFileSync(join(models, 'measures.json'), JSON.stringify(measures));
    writeFileSync(join(models, 'picks.json'), JSON.stringify(predecessorPicks()));
    const env = { ...process.env, FLEET_MODELS_DIR: models, FLEET_MODEL_CATALOG: join(models, 'catalog.json') };
    delete env.MUSE_SESSION_ID;
    const out = spawnSync(FLEET, ['check', path], { env, encoding: 'utf8' });
    assert.equal(out.status, 0, out.stderr);
    assert.match(out.stderr, /line 2: model gpt-6\.1-sol is kept as named; a newer model of its line is listed: gpt-6\.2-sol/);
    assert.match(out.stderr, /unmeasured successor of `gpt-6\.1-sol`/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the nightly refresh says fleet switched to the new model, from which, and commits the guide it moves', async () => {
  const before = mergeCatalog(null, { codex: { command: 'c', version: 'v', models: [{ id: 'gpt-6.1-sol', name: 'GPT-6.1-Sol', efforts: ['low'], defaultEffort: 'low', tiers: ['fast'], listed: true }, { id: 'gpt-6-astra', name: 'GPT-6-Astra', efforts: ['low'], defaultEffort: 'low', tiers: [], listed: true }] } }, '2026-01-01').catalog;
  const listing = { command: 'c', version: 'v2', models: ['gpt-6.1-sol', 'gpt-6-astra', 'gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.1-terra'].map((id) => ({ id, name: id, efforts: ['low'], defaultEffort: 'low', tiers: [], listed: true })) };
  const merged = mergeCatalog(before, { codex: listing }, '2026-11-18');
  assert.deepEqual(merged.switched, { codex: [{ model: 'gpt-6.2-sol', of: 'gpt-6.1-sol' }, { model: 'gpt-6.2-astra', of: 'gpt-6-astra' }] });
  // A tier once listed stays when a later listing leaves it out.
  assert.deepEqual(merged.catalog.runners.codex.models['gpt-6.1-sol'].tiers, ['fast']);
  const news = newsMessage(merged.added, merged.removed, merged.switched);
  assert.equal(news.title, 'fleet: 3 new models, switched to gpt-6.2-sol, gpt-6.2-astra');
  assert.equal(news.body, [
    'codex: new gpt-6.2-sol, gpt-6.2-astra, gpt-6.1-terra',
    'fleet has switched to gpt-6.2-sol (from gpt-6.1-sol) and gpt-6.2-astra (from gpt-6-astra) wherever it chooses a model: the default agent models, the lead step-down, profiles and the picks. A model a script names is kept.',
    "No performance data exists for the new ones yet, so the picks show their predecessors' numbers as unmeasured. To gather it: /fleet-model-research in a fleet lead; nothing starts by itself.",
  ].join('\n'));

  const root = tempDir('succ');
  const repo = join(root, 'repo');
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_COMMITTER_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_EMAIL: 't@example.invalid' } });
  try {
    mkdirSync(join(repo, 'models'), { recursive: true });
    mkdirSync(join(repo, 'docs', 'authoring'), { recursive: true });
    git(repo, 'init', '-q', '-b', 'main');
    writeFileSync(join(repo, 'models', 'catalog.json'), `${JSON.stringify(before, null, 2)}\n`);
    writeFileSync(join(repo, 'docs', 'authoring', 'models.md'), 'old guide\n');
    writeFileSync(join(repo, 'docs', 'AUTHORING.md'), 'old handbook\n');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'first');
    const sent = [];
    const regen = (cwd) => {
      writeFileSync(join(cwd, 'docs', 'authoring', 'models.md'), 'new guide\n');
      writeFileSync(join(cwd, 'docs', 'AUTHORING.md'), 'new handbook\n');
      return { status: 0, stdout: '', stderr: '' };
    };
    const verify = (cwd) => {
      assert.equal(readFileSync(join(cwd, 'docs', 'authoring', 'models.md'), 'utf8'), 'new guide\n');
      assert.equal(readFileSync(join(cwd, 'docs', 'AUTHORING.md'), 'utf8'), 'new handbook\n');
      return { status: 0 };
    };
    const result = await refresh({ repo, worktree: join(root, 'wt'), logFile: join(root, 'log'), push: false, date: '2026-11-18', test: verify, regen,
      discover: () => ({ codex: listing }), ntfy: () => 'https://ntfy.invalid/t', notify: async (url, news) => (sent.push(news), null) });
    assert.equal(result.outcome, 'applied');
    assert.deepEqual(git(repo, 'show', '--name-only', '--format=', 'HEAD').trim().split('\n').sort(), ['docs/AUTHORING.md', 'docs/authoring/models.md', 'models/catalog.json']);
    assert.equal(readFileSync(join(repo, 'docs', 'authoring', 'models.md'), 'utf8'), 'new guide\n');
    assert.equal(sent.length, 1);
    assert.match(sent[0].body, /fleet has switched to gpt-6\.2-sol \(from gpt-6\.1-sol\)/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
