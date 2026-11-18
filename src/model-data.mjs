// The model research data (D103): every row gathered about the models the four CLIs run, kept as gzip batches under
// models/data/rows/<date>/ that are never rewritten, with MANIFEST.json, an append-only amendments.jsonl, and the two
// files made from them: index.json (row counts per model and effort) and measures.json (every model and effort on each
// board of boards.json with its measured values, D111). It imports nothing of the engine, so cli.mjs, the guide
// renderer and the research workflow can all use it.
//
//   node src/model-data.mjs import --from <rows.jsonl> --date <YYYY-MM-DD> [--notes <dir>] [--cite <prefix>=<code>]... [--evidence <dir>]
//     a row with no `family` gets one from familyOf; a checked row that `replaces` an earlier one supersedes it
//   node src/model-data.mjs build
//   node src/model-data.mjs family --rows <rows.jsonl>     prints each row's id and the family the rule gives it
//   node src/model-data.mjs export --to <file>
import { createHash } from 'node:crypto';
import { appendFileSync, closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { gunzipSync, gzipSync } from 'node:zlib';
import { readCatalog } from './models.mjs';

const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// The folder with boards.json, measures.json, picks.json, guide.md and data/. Read at each call, so a test can point it elsewhere.
export const modelsDir = () => process.env.SWARM_MODELS_DIR || join(PKG_ROOT, 'models');
const dataDir = () => join(modelsDir(), 'data');

// The cite code of each batch of the first research run (PLAN section 6.2). A later prefix names its own with --cite.
export const BUILTIN_CITES = {
  artificialanalysis: 'aa', benchmarks: 'bm', 'our-quality': 'oq', 'our-runs': 'or', 'r2-browser-low-medium': 'r2w',
  'r2-bughunt-merge-fix': 'r2b', 'r2-judge-verify-extract-public': 'r2j', 'r2-native-boards-and-zero-coverage': 'r2n',
  'r2-own-runs-matched-quality': 'r2o', 'r2-quota-units': 'r2q', 'r2-saved-cost-time-effort': 'r2c', 'r2-theo-evalboard-video': 'r2t',
  slopalytics: 'sl', vendors: 've', 'video-b': 'vb', video: 'vi',
};

export const KINDS = ['plan', 'implement', 'large-repo', 'review', 'verify', 'research', 'extract', 'judge', 'synthesize', 'browser', 'general'];
const CHECKS = ['ok', 'wrong', 'unverifiable', 'unchecked'];

// What a row's number is about. index.json counts rows per family, and the lookups read it: a model is measured when
// it has a `quality` row, and `swarm models <id>` lists its `price` and `quota` rows.
export const FAMILIES = ['quality', 'cost', 'time', 'tokens', 'price', 'quota', 'ops', 'meta'];

// The family of a row, from its metric and unit: the rule the first research run's merge used (its merge_rows.py),
// tried in this order, so later runs' rows land in the same families. What nothing else claims is a quality score.
export function familyOf(row) {
  const m = String(row.metric ?? '').toLowerCase();
  const u = String(row.unit ?? '').toLowerCase();
  const has = (...words) => words.some((w) => m.includes(w));
  if (has('credit', 'quota', 'weekly', 'allowance', 'five-hour', '5-hour', 'usage versus', 'subscription', 'reset', 'refresh') || /\bplans?\b/.test(m) || u.includes('credit') || u.includes('weekly limit')) return 'quota';
  if (has('price') || u.includes('/1m') || u.includes('per 1m') || m === 'cache hit discount') return 'price';
  if (['date', 'status', 'description', 'text', 'level'].includes(u) || !m || has('context window', 'context limit', 'maximum', 'knowledge cutoff', 'effort availability', 'effort advice', 'review behavior', 'catalog', 'default')) return 'meta';
  if (has('time', 'duration', 'speed', 'wall') || ['s', 'seconds', 'minutes', 'hours', 'tokens/s', '% faster'].includes(u) || u.startsWith('unspecified by site')) return 'time';
  if (u.startsWith('usd') || has('cost', 'spend')) return 'cost';
  if (u.includes('token') || has('token')) return 'tokens';
  if (has('failure rate', 'restart', 'retry', 'interruption', 'completion rate', 'agent count', 'turns', 'published runs', 'share', 'retry cohort', 'agents with recorded retries', 'lines of rust', 'cache read')) return 'ops';
  return 'quality';
}
const UNIT = { minutes: 1, s: 1 / 60, hours: 60 };

export class DataError extends Error {}

const readJsonOrNull = (path) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw new DataError(`${path}: ${e.message}`);
  }
};
const writeJson = (path, value, indent = 1) => writeFileSync(path, `${JSON.stringify(value, null, indent)}\n`);
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const splitId = (id) => /^(.+)-(\d+)$/.exec(String(id));

