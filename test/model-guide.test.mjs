// The model guide (D100): its render and each check of validatePicks, on the frozen guide, picks, rows and scores of
// the first research run (test/fixtures/model-guide/); and the guide as it is now (models/guide.md, models/picks.json,
// docs/AUTHORING.md) against the committed data, which later runs change.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parse } from 'acorn';
import { CITE_CODES, END, MAX_BYTES, START, checkInputs, citations, citedIds, renderGuide, replaceSection, sectionOf, syncPicks, validatePicks } from '../src/model-guide.mjs';
import { CATALOG_PATH, readCatalog } from '../src/models.mjs';

const ROOT = join(import.meta.dirname, '..');
const FIX = join(import.meta.dirname, 'fixtures', 'model-guide');
const read = (...p) => readFileSync(join(...p), 'utf8');
// The first run's guide: its prose, picks and the section they render to.
const guideMd = read(FIX, 'guide.md');
const picksText = read(FIX, 'picks.json');
const picks = () => JSON.parse(picksText);
const expected = read(FIX, 'GUIDE.expected.md');
const authoring = `# A document\n\n${expected}\n## Running\n`;
// The guide as it is now.
const live = { guideMd: read(ROOT, 'models', 'guide.md'), picks: () => JSON.parse(read(ROOT, 'models', 'picks.json')), authoring: read(ROOT, 'docs', 'AUTHORING.md') };
const rows = JSON.parse(read(FIX, 'cited-rows.json'));
const measures = JSON.parse(read(FIX, 'measures.expected.json'));
const catalog = readCatalog(CATALOG_PATH);
const rowById = (id) => rows[id] ?? null;
const opts = (more = {}) => ({ catalog, cite: CITE_CODES, rowById, measures, authoring, ...more });
const kind = (p, name, variant = null) => p.kinds.find((k) => k.kind === name && k.variant === variant);

test('the first run\'s guide renders to the expected bytes', () => {
  assert.equal(renderGuide(guideMd, picks()), expected);
  assert.ok(expected.startsWith(`${START}\n## Choosing the model and effort for each step\n`));
  assert.ok(expected.endsWith(`\n${END}\n`));
  assert.equal(sectionOf(authoring), expected);
});

test('docs/AUTHORING.md holds exactly the section models/guide.md and models/picks.json render to', () => {
  const section = renderGuide(live.guideMd, live.picks());
  assert.ok(section.startsWith(`${START}\n## Choosing the model and effort for each step\n`));
  assert.equal(sectionOf(live.authoring), section);
  // It sits after the browser rule and before Running, with a blank line on each side.
  assert.ok(live.authoring.includes(`open a browser on its own.\n\n${section}\n## Running\n`));
});

test('validatePicks finds no problem with the fixture rows and measures', () => {
  assert.ok(catalog, 'models/catalog.json reads');
  assert.deepEqual(validatePicks(picks(), guideMd, opts()), []);
});

test('every row the guide and the picks name is in the fixture, and nothing more', () => {
  const ids = new Set(citations(picks(), guideMd, CITE_CODES).map((c) => c.id));
  assert.deepEqual([...ids].sort(), Object.keys(rows).sort());
});

test('the ids cited anywhere in docs/AUTHORING.md are rows of the committed data, ok and not superseded', async () => {
  const { cite, rowById: liveRow } = await checkInputs(live.picks(), live.guideMd);
  const ids = citedIds(live.authoring, cite);
  assert.ok(ids.length > 150);
  for (const id of ids) {
    assert.equal(typeof id, 'string', `a range in AUTHORING.md does not read: ${JSON.stringify(id)}`);
    const row = liveRow(id);
    assert.ok(row, `${id} is cited in AUTHORING.md and is not a row`);
    assert.equal(row.check, 'ok', id);
    assert.ok(!row.superseded, id);
  }
});

