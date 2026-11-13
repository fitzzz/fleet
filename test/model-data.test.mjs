// The model research data (D101, D103, D104, D110): the committed batches and their manifest, whatever a later run
// appended; the first run's 16 batches and the scores the reference measure.py gave them, as a frozen reference;
// import, export, families, replacements and amendments on a small fixture; the swarm models lookups; and a new
// model's rows landing on a copy of the committed data, at depth data and through a pick update.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { FAMILIES, allRows, buildIndex, buildMeasures, citeCodes, dataState, exportRows, familyOf, importRows, manifest, rowById, rows } from '../src/model-data.mjs';

const here = import.meta.dirname;
const ROOT = join(here, '..');
const MODELS = join(ROOT, 'models');
const FIXTURE = join(here, 'fixtures', 'model-data');
const SWARM = join(ROOT, 'bin', 'swarm');
const DATA_CLI = join(ROOT, 'src', 'model-data.mjs');
const GUIDE_CLI = join(ROOT, 'src', 'model-guide.mjs');
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

const COUNTS = {
  artificialanalysis: 8660, benchmarks: 2394, 'our-quality': 254, 'our-runs': 521, 'r2-browser-low-medium': 15,
  'r2-bughunt-merge-fix': 13488, 'r2-judge-verify-extract-public': 214, 'r2-native-boards-and-zero-coverage': 54,
  'r2-own-runs-matched-quality': 1730, 'r2-quota-units': 374, 'r2-saved-cost-time-effort': 63490, 'r2-theo-evalboard-video': 55,
  slopalytics: 1931, vendors: 963, 'video-b': 6, video: 253,
};
const CITES = { artificialanalysis: 'aa', benchmarks: 'bm', 'our-quality': 'oq', 'our-runs': 'or', 'r2-browser-low-medium': 'r2w', 'r2-bughunt-merge-fix': 'r2b', 'r2-judge-verify-extract-public': 'r2j', 'r2-native-boards-and-zero-coverage': 'r2n', 'r2-own-runs-matched-quality': 'r2o', 'r2-quota-units': 'r2q', 'r2-saved-cost-time-effort': 'r2c', 'r2-theo-evalboard-video': 'r2t', slopalytics: 'sl', vendors: 've', 'video-b': 'vb', video: 'vi' };

// Runs fn with SWARM_MODELS_DIR (and optionally SWARM_MODEL_CATALOG) set, putting both back after.
function withDir(dir, fn) {
  const before = process.env.SWARM_MODELS_DIR;
  process.env.SWARM_MODELS_DIR = dir;
  try {
    return fn();
  } finally {
    if (before === undefined) delete process.env.SWARM_MODELS_DIR;
    else process.env.SWARM_MODELS_DIR = before;
  }
}

const scratch = () => mkdtempSync(join(process.env.SWARM_TEST_ROOT ?? tmpdir(), 'md'));

// A models folder: the committed boards, the fixture rows imported, and optionally the seed's measures and picks.
function fixtureFolder({ seed = false } = {}) {
  const dir = scratch();
  copyFileSync(join(FIXTURE, 'boards.json'), join(dir, 'boards.json'));
  execFileSync(process.execPath, [DATA_CLI, 'import', '--from', join(FIXTURE, 'rows.jsonl'), '--date', '2026-11-12', '--evidence', '/nowhere/raw/'], { env: { ...process.env, SWARM_MODELS_DIR: dir }, encoding: 'utf8' });
  if (seed) {
    copyFileSync(join(FIXTURE, 'measures.expected.json'), join(dir, 'measures.json'));
    copyFileSync(join(FIXTURE, 'picks.json'), join(dir, 'picks.json'));
  }
  return dir;
}

const swarm = (args, env = {}) => {
  const childEnv = { ...process.env, ...env };
  delete childEnv.MUSE_SESSION_ID;
  return spawnSync(SWARM, args, { env: childEnv, encoding: 'utf8' });
};

// --- The committed data, as it is now: the first run's batches, then whatever later runs appended.

const FIRST = Object.keys(COUNTS).length;
const batchLines = (b) => {
  const bytes = gunzipSync(readFileSync(join(MODELS, 'data', b.file)));
  const lines = bytes.toString('utf8').split('\n');
  assert.equal(lines.pop(), '', b.file);
  return { bytes, lines };
};

test('the committed data: every batch has its file, count, hash, a prefix and cite code of its own, and unique ids; amendments name rows', () => {
  const m = readJson(join(MODELS, 'data', 'MANIFEST.json'));
  assert.equal(m.schema, 1);
  assert.ok(m.batches.length >= FIRST);
  assert.equal(new Set(m.batches.flatMap((b) => [b.prefix, b.cite])).size, 2 * m.batches.length, 'a prefix or a cite code is used twice');
  assert.equal(m.asOf, m.batches.reduce((top, b) => (b.captured > top ? b.captured : top), ''));
  const ids = new Set();
  let total = 0;
  for (const b of m.batches) {
    assert.match(b.file, /^rows\/\d{4}-\d{2}-\d{2}\/[^/]+\.jsonl\.gz$/);
    assert.equal(b.file.split('/')[2], `${b.prefix}.jsonl.gz`);
    assert.match(b.cite, /^[a-z][a-z0-9]*$/);
    const { bytes, lines } = batchLines(b);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), b.sha256, b.file);
    assert.equal(lines.length, b.rows, b.file);
    for (const line of lines) {
      const row = JSON.parse(line);
      assert.ok(row.id.startsWith(`${b.prefix}-`) && /-\d+$/.test(row.id), row.id);
      assert.ok(!ids.has(row.id), `${row.id} twice`);
      ids.add(row.id);
      assert.ok(row.family === null || FAMILIES.includes(row.family), `${row.id}: family ${row.family}`);
    }
    assert.equal(Object.values(b.checks).reduce((x, y) => x + y, 0), b.rows, b.prefix);
    total += b.rows;
  }
  assert.deepEqual(citeCodes(), Object.fromEntries(m.batches.map((b) => [b.cite, b.prefix])));
  // amendments.jsonl only grows: each line names a row that exists; a superseding row exists too.
  const amendments = readFileSync(join(MODELS, 'data', 'amendments.jsonl'), 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
  for (const a of amendments) {
    assert.ok(rowById(a.id), `amendment of ${a.id}, which is not a row`);
    assert.ok(a.field && a.date && a.why, JSON.stringify(a));
    if (a.field === 'superseded' && typeof a.now === 'string') assert.ok(ids.has(a.now), `${a.id} is superseded by ${a.now}, which is not a row`);
  }
  assert.deepEqual(dataState(), { batches: m.batches.length, amendments: amendments.length });
  assert.equal(buildIndex().rows, total);
});