// --- Reading. The parsed batches are kept per folder, so a run of lookups unzips each batch once.
// A batch file never changes, but the manifest and amendments.jsonl may, so their sizes and times are part of the key.
let cache = { key: null };
const stamp = (path) => {
  try {
    const s = statSync(path, { bigint: true });
    return `${s.size}:${s.mtimeNs}`;
  } catch {
    return '-';
  }
};
const state = () => {
  const dir = dataDir();
  const key = `${dir}|${stamp(join(dir, 'MANIFEST.json'))}|${stamp(join(dir, 'amendments.jsonl'))}`;
  if (cache.key !== key) cache = { key, dir, manifest: undefined, amendments: undefined, batches: cache.dir === dir ? cache.batches : new Map() };
  return cache;
};

export function manifest() {
  const s = state();
  if (s.manifest === undefined) s.manifest = readJsonOrNull(join(s.dir, 'MANIFEST.json'));
  return s.manifest;
}

const batches = () => manifest()?.batches ?? [];

// { bm: 'benchmarks', ... } from the manifest.
export const citeCodes = () => Object.fromEntries(batches().map((b) => [b.cite, b.prefix]));

// How much data there is: MANIFEST.json and amendments.jsonl only grow, so the first `batches` batches with the first
// `amendments` corrections are the data as it was then. picks.json records this as `data`, and a reader given such a
// state (`at`) sees only that much.
export const dataState = () => {
  amendments();
  return { batches: batches().length, amendments: state().amendmentCount };
};

// The corrections of amendments.jsonl, by full row id, in file order; each knows its place in the file (`n`).
function amendments() {
  const s = state();
  if (s.amendments === undefined) {
    s.amendments = new Map();
    const path = join(s.dir, 'amendments.jsonl');
    const text = existsSync(path) ? readFileSync(path, 'utf8') : '';
    let n = 0;
    text.split('\n').forEach((line, i) => {
      if (!line.trim()) return;
      let a;
      try {
        a = JSON.parse(line);
      } catch (e) {
        throw new DataError(`${path} line ${i + 1}: ${e.message}`);
      }
      if (!a?.id || !a.field) throw new DataError(`${path} line ${i + 1}: an amendment needs an id and a field`);
      const id = fullId(a.id) ?? a.id;
      if (!s.amendments.has(id)) s.amendments.set(id, []);
      s.amendments.get(id).push({ ...a, n: n++ });
    });
    s.amendmentCount = n;
  }
  return s.amendments;
}

const amend = (row, at = null) => {
  const list = amendments().get(row.id);
  if (!list) return row;
  for (const a of list) if (!at || a.n < at.amendments) row[a.field] = a.now;
  return row;
};

// A short id (bm-1272) or a full one (benchmarks-1272) as the full id, or null when no batch has its prefix.
export function fullId(id) {
  const m = splitId(id);
  if (!m) return null;
  const all = batches();
  const byCite = all.find((b) => b.cite === m[1]);
  if (byCite) return `${byCite.prefix}-${m[2]}`;
  return all.some((b) => b.prefix === m[1]) ? `${m[1]}-${m[2]}` : null;
}

