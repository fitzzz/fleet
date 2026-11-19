// The model research data (D103, D104, D110, D111): the committed batches and their manifest, whatever a later run
// appended; the first run's 16 batches and the measures the reference measure2.py gave them, as a frozen reference;
// import, export, families, replacements and amendments on a small fixture; the swarm models lookups; and a new
// model's rows landing on a copy of the committed data, at depth data and through a pick update.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { FAMILIES, allRows, buildIndex, buildMeasures, citeCodes, dataState, exportRows, familyOf, importRows, manifest, rowById, rows } from '../src/model-data.mjs';
import { tempDir } from './tmp.mjs';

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

const scratch = () => tempDir('md');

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

// The first run's rows as they were stored (no amendment applied), scored on the boards of version 2: the frozen
// input of the reference comparison. Later batches, amendments and boards do not reach it.
let firstRun = null;
const firstRunMeasures = () => {
  firstRun ??= buildMeasures(readJson(join(FIXTURE, 'boards.json')), (function* stored() {
    for (const b of readJson(join(MODELS, 'data', 'MANIFEST.json')).batches.slice(0, FIRST)) for (const line of batchLines(b).lines) yield JSON.parse(line);
  })());
  return firstRun;
};

// The reference is measure2.py's output (the plan's seed/measures.expected.json). It is compared as parsed values, not
// bytes: Python writes 8.0 where JavaScript writes 8.
test('the first run\'s rows give every board and cell of the reference implementation, value for value and in its order', () => {
  const got = firstRunMeasures();
  const want = readJson(join(FIXTURE, 'measures.expected.json'));
  assert.equal(got.schema, 2);
  assert.equal(want.schema, 2);
  assert.deepEqual(Object.keys(got.boards), Object.keys(want.boards));
  for (const [id, w] of Object.entries(want.boards)) assert.deepEqual(got.boards[id], w, id);
  assert.equal(Object.values(got.boards).reduce((n, b) => n + b.cells.length, 0), 899);
  // The fixture boards are the committed ones until a later run adds a board.
  assert.deepEqual(readJson(join(FIXTURE, 'boards.json')).boards.map((b) => b.id), readJson(join(MODELS, 'boards.json')).boards.slice(0, 22).map((b) => b.id));
});