test('a cite range expands to each row, and the longest code wins', () => {
  assert.deepEqual(citedIds('see bm-1240..1242 and r2b-5960', CITE_CODES), ['benchmarks-1240', 'benchmarks-1241', 'benchmarks-1242', 'r2-bughunt-merge-fix-5960']);
  assert.deepEqual(citedIds('xbm-1 or more', CITE_CODES), []);
  assert.deepEqual(citedIds('bm-9..3', CITE_CODES), [{ bad: 'bm-9..3' }]);
});

const problemsWith = (mutate, more) => {
  const p = picks();
  const g = { text: guideMd };
  const o = opts(more);
  mutate(p, g, o);
  return validatePicks(p, g.text, o);
};
const fails = (n, list, pattern) => assert.ok(list.some((x) => x.startsWith(`check ${n}:`) && pattern.test(x)), `no check ${n} problem matching ${pattern}:\n${list.join('\n')}`);

test('check 1 fails on an unknown id and on a superseded or unchecked row', () => {
  fails(1, problemsWith((p, g) => { g.text += '\nAlso bm-999999.\n'; }), /benchmarks-999999 is not a row/);
  const superseded = { ...rows, 'benchmarks-1272': { ...rows['benchmarks-1272'], superseded: 'benchmarks-9' } };
  fails(1, problemsWith(() => {}, { rowById: (id) => superseded[id] ?? null }), /benchmarks-1272 is superseded/);
  const wrong = { ...rows, 'vendors-548': { ...rows['vendors-548'], check: 'wrong' } };
  fails(1, problemsWith(() => {}, { rowById: (id) => wrong[id] ?? null }), /vendors-548 is checked 'wrong'/);
});

test('check 2 fails on an effort the model does not take and on a model not in the catalog', () => {
  fails(2, problemsWith((p) => { kind(p, 'implement').economical.cells[0].effort = 'none'; }), /gpt-6.1-terra does not take effort none/);
  fails(2, problemsWith((p) => { kind(p, 'implement').weak.cells.push({ model: 'gpt-9-nope', effort: null, aside: true }); }), /gpt-9-nope is not in the model catalog/);
});

test('check 3 fails on a pick under Q7 or dominated without despite, one missing from its text, and one with neither board nor proxy', () => {
  fails(3, problemsWith((p) => { kind(p, 'implement').economical.cells[0].q = 6; }), /gpt-6.1-terra max\) is Q6, under Q7, with no despite/);
  const dominated = kind(picks(), 'implement').quality.cells[1];
  assert.equal(dominated.dominated, true);
  assert.ok(dominated.despite);
  fails(3, problemsWith((p) => { delete kind(p, 'implement').quality.cells[1].despite; }), /claude-fable-5-2 xhigh\) is dominated, with no despite/);
  fails(3, problemsWith((p) => { const q = kind(p, 'implement').quality; q.text = q.text.replace('{1}', 'Fable'); }), /cell 1 .* is not in its text/);
  fails(3, problemsWith((p) => { const q = kind(p, 'implement').quality; q.text = q.text.replace('(bm-864..866)', ''); }), /its quality row benchmarks-864 is not cited/);
  fails(3, problemsWith((p) => { delete kind(p, 'review').quality.cells.find((c) => !c.board).proxy; }), /has no board and no proxy/);
});

test('check 4 fails on a weak cell at Q6 without because', () => {
  fails(4, problemsWith((p) => {
    const cell = kind(p, 'implement').weak.cells.find((c) => !c.aside && c.board);
    cell.q = 6;
    delete cell.because;
  }), /above Q4, with no because/);
});

test('check 5 fails on an aside whose shown scores cite no row', () => {
  fails(5, problemsWith((p) => { const f = kind(p, 'implement').fastest; f.text = f.text.replace(' (bm-1290)', ''); }), /its scores are shown and its quality row benchmarks-1290 is not cited/);
});