// The full id in short form, bm-1272, by its batch's cite code, else the built-in code of its prefix.
export function shortId(id) {
  const m = splitId(id);
  if (!m) return id;
  const code = batches().find((x) => x.prefix === m[1])?.cite ?? BUILTIN_CITES[m[1]];
  return code ? `${code}-${m[2]}` : id;
}

function batchLines(entry) {
  const s = state();
  const key = `${entry.file}|${entry.sha256}`;
  let got = s.batches.get(key);
  if (!got) {
    const path = join(s.dir, entry.file);
    let text;
    try {
      text = gunzipSync(readFileSync(path)).toString('utf8');
    } catch (e) {
      throw new DataError(`${path}: ${e.code === 'ENOENT' ? 'missing (it is listed in MANIFEST.json)' : e.message}`);
    }
    const lines = text.split('\n');
    if (lines.at(-1) === '') lines.pop();
    got = { lines, at: null };
    s.batches.set(key, got);
  }
  return got;
}

// Every row of one batch, amendments applied, in line order.
export function* rows(prefix, at = null) {
  const entry = batches().find((b) => b.prefix === prefix || b.cite === prefix);
  if (!entry) throw new DataError(`no batch "${prefix}" in ${join(dataDir(), 'MANIFEST.json')}`);
  for (const line of batchLines(entry).lines) yield amend(JSON.parse(line), at);
}

// Every row, batches in manifest order; with `at`, the data as it was at that state.
export function* allRows(at = null) {
  for (const b of batches().slice(0, at?.batches)) yield* rows(b.prefix, at);
}

// The price and quota rows of the vendors' own facts, from every batch that holds them: a row whose source is
// `vendors`, and the vendors and r2-quota-units batches of any run (vendors.20261113 as well as vendors).
const VENDOR_FACTS = ['vendors', 'vendors-b', 'r2-quota-units'];
export function* vendorFactRows() {
  for (const b of batches()) {
    const whole = VENDOR_FACTS.includes(b.prefix.replace(/\.\d{8}$/, ''));
    for (const line of batchLines(b).lines) {
      if (!line.includes('"price"') && !line.includes('"quota"')) continue;
      const row = amend(JSON.parse(line));
      if ((row.family === 'price' || row.family === 'quota') && (whole || row.source === 'vendors')) yield row;
    }
  }
}

// One row by a short or full id, amendments applied; null when unknown, or when it came after the state `at`.
export function rowById(id, at = null) {
  const full = fullId(id);
  if (!full) return null;
  const prefix = splitId(full)[1];
  const place = batches().findIndex((b) => b.prefix === prefix);
  if (at && place >= at.batches) return null;
  const entry = batches()[place];
  const batch = batchLines(entry);
  if (!batch.at) {
    batch.at = new Map();
    batch.lines.forEach((line, i) => {
      const quick = /^\{\s*"id"\s*:\s*"([^"\\]+)"/.exec(line)?.[1] ?? JSON.parse(line).id;
      batch.at.set(quick, i);
    });
  }
  const i = batch.at.get(full);
  return i === undefined ? null : amend(JSON.parse(batch.lines[i]), at);
}

export const boardsFile = () => readJsonOrNull(join(modelsDir(), 'boards.json'));
export const measures = () => readJsonOrNull(join(modelsDir(), 'measures.json'));
export const index = () => readJsonOrNull(join(dataDir(), 'index.json'));
export const picksFile = () => readJsonOrNull(join(modelsDir(), 'picks.json'));

const counts = (row) => row.check === 'ok' && !row.superseded && Boolean(row.model_id);