test('the first run\'s 16 batches are still the first, unchanged: their order, counts, cite codes and files', () => {
  const first = readJson(join(MODELS, 'data', 'MANIFEST.json')).batches.slice(0, FIRST);
  assert.deepEqual(first.map((b) => b.prefix), Object.keys(COUNTS));
  for (const b of first) {
    assert.equal(b.rows, COUNTS[b.prefix], b.prefix);
    assert.equal(b.cite, CITES[b.prefix], b.prefix);
    assert.equal(b.file, `rows/2026-11-12/${b.prefix}.jsonl.gz`);
  }
  assert.equal(first.reduce((n, b) => n + b.rows, 0), 94402);
});

test('index.json and measures.json are what buildIndex and buildMeasures make from the committed rows', () => {
  assert.deepEqual(buildIndex(), readJson(join(MODELS, 'data', 'index.json')));
  assert.deepEqual(buildMeasures(), readJson(join(MODELS, 'measures.json')));
});

test('familyOf gives every row of the first run the family its merge gave it', () => {
  let n = 0;
  for (const b of readJson(join(MODELS, 'data', 'MANIFEST.json')).batches.slice(0, FIRST)) {
    for (const line of batchLines(b).lines) {
      const row = JSON.parse(line);
      if (familyOf(row) !== row.family) assert.fail(`${row.id}: ${row.metric} (${row.unit}) is ${row.family}, the rule says ${familyOf(row)}`);
      n++;
    }
  }
  assert.equal(n, 94402);
});

// The first run's rows as they were stored (no amendment applied), scored on the boards of that day: the frozen
// input of the reference comparison. Later batches, amendments and boards do not reach it.
let firstRun = null;
const firstRunMeasures = () => {
  firstRun ??= buildMeasures(readJson(join(FIXTURE, 'boards.json')), (function* stored() {
    for (const b of readJson(join(MODELS, 'data', 'MANIFEST.json')).batches.slice(0, FIRST)) for (const line of batchLines(b).lines) yield JSON.parse(line);
  })());
  return firstRun;
};

const close = (a, b) => a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= 1e-6 * Math.max(Math.abs(a), Math.abs(b)));

test('the first run\'s rows give every cell of the reference implementation the same scores, rows and order', () => {
  const got = firstRunMeasures();
  const want = readJson(join(FIXTURE, 'measures.expected.json'));
  assert.deepEqual(Object.keys(got.boards), Object.keys(want.boards));
  let cells = 0;
  for (const [id, w] of Object.entries(want.boards)) {
    const g = got.boards[id];
    assert.equal(g.kind, w.kind, id);
    assert.equal(g.variant, w.variant, id);
    assert.deepEqual(g.axes, w.axes, id);
    assert.deepEqual(g.conflicts, w.conflicts, id);
    for (const k of ['best', 'medianCost', 'medianMinutes']) assert.ok(close(g[k], w[k]), `${id} ${k}: ${g[k]} against ${w[k]}`);
    assert.equal(g.cells.length, w.cells.length, id);
    w.cells.forEach((wc, i) => {
      const gc = g.cells[i];
      const at = `${id} cell ${i} ${wc.model} ${wc.effort}`;
      for (const k of ['model', 'effort', 'q', 'e', 's', 'dominated']) assert.equal(gc[k], wc[k], `${at} ${k}`);
      assert.deepEqual(gc.rows, wc.rows, at);
      assert.deepEqual(Object.fromEntries(Object.entries(gc.extra).map(([m, x]) => [m, x.row])), Object.fromEntries(Object.entries(wc.extra).map(([m, x]) => [m, x.row])), at);
      for (const k of ['quality', 'cost', 'minutes']) assert.ok(close(gc[k], wc[k]), `${at} ${k}: ${gc[k]} against ${wc[k]}`);
      cells++;
    });
  }
  assert.equal(cells, 378);
});