test('check 6 fails on a score, a row or a ladder that differs from the measures', () => {
  fails(6, problemsWith((p) => { kind(p, 'implement').quality.cells[0].q = 9; }), /q is 9, measured 10/);
  fails(6, problemsWith((p) => { kind(p, 'implement').quality.cells[0].rows.cost = 'benchmarks-1187'; }), /rows is/);
  fails(6, problemsWith((p) => { p.ladders[0].q[0] = 9; }), /ladder aa-index claude-fable-5-2: q is/);
  // Without measures the check does not run.
  assert.deepEqual(problemsWith((p) => { kind(p, 'implement').quality.cells[0].q = 9; }, { measures: null, authoring: null }), []);
});

test('check 7 fails on a section of 12,501 bytes or 35 lines', () => {
  const pad = (n) => (p, g) => { g.text = g.text.replace(/\(ve-604\.\.607\)\.\n$/, `(ve-604..607).${'x'.repeat(n)}\n`); };
  const extra = MAX_BYTES - Buffer.byteLength(expected);
  assert.deepEqual(problemsWith(pad(extra), { authoring: null }), []);
  fails(7, problemsWith(pad(extra + 1), { authoring: null }), /the section is 12501 bytes, over 12500/);
  fails(7, problemsWith((p, g) => { g.text += '\n1\n\n2\n'; }, { authoring: null }), /35 lines, over 34/);
  fails(7, problemsWith((p) => { kind(p, 'implement').quality.text += ' {9}'; }, { authoring: null }), /does not render: \{9\} names no cell/);
});

test('check 8 fails when docs/AUTHORING.md differs from the render or has no markers', () => {
  fails(8, problemsWith(() => {}, { authoring: authoring.replace('Measured picks, data of', 'Picks, data of') }), /differs from the render/);
  fails(8, problemsWith(() => {}, { authoring: authoring.replace(END, '') }), /has no model-guide markers/);
});

test('replaceSection swaps only the text between the markers', () => {
  const doc = `before\n\n${START}\nold\n${END}\n\nafter $& $1\n`;
  assert.equal(replaceSection(doc, `${START}\nnew $&\n${END}\n`), `before\n\n${START}\nnew $&\n${END}\n\nafter $& $1\n`);
  assert.throws(() => replaceSection('no markers\n', 'x'), /markers/);
});

test('syncPicks sets every cell\'s scores and rows and every ladder from the measures, and moves no pick', () => {
  const p = picks();
  assert.deepEqual(syncPicks(p, measures, { batches: 16, amendments: 0 }), [], 'the first run\'s picks already hold its scores');
  assert.deepEqual(p, picks());
  const stale = picks();
  const cell = kind(stale, 'implement').quality.cells[0];
  Object.assign(cell, { q: 3, dominated: true, rows: { quality: 'benchmarks-1' } });
  stale.ladders[0].q = [1, 1, 1, 1, 1];
  stale.ladders[0].rows = [];
  delete stale.data;
  const moved = syncPicks(stale, { ...measures, asOf: '2026-12-01' }, { batches: 17, amendments: 2 });
  assert.deepEqual(moved, [
    `implement quality: ${cell.model} ${cell.effort} on ${cell.board} Q10 E4 S4, was Q3 E4 S4`,
    `ladder aa-index claude-fable-5-2: ${picks().ladders[0].q.join(' ')}, was 1 1 1 1 1`,
  ]);
  assert.deepEqual(stale, { ...picks(), asOf: '2026-12-01', data: { batches: 17, amendments: 2 } });
  assert.deepEqual(validatePicks(stale, guideMd, opts({ authoring: null })), []);
});

test('the pattern examples name measured cells, not low effort, and each one parses', () => {
  const { authoring } = live;
  const patterns = authoring.slice(authoring.indexOf('\n## Patterns\n'), authoring.indexOf('\n## Profiles: mixing vendors\n'));
  assert.ok(patterns.length > 1000);
  assert.ok(!patterns.includes("effort: 'low'"));
  const blocks = [...patterns.matchAll(/```js\n([\s\S]*?)```/g)].map((m) => m[1]);
  assert.ok(blocks.length >= 8);
  for (const code of blocks) parse(`async function f() {\n${code}\n}`, { ecmaVersion: 'latest', sourceType: 'module' });
  assert.match(patterns, /const ROUTINE = \{ runner: 'codex', model: 'gpt-6.1-sol', effort: 'medium', kind: 'general' \};/);
});