// --- index.json: rows that are ok, not superseded and name a model_id, per model and effort ('' for none).
export function buildIndex() {
  const models = {};
  let total = 0;
  for (const row of allRows()) {
    total++;
    if (!counts(row)) continue;
    const entry = ((models[row.model_id] ??= {})[row.effort ?? ''] ??= { rows: 0, family: {}, kind: {}, newest: null });
    entry.rows++;
    if (row.family) entry.family[row.family] = (entry.family[row.family] ?? 0) + 1;
    if (row.task_kind) entry.kind[row.task_kind] = (entry.kind[row.task_kind] ?? 0) + 1;
    if (row.captured && (!entry.newest || row.captured > entry.newest)) entry.newest = row.captured;
  }
  const sorted = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
  for (const id of Object.keys(models)) {
    for (const e of Object.values(models[id])) {
      e.family = sorted(e.family);
      e.kind = sorted(e.kind);
    }
    models[id] = sorted(models[id]);
  }
  return { schema: 1, asOf: manifest()?.asOf ?? null, rows: total, models: sorted(models) };
}

// --- measures.json, schema 2 (version 2 of the guide, D111): every model and effort on each board of boards.json with
// its measured values (score, dollars, minutes, tokens), each effort set against the same family's medium (`step`), the
// best cell that beats it on the raw values (`dominatedBy`; on a board with `compare: "runner"`, of its own runner
// only), and the 1 to 10 scores Q E S and their sum, kept for
// `--scores` only. Ported from the reference measure2.py; the same rows give the same values.
const EFFORT_ORDER = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const effortRank = (e) => (EFFORT_ORDER.includes(e) ? EFFORT_ORDER.indexOf(e) : EFFORT_ORDER.length);
// The model id without a trailing -<effort>, so agy's gemini-4-carbon-low, -medium and -high are one family.
export const familyOfModel = (model, effort) => (effort && model.endsWith(`-${effort}`) ? model.slice(0, -effort.length - 1) : model);
const halfUp = (x) => Math.max(1, Math.min(10, Math.floor(x + 0.5)));
const median = (values) => {
  if (!values.length) return null;
  const v = [...values].sort((a, b) => a - b);
  const mid = v.length >> 1;
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
};
// Rounding as the reference's Python does it: to the nearest, and an exact tie to the even digit, where toFixed and
// toPrecision take the larger (231800.5 is 231800 in Python, 231801 by toPrecision). `fixed` gives n decimals, as
// round(x, n); otherwise n significant digits, as float(f'{x:.{n}g}'). The exact digits of |x| come from toFixed(100)
// or toExponential(99), which hold every digit of the values a board has.
function pyRound(x, n, fixed) {
  const near = Number(fixed ? x.toFixed(n) : x.toPrecision(n));
  const exact = fixed ? Math.abs(x).toFixed(100) : Math.abs(x).toExponential(99);
  const [mantissa, exp] = exact.split('e');
  const digits = mantissa.replace('.', '');
  const keep = fixed ? mantissa.indexOf('.') + n : n;
  if (!/^50*$/.test(digits.slice(keep)) || Number(digits[keep - 1]) % 2) return near;
  const kept = digits.slice(0, keep);
  return (x < 0 ? -1 : 1) * Number(fixed ? `${kept}e-${n}` : `${kept}e${Number(exp) - n + 1}`);
}
const sig6 = (x) => (x === null || x === undefined ? null : pyRound(x, 6, false));
const boardMatches = (b, bench) => (b.match === 'exact' ? bench === b.benchmark : bench.startsWith(b.benchmark));
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export function buildMeasures(boardsDoc = boardsFile(), rowSource = allRows()) {
  const boards = Array.isArray(boardsDoc) ? boardsDoc : boardsDoc?.boards;
  if (!Array.isArray(boards)) throw new DataError(`no boards: ${join(modelsDir(), 'boards.json')} is missing or has no "boards" list`);
  const cells = Object.fromEntries(boards.map((b) => [b.id, new Map()]));
  const conflicts = Object.fromEntries(boards.map((b) => [b.id, []]));
  for (const r of rowSource) {
    if (!counts(r)) continue;
    const v = r.value;
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    const bench = r.benchmark || '';
    const m = r.metric;
    for (const b of boards) {
      if (!boardMatches(b, bench)) continue;
      const role = m === b.quality ? 'quality' : b.cost && m === b.cost ? 'cost' : b.time && m === b.time ? 'time' : b.tokens && m === b.tokens ? 'tokens' : (b.extra ?? []).includes(m) ? `x:${m}` : null;
      if (!role) continue;
      const key = JSON.stringify([r.model_id, r.effort ?? null]);
      let c = cells[b.id].get(key);
      if (!c) cells[b.id].set(key, (c = { model: r.model_id, effort: r.effort ?? null, got: {} }));
      if (c.got[role]) {
        if (c.got[role][0] !== v) conflicts[b.id].push({ model: r.model_id, effort: r.effort ?? null, metric: m, used: c.got[role][1], other: r.id });
        continue;
      }
      c.got[role] = [v, r.id];
    }
  }
  const runnerOf = new Map(Object.entries(readCatalog()?.runners ?? {}).flatMap(([runner, r]) => Object.keys(r.models ?? {}).map((id) => [id, runner])));
  const out = {};
  for (const b of boards) {
    const unit = UNIT[b.timeUnit] ?? 1;
    const scale = b.scale ?? 1;
    const cs = [...cells[b.id].values()].filter((c) => c.got.quality);
    const best = cs.length ? Math.max(...cs.map((c) => c.got.quality[0])) : 0;
    const mc = median(cs.filter((c) => c.got.cost && c.got.cost[0] > 0).map((c) => c.got.cost[0]));
    const mt = median(cs.filter((c) => c.got.time && c.got.time[0] > 0).map((c) => c.got.time[0] * unit));
    const list = cs.map(({ model, effort, got }) => {
      const cost = got.cost ? got.cost[0] : null;
      const mins = got.time ? got.time[0] * unit : null;
      const q = best > 0 ? halfUp((10 * got.quality[0]) / best) : null;
      const e = mc && cost > 0 ? halfUp(5 - Math.log2(cost / mc)) : null;
      const s = mt && mins > 0 ? halfUp(5 - Math.log2(mins / mt)) : null;
      const extra = {};
      for (const [role, [value, row]] of Object.entries(got)) if (role.startsWith('x:')) extra[role.slice(2)] = { value, row };
      return {
        model, effort, family: familyOfModel(model, effort),
        quality: sig6(got.quality[0] * scale), cost: sig6(cost), minutes: mins === null ? null : pyRound(mins, 3, true), tokens: got.tokens ? sig6(got.tokens[0]) : null,
        rows: { quality: got.quality[1], cost: got.cost?.[1] ?? null, time: got.time?.[1] ?? null, tokens: got.tokens?.[1] ?? null },
        extra,
        q, e, s, sum: q !== null && e !== null && s !== null ? q + e + s : null,
        step: null, dominatedBy: null,
      };
    });
    // Each effort against the same family's medium cell on this board.
    const medium = new Map(list.filter((c) => c.effort === 'medium').map((c) => [c.family, c]));
    for (const c of list) {
      const m = medium.get(c.family);
      if (!m || m === c) continue;
      c.step = {
        points: sig6(c.quality - m.quality),
        cost: c.cost && m.cost ? sig6(c.cost / m.cost) : null,
        time: c.minutes && m.minutes ? sig6(c.minutes / m.minutes) : null,
      };
    }
    // Dominated on the raw values: another cell at least as good on every axis the board has, and better on one.
    // Among several, the best scoring, then the cheapest, then by model and effort.
    const axes = ['quality', ...(b.cost ? ['cost'] : []), ...(b.time ? ['minutes'] : [])];
    const lower = axes.slice(1);
    const full = list.filter((c) => axes.every((a) => c[a] !== null));
    const beats = (o, c) => o.quality >= c.quality && lower.every((a) => o[a] <= c[a]) && (o.quality > c.quality || lower.some((a) => o[a] < c[a]));
    // A board with `compare: "runner"` scored each runner's cells under other conditions (D130): only cells of one
    // runner are set against each other. A model the catalog does not hold is compared with its own family only.
    const group = (c) => (b.compare === 'runner' ? runnerOf.get(c.model) ?? c.family : null);
    for (const c of full) {
      const by = full.filter((o) => o !== c && group(o) === group(c) && beats(o, c));
      by.sort((x, y) => y.quality - x.quality || (x.cost ?? 0) - (y.cost ?? 0) || cmp(x.model, y.model) || effortRank(x.effort) - effortRank(y.effort));
      c.dominatedBy = by.length ? { model: by[0].model, effort: by[0].effort } : false;
    }
    list.sort((x, y) => cmp(x.family, y.family) || effortRank(x.effort) - effortRank(y.effort) || cmp(x.model, y.model));
    out[b.id] = {
      name: b.name, what: b.what, unit: b.unit, decimals: b.decimals, per: b.per, efforts: b.efforts, caveat: b.caveat, ...(b.compare ? { compare: b.compare } : {}),
      axes, best: sig6(best * scale), medianCost: sig6(mc), medianMinutes: sig6(mt), cells: list, conflicts: conflicts[b.id],
    };
  }
  return { schema: 2, asOf: manifest()?.asOf ?? null, boards: out };
}