test('test vectors of the measures, on the first run\'s rows: values, the step from medium, the cell that beats it, Q E S', () => {
  const { boards } = firstRunMeasures();
  const cell = (board, model, effort) => boards[board].cells.find((c) => c.model === model && c.effort === effort);
  assert.deepEqual([boards.bughunt.best, boards.bughunt.medianCost, boards.bughunt.medianMinutes, boards.bughunt.cells.length], [58, 11.245, 39.1, 88]);
  assert.deepEqual([boards['aa-index'].best, boards['aa-index'].medianCost, boards['aa-index'].medianMinutes, boards['aa-index'].cells.length], [64.5636, 2.45844, 9.55181, 62]);
  assert.deepEqual(boards['aa-index'].axes, ['quality', 'cost', 'minutes']);
  assert.deepEqual(boards.gdpval.axes, ['quality']);
  assert.deepEqual(boards.argo.axes, ['quality', 'cost']);
  const pick = (c) => ({ family: c.family, quality: c.quality, cost: c.cost, minutes: c.minutes, tokens: c.tokens, qes: [c.q, c.e, c.s, c.sum], step: c.step, dominatedBy: c.dominatedBy });
  const vectors = [
    // The Slopalytics numbers Fitz quoted: Opus 5.5 medium 48.2, $2.45 a task, 43.8k tokens, 7 min 7 s.
    ['aa-index', 'claude-opus-5-5', 'medium', { family: 'claude-opus-5-5', quality: 48.2081, cost: 2.45109, minutes: 7.119, tokens: 43816.5, qes: [7, 5, 5, 17], step: null, dominatedBy: false }],
    // Medium to high: +3.6 for 1.4x the dollars and 1.3x the minutes; Fable 5.2 low beats it on all three.
    ['aa-index', 'claude-opus-5-5', 'high', { family: 'claude-opus-5-5', quality: 51.836, cost: 3.46466, minutes: 9.499, tokens: 60071, qes: [8, 5, 5, 18], step: { points: 3.6279, cost: 1.41352, time: 1.33432 }, dominatedBy: { model: 'claude-fable-5-2', effort: 'low' } }],
    ['aa-index', 'claude-opus-5-5', 'max', { family: 'claude-opus-5-5', quality: 59.106, cost: 10.0364, minutes: 25.025, tokens: 173313, qes: [9, 3, 4, 16], step: { points: 10.8979, cost: 4.09467, time: 3.51524 }, dominatedBy: { model: 'claude-fable-5-2', effort: 'high' } }],
    ['aa-index', 'claude-fable-5-2', 'low', { family: 'claude-fable-5-2', quality: 53.9249, cost: 3.09724, minutes: 6.168, tokens: 35860.2, qes: [8, 5, 6, 19], step: { points: -2.4834, cost: 0.814504, time: 0.800623 }, dominatedBy: false }],
    ['aa-index', 'gpt-6.1-sol', 'medium', { family: 'gpt-6.1-sol', quality: 46.3469, cost: 0.35939, minutes: 4.235, tokens: 13518.3, qes: [7, 8, 6, 21], step: null, dominatedBy: false }],
    // A board whose rows are fractions: scale 100 gives percent.
    ['tb4-aa', 'claude-opus-5-5', 'low', { family: 'claude-opus-5-5', quality: 31.3131, cost: 2.07765, minutes: 5.887, tokens: 37782.5, qes: [5, 6, 7, 18], step: { points: -21.2122, cost: 0.513891, time: 0.478929 }, dominatedBy: { model: 'muse-ember-1.0', effort: 'max' } }],
    ['bughunt', 'gpt-6.1-terra', 'max', { family: 'gpt-6.1-terra', quality: 40.7, cost: 3.88, minutes: 37.3, tokens: null, qes: [7, 7, 5, 19], step: { points: 33.4, cost: 12.5161, time: 3.88542 }, dominatedBy: false }],
    ['bughunt', 'claude-fable-5-2', 'medium', { family: 'claude-fable-5-2', quality: 41.5, cost: 26.55, minutes: 19.8, tokens: null, qes: [7, 4, 6, 17], step: null, dominatedBy: false }],
    ['bughunt', 'gpt-5.6-sol', 'max', { family: 'gpt-5.6-sol', quality: 43.5, cost: 95.35, minutes: 253.1, tokens: null, qes: [8, 2, 2, 12], step: { points: 14.5, cost: 6.04629, time: 5.31723 }, dominatedBy: { model: 'gemini-4-carbon-high', effort: 'high' } }],
    // agy's ids carry the effort: one family, and its high steps from its medium.
    ['bughunt', 'gemini-4-carbon-medium', 'medium', { family: 'gemini-4-carbon', quality: 56, cost: 24.95, minutes: 81.1, tokens: null, qes: [10, 4, 4, 18], step: null, dominatedBy: false }],
    // A cell without an axis its board has is neither dominated nor not.
    ['theo-8pr', 'gpt-6-astra', 'xhigh', { family: 'gpt-6-astra', quality: 14, cost: 20.69, minutes: null, tokens: null, qes: [4, 6, null, null], step: null, dominatedBy: null }],
    ['argo', 'claude-fable-5-2', 'xhigh', { family: 'claude-fable-5-2', quality: 70.2, cost: 13.32, minutes: null, tokens: null, qes: [10, 3, null, null], step: null, dominatedBy: false }],
    ['livebench-data', 'gpt-6.1-terra', null, { family: 'gpt-6.1-terra', quality: 82.3, cost: null, minutes: null, tokens: null, qes: [10, null, null, null], step: null, dominatedBy: { model: 'gpt-6-astra', effort: null } }],
  ];
  for (const [board, model, effort, want] of vectors) {
    const c = cell(board, model, effort);
    assert.ok(c, `${board} ${model} ${effort}`);
    assert.deepEqual(pick(c), want, `${board} ${model} ${effort}`);
  }
  const carbon = boards.bughunt.cells.find((c) => c.model === 'gemini-4-carbon-high');
  assert.deepEqual([carbon.family, carbon.step], ['gemini-4-carbon', { points: 1.3, cost: 1.25531, time: 1.40567 }]);
  // Exact ties round to even, as the reference's Python does: 231800.5 tokens is 231800.
  assert.equal(boards['tb4-aa'].cells[13].tokens, 231800);
  assert.equal(boards['tbscience-aa'].cells[11].tokens, 108648);
});