test('the eight test vectors of the scoring method, on the first run\'s rows', () => {
  const { boards } = firstRunMeasures();
  const cell = (board, model, effort) => boards[board].cells.find((c) => c.model === model && c.effort === effort);
  assert.equal(boards.bughunt.best, 58);
  assert.ok(close(boards.bughunt.medianCost, 11.245));
  assert.ok(close(boards.bughunt.medianMinutes, 39.1));
  assert.equal(boards.bughunt.cells.length, 88);
  assert.ok(close(boards['aa-index'].best, 64.5636) || Math.abs(boards['aa-index'].best - 64.5636) < 1e-4);
  assert.equal(boards['aa-index'].cells.length, 62);
  const vectors = [
    ['bughunt', 'gemini-4-carbon-medium', 'medium', 56, 24.95, 81.1, 10, 4, 4, false],
    ['bughunt', 'gpt-6.1-terra', 'max', 40.7, 3.88, 37.3, 7, 7, 5, false],
    ['bughunt', 'claude-fable-5-2', 'medium', 41.5, 26.55, 19.8, 7, 4, 6, false],
    ['bughunt', 'gpt-5.6-sol', 'max', 43.5, 95.35, 253.1, 8, 2, 2, true],
    ['aa-index', 'gpt-6.1-sol', 'medium', 46.3469, 0.35939, 4.235, 7, 8, 6, false],
    ['theo-8pr', 'gpt-6-astra', 'xhigh', 14, 20.69, null, 4, 6, null, null],
    ['argo', 'claude-fable-5-2', 'xhigh', 70.2, 13.32, null, 10, 3, null, false],
    ['livebench-data', 'gpt-6.1-terra', null, 82.3, null, null, 10, null, null, false],
  ];
  for (const [board, model, effort, quality, cost, minutes, q, e, s, dominated] of vectors) {
    const c = cell(board, model, effort);
    assert.ok(c, `${board} ${model} ${effort}`);
    assert.deepEqual([c.q, c.e, c.s, c.dominated], [q, e, s, dominated], `${board} ${model} ${effort}`);
    assert.ok(Math.abs(c.quality - quality) < 1e-3, `${board} ${model} quality ${c.quality}`);
    assert.ok(cost === null ? c.cost === null : Math.abs(c.cost - cost) < 1e-4, `${board} ${model} cost ${c.cost}`);
    assert.ok(minutes === null ? c.minutes === null : Math.abs(c.minutes - minutes) < 1e-3, `${board} ${model} minutes ${c.minutes}`);
  }
});

test('rowById takes a short or a full id on the committed data, and null for an unknown one', () => {
  assert.equal(rowById('bm-1272').id, 'benchmarks-1272');
  assert.deepEqual(rowById('bm-1272'), rowById('benchmarks-1272'));
  assert.equal(rowById('r2c-55511').id, 'r2-saved-cost-time-effort-55511');
  assert.equal(rowById('bm-999999'), null);
  assert.equal(rowById('zz-1'), null);
  assert.equal(rowById('nonsense'), null);
});

// --- Import, rows, amendments and export on the fixture.