// Writes index.json, and measures.json when boards.json exists. Returns what it wrote.
export function build() {
  const written = [];
  writeJson(join(dataDir(), 'index.json'), buildIndex());
  written.push(join(dataDir(), 'index.json'));
  if (boardsFile()) {
    writeJson(join(modelsDir(), 'measures.json'), buildMeasures());
    written.push(join(modelsDir(), 'measures.json'));
  }
  return written;
}

// --- import: new rows become new batches. Nothing already committed is rewritten.
const tilde = (path) => (path.startsWith(`${homedir()}/`) ? `~${path.slice(homedir().length)}` : path);

export function importRows({ from, date, notes = null, cite = {}, evidence = null }) {
  if (!from) throw new DataError('import needs --from <rows.jsonl>');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) throw new DataError('import needs --date YYYY-MM-DD');
  const dir = dataDir();
  const old = manifest() ?? { schema: 1, asOf: null, batches: [] };
  const taken = new Set(old.batches.flatMap((b) => [b.prefix, b.cite]));
  const groups = new Map();
  const seen = new Set();
  const warnings = [];
  let filled = 0;
  readFileSync(from, 'utf8').split('\n').forEach((line, i) => {
    if (!line.trim()) return;
    let row;
    try {
      row = JSON.parse(line);
    } catch (e) {
      throw new DataError(`${from} line ${i + 1}: ${e.message}`);
    }
    const m = splitId(row?.id);
    if (!m) throw new DataError(`${from} line ${i + 1}: the id "${row?.id}" is not <source>-<n>`);
    if (seen.has(row.id)) throw new DataError(`${from} line ${i + 1}: the id ${row.id} is in the input twice`);
    seen.add(row.id);
    const prior = old.batches.find((b) => b.prefix === m[1]);
    if (prior) throw new DataError(`${from} line ${i + 1}: the id ${row.id} belongs to ${prior.file}, which is never rewritten; new rows need a new prefix such as ${m[1]}.${date.replaceAll('-', '')}`);
    if (!groups.has(m[1])) groups.set(m[1], { lines: [], rows: [] });
    // The family is what the index and the lookups read. A row that has none gets the rule's; one that says null
    // (the merge could not tell) or names no known family is kept as it is and reported.
    if (row.family === undefined) {
      row.family = familyOf(row);
      line = JSON.stringify(row);
      filled++;
    } else if (!FAMILIES.includes(row.family)) warnings.push(`${row.id}: family ${JSON.stringify(row.family)} is not one of ${FAMILIES.join(', ')}, so it counts toward no family`);
    groups.get(m[1]).lines.push(line);
    groups.get(m[1]).rows.push(row);
  });
  if (!groups.size) throw new DataError(`${from} has no rows`);
  if (filled) warnings.push(`${filled} row(s) had no family and got one from their metric and unit`);

  // A checked row that names the earlier row it `replaces` supersedes it when it is the same measurement (model,
  // effort, benchmark and metric). Anything else stays beside the earlier row, as a conflict on its board.
  const superseding = [];
  for (const row of [...groups.values()].flatMap((g) => g.rows)) {
    if (!row.replaces) continue;
    const prior = rowById(row.replaces);
    const differs = prior && ['model_id', 'effort', 'benchmark', 'metric', ...(prior.model_id ? [] : ['model_named'])].filter((k) => (prior[k] ?? null) !== (row[k] ?? null));
    const taken = prior && superseding.find((a) => a.id === prior.id);
    if (!prior) warnings.push(`${row.id}: replaces ${row.replaces}, which is not a row; nothing is superseded`);
    else if (row.check !== 'ok') warnings.push(`${row.id}: replaces ${shortId(prior.id)} but is checked '${row.check}', so the earlier row stays active`);
    else if (differs.length) warnings.push(`${row.id}: replaces ${shortId(prior.id)} but differs in ${differs.join(', ')}, so both stay active (a conflict where a board reads them)`);
    else if (prior.superseded) warnings.push(`${row.id}: replaces ${shortId(prior.id)}, which is already superseded (${prior.superseded})`);
    else if (taken) warnings.push(`${row.id}: replaces ${shortId(prior.id)}, which ${taken.now} already replaces in this import`);
    else superseding.push({ id: prior.id, date, by: 'import', field: 'superseded', was: prior.superseded ?? false, now: row.id, why: `${row.id} is the same measurement (model, effort, benchmark, metric), read again${row.captured ? ` on ${row.captured}` : ''}` });
  }
  const entries = [];
  for (const [prefix, g] of groups) {
    const code = cite[prefix] ?? BUILTIN_CITES[prefix];
    if (!code) throw new DataError(`the prefix ${prefix} has no cite code; give one with --cite ${prefix}=<code>`);
    if (!/^[a-z][a-z0-9]*$/.test(code)) throw new DataError(`the cite code "${code}" is not lower-case letters and digits`);
    if (taken.has(code) || taken.has(prefix)) throw new DataError(`the cite code "${code}" or the prefix ${prefix} is already used by a batch`);
    taken.add(code).add(prefix);
    const file = `rows/${date}/${prefix}.jsonl.gz`;
    if (existsSync(join(dir, file))) throw new DataError(`${join(dir, file)} exists; a batch is never rewritten`);
    const bytes = Buffer.from(`${g.lines.join('\n')}\n`, 'utf8');
    const checks = Object.fromEntries(CHECKS.map((c) => [c, 0]));
    for (const r of g.rows) checks[r.check] = (checks[r.check] ?? 0) + 1;
    const captured = g.rows.reduce((top, r) => (r.captured && r.captured > top ? r.captured : top), '') || date;
    entries.push({ file, prefix, cite: code, captured, rows: g.rows.length, sha256: sha256(bytes), evidence: tilde(evidence ?? `${resolve(dirname(from), '..', 'raw')}/`), checks, bytes });
  }
  for (const e of entries) {
    mkdirSync(dirname(join(dir, e.file)), { recursive: true });
    writeFileSync(join(dir, e.file), gzipSync(e.bytes, { level: 9 }));
    delete e.bytes;
  }
  const all = [...old.batches, ...entries];
  appendFileSync(join(dir, 'amendments.jsonl'), superseding.map((a) => `${JSON.stringify(a)}\n`).join(''));
  writeJson(join(dir, 'MANIFEST.json'), { schema: 1, asOf: all.reduce((top, b) => (b.captured > top ? b.captured : top), ''), batches: all }, 1);
  const copied = [];
  if (notes) {
    const to = join(dir, 'notes', date);
    mkdirSync(to, { recursive: true });
    for (const f of readdirSync(notes).filter((n) => n.endsWith('.md')).sort()) {
      copyFileSync(join(notes, f), join(to, f));
      copied.push(f);
    }
  }
  return { batches: entries.map(({ file, rows: n }) => ({ file, rows: n })), notes: copied, superseded: superseding.map((a) => ({ id: a.id, by: a.now })), warnings, written: build() };
}