// A board of made-up rows, for the rules no committed cell shows on its own.
test('buildMeasures: family, step, the cell that beats it and its tie-break, the sort, scale, seconds, tokens, conflicts and rounding', () => {
  const board = { id: 't', name: 'T', benchmark: 'T Bench', match: 'exact', what: 'w', unit: '%', scale: 100, decimals: 1, efforts: 'all', quality: 'score', cost: 'cost', time: 'time', timeUnit: 's', tokens: 'tokens', per: 'task', extra: ['note'], caveat: 'c' };
  let n = 0;
  const rows = [];
  const add = (model, effort, metric, value, more = {}) => rows.push({ id: `t-${++n}`, model_id: model, effort, benchmark: 'T Bench', metric, value, check: 'ok', ...more });
  const cell = (model, effort, score, cost, seconds, tokens) => {
    add(model, effort, 'score', score);
    if (cost !== undefined) add(model, effort, 'cost', cost);
    if (seconds !== undefined) add(model, effort, 'time', seconds);
    if (tokens !== undefined) add(model, effort, 'tokens', tokens);
  };
  cell('m', 'medium', 0.5, 2, 600, 1000);
  cell('m', 'high', 0.6, 4, 900, 231800.5);
  cell('m', 'low', 0.3, 1, 423.75);
  cell('m', 'ultra', 0.2, 9, 6000);
  cell('m', null, 0.1);
  cell('agy-x-medium', 'medium', 0.55, 3, 1200);
  cell('agy-x-high', 'high', 0.61, 3, 1200);
  // Two cells beat m high on every axis: the better scoring one is named.
  cell('n', 'max', 0.6, 3, 900);
  cell('o', 'max', 0.62, 4, 900);
  add('m', 'medium', 'score', 0.45); // a second value for the same cell: a conflict, the first stays
  add('m', 'medium', 'note', 7);
  add('m', 'medium', 'score', 0.9, { check: 'wrong' }); // not ok: not read
  add('m', 'medium', 'score', 0.9, { superseded: 't-99' });
  add('m', 'medium', 'score', true); // not a number
  add(null, 'medium', 'score', 0.9);
  const got = buildMeasures([board], rows).boards.t;
  const by = (model, effort) => got.cells.find((c) => c.model === model && c.effort === effort);
  assert.deepEqual(got.cells.map((c) => `${c.model} ${c.effort}`), ['agy-x-medium medium', 'agy-x-high high', 'm low', 'm medium', 'm high', 'm ultra', 'm null', 'n max', 'o max']);
  assert.deepEqual(got.axes, ['quality', 'cost', 'minutes']);
  assert.equal(got.best, 62);
  assert.deepEqual(got.conflicts, [{ model: 'm', effort: 'medium', metric: 'score', used: 't-1', other: `t-${n - 5}` }]);
  const medium = by('m', 'medium');
  assert.deepEqual([medium.quality, medium.cost, medium.minutes, medium.tokens, medium.step, medium.extra], [50, 2, 10, 1000, null, { note: { value: 7, row: `t-${n - 4}` } }]);
  assert.deepEqual(medium.rows, { quality: 't-1', cost: 't-2', time: 't-3', tokens: 't-4' });
  // 423.75 s is 7.0625 min, and 231800.5 has seven digits: both are exact ties, rounded to the even digit.
  assert.equal(by('m', 'low').minutes, 7.062);
  assert.equal(by('m', 'high').tokens, 231800);
  assert.deepEqual(by('m', 'high').step, { points: 10, cost: 2, time: 1.5 });
  assert.deepEqual(by('m', 'low').step, { points: -20, cost: 0.5, time: 0.7062 });
  assert.deepEqual(by('m', null).step, { points: -40, cost: null, time: null });
  assert.equal(by('agy-x-high', 'high').family, 'agy-x');
  assert.deepEqual(by('agy-x-high', 'high').step, { points: 6, cost: 1, time: 1 });
  assert.deepEqual(by('m', 'high').dominatedBy, { model: 'o', effort: 'max' });
  assert.deepEqual(by('n', 'max').dominatedBy, false, 'o scores more but costs more: neither beats the other');
  assert.deepEqual(by('agy-x-medium', 'medium').dominatedBy, { model: 'agy-x-high', effort: 'high' }, 'n max beats it too, and agy-x high scores more');
  assert.equal(by('m', null).dominatedBy, null);
  assert.deepEqual([medium.q, medium.e, medium.s, medium.sum], [8, 6, 6, 20]);
  assert.equal(by('m', null).sum, null);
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

test('swarm models <id> shows score · $ · min per board and effort, prices, a scheduled change, and picks; aliases resolve', () => {
  const dir = fixtureFolder({ seed: true });
  try {
    const env = { SWARM_MODELS_DIR: dir };
    const carbon = swarm(['models', 'gemini-4-carbon-high'], env);
    assert.equal(carbon.status, 0, carbon.stderr);
    assert.match(carbon.stdout, /\n {2}Bug Hunt \(bughunt\) .* 57\.3 · \$31\.32 · 114m\n/);
    assert.match(carbon.stdout, /API standard input price, scheduled: 4 USD\/1M tokens {2}ve-605/);
    assert.match(carbon.stdout, /scheduled 2026-12-01: Gemini 4 Carbon API input and output prices double .* \(ve-605, ve-607\)/);
    const opus = swarm(['models', 'opus'], env);
    assert.match(opus.stdout, /^claude-opus-5-5 {2}\(claude\), asked as opus/);
    assert.match(opus.stdout, /API input price: 4 USD\/1M tokens {2}ve-159/);
    assert.match(opus.stdout, /\nStart pick for:/);
    const json = JSON.parse(swarm(['models', 'claude-sonnet-5-5', '--json'], env).stdout);
    assert.equal(json.runner, 'claude');
    assert.deepEqual(json.boards.find((b) => b.id === 'theo-8pr').efforts.max.q, 10);
    assert.deepEqual(Object.keys(json.picks), ['start', 'stepUp', 'cheaper', 'avoid']);
    const unknown = swarm(['models', 'gpt-99'], env);
    assert.equal(unknown.status, 1);
    assert.match(unknown.stderr, /unknown model "gpt-99"/);
    const two = swarm(['models', 'opus', '--gaps'], env);
    assert.equal(two.status, 1);
    assert.match(two.stderr, /give one of --summary, --kind, --row, --gaps or a model id/);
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
    assert.match(text, /\n {2}Bug Hunt \(bughunt\) /);
    // The command the merge uses to see the rule's family per row.
    const family = spawnSync(process.execPath, [DATA_CLI, 'family', '--rows', join(dir, 'new.jsonl')], { encoding: 'utf8' });
    assert.equal(family.stdout.split('\n')[1], 'vendors.20261201-1\tprice');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Our own eval's boards (swarm-model-evals, BUILD item 16; the contest's place a board of its own, D130): rows as its rows.mjs writes them.
const OWN_BOARDS = { 'own-judge': 'judge', 'own-judge-handon': 'judge', 'own-verify': 'verify', 'own-extract': 'extract', 'own-browser': 'browser', 'own-largerepo': 'large-repo', 'own-contest': 'plan', 'own-contest-place': 'plan' };
const ownRow = (n, model, effort, benchmark, metric, value, more = {}) => withFamily({
  id: `own-evals.20261120-${n}`, source: 'own-evals', url: null, captured: '2026-11-20', model_named: model, model_id: model, effort, metric, value,
  unit: '%', better: 'higher', benchmark, task_kind: 'judge', evidence: '~/eval/runs/rows/t1a/x.json', how: 'computed',
  note: '28 of 30 items; one pass; 90% interval 60 to 80', check: 'ok', ...more,
});
// rows.mjs sets each row's family itself, the one the rule gives (checked above for every metric of the boards).
const withFamily = (row) => ({ ...row, family: familyOf(row) });

test('our own eval\'s boards: spot boards matched exactly, their rows land as cells, families by the rule, and quota rows reach swarm models <id>', () => {
  const committed = readJson(join(MODELS, 'boards.json'));
  for (const [id, kind] of Object.entries(OWN_BOARDS)) {
    const b = committed.boards.find((x) => x.id === id);
    assert.ok(b, id);
    assert.equal(b.match, 'exact');
    assert.equal(b.efforts, 'some');
    assert.equal(b.unit, '%');
    assert.match(b.benchmark, /^swarm eval v1: /);
    assert.match(b.caveat, /a cell is known to about 15 points/);
    assert.ok(committed.kinds[kind].spot.includes(id), `${id} is a spot board of ${kind}`);
    assert.ok(!committed.kinds[kind].ladder.includes(id));
    // Every metric the board reads is in the family the import's rule gives it, so a row of the eval lands where it should.
    const fam = (metric, unit) => familyOf({ metric, unit });
    assert.equal(fam(b.quality, '%'), 'quality', `${id} ${b.quality}`);
    for (const m of b.extra) assert.equal(fam(m, '%'), 'quality', `${id} ${m}`);
    assert.equal(fam(b.cost, 'USD'), 'cost');
    assert.equal(fam(b.time, 'minutes'), 'time');
    assert.equal(fam(b.tokens, 'tokens'), 'tokens');
  }
  for (const m of ['weekly limit use per $100 of API-equivalent work', 'weekly Fable limit use per $100 of API-equivalent work', 'weekly limit points per good result, judge pick']) assert.equal(familyOf({ metric: m, unit: 'percent points' }), 'quota', m);
  // No other board moved: past the eval's own, every kind's lists are those of the last commit (committed, the own boards
  // are in HEAD too, so they are left out on both sides).
  const before = JSON.parse(execFileSync('git', ['show', 'HEAD:models/boards.json'], { cwd: ROOT, encoding: 'utf8' }));
  const others = (ids) => ids.filter((id) => !(id in OWN_BOARDS));
  for (const [kind, lists] of Object.entries(before.kinds)) for (const [list, ids] of Object.entries(lists)) assert.deepEqual(others(committed.kinds[kind][list]), others(ids), `${kind} ${list}`);

  const dir = scratch();
  try {
    copyFileSync(join(MODELS, 'boards.json'), join(dir, 'boards.json'));
    const env = { SWARM_MODELS_DIR: dir, SWARM_MODEL_CATALOG: join(MODELS, 'catalog.json') };
    const judge = 'swarm eval v1: judge pick';
    writeFileSync(join(dir, 'own.jsonl'), [
      ownRow(11, 'gpt-6.1-sol', 'medium', judge, 'sets judged right', 70),
      ownRow(12, 'gpt-6.1-sol', 'medium', judge, 'cost per set', 0.42, { unit: 'USD', better: 'lower' }),
      ownRow(13, 'gpt-6.1-sol', 'medium', judge, 'wall duration per set', 3.5, { unit: 'minutes', better: 'lower' }),
      ownRow(14, 'gpt-6.1-sol', 'medium', judge, 'flawed entry wins or ties', 25, { better: 'lower' }),
      ownRow(15, 'gpt-6.1-sol', 'high', judge, 'sets judged right', 80),
      ownRow(16, 'gemini-4-carbon-medium', 'medium', judge, 'sets judged right', 60),
      ownRow(17, 'gpt-6.1-sol', 'medium', 'swarm eval v1: extract (fast tier)', 'exact answers', 90, { task_kind: 'extract' }),
      ownRow(18, 'gpt-6.1-sol', 'medium', 'swarm eval v1: verify', 'right verdicts', 75, { task_kind: 'verify' }),
    ].map((r) => JSON.stringify(r)).join('\n'));
    writeFileSync(join(dir, 'quota.jsonl'), [
      ownRow(21, 'gpt-6.1-sol', null, 'swarm eval v1: block meter readings', 'weekly limit use per $100 of API-equivalent work', 21.5, { id: 'r2-quota-units.20261120-21', unit: 'percent points per $100', better: null, task_kind: null, note: 'account codex:fitz@relfi.co; gauge 7d' }),
      ownRow(22, 'gpt-6.1-sol', 'medium', judge, 'weekly limit points per good result, judge pick', 0.13, { id: 'r2-quota-units.20261120-22', unit: 'percent points', better: 'lower' }),
    ].map((r) => JSON.stringify(r)).join('\n'));
    for (const [file, prefix, code] of [['own.jsonl', 'own-evals.20261120', 'oe'], ['quota.jsonl', 'r2-quota-units.20261120', 'r2qe']]) {
      const cli = spawnSync(process.execPath, [DATA_CLI, 'import', '--from', join(dir, file), '--date', '2026-11-20', '--cite', `${prefix}=${code}`], { env: { ...process.env, ...env }, encoding: 'utf8' });
      assert.equal(cli.status, 0, cli.stderr);
      assert.doesNotMatch(cli.stdout, /flagged:/);
    }
    const measures = readJson(join(dir, 'measures.json')).boards;
    const cells = (id) => measures[id].cells.map((c) => `${c.model} ${c.effort} ${c.quality}`);
    assert.deepEqual(cells('own-judge'), ['gemini-4-carbon medium 60', 'gpt-6.1-sol medium 70', 'gpt-6.1-sol high 80'].map((s) => s.replace('gemini-4-carbon medium', 'gemini-4-carbon-medium medium')));
    const sol = measures['own-judge'].cells.find((c) => c.model === 'gpt-6.1-sol' && c.effort === 'medium');
    assert.deepEqual([sol.cost, sol.minutes, sol.extra['flawed entry wins or ties'].value], [0.42, 3.5, 25]);
    assert.equal(sol.step, null);
    assert.equal(measures['own-judge'].cells.find((c) => c.effort === 'high').step.points, 10);
    assert.deepEqual(cells('own-verify'), ['gpt-6.1-sol medium 75']);
    // The fast tier's row is kept but takes no cell on the extract board.
    assert.deepEqual(cells('own-extract'), []);
    const kind = swarm(['models', '--kind', 'judge', '--all'], env);
    assert.equal(kind.status, 0, kind.stderr);
    assert.match(kind.stdout, /Own eval: judge pick/);
    const one = swarm(['models', 'gpt-6.1-sol'], env);
    assert.equal(one.status, 0, one.stderr);
    assert.match(one.stdout, /Own eval: judge pick \(own-judge\)/);
    assert.match(one.stdout, /weekly limit use per \$100 of API-equivalent work: 21\.5 percent points per \$100 {2}r2qe-21/);
    assert.match(one.stdout, /weekly limit points per good result, judge pick \(medium\): 0\.13 percent points {2}r2qe-22/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// D130: the contest's hazards were read by other readers for each runner, so that board compares within one runner.
test('a board with compare: runner sets a cell only against cells of its own runner; the hazards board is one, the place board is not', () => {
  const board = { id: 't', name: 'T', benchmark: 'T Bench', match: 'exact', what: 'w', unit: '%', scale: 1, decimals: 1, efforts: 'some', quality: 'score', cost: 'cost', time: 'time', timeUnit: 'minutes', per: 'entry', extra: [], caveat: 'c' };
  let n = 0;
  const made = [];
  const cell = (model, effort, score, cost, minutes) => {
    for (const [metric, value] of [['score', score], ['cost', cost], ['time', minutes]]) made.push({ id: `t-${++n}`, model_id: model, effort, benchmark: 'T Bench', metric, value, check: 'ok' });
  };
  cell('claude-fable-5-2', 'low', 53, 2.1, 2.4);
  cell('claude-fable-5-2', 'medium', 26, 2.7, 3.3);
  cell('gemini-4-carbon-medium', 'medium', 49, 2.6, 20);
  cell('gemini-4-carbon-high', 'high', 48, 4, 21);
  cell('not-in-the-catalog', 'medium', 10, 9, 30);
  const beaten = (b) => Object.fromEntries(buildMeasures([b], made).boards.t.cells.map((c) => [`${c.model} ${c.effort}`, c.dominatedBy && `${c.dominatedBy.model} ${c.dominatedBy.effort}`]));
  const open = buildMeasures([board], made).boards.t;
  assert.equal('compare' in open, false);
  assert.deepEqual(beaten(board), {
    'claude-fable-5-2 low': false, 'claude-fable-5-2 medium': 'claude-fable-5-2 low', 'gemini-4-carbon-medium medium': 'claude-fable-5-2 low',
    'gemini-4-carbon-high high': 'claude-fable-5-2 low', 'not-in-the-catalog medium': 'claude-fable-5-2 low',
  });
  const within = { ...board, compare: 'runner' };
  assert.equal(buildMeasures([within], made).boards.t.compare, 'runner');
  assert.deepEqual(beaten(within), {
    'claude-fable-5-2 low': false, 'claude-fable-5-2 medium': 'claude-fable-5-2 low', 'gemini-4-carbon-medium medium': false,
    'gemini-4-carbon-high high': 'gemini-4-carbon-medium medium', 'not-in-the-catalog medium': false,
  });

  // The committed boards: hazards covered compares within a runner and says so; the place is its own board, of every runner.
  const boards = readJson(join(MODELS, 'boards.json')).boards;
  const hazards = boards.find((b) => b.id === 'own-contest');
  const place = boards.find((b) => b.id === 'own-contest-place');
  assert.equal(hazards.compare, 'runner');
  assert.match(hazards.caveat, /^Compare within one runner only: .*not comparable across vendors/);
  assert.doesNotMatch(hazards.what, /three other vendors/);
  assert.deepEqual([place.benchmark, place.quality, place.compare], [hazards.benchmark, 'head-to-head place', undefined]);
  assert.deepEqual(boards.filter((b) => b.compare).map((b) => b.id), ['own-contest']);
  // The two Carbon cells are no longer beaten by Fable 5.2 low, whose plans had other readers (oe-942520039972, oe-215255704281, oe-278106001140).
  const measured = readJson(join(MODELS, 'measures.json')).boards;
  const runner = (model) => (model.startsWith('claude-') ? 'claude' : model.startsWith('gpt-') ? 'codex' : model.startsWith('gemini-') ? 'agy' : 'muse');
  const carbon = measured['own-contest'].cells.filter((c) => c.family === 'gemini-4-carbon');
  assert.deepEqual(carbon.map((c) => [c.effort, c.dominatedBy]), [['medium', false], ['high', false]]);
  for (const c of measured['own-contest'].cells) if (c.dominatedBy) assert.equal(runner(c.dominatedBy.model), runner(c.model), `${c.model} ${c.effort}`);
  assert.equal(measured['own-contest'].compare, 'runner');
  const plan = swarm(['models', '--kind', 'plan']);
  assert.equal(plan.status, 0, plan.stderr);
  const hazardsTable = plan.stdout.slice(plan.stdout.indexOf('(own-contest):'));
  assert.match(hazardsTable, /Compare within one runner only/);
  assert.doesNotMatch(hazardsTable, /gemini-4-carbon-\S+ .* beaten by claude-/);
  // Each place is the contest's head-to-head place row, with the entry's own cost and time.
  for (const c of measured['own-contest-place'].cells) {
    assert.equal(rowById(c.rows.quality).metric, 'head-to-head place', c.model);
    const h = measured['own-contest'].cells.find((x) => x.model === c.model && x.effort === c.effort);
    assert.deepEqual([c.quality, c.cost, c.minutes], [h.extra['head-to-head place'].value, h.cost, h.minutes], `${c.model} ${c.effort}`);
  }
});

test('the hand-on board is a spot board of synthesize: swarm models --kind synthesize prints its cells and caveat', () => {
  const doc = readJson(join(MODELS, 'boards.json'));
  assert.deepEqual(doc.kinds.synthesize, { ladder: ['briefcase', 'gdpval'], near: [], spot: ['own-judge-handon'] });
  assert.deepEqual(doc.kinds.judge.spot, ['own-judge', 'own-judge-handon']);
  const got = swarm(['models', '--kind', 'synthesize']);
  assert.equal(got.status, 0, got.stderr);
  const board = got.stdout.slice(got.stdout.indexOf('Own eval: judge hand-on (own-judge-handon)'));
  assert.match(board, /^Own eval: judge hand-on \(own-judge-handon\): .* Top efforts only: cross-checks the model, says nothing about effort\./);
  assert.match(board, /a cell is known to about 15 points/);
  // The two cells the cheaper pick's comparison is between, with their dollars and minutes.
  const cells = readJson(join(MODELS, 'measures.json')).boards['own-judge-handon'].cells;
  for (const [model, effort] of [['claude-opus-5-5', 'medium'], ['gpt-6.1-sol', 'medium']]) {
    const c = cells.find((x) => x.model === model && x.effort === effort);
    assert.match(board, new RegExp(`${model.replace('.', '\\.')} +${effort} +${c.quality.toFixed(1)} +\\$${c.cost.toFixed(2)} `), `${model} ${effort}`);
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

test('a new model sets a board\'s best on the committed data: depth data leaves the picks and the guide as they are; --sync moves the cells it beats, and the guide passes once the picks are settled', () => {
  const dir = scratch();
  try {
    const models = join(dir, 'models');
    cpSync(MODELS, models, { recursive: true });
    const doc = join(dir, 'models.md');
    copyFileSync(join(ROOT, 'docs', 'authoring', 'models.md'), doc);
    const env = { ...process.env, SWARM_MODELS_DIR: models, SWARM_MODEL_CATALOG: novaCatalog(dir) };
    const kept = ['picks.json', 'guide.md'].map((f) => join(models, f)).concat(doc);
    const bytes = () => kept.map((f) => readFileSync(f, 'utf8'));
    const before = bytes();
    const was = readJson(join(models, 'picks.json'));
    const hunt = { benchmark: 'Bug Hunt Bench 105', task_kind: 'implement', effort: 'max' };
    writeFileSync(join(dir, 'new.jsonl'), [
      novaRow('benchmarks.20261201-1', { ...hunt, metric: 'planted bugs fixed', value: 70, unit: 'bugs' }),
      novaRow('benchmarks.20261201-2', { ...hunt, metric: 'estimated or billed cost per run', value: 1.5, unit: 'USD' }),
      novaRow('benchmarks.20261201-3', { ...hunt, metric: 'wall time per run', value: 20, unit: 'minutes' }),
    ].join('\n'));
    const run = (cli, args) => spawnSync(process.execPath, [cli, ...args], { env, encoding: 'utf8' });
    const imported = run(DATA_CLI, ['import', '--from', join(dir, 'new.jsonl'), '--date', '2026-12-01', '--cite', 'benchmarks.20261201=bmd']);
    assert.equal(imported.status, 0, imported.stderr);
    const measures = readJson(join(models, 'measures.json'));
    assert.equal(measures.boards.bughunt.best, 70);
    const nova = measures.boards.bughunt.cells.find((c) => c.model === 'gpt-7-nova');
    assert.deepEqual([nova.quality, nova.cost, nova.minutes, nova.q, nova.step, nova.dominatedBy], [70, 1.5, 20, 10, null, false]);

    // Depth data: nothing of the guide is written, and it still checks, against the data the picks were made from.
    const check = run(GUIDE_CLI, ['--check', '--doc', doc]);
    assert.equal(check.status, 0, check.stdout + check.stderr);
    assert.match(check.stdout, new RegExp(`^the picks are of the data's first ${was.data.batches} batch\\(es\\) and ${was.data.amendments} amendment\\(s\\), and it now has ${was.data.batches + 1} and `, 'm'));
    assert.match(check.stdout, /^ok: \d+ rows cited/m);
    const drift = run(GUIDE_CLI, ['--drift', '--doc', doc]);
    assert.equal(drift.status, 0, drift.stdout + drift.stderr);
    // Nova, on codex's runner, beats Sol 6.2 medium on Bug Hunt on every axis: its beatenBy moves in review's start
    // (D98, the review row of 2026-11-18). verify's step up no longer holds that cell: its merge check is Opus 5.5 high (D130).
    assert.match(drift.stdout, /^moved: review start cell \d+ \(gpt-6\.2-sol medium\) on bughunt: 45\.7 · \$3\.22 · 32m \(.*beaten by gpt-7-nova max\), was 45\.7 · \$3\.22 · 32m$/m);
    assert.doesNotMatch(drift.stdout, /^moved: verify /m);
    assert.match(drift.stdout, /^would fail: check 8: review start .*gpt-6\.2-sol medium.*: gpt-7-nova max beats it on every axis of bughunt, with no despite$/m);
    assert.match(drift.stdout, /nothing written$/m);
    assert.deepEqual(bytes(), before);
    const childEnv = { SWARM_MODELS_DIR: models, SWARM_MODEL_CATALOG: env.SWARM_MODEL_CATALOG };
    const shown = swarm(['models', '--kind', 'implement'], childEnv);
    assert.match(shown.stdout, /^The picks are of \d{4}-\d\d-\d\d, before the newest rows \(data of 2026-12-01\)/);
    assert.match(swarm(['models', 'gpt-7-nova'], childEnv).stdout, /\n {2}Bug Hunt \(bughunt\) .* 70\.0 · \$1\.50 · 20m\n/);
    assert.equal(JSON.parse(swarm(['models', '--kind', 'review', '--json'], childEnv).stdout).picksBehind.slice(0, 13), 'The picks are');
    // No pick names the new model yet, so a lead's view of the kind leaves it out; --all, which the re-run's proposer
    // and verifier read, has its cell.
    const novaIn = (...more) => JSON.parse(swarm(['models', '--kind', 'review', ...more, '--json'], childEnv).stdout).boards.flatMap((b) => b.cells).filter((c) => c.model === 'gpt-7-nova').map((c) => c.quality);
    assert.deepEqual(novaIn(), []);
    assert.deepEqual(novaIn('--all'), [70]);

    // Depth update: the sync moves every derived field and names the picks that no longer pass.
    const sync = run(GUIDE_CLI, ['--sync', '--doc', doc]);
    assert.equal(sync.status, 1, sync.stdout + sync.stderr);
    assert.match(sync.stdout, /^check 8: .* beats it on every axis of bughunt, with no despite$/m);
    assert.doesNotMatch(sync.stdout, /^check [^8]/m, 'only the picks the new model beats fail');
    const picks = readJson(join(models, 'picks.json'));
    assert.deepEqual(picks.data, { batches: was.data.batches + 1, amendments: was.data.amendments });
    assert.equal(picks.asOf, '2026-12-01');
    const sol = picks.kinds.find((k) => k.kind === 'review').start.cells.find((c) => c.model === 'gpt-6.2-sol');
    assert.deepEqual(sol.beatenBy, { model: 'gpt-7-nova', effort: 'max' });
    const columns = (k) => [k.kind, ...['start', 'stepUp', 'cheaper', 'avoid'].map((c) => (k[c]?.cells ?? []).map((x) => `${x.model} ${x.effort}`))];
    assert.deepEqual(picks.kinds.map(columns), was.kinds.map(columns), 'the sync adds, drops and moves no pick');
    // The review settles each one (here: kept, with the reason), and the guide then renders and passes.
    for (const k of picks.kinds) {
      for (const col of ['start', 'stepUp', 'cheaper']) {
        for (const c of k[col]?.cells ?? []) if (c.board && !c.aside && !c.despite && c.beatenBy) c.despite = 'gpt-7-nova set the board\'s best (bmd-1); kept until reviewed';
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

test('rows that end a step up\'s gain and a cheaper pick\'s saving: no written reason settles checks 6 and 7, and the guide put back as it was still checks, on the data its picks were made from (D116)', () => {
  const dir = scratch();
  try {
    const models = join(dir, 'models');
    cpSync(MODELS, models, { recursive: true });
    const doc = join(dir, 'models.md');
    copyFileSync(join(ROOT, 'docs', 'authoring', 'models.md'), doc);
    const env = { ...process.env, SWARM_MODELS_DIR: models };
    const kept = ['picks.json', 'guide.md'].map((f) => join(models, f)).concat(doc);
    const before = kept.map((f) => readFileSync(f, 'utf8'));
    const was = readJson(join(models, 'picks.json'));
    // Two picks of `general` on the index, each against another model's medium: a step up (Astra 6.2 over Sol 6.2 since
    // D139) and a cheaper cell.
    const general = was.kinds.find((k) => k.kind === 'general');
    const up = general.stepUp.cells.find((c) => c.vs);
    const cheap = general.cheaper.cells.find((c) => c.vs && c.vs.model !== c.model);
    const index = readJson(join(models, 'measures.json')).boards[up.board];
    const cell = (c) => index.cells.find((x) => x.model === c.model && x.effort === c.effort);
    assert.equal(cheap.board, up.board);
    assert.ok(up.delta.points > 0 && cheap.delta.cost < 1 && cheap.delta.time < 1, 'both hold on the data as it is');
    // New readings of the same measurements: the step up now scores a point under the cell it steps from, and the
    // cheaper cell costs and takes half as much again as the one it stands in for. A reading can be held more than
    // once (two gatherers of one source), so each import replaces the row the board reads now, until it reads the new one.
    const targets = [
      { of: up, axis: 'quality', row: 'quality', to: cell(up.vs).quality - 1 },
      { of: cheap, axis: 'cost', row: 'cost', to: cell(cheap.vs).cost * 1.5 },
      { of: cheap, axis: 'minutes', row: 'time', to: cell(cheap.vs).minutes * 1.5 },
    ];
    const run = (cli, args) => spawnSync(process.execPath, [cli, ...args], { env, encoding: 'utf8' });
    // The measures keep six significant digits.
    const near = (a, b) => Math.abs(a - b) <= 1e-4 * Math.abs(b);
    let batches = 0;
    let superseded = 0;
    for (let day = 1; day <= 6; day++) {
      const board = readJson(join(models, 'measures.json')).boards[up.board];
      const read = (c) => board.cells.find((x) => x.model === c.model && x.effort === c.effort);
      const lines = targets.filter((t) => !near(read(t.of)[t.axis], t.to)).map((t, i) => {
        const id = read(t.of).rows[t.row];
        const row = withDir(models, () => rowById(id));
        return JSON.stringify({ ...row, id: `artificialanalysis.2026120${day}-${i + 1}`, source: 'artificialanalysis', captured: `2026-12-0${day}`, value: row.value * (t.to / read(t.of)[t.axis]), replaces: id });
      });
      if (!lines.length) break;
      writeFileSync(join(dir, 'new.jsonl'), lines.join('\n'));
      const imported = run(DATA_CLI, ['import', '--from', join(dir, 'new.jsonl'), '--date', `2026-12-0${day}`, '--cite', `artificialanalysis.2026120${day}=aa${day}`]);
      assert.equal(imported.status, 0, imported.stdout + imported.stderr);
      batches += 1;
      superseded += (imported.stdout.match(/^superseded /gm) ?? []).length;
    }
    const moved = readJson(join(models, 'measures.json')).boards[up.board];
    for (const t of targets) assert.ok(near(moved.cells.find((x) => x.model === t.of.model && x.effort === t.of.effort)[t.axis], t.to), `${t.of.model} ${t.of.effort} ${t.axis} is the new reading`);

    // The sync copies the new values in and the two picks fail, each with the pick's name.
    const sync = run(GUIDE_CLI, ['--sync', '--doc', doc]);
    assert.equal(sync.status, 1, sync.stdout + sync.stderr);
    const esc = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const check6 = new RegExp(`^check 6: general stepUp cell \\d+ \\(${esc(`${up.model} ${up.effort}`)}\\) steps up and gains -(1(\\.0\\d*)?|0\\.9999\\d*) over ${esc(`${up.vs.model} ${up.vs.effort}`)}$`, 'm');
    const check7 = new RegExp(`^check 7: general cheaper cell \\d+ \\(${esc(`${cheap.model} ${cheap.effort}`)}\\) is neither cheaper nor faster than ${esc(`${cheap.vs.model} ${cheap.vs.effort}`)}$`, 'm');
    assert.match(sync.stdout, check6);
    assert.match(sync.stdout, check7);

    // A written reason on each changes nothing: checks 6 and 7 take none.
    const picks = readJson(join(models, 'picks.json'));
    for (const k of picks.kinds) {
      for (const col of ['stepUp', 'cheaper']) {
        for (const c of k[col]?.cells ?? []) Object.assign(c, { despite: 'kept until Fitz decides (aa1-1)', because: c.because ?? 'kept until Fitz decides (aa1-1)' });
      }
    }
    writeFileSync(join(models, 'picks.json'), `${JSON.stringify(picks, null, 1)}\n`);
    const noted = run(GUIDE_CLI, ['--write', '--doc', doc]);
    assert.equal(noted.status, 1, noted.stdout + noted.stderr);
    assert.match(noted.stdout, check6);
    assert.match(noted.stdout, check7);

    // Put off: the three files as they were before the run. The guide checks against the data its picks were made
    // from, the new rows stay imported, and the kind's view says the picks are older than its boards.
    kept.forEach((f, i) => writeFileSync(f, before[i]));
    const check = run(GUIDE_CLI, ['--check', '--doc', doc]);
    assert.equal(check.status, 0, check.stdout + check.stderr);
    assert.match(check.stdout, new RegExp(`^the picks are of the data's first ${was.data.batches} batch\\(es\\) and ${was.data.amendments} amendment\\(s\\), and it now has ${was.data.batches + batches} and ${was.data.amendments + superseded}:`, 'm'));
    assert.match(check.stdout, /^ok: \d+ rows cited/m);
    assert.deepEqual(readJson(join(models, 'measures.json')).boards[up.board], moved, 'the new readings stay in the measures');
    const view = JSON.parse(swarm(['models', '--kind', 'general', '--json'], { SWARM_MODELS_DIR: models }).stdout);
    assert.equal(view.picksBehind.slice(0, 13), 'The picks are');
    assert.deepEqual(view.picks.stepUp.cells.find((c) => c.model === up.model && c.effort === up.effort).delta, up.delta, 'the pick keeps the gain it was made with');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