test('the skill points at the guide', () => {
  assert.match(read(ROOT, 'skill', 'SKILL.md'), /read "Choosing the model and effort for each step" in `swarm --skill`\./);
});

test('--check passes on the repository, and fails with the problem on a doctored picks file', () => {
  const ok = spawnSync(process.execPath, [join(ROOT, 'src', 'model-guide.mjs'), '--check'], { encoding: 'utf8', env: { ...process.env, SWARM_MODELS_DIR: '' } });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /^ok: \d+ rows cited; the section is \d+ bytes, \d+ lines$/m);

  // The first run's guide with one score doctored, in a folder of its own, against a document that holds its section.
  const dir = mkdtempSync(join(process.env.SWARM_TEST_ROOT ?? tmpdir(), 'mg-'));
  cpSync(join(FIX, 'guide.md'), join(dir, 'guide.md'));
  writeFileSync(join(dir, 'AUTHORING.md'), authoring);
  const p = picks();
  kind(p, 'implement').economical.cells[0].q = 5;
  writeFileSync(join(dir, 'picks.json'), JSON.stringify(p));
  const bad = spawnSync(process.execPath, [join(ROOT, 'src', 'model-guide.mjs'), '--check', '--doc', join(dir, 'AUTHORING.md')], { encoding: 'utf8', env: { ...process.env, SWARM_MODELS_DIR: dir } });
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /check 3: .*gpt-6.1-terra max\) is Q5, under Q7/);
  assert.match(bad.stdout, /check 8: the section in docs\/AUTHORING.md differs/);
  assert.match(bad.stdout, /check 6 skipped: .*measures.json is missing/);
  // --sync and --drift need the measures.
  const sync = spawnSync(process.execPath, [join(ROOT, 'src', 'model-guide.mjs'), '--sync', '--doc', join(dir, 'AUTHORING.md')], { encoding: 'utf8', env: { ...process.env, SWARM_MODELS_DIR: dir } });
  assert.equal(sync.status, 2);
  assert.match(sync.stderr, /measures\.json is missing/);
  assert.deepEqual(JSON.parse(read(dir, 'picks.json')), p);
});

test('--write rewrites only the section of the document it is given', () => {
  const dir = mkdtempSync(join(process.env.SWARM_TEST_ROOT ?? tmpdir(), 'mg-'));
  const doc = join(dir, 'AUTHORING.md');
  writeFileSync(doc, `# Top\n\n${START}\nstale\n${END}\n\n## Running\n`);
  const run = spawnSync(process.execPath, [join(ROOT, 'src', 'model-guide.mjs'), '--write', '--doc', doc], { encoding: 'utf8', env: { ...process.env, SWARM_MODELS_DIR: '' } });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.equal(read(doc), `# Top\n\n${renderGuide(live.guideMd, live.picks())}\n## Running\n`);
});

// The guide as it is now, against the committed batches: at the data state its picks record (D110), which is the whole
// of the data unless rows were imported with no pick reviewed yet.
test('the guide checks against the committed batches and measures', async () => {
  const p = live.picks();
  assert.ok(Number.isInteger(p.data?.batches) && Number.isInteger(p.data?.amendments), 'models/picks.json records the data its scores came from');
  const { cite, rowById: liveRow, measures: liveMeasures, now } = await checkInputs(p, live.guideMd);
  assert.ok(liveMeasures, 'models/measures.json exists beside the batches');
  assert.ok(p.data.batches <= now.batches && p.data.amendments <= now.amendments, 'the picks cannot be of more data than there is');
  assert.deepEqual(validatePicks(p, live.guideMd, { catalog, cite, rowById: liveRow, measures: liveMeasures, authoring: live.authoring }), []);
});