// --- export: every row, amendments applied, in data order. A row no amendment touches is written as it was stored.
export function exportRows(to) {
  mkdirSync(dirname(resolve(to)), { recursive: true });
  const fd = openSync(to, 'w');
  let n = 0;
  try {
    const fixes = amendments();
    for (const b of batches()) {
      const out = batchLines(b).lines.map((line) => {
        const id = /^\{\s*"id"\s*:\s*"([^"\\]+)"/.exec(line)?.[1] ?? JSON.parse(line).id;
        return fixes.has(id) ? JSON.stringify(amend(JSON.parse(line))) : line;
      });
      n += out.length;
      if (out.length) writeSync(fd, `${out.join('\n')}\n`);
    }
  } finally {
    closeSync(fd);
  }
  return n;
}

// --- The command line.
function main(argv) {
  const [command, ...rest] = argv;
  const { values } = parseArgs({
    args: rest,
    options: { from: { type: 'string' }, date: { type: 'string' }, notes: { type: 'string' }, cite: { type: 'string', multiple: true }, evidence: { type: 'string' }, to: { type: 'string' }, rows: { type: 'string' } },
    strict: true,
  });
  if (command === 'import') {
    const cite = {};
    for (const pair of values.cite ?? []) {
      const [prefix, code] = pair.split('=');
      if (!prefix || !code) throw new DataError(`--cite takes <prefix>=<code>, not "${pair}"`);
      cite[prefix] = code;
    }
    const got = importRows({ from: values.from, date: values.date, notes: values.notes ?? null, cite, evidence: values.evidence ?? null });
    for (const b of got.batches) process.stdout.write(`wrote ${b.file} (${b.rows} rows)\n`);
    if (got.notes.length) process.stdout.write(`copied notes: ${got.notes.join(', ')}\n`);
    for (const a of got.superseded) process.stdout.write(`superseded ${shortId(a.id)}: replaced by ${a.by}\n`);
    for (const w of got.warnings) process.stdout.write(`flagged: ${w}\n`);
    for (const f of got.written) process.stdout.write(`wrote ${f}\n`);
  } else if (command === 'build') {
    for (const f of build()) process.stdout.write(`wrote ${f}\n`);
  } else if (command === 'export') {
    if (!values.to) throw new DataError('export needs --to <file>');
    process.stdout.write(`wrote ${exportRows(values.to)} rows to ${values.to}\n`);
  } else if (command === 'family') {
    if (!values.rows) throw new DataError('family needs --rows <rows.jsonl>');
    for (const line of readFileSync(values.rows, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      const row = JSON.parse(line);
      process.stdout.write(`${row.id}\t${familyOf(row)}\n`);
    }
  } else {
    throw new DataError('usage: node src/model-data.mjs import --from <rows.jsonl> --date <YYYY-MM-DD> [--notes <dir>] [--cite <prefix>=<code>]... | build | export --to <file> | family --rows <rows.jsonl>');
  }
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    if (!(e instanceof DataError) && e.code !== 'ERR_PARSE_ARGS_UNKNOWN_OPTION' && e.code !== 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE') throw e;
    process.stderr.write(`model-data: ${e.message}\n`);
    process.exitCode = 1;
  }
}