test('import splits rows into batches by prefix; rows, rowById, an amendment and export read them back', () => {
  const dir = fixtureFolder();
  try {
    withDir(dir, () => {
      const m = manifest();
      assert.deepEqual(m.batches.map((b) => [b.prefix, b.cite, b.rows]), [['benchmarks', 'bm', 12], ['vendors', 've', 8], ['video', 'vi', 8]]);
      assert.equal(m.batches[0].evidence, '/nowhere/raw/');
      assert.deepEqual(m.batches[0].checks, { ok: 12, wrong: 0, unverifiable: 0, unchecked: 0 });
      assert.deepEqual([...rows('vendors')].map((r) => r.id).slice(0, 2), ['vendors-159', 'vendors-160']);
      assert.deepEqual([...rows('ve')].length, 8);
      assert.equal(rowById('bm-1272').value, 36.5);
      assert.deepEqual(rowById('vi-144'), rowById('video-144'));
      assert.equal(rowById('bm-1'), null);
      const index = readJson(join(dir, 'data', 'index.json'));
      assert.equal(index.rows, 28);
      assert.deepEqual(index.models['gpt-6.1-sol'].high, { rows: 3, family: { cost: 1, quality: 1, time: 1 }, kind: { review: 3 }, newest: '2026-11-12' });
      const measures = readJson(join(dir, 'measures.json'));
      assert.equal(measures.boards.bughunt.cells[0].model, 'gemini-4-carbon-medium');

      // An amendment is applied wherever rows are read, and a superseded row stops counting.
      appendFileSync(join(dir, 'data', 'amendments.jsonl'), `${JSON.stringify({ id: 'bm-1272', date: '2026-11-13', by: 'test', field: 'superseded', was: false, now: 'benchmarks.20261113-1', why: 'a newer run' })}\n`);
      assert.equal(rowById('benchmarks-1272').superseded, 'benchmarks.20261113-1');
      assert.equal([...rows('benchmarks')].find((r) => r.id === 'benchmarks-1272').superseded, 'benchmarks.20261113-1');
      assert.equal(buildIndex().models['gpt-6.1-sol'].high.family.quality, undefined);
      assert.ok(!buildMeasures().boards.bughunt.cells.some((c) => c.model === 'gpt-6.1-sol' && c.effort === 'high'));

      // Export writes every row in data order; a row no amendment touches is the stored line, byte for byte.
      const out = join(dir, 'export.jsonl');
      assert.equal(exportRows(out), 28);
      const lines = readFileSync(out, 'utf8').trimEnd().split('\n');
      const source = readFileSync(join(FIXTURE, 'rows.jsonl'), 'utf8').trimEnd().split('\n');
      assert.equal(lines.length, 28);
      // The export makes the folder it writes into (the skill's <folder>/prior/rows.jsonl in a new work folder).
      assert.equal(exportRows(join(dir, 'fresh', 'prior', 'rows.jsonl')), 28);
      assert.equal(readFileSync(join(dir, 'fresh', 'prior', 'rows.jsonl'), 'utf8'), readFileSync(out, 'utf8'));
      lines.forEach((line, i) => {
        if (JSON.parse(line).id === 'benchmarks-1272') assert.equal(JSON.parse(line).superseded, 'benchmarks.20261113-1');
        else assert.equal(line, source[i]);
      });
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('import refuses an id twice in the input, an id whose prefix already has a batch, and a prefix with no cite code', () => {
  const dir = fixtureFolder();
  try {
    withDir(dir, () => {
      const twice = join(dir, 'twice.jsonl');
      const row = (id) => JSON.stringify({ id, model_id: 'gpt-6.1-sol', effort: 'high', metric: 'x', value: 1, check: 'ok', captured: '2026-11-13' });
      writeFileSync(twice, `${row('fresh-1')}\n${row('fresh-1')}\n`);
      assert.throws(() => importRows({ from: twice, date: '2026-11-13', cite: { fresh: 'fr' } }), /fresh-1 is in the input twice/);
      const again = join(dir, 'again.jsonl');
      writeFileSync(again, `${row('benchmarks-1272')}\n`);
      assert.throws(() => importRows({ from: again, date: '2026-11-13' }), /benchmarks-1272 belongs to rows\/2026-11-12\/benchmarks.jsonl.gz/);
      const uncited = join(dir, 'uncited.jsonl');
      writeFileSync(uncited, `${row('fresh-1')}\n`);
      assert.throws(() => importRows({ from: uncited, date: '2026-11-13' }), /--cite fresh=<code>/);
      assert.throws(() => importRows({ from: uncited, date: '2026-11-13', cite: { fresh: 'bm' } }), /already used/);
      assert.equal(manifest().batches.length, 3, 'a refused import writes nothing');

      // A later run's rows take a new prefix and cite code, and land after the first batches.
      const later = join(dir, 'later.jsonl');
      writeFileSync(later, `${row('benchmarks.20261113-1')}\n${row('benchmarks.20261113-2')}\n`);
      const got = importRows({ from: later, date: '2026-11-13', cite: { 'benchmarks.20261113': 'bmb' } });
      assert.deepEqual(got.batches, [{ file: 'rows/2026-11-13/benchmarks.20261113.jsonl.gz', rows: 2 }]);
      assert.equal(manifest().asOf, '2026-11-13');
      assert.equal(rowById('bmb-2').id, 'benchmarks.20261113-2');
      assert.equal(rowById('benchmarks.20261113-1').metric, 'x');
    });
    const cli = spawnSync(process.execPath, [DATA_CLI, 'import', '--from', join(FIXTURE, 'rows.jsonl'), '--date', '2026-11-12'], { env: { ...process.env, SWARM_MODELS_DIR: dir }, encoding: 'utf8' });
    assert.equal(cli.status, 1);
    assert.match(cli.stderr, /^model-data: .*benchmarks-1186 belongs to/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// --- The lookups, on a fixture folder.

test('swarm models --kind lists the picks, then each board with its anchors and cells, best first; an unknown kind fails', () => {
  const dir = fixtureFolder({ seed: true });
  try {
    const env = { SWARM_MODELS_DIR: dir };
    const out = swarm(['models', '--kind', 'implement'], env);
    assert.equal(out.status, 0, out.stderr);
    assert.match(out.stdout, /^Picks for implement, from .*picks\.json:\n {2}Best quality: gemini-4-carbon-medium medium Q10 E4 S4 \(bughunt\)/);
    const board = out.stdout.indexOf('Bug Hunt (bughunt)');
    assert.ok(board > 0);
    const firstCell = out.stdout.slice(board).split('\n')[3];
    assert.match(firstCell, /^ {2}gemini-4-carbon-medium\s+medium\s+10 4 4\s+56\s+\$24\.95\s+81\.1 min\s+bm-1186 bm-1188 bm-1187/);
    assert.match(out.stdout, /conflict: gemini-4-argon-high high planted bugs fixed: bm-1257 used, r2b-4936 differs/);
    assert.match(out.stdout, /cell\(s\) of models swarm does not offer are hidden/);
    const all = swarm(['models', '--kind', 'implement', '--all'], env);
    assert.doesNotMatch(all.stdout, /are hidden/);
    const json = JSON.parse(swarm(['models', '--kind', 'review', '--json'], env).stdout);
    assert.deepEqual(json.boards.map((b) => b.id), ['theo-8pr']);
    assert.equal(json.boards[0].cells[0].model, 'claude-sonnet-5-5');
    assert.equal(json.picks[0].quality[0].model, 'claude-sonnet-5-5');
    const bad = swarm(['models', '--kind', 'coding'], env);
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /unknown kind "coding"\. Known: plan, implement, large-repo/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('swarm models --row prints one row by short or full id; an unknown id fails', () => {
  const dir = fixtureFolder();
  try {
    const env = { SWARM_MODELS_DIR: dir };
    const short = swarm(['models', '--row', 'bm-1272'], env);
    const full = swarm(['models', '--row', 'benchmarks-1272'], env);
    assert.equal(short.status, 0, short.stderr);
    assert.equal(short.stdout, full.stdout);
    assert.equal(JSON.parse(short.stdout).value, 36.5);
    assert.match(short.stdout, /^\{\n {2}"id": "benchmarks-1272",/);
    assert.equal(JSON.parse(swarm(['models', '--row', 'bm-1272', '--json'], env).stdout).id, 'benchmarks-1272');
    const unknown = swarm(['models', '--row', 'bm-1'], env);
    assert.equal(unknown.status, 1);
    assert.match(unknown.stderr, /no row "bm-1"/);
    const missing = swarm(['models', '--row', 'bm-1272'], { SWARM_MODELS_DIR: join(dir, 'nothing') });
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /MANIFEST\.json is missing; node src\/model-data\.mjs import/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('swarm models <id> shows scores per board and effort, prices, a scheduled change, and picks; aliases resolve', () => {
  const dir = fixtureFolder({ seed: true });
  try {
    const env = { SWARM_MODELS_DIR: dir };
    const carbon = swarm(['models', 'gemini-4-carbon-high'], env);
    assert.equal(carbon.status, 0, carbon.stderr);
    assert.match(carbon.stdout, /Bug Hunt \(bughunt, implement\)\s+10 4 3/);
    assert.match(carbon.stdout, /API standard input price, scheduled: 4 USD\/1M tokens {2}ve-605/);
    assert.match(carbon.stdout, /scheduled 2026-12-01: Gemini 4 Carbon API input and output prices double .* \(ve-605, ve-607\)/);
    const opus = swarm(['models', 'opus'], env);
    assert.match(opus.stdout, /^claude-opus-5-5 {2}\(claude\), asked as opus/);
    assert.match(opus.stdout, /API input price: 4 USD\/1M tokens {2}ve-159/);
    assert.match(opus.stdout, /Picked for:/);
    const json = JSON.parse(swarm(['models', 'claude-sonnet-5-5', '--json'], env).stdout);
    assert.equal(json.runner, 'claude');
    assert.deepEqual(json.boards.find((b) => b.id === 'theo-8pr').efforts.max.q, 10);
    assert.ok(json.picks.pickedFor.some((p) => p.kind === 'review' && p.column === 'quality'));
    const unknown = swarm(['models', 'gpt-99'], env);
    assert.equal(unknown.status, 1);
    assert.match(unknown.stderr, /unknown model "gpt-99"/);
    const two = swarm(['models', 'opus', '--gaps'], env);
    assert.equal(two.status, 1);
    assert.match(two.stderr, /give one of --kind, --row, --gaps or a model id/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('swarm models --gaps lists a model with no quality row, and plain swarm models marks it unmeasured', () => {
  const dir = fixtureFolder();
  try {
    const env = { SWARM_MODELS_DIR: dir };
    const gaps = swarm(['models', '--gaps'], env);
    assert.equal(gaps.status, 0, gaps.stderr);
    const [none, rest] = gaps.stdout.split('Efforts with no quality row:');
    assert.match(none, /No quality row at any effort.*\n(.*\n)* {2}claude {2}claude-opus-5-5\n/);
    assert.doesNotMatch(none, /gpt-6\.1-sol\n/);
    assert.match(rest, /codex {2}gpt-6\.1-sol: low, medium, xhigh\n/);
    const json = JSON.parse(swarm(['models', '--gaps', '--json', '--runner', 'claude'], env).stdout);
    assert.ok(json.unmeasured.some((m) => m.model === 'claude-opus-5-5'));
    assert.ok(json.unmeasured.every((m) => m.runner === 'claude'));
    const plain = swarm(['models'], env).stdout;
    assert.match(plain, /claude-opus-5-5 .* {2}unmeasured\n/);
    assert.doesNotMatch(plain, /gpt-6\.1-sol .*unmeasured/);
    assert.equal(JSON.parse(swarm(['models', '--json', '--runner', 'claude'], env).stdout).runners.claude.models['claude-opus-5-5'].unmeasured, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('swarm --skill opens with a line for a model newer than the data and one for data over 45 days old, and with neither otherwise', () => {
  const dir = scratch();
  try {
    const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
    mkdirSync(join(dir, 'data'));
    const writeManifest = (asOf) => writeFileSync(join(dir, 'data', 'MANIFEST.json'), JSON.stringify({ schema: 1, asOf, batches: [] }));
    const catalog = readJson(join(MODELS, 'catalog.json'));
    catalog.runners.codex.models['gpt-6.1-sol'].firstSeen = day(-10);
    for (const runner of Object.values(catalog.runners)) for (const [id, m] of Object.entries(runner.models)) if (id !== 'gpt-6.1-sol') m.firstSeen = day(-90);
    writeFileSync(join(dir, 'catalog.json'), JSON.stringify(catalog));
    const env = { SWARM_MODELS_DIR: dir, SWARM_MODEL_CATALOG: join(dir, 'catalog.json') };

    writeManifest(day(-60));
    const stale = swarm(['--skill'], env).stdout;
    assert.ok(stale.startsWith(`Model data of ${day(-60)} has nothing on: gpt-6.1-sol. They are unmeasured, not better; see swarm models --gaps.\nModel data is 60 days old (${day(-60)}); the picks below may be stale. /swarm-model-research refreshes it.\n\n# `), stale.slice(0, 400));

    writeManifest(day(-15));
    const fresh = swarm(['--skill'], env).stdout;
    assert.ok(fresh.startsWith(`Model data of ${day(-15)} has nothing on: gpt-6.1-sol. They are unmeasured, not better; see swarm models --gaps.\n\n# `), fresh.slice(0, 400));
    assert.doesNotMatch(fresh.slice(0, 400), /days old/);

    writeManifest(day(-9));
    assert.ok(swarm(['--skill'], env).stdout.startsWith('# '));
    assert.ok(swarm(['--skill'], { ...env, SWARM_MODELS_DIR: join(dir, 'nothing') }).stdout.startsWith('# '));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// --- A later run (D110): families, dated batches, replacements, and the picks while the data is ahead of them.

// The committed catalog with one more Codex model, which no row measures yet.
function novaCatalog(dir) {
  const catalog = readJson(join(MODELS, 'catalog.json'));
  catalog.runners.codex.models['gpt-7-nova'] = { ...catalog.runners.codex.models['gpt-6.1-sol'], name: 'GPT-7-Nova', spoken: [], firstSeen: '2026-12-01' };
  writeFileSync(join(dir, 'catalog.json'), JSON.stringify(catalog));
  return join(dir, 'catalog.json');
}
// A row as a gatherer writes it and a checker passed it: no family yet.
const novaRow = (id, more) => JSON.stringify({ id, source: id.split('.')[0], captured: '2026-12-01', model_named: 'GPT-7 Nova', model_id: 'gpt-7-nova', effort: 'high', benchmark: null, task_kind: null, check: 'ok', ...more });

test('a later run: rows with no family get one at import and reach the index, --gaps and the price lookup from dated batches', () => {
  const dir = fixtureFolder({ seed: true });
  try {
    const env = { SWARM_MODELS_DIR: dir, SWARM_MODEL_CATALOG: novaCatalog(dir) };
    const gaps = () => JSON.parse(swarm(['models', '--gaps', '--json'], env).stdout);
    assert.ok(gaps().unmeasured.some((m) => m.model === 'gpt-7-nova'));
    const boards = readJson(join(dir, 'boards.json'));
    boards.scheduled.push({ rows: ['vendors.20261201-1'], date: '2027-01-01', what: 'Nova input price rises' });
    writeFileSync(join(dir, 'boards.json'), JSON.stringify(boards));
    writeFileSync(join(dir, 'new.jsonl'), [
      novaRow('benchmarks.20261201-1', { metric: 'planted bugs fixed', value: 30, unit: 'bugs', benchmark: 'Bug Hunt Bench 105', task_kind: 'implement' }),
      novaRow('vendors.20261201-1', { effort: null, metric: 'API input price', value: 3, unit: 'USD/1M tokens' }),
      novaRow('vendors.20261201-2', { effort: null, metric: 'weekly limit share per API dollar', value: 1.5, unit: 'x' }),
      novaRow('r2-plans.20261201-1', { source: 'vendors', effort: null, metric: 'Standard credit rate: input', value: 60, unit: 'credits/1M tokens' }),
      novaRow('r2-plans.20261201-2', { effort: null, metric: 'a number of no known kind', value: 1, unit: 'x', family: null, note: 'family unknown: the source does not say what it counts' }),
      novaRow('r2-plans.20261201-3', { effort: null, metric: 'API output price', value: 9, unit: 'USD/1M tokens' }),
    ].join('\n'));
    const cli = spawnSync(process.execPath, [DATA_CLI, 'import', '--from', join(dir, 'new.jsonl'), '--date', '2026-12-01', '--cite', 'benchmarks.20261201=bmd', '--cite', 'vendors.20261201=ved', '--cite', 'r2-plans.20261201=pl'], { env: { ...process.env, ...env }, encoding: 'utf8' });
    assert.equal(cli.status, 0, cli.stderr);
    assert.match(cli.stdout, /^flagged: 5 row\(s\) had no family and got one from their metric and unit$/m);
    assert.match(cli.stdout, /^flagged: r2-plans\.20261201-2: family null is not one of quality, cost, /m);
    withDir(dir, () => {
      assert.deepEqual(['bmd-1', 'ved-1', 'ved-2', 'pl-1', 'pl-2', 'pl-3'].map((id) => rowById(id).family), ['quality', 'price', 'quota', 'quota', null, 'price']);
      const index = readJson(join(dir, 'data', 'index.json'));
      assert.deepEqual(index.models['gpt-7-nova'].high.family, { quality: 1 });
      assert.deepEqual(index.models['gpt-7-nova'][''].family, { price: 2, quota: 2 });
    });
    // Measured now: off the unmeasured list, with the efforts that still have no quality row.
    const after = gaps();
    assert.ok(!after.unmeasured.some((m) => m.model === 'gpt-7-nova'));
    assert.deepEqual(after.effortsUnmeasured.find((m) => m.model === 'gpt-7-nova').efforts, ['low', 'medium', 'xhigh', 'max']);
    assert.doesNotMatch(swarm(['models'], env).stdout, /gpt-7-nova .*unmeasured/);
    // The lookup reads the dated vendors batch whole, and a vendors-sourced row of another batch; not that batch's other rows.
    const nova = JSON.parse(swarm(['models', 'gpt-7-nova', '--json'], env).stdout);
    assert.deepEqual(nova.prices.map((p) => [p.short, p.family]), [['ved-1', 'price'], ['ved-2', 'quota'], ['pl-1', 'quota']]);
    assert.deepEqual(nova.scheduled.map((s) => s.what), ['Nova input price rises']);
    const text = swarm(['models', 'gpt-7-nova'], env).stdout;
    assert.match(text, /API input price: 3 USD\/1M tokens {2}ved-1/);
    assert.match(text, /scheduled 2027-01-01: Nova input price rises \(ved-1\)/);
    assert.match(text, /Bug Hunt \(bughunt, implement\)/);
    // The command the merge uses to see the rule's family per row.
    const family = spawnSync(process.execPath, [DATA_CLI, 'family', '--rows', join(dir, 'new.jsonl')], { encoding: 'utf8' });
    assert.equal(family.stdout.split('\n')[1], 'vendors.20261201-1\tprice');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a verified replacement becomes the score and both rows are kept; a result under other conditions stays a conflict', () => {
  const dir = fixtureFolder();
  try {
    withDir(dir, () => {
      const like = (id, n, more) => JSON.stringify({ ...rowById(id), id: `benchmarks.20261201-${n}`, captured: '2026-12-01', ...more });
      writeFileSync(join(dir, 'new.jsonl'), [
        like('bm-1254', 1, { value: 50, replaces: 'benchmarks-1254' }),
        like('bm-1272', 2, { value: 41, note: 'another harness' }),
        like('bm-1204', 3, { value: 60, effort: 'xhigh', replaces: 'bm-1204' }),
        like('bm-1186', 4, { value: 57, check: 'unverifiable', replaces: 'benchmarks-1186' }),
        like('bm-1186', 5, { value: 58, effort: 'low', replaces: 'benchmarks-1' }),
        like('bm-1254', 6, { value: 51, replaces: 'bm-1254' }),
      ].join('\n'));
      const got = importRows({ from: join(dir, 'new.jsonl'), date: '2026-12-01', cite: { 'benchmarks.20261201': 'bmd' } });
      assert.deepEqual(got.superseded, [{ id: 'benchmarks-1254', by: 'benchmarks.20261201-1' }]);
      assert.deepEqual(got.warnings.map((w) => w.replace(/^benchmarks\.20261201-(\d): replaces /, '$1 ')), [
        '3 bm-1204 but differs in effort, so both stay active (a conflict where a board reads them)',
        "4 bm-1186 but is checked 'unverifiable', so the earlier row stays active",
        '5 benchmarks-1, which is not a row; nothing is superseded',
        '6 bm-1254, which benchmarks.20261201-1 already replaces in this import',
      ]);
      const amendments = readFileSync(join(dir, 'data', 'amendments.jsonl'), 'utf8').trimEnd().split('\n').map((l) => JSON.parse(l));
      assert.equal(amendments.length, 1);
      assert.deepEqual({ ...amendments[0], why: undefined }, { id: 'benchmarks-1254', date: '2026-12-01', by: 'import', field: 'superseded', was: rowById('bm-1254', { batches: 3, amendments: 0 }).superseded ?? false, now: 'benchmarks.20261201-1', why: undefined });
      // Both rows are there; the earlier one no longer counts.
      assert.equal(rowById('bm-1254').value, 40.7);
      assert.equal(rowById('bm-1254').superseded, 'benchmarks.20261201-1');
      assert.equal(rowById('bmd-1').value, 50);
      const { bughunt } = readJson(join(dir, 'measures.json')).boards;
      const cell = (model, effort) => bughunt.cells.find((c) => c.model === model && c.effort === effort);
      assert.equal(cell('gpt-6.1-terra', 'max').quality, 50);
      assert.equal(cell('gpt-6.1-terra', 'max').rows.quality, 'benchmarks.20261201-1');
      // The second replacement of the same row was refused, so it is a conflict of the new value; nothing else of that cell is.
      assert.deepEqual(bughunt.conflicts.filter((c) => c.model === 'gpt-6.1-terra'), [{ model: 'gpt-6.1-terra', effort: 'max', metric: 'planted bugs fixed', used: 'benchmarks.20261201-1', other: 'benchmarks.20261201-6' }]);
      // No replaces: the first value stays, and the new row is listed as differing.
      assert.equal(cell('gpt-6.1-sol', 'high').quality, 36.5);
      assert.deepEqual(bughunt.conflicts.filter((c) => c.model === 'gpt-6.1-sol'), [{ model: 'gpt-6.1-sol', effort: 'high', metric: 'planted bugs fixed', used: 'benchmarks-1272', other: 'benchmarks.20261201-2' }]);
      // Another effort is another cell, not a replacement; an unverified row replaces nothing.
      assert.equal(cell('gpt-6.1-sol', 'max').quality, 44.3);
      assert.equal(cell('gpt-6.1-sol', 'xhigh').quality, 60);
      assert.ok(!rowById('bm-1204').superseded);
      assert.equal(cell('gemini-4-carbon-medium', 'medium').quality, 56);
      // The data as it was before this import: the earlier value, and no new row.
      const before = { batches: 3, amendments: 0 };
      assert.deepEqual(dataState(), { batches: 4, amendments: 1 });
      assert.ok(!rowById('bm-1254', before).superseded);
      assert.equal(rowById('bmd-1', before), null);
      const then = buildMeasures(undefined, allRows(before)).boards.bughunt;
      assert.equal(then.cells.find((c) => c.model === 'gpt-6.1-terra' && c.effort === 'max').quality, 40.7);
      assert.equal(then.best, 56);
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a new model sets a board\'s best on the committed data: depth data leaves the picks and the guide as they are; --sync moves scores and ladders, and the guide passes once the picks are settled', () => {
  const dir = scratch();
  try {
    const models = join(dir, 'models');
    cpSync(MODELS, models, { recursive: true });
    const doc = join(dir, 'AUTHORING.md');
    copyFileSync(join(ROOT, 'docs', 'AUTHORING.md'), doc);
    const env = { ...process.env, SWARM_MODELS_DIR: models, SWARM_MODEL_CATALOG: novaCatalog(dir) };
    const kept = ['picks.json', 'guide.md'].map((f) => join(models, f)).concat(doc);
    const bytes = () => kept.map((f) => readFileSync(f, 'utf8'));
    const before = bytes();
    const was = readJson(join(models, 'picks.json'));
    const hunt = { benchmark: 'Bug Hunt Bench 105', task_kind: 'implement', effort: 'max' };
    writeFileSync(join(dir, 'new.jsonl'), [
      novaRow('benchmarks.20261201-1', { ...hunt, metric: 'planted bugs fixed', value: 70, unit: 'bugs' }),
      novaRow('benchmarks.20261201-2', { ...hunt, metric: 'estimated or billed cost per run', value: 5, unit: 'USD' }),
      novaRow('benchmarks.20261201-3', { ...hunt, metric: 'wall time per run', value: 30, unit: 'minutes' }),
    ].join('\n'));
    const run = (cli, args) => spawnSync(process.execPath, [cli, ...args], { env, encoding: 'utf8' });
    const imported = run(DATA_CLI, ['import', '--from', join(dir, 'new.jsonl'), '--date', '2026-12-01', '--cite', 'benchmarks.20261201=bmd']);
    assert.equal(imported.status, 0, imported.stderr);
    const measures = readJson(join(models, 'measures.json'));
    assert.equal(measures.boards.bughunt.best, 70);
    assert.equal(measures.boards.bughunt.cells[0].model, 'gpt-7-nova');

    // Depth data: nothing of the guide is written, and it still checks, against the data the picks were made from.
    const check = run(GUIDE_CLI, ['--check', '--doc', doc]);
    assert.equal(check.status, 0, check.stdout + check.stderr);
    assert.match(check.stdout, new RegExp(`^the picks are of the data's first ${was.data.batches} batch\\(es\\) and ${was.data.amendments} amendment\\(s\\), and it now has ${was.data.batches + 1} and `, 'm'));
    assert.match(check.stdout, /^ok: \d+ rows cited/m);
    const drift = run(GUIDE_CLI, ['--drift', '--doc', doc]);
    assert.equal(drift.status, 0, drift.stdout + drift.stderr);
    assert.match(drift.stdout, /^moved: implement \w+: \S+ \S+ on bughunt Q\d+ E\d+ S\d+.*, was Q\d+ E\d+ S\d+$/m);
    assert.match(drift.stdout, /^moved: ladder bughunt \S+: [\d -]+, was [\d -]+$/m);
    assert.match(drift.stdout, /^would fail: check 3: .* under Q7, with no despite$/m);
    assert.match(drift.stdout, /nothing written$/m);
    assert.deepEqual(bytes(), before);
    const childEnv = { SWARM_MODELS_DIR: models, SWARM_MODEL_CATALOG: env.SWARM_MODEL_CATALOG };
    const shown = swarm(['models', '--kind', 'implement'], childEnv);
    assert.match(shown.stdout, /^The picks are of \d{4}-\d\d-\d\d, before the newest rows \(data of 2026-12-01\)/);
    assert.match(shown.stdout, /\n {2}gpt-7-nova\s+max\s+10 /);
    assert.equal(JSON.parse(swarm(['models', '--kind', 'review', '--json'], childEnv).stdout).picksBehind.slice(0, 13), 'The picks are');

    // Depth update: the sync moves every derived field, ladders with them, and names the picks that no longer pass.
    const sync = run(GUIDE_CLI, ['--sync', '--doc', doc]);
    assert.equal(sync.status, 1, sync.stdout + sync.stderr);
    assert.match(sync.stdout, /^check 3: .* under Q7, with no despite$/m);
    assert.doesNotMatch(sync.stdout, /^check [^3]/m, 'only the picks the new best made unacceptable fail');
    const picks = readJson(join(models, 'picks.json'));
    assert.deepEqual(picks.data, { batches: was.data.batches + 1, amendments: was.data.amendments });
    assert.equal(picks.asOf, '2026-12-01');
    const ladder = picks.ladders.find((l) => l.board === 'bughunt');
    assert.notDeepEqual(ladder.q, was.ladders.find((l) => l.board === 'bughunt' && l.model === ladder.model).q);
    assert.deepEqual(picks.kinds.map((k) => [k.kind, k.variant, ...['quality', 'economical', 'fastest', 'weak'].map((c) => (k[c]?.cells ?? []).map((x) => `${x.model} ${x.effort}`))]),
      was.kinds.map((k) => [k.kind, k.variant, ...['quality', 'economical', 'fastest', 'weak'].map((c) => (k[c]?.cells ?? []).map((x) => `${x.model} ${x.effort}`))]), 'the sync adds, drops and moves no pick');
    // The review settles each one (here: kept, with the reason), and the guide then renders and passes.
    for (const k of picks.kinds) {
      for (const col of ['quality', 'economical', 'fastest']) {
        for (const c of k[col]?.cells ?? []) if (c.board && !c.aside && !c.despite && (c.q < picks.acceptable || c.dominated)) c.despite = 'gpt-7-nova set the board\'s best (bmd-1); kept until reviewed';
      }
    }
    writeFileSync(join(models, 'picks.json'), `${JSON.stringify(picks, null, 1)}\n`);
    const settled = run(GUIDE_CLI, ['--write', '--doc', doc]);
    assert.equal(settled.status, 0, settled.stdout + settled.stderr);
    assert.match(settled.stdout, /^ok: \d+ rows cited/m);
    assert.doesNotMatch(settled.stdout, /the picks are of the data's first/);
    assert.notEqual(readFileSync(doc, 'utf8'), before[2]);
    assert.ok(existsSync(join(models, 'data', 'rows', '2026-12-01', 'benchmarks.20261201.jsonl.gz')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
