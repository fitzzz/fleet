// The model guide, version 2 (D111, D112): its render and each check of validatePicks, on the frozen guide, picks, rows
// and measures of the version 2 research (test/fixtures/model-guide/, copied from its seed/); and the guide as it is
// now (models/guide.md, models/picks.json, the skill's segments in docs/authoring/) against the committed data, which later runs change.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { parse } from 'acorn';
import { CITE_CODES, END, MAX_BYTES, MAX_LINES, START, checkInputs, currentPicks, citations, citedIds, effortLine, num, picksOf, renderGuide, replaceSection, sectionOf, syncPicks, validatePicks } from '../src/model-guide.mjs';
import { CATALOG_PATH, readCatalog } from '../src/models.mjs';
import { joinSegments, readSegments } from '../src/skill-pages.mjs';
import { tempDir } from './tmp.mjs';

const ROOT = join(import.meta.dirname, '..');
const FIX = join(import.meta.dirname, 'fixtures', 'model-guide');
const read = (...p) => readFileSync(join(...p), 'utf8');
// The version 2 research's guide: its prose, picks and the section they render to (seed/GUIDE.expected.md).
const guideMd = read(FIX, 'guide.md');
const picksText = read(FIX, 'picks.json');
const picks = () => JSON.parse(picksText);
const expected = read(FIX, 'GUIDE.expected.md');
const authoring = `# A document\n\n${expected}\n## Running\n`;
// The guide as it is now.
const live = { guideMd: read(ROOT, 'models', 'guide.md'), picks: () => JSON.parse(read(ROOT, 'models', 'picks.json')), authoring: joinSegments(readSegments(ROOT)), models: read(ROOT, 'docs', 'authoring', 'models.md') };
const rows = JSON.parse(read(FIX, 'cited-rows.json'));
const measures = JSON.parse(read(FIX, 'measures.expected.json'));
const catalog = readCatalog(CATALOG_PATH);
// The catalog as the seed knew it: models first seen after its data have no place in its frozen render (D132 moves a
// pick to a newer model of its line only when the catalog lists one).
const asOf = (cat, date) => ({ ...cat, runners: Object.fromEntries(Object.entries(cat.runners).map(([r, v]) => [r, { ...v, models: Object.fromEntries(Object.entries(v.models).filter(([, m]) => m.firstSeen <= date)) }])) });
const seedCatalog = asOf(catalog, '2026-11-16');
const rowById = (id) => rows[id] ?? null;
const opts = (more = {}) => ({ catalog: seedCatalog, cite: CITE_CODES, rowById, measures, authoring, ...more });
// The live guide as --write renders it: the picks moved to the newest of their line, against the committed measures.
const liveSection = async () => renderGuide(live.guideMd, currentPicks(live.picks(), catalog, (await checkInputs(live.picks(), live.guideMd)).measures));
const kind = (p, name) => p.kinds.find((k) => k.kind === name);
const EFFORT_LINE = 'The table\'s 46 picks by effort: low 3, medium 30, high 7, xhigh 2, max 4.';

test('the version 2 guide renders to the expected bytes', () => {
  assert.equal(renderGuide(guideMd, picks()), expected);
  assert.ok(expected.startsWith(`${START}\n## Choosing the model and effort for each step\n`));
  assert.ok(expected.endsWith(`\n${END}\n`));
  assert.equal(sectionOf(authoring), expected);
  assert.ok(expected.includes(`\n${EFFORT_LINE} \`swarm models --kind <kind>\``));
  assert.ok(expected.includes('\n| Kind, and how strong the evidence is | Start here | Step up when a miss is costly | Cheaper, for routine or bulk | Does not pay |\n'));
  assert.ok(expected.includes('\n| `claude-opus-5-5` | 34.8 · $0.98 · 3.0m | 48.2 · $2.45 · 7.1m | 51.8 · $3.46 · 9.5m | 57.4 · $6.05 · 16m | 59.1 · $10.04 · 25m |\n'));
});

test('numbers round half up on the absolute value, keeping the sign', () => {
  assert.equal(num(2.45, 2), '2.45');
  assert.equal(num(0.125, 2), '0.13');
  assert.equal(num(-0.05, 1), '-0.1');
  assert.equal(num(-0.04, 1), '0.0');
  assert.equal(num(1620.4, 0), '1620');
});

test('the effort line counts the table\'s picks, asides and the does-not-pay column left out', () => {
  assert.equal(effortLine(picks()), EFFORT_LINE);
  assert.equal(picksOf(picks()).length, 46);
  const p = picks();
  kind(p, 'general').start.cells[0].effort = 'high';
  kind(p, 'review').cheaper.cells[0].aside = false;
  assert.equal(effortLine(p), 'The table\'s 47 picks by effort: low 4, medium 29, high 8, xhigh 2, max 4.');
  kind(p, 'general').start.cells[1].effort = 'minimal';
  assert.equal(effortLine(p), 'The table\'s 47 picks by effort: low 4, medium 28, high 8, xhigh 2, max 4, minimal 1.');
});

test('docs/authoring/models.md holds exactly the section models/guide.md and models/picks.json render to', async () => {
  const section = await liveSection();
  assert.ok(section.startsWith(`${START}\n## Choosing the model and effort for each step\n`));
  assert.equal(sectionOf(live.models), section);
  assert.equal(sectionOf(live.authoring), section);
  // It sits after the browser rule and before Running, with a blank line on each side.
  assert.ok(live.authoring.includes(`open a browser on its own.\n\n${section}\n## Running\n`));
});

// Holds until a research run updates the picks (its --sync moves `data` on): from then on the guide is checked as it
// is, by the tests of the live files above and below. Without this, every later update would fail here. With the
// seed's data, the picks and the guide are the seed's but for the two pick changes Fitz approved on 2026-11-13 (D98):
// review starts at Terra 6.1 max, and large-repo's steering audit is Sol 6.1 max with a Terra 6.1 max second pass;
// rule 4 names a start at max, and four lines of prose were shortened to keep the section under its cap.
const D98_KINDS = ['review', 'large-repo'];
const D98_PROSE = ['Data of ', '1. **', '4. **', '**Not in the data'];
const D98_LINE = "The table's 45 picks by effort: low 3, medium 29, high 7, xhigh 2, max 4.";
const changedLines = (a, b) => {
  const [x, y] = [a.split('\n'), b.split('\n')];
  assert.equal(x.length, y.length);
  return x.flatMap((line, i) => (line === y[i] ? [] : [line]));
};
test('models/picks.json and models/guide.md are the version 2 seed with the D98 pick changes, synced, until a later run updates them', (t) => {
  const { data, ...p } = live.picks();
  if (data.batches !== 16 || data.amendments !== 0) {
    t.skip(`the picks are of ${data.batches} batches and ${data.amendments} amendments, after the seed's 16 and 0`);
    return;
  }
  const seed = picks();
  // Merge 5 of D118 took "(above)" out of the browser row's label: the browser rule is not above it on every page now.
  const merge5 = (k) => (k.kind === 'browser' ? { ...k, label: k.label.replace('medium or lower (above).', 'medium or lower.') } : k);
  const others = (x) => ({ ...x, kinds: x.kinds.filter((k) => !D98_KINDS.includes(k.kind)).map(merge5) });
  assert.deepEqual(others(p), others(seed));
  assert.deepEqual(p.kinds.map((k) => k.kind), seed.kinds.map((k) => k.kind));
  const named = (k, col) => picksOf(p).filter((x) => x.kind === k && x.column === col).map(({ cell: c }) => `${c.model} ${c.effort}${c.board ? ` ${c.board}` : ''}`);
  assert.deepEqual(named('review', 'start'), ['gpt-6.1-terra max bughunt', 'claude-opus-5-5 medium bughunt']);
  assert.deepEqual(named('review', 'stepUp'), ['claude-fable-5-2 medium bughunt', 'gemini-4-carbon-medium medium bughunt']);
  assert.deepEqual(named('large-repo', 'start'), ['claude-opus-5-5 medium', 'gpt-6.1-sol medium']);
  assert.deepEqual(named('large-repo', 'stepUp'), ['gpt-6.1-sol max theo-tsrust', 'gpt-6.1-terra max theo-t3code']);
  for (const k of D98_KINDS) for (const { cell } of picksOf({ kinds: p.kinds.filter((x) => x.kind === k) })) if (cell.effort === 'max') assert.match(cell.because, /^Approved by Fitz on 2026-11-13/);
  const prose = changedLines(live.guideMd, guideMd);
  assert.deepEqual(prose.map((line) => D98_PROSE.find((head) => line.startsWith(head))), D98_PROSE);
  assert.ok(live.guideMd.includes('4. **xhigh and max are never a default, except a start the table names.**'));
  const rendered = changedLines(renderGuide(live.guideMd, live.picks()), expected);
  assert.deepEqual(rendered.filter((line) => line.startsWith('| `')).map((line) => line.split(':')[0]), ['| `review`', '| `large-repo`', '| `browser`']);
  assert.equal(rendered.length, D98_PROSE.length + D98_KINDS.length + 2);
  assert.ok(rendered.some((line) => line.startsWith(`${D98_LINE} `)), rendered.join('\n'));
});

test('validatePicks finds no problem with the fixture rows and measures', () => {
  assert.ok(catalog, 'models/catalog.json reads');
  assert.deepEqual(validatePicks(picks(), guideMd, opts()), []);
});

test('every row the guide and the picks cite is in the fixture, and nothing more', () => {
  const ids = new Set(citations(picks(), guideMd, CITE_CODES).map((c) => c.id));
  assert.deepEqual([...ids].sort(), Object.keys(rows).sort());
});

test('the ids cited anywhere in the skill\'s text are rows of the committed data, ok and not superseded', async () => {
  const { cite, rowById: liveRow } = await checkInputs(live.picks(), live.guideMd);
  const ids = citedIds(live.authoring, cite);
  assert.ok(ids.length > 100);
  for (const id of ids) {
    assert.equal(typeof id, 'string', `a range in the skill\'s text does not read: ${JSON.stringify(id)}`);
    const row = liveRow(id);
    assert.ok(row, `${id} is cited in the skill\'s text and is not a row`);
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
const only = (n, list) => assert.deepEqual(list.filter((x) => !x.startsWith(`check ${n}:`)), [], `problems other than check ${n}`);

test('check 1 fails on an unknown id, a superseded or unchecked row, and one cited in a because', () => {
  fails(1, problemsWith((p, g) => { g.text += '\nAlso bm-999999.\n'; }, { authoring: null }), /benchmarks-999999 is not a row/);
  const superseded = { ...rows, 'benchmarks-1359': { ...rows['benchmarks-1359'], superseded: 'benchmarks-9' } };
  fails(1, problemsWith(() => {}, { rowById: (id) => superseded[id] ?? null }), /benchmarks-1359 is superseded/);
  const wrong = { ...rows, 'vendors-548': { ...rows['vendors-548'], check: 'wrong' } };
  fails(1, problemsWith(() => {}, { rowById: (id) => wrong[id] ?? null }), /vendors-548 is checked 'wrong'/);
  fails(1, problemsWith((p) => { kind(p, 'plan').stepUp.cells[0].because += ' See oq-999999.'; }), /plan stepUp cell 0 because: our-quality-999999 is not a row/);
});

test('check 2 fails on an effort the model does not take and on a model not in the catalog', () => {
  fails(2, problemsWith((p) => { kind(p, 'judge').cheaper.cells[0].effort = 'none'; }), /gpt-6.1-terra does not take effort none/);
  fails(2, problemsWith((p) => { kind(p, 'verify').start.cells[0].model = 'gpt-9-nope'; }), /gpt-9-nope is not in the model catalog/);
  fails(2, problemsWith((p) => { p.curve.rows[0].cells[0].model = 'gpt-9-nope'; }), /curve claude-fable-5-2: gpt-9-nope is not in the model catalog/);
});

test('check 3 fails on a cell not in its text, a pick shown only by its values, a board cell citing none of its rows, and a form its cell cannot fill', () => {
  fails(3, problemsWith((p) => { const s = kind(p, 'general').start; s.text = s.text.replace('Codex {1:b}', 'Codex'); }, { authoring: null }), /general start cell 1 \(gpt-6.1-sol medium\) is not shown in its text/);
  fails(3, problemsWith((p) => { const s = kind(p, 'general').start; s.text = s.text.replace('{0:b}', '{0:v}'); }, { authoring: null }), /general start cell 0 .* is a pick and is not named in its text/);
  fails(3, problemsWith((p) => { const s = kind(p, 'review').start; s.text = s.text.replace(' (bm-1359)', ''); }, { authoring: null }), /review start cell 0 .*: none of its rows \(benchmarks-1359, benchmarks-1360, benchmarks-1361\) is cited/);
  fails(3, problemsWith((p) => { const s = kind(p, 'general').start; s.text += ' {0:d}'; }, { authoring: null }), /general start cell 0 .*: \{0:d\} needs vs/);
  fails(3, problemsWith((p) => { const s = kind(p, 'verify').start; s.text += ' {0:v}'; }, { authoring: null }), /verify start cell 0 .*: \{0:v\} needs a board/);
  fails(3, problemsWith((p) => { kind(p, 'general').start.text += ' {7}'; }, { authoring: null }), /general start: \{7\} names no cell/);
  // An aside need not be named: shown by its points alone is enough.
  assert.match(kind(picks(), 'review').cheaper.text, /\{0:p\}/);
});

test('check 4 fails on a pick with neither board nor proxy', () => {
  const list = problemsWith((p) => { delete kind(p, 'verify').start.cells[0].proxy; });
  fails(4, list, /verify start cell 0 \(gpt-6.1-sol medium\) has no board and no proxy/);
  only(4, list);
});

test('check 5 fails on a pick at xhigh or max without because, a start above medium without because, and a kind with no start at medium or lower', () => {
  let list = problemsWith((p) => { delete kind(p, 'review').stepUp.cells[1].because; });
  fails(5, list, /review stepUp cell 1 \(gpt-6.1-terra max\) is at max, with no because/);
  only(5, list);
  fails(5, problemsWith((p) => { delete kind(p, 'plan').stepUp.cells[0].because; }), /plan stepUp cell 0 \(gpt-6-astra xhigh\) is at xhigh, with no because/);
  list = problemsWith((p) => { kind(p, 'verify').start.cells.forEach((c) => { c.effort = 'high'; }); }, { authoring: null });
  fails(5, list, /verify start cell 0 \(gpt-6.1-sol high\) starts above medium, with no because/);
  fails(5, list, /verify has no start pick at medium or lower/);
  // With the start moved, the step up's gain is over a cell that is no longer a pick (check 6, D130).
  assert.deepEqual(list.filter((x) => !x.startsWith('check 5:')), ['check 6: verify stepUp cell 0 (gpt-6.1-terra max) steps up from gpt-6.1-sol medium, which is no pick of verify: its gain is over a cell nobody starts from']);
  // A start above medium with its reason passes rule 5 for that cell; the kind still needs one start at medium or lower.
  // (Cell 1: cell 0 is the cell the step up gains over, check 6.)
  list = problemsWith((p) => { kind(p, 'verify').start.cells[1].effort = 'high'; kind(p, 'verify').start.cells[1].because = 'why'; }, { authoring: null });
  assert.deepEqual(list, []);
});

test('check 6 fails on a step up that gains nothing over its vs, and one with neither vs nor because', () => {
  let list = problemsWith((p) => { kind(p, 'general').stepUp.cells[0].delta.points = 0; }, { measures: null, authoring: null });
  fails(6, list, /general stepUp cell 0 \(gpt-6.1-sol high\) steps up and gains 0 over gpt-6.1-sol medium/);
  only(6, list);
  // Measured: a vs that is better than the pick makes the delta negative.
  fails(6, problemsWith((p) => {
    const c = kind(p, 'general').stepUp.cells[0];
    c.vs = { model: 'claude-fable-5-2', effort: 'medium' };
    syncPicks(p, measures, { catalog });
  }, { authoring: null }), /general stepUp cell 0 \(gpt-6.1-sol high\) steps up and gains -6\.0\d* over claude-fable-5-2 medium/);
  list = problemsWith((p) => { const c = kind(p, 'general').stepUp.cells[0]; delete c.vs; delete c.delta; const s = kind(p, 'general').stepUp; s.text = s.text.replace('{0} {0:d}', '{0:b}'); }, { authoring: null });
  fails(6, list, /general stepUp cell 0 \(gpt-6.1-sol high\) steps up with no vs and no because/);
  only(6, list);
});

// D130: an advertised gain is over a cell someone starts from. Plan's step up kept its gain over Astra medium after
// the start moved to Fable 5.2 medium.
test('check 6 fails on a step up whose vs is no pick of its kind', () => {
  const list = problemsWith((p) => { kind(p, 'general').start.cells[1].model = 'gpt-6.1-terra'; }, { measures: null, authoring: null });
  fails(6, list, /general stepUp cell 0 \(gpt-6.1-sol high\) steps up from gpt-6.1-sol medium, which is no pick of general/);
  only(6, list);
  // A step up from another step up, or from the cheaper pick, names a pick.
  assert.deepEqual(problemsWith((p) => { kind(p, 'general').stepUp.cells[2].vs = { model: 'gpt-6.1-sol', effort: 'high' }; delete kind(p, 'general').stepUp.cells[2].delta; syncPicks(p, measures, { catalog }); }, { authoring: null }).filter((x) => x.startsWith('check 6:')), []);
});

test('check 7 fails on a cheaper pick that is neither cheaper nor faster than its vs, and one with no vs', () => {
  let list = problemsWith((p) => { kind(p, 'general').cheaper.cells[0].delta = { points: -8.1, cost: 1, time: 1.2 }; }, { measures: null, authoring: null });
  fails(7, list, /general cheaper cell 0 \(gpt-6.1-terra medium\) is neither cheaper nor faster than gpt-6.1-sol medium/);
  only(7, list);
  fails(7, problemsWith((p) => {
    const c = kind(p, 'general').cheaper.cells[0];
    c.vs = { model: 'gpt-6.1-terra', effort: 'low' };
    syncPicks(p, measures, { catalog });
  }, { authoring: null }), /general cheaper cell 0 \(gpt-6.1-terra medium\) is neither cheaper nor faster than gpt-6.1-terra low/);
  list = problemsWith((p) => { const c = kind(p, 'general').cheaper.cells[0]; delete c.vs; delete c.delta; }, { measures: null });
  fails(7, list, /general cheaper cell 0 \(gpt-6.1-terra medium\) is a cheaper pick with no vs/);
  only(7, list);
});

test('a delta left behind when its vs is taken out is no evidence: checks 3, 6, 7 and 10 name it, and syncPicks drops it', () => {
  const stepUp = (p) => { delete kind(p, 'general').stepUp.cells[0].vs; };
  const cheaper = (p) => { delete kind(p, 'general').cheaper.cells[0].vs; };
  // A step up keeps its old positive gain, which the guide would still print as "+4.0 for 1.6x $, 1.7x min".
  let list = problemsWith(stepUp, { authoring: null });
  fails(10, list, /general stepUp cell 0 \(gpt-6.1-sol high\): a delta with no vs to measure it against/);
  fails(6, list, /general stepUp cell 0 \(gpt-6.1-sol high\) steps up with no vs and no because/);
  fails(3, list, /general stepUp cell 0 \(gpt-6.1-sol high\): \{0:d\} needs vs/);
  // The picks alone show it: no measures are needed.
  fails(10, problemsWith(stepUp, { measures: null, authoring: null }), /general stepUp cell 0 \(gpt-6.1-sol high\): a delta with no vs/);
  // A cheaper pick keeps its old ratios below 1.
  list = problemsWith(cheaper, { authoring: null });
  fails(10, list, /general cheaper cell 0 \(gpt-6.1-terra medium\): a delta with no vs to measure it against/);
  fails(7, list, /general cheaper cell 0 \(gpt-6.1-terra medium\) is a cheaper pick with no vs/);
  // A fact the prose quotes, and a pick with no board to be measured on.
  fails(10, problemsWith((p) => { delete p.facts.opusHigh.vs; }, { authoring: null }), /fact opusHigh: a delta with no vs to measure it against/);
  fails(10, problemsWith((p) => {
    Object.assign(kind(p, 'verify').start.cells[1], { vs: { model: 'gpt-6.1-sol', effort: 'medium' }, delta: { points: 1 } });
  }, { authoring: null }), /verify start cell 1 \(claude-opus-5-5 medium\): a delta with no board to measure it against/);

  // syncPicks drops the leftovers, so the stale gain cannot render, and the checks still refuse the picks.
  const p = picks();
  stepUp(p);
  cheaper(p);
  assert.deepEqual(syncPicks(p, measures, { catalog }), [
    'general stepUp cell 0 (gpt-6.1-sol high): its delta is dropped, with no vs to measure it against',
    'general cheaper cell 0 (gpt-6.1-terra medium): its delta is dropped, with no vs to measure it against',
  ]);
  assert.ok(!('delta' in kind(p, 'general').stepUp.cells[0]) && !('delta' in kind(p, 'general').cheaper.cells[0]));
  assert.throws(() => renderGuide(guideMd, p), /needs the cell's delta \(gpt-6\.1-sol high\)/);
  list = validatePicks(p, guideMd, opts({ authoring: null }));
  fails(6, list, /general stepUp cell 0 \(gpt-6.1-sol high\) steps up with no vs and no because/);
  fails(7, list, /general cheaper cell 0 \(gpt-6.1-terra medium\) is a cheaper pick with no vs/);
  fails(11, list, /the guide does not render/);
  assert.deepEqual(list.filter((x) => x.startsWith('check 10:')), []);
});

test('check 8 fails on a pick its own runner beats on every axis, with no despite', () => {
  const beaten = kind(picks(), 'general').stepUp.cells[1];
  assert.deepEqual(beaten.beatenBy, { model: 'claude-fable-5-2', effort: 'low' });
  assert.ok(beaten.despite);
  const list = problemsWith((p) => { delete kind(p, 'general').stepUp.cells[1].despite; });
  fails(8, list, /general stepUp cell 1 \(claude-opus-5-5 high\): claude-fable-5-2 low beats it on every axis of aa-index, with no despite/);
  only(8, list);
  // An aside or a cell that does not pay may be beaten without saying why.
  assert.ok(kind(picks(), 'general').avoid.cells[0].beatenBy && !kind(picks(), 'general').avoid.cells[0].despite);
});

test('check 9 fails on a cell that does not pay and is also a pick of that kind', () => {
  const list = problemsWith((p) => {
    // Named only, with no board: the section has 11 bytes to spare.
    const a = kind(p, 'general').avoid;
    a.cells.push({ model: 'claude-opus-5-5', effort: 'medium' });
    a.text = a.text.replace('Sonnet 5.5 below high', '{2}');
  }, { authoring: null });
  fails(9, list, /general avoid cell 2 \(claude-opus-5-5 medium\) does not pay, and is also a pick of general/);
  only(9, list);
});

test('check 10 fails on a value, a row, a delta, a beatenBy, a fact or a curve cell that differs from the measures', () => {
  fails(10, problemsWith((p) => { kind(p, 'review').start.cells[0].quality = 31; }), /review start cell 0 \(claude-opus-5-5 medium\) on bughunt: quality is 31, measured 30\.3/);
  fails(10, problemsWith((p) => { kind(p, 'review').start.cells[0].rows.cost = 'benchmarks-1187'; }), /on bughunt: rows is/);
  fails(10, problemsWith((p) => { kind(p, 'review').stepUp.cells[0].delta.cost = 1.5; }), /review stepUp cell 0 .* on bughunt: delta is/);
  fails(10, problemsWith((p) => { kind(p, 'general').stepUp.cells[1].beatenBy = false; }), /general stepUp cell 1 .* on aa-index: beatenBy is false, measured \{"model":"claude-fable-5-2","effort":"low"\}/);
  fails(10, problemsWith((p) => { p.facts.opusHigh.minutes = 9; }), /fact opusHigh on aa-index: minutes is 9, measured 9\.499/);
  fails(10, problemsWith((p) => { p.curve.rows[1].cells[2].cost = 3; }), /curve claude-opus-5-5: its cells differ from those measured on aa-index/);
  fails(10, problemsWith((p) => { kind(p, 'review').start.cells[0].effort = 'minimal'; }), /claude-opus-5-5 minimal is not a measured cell of bughunt/);
  fails(10, problemsWith((p) => { kind(p, 'review').start.cells[0].board = 'nope'; }), /no board nope in the measures/);
  // Without measures the check does not run.
  assert.deepEqual(problemsWith((p) => { kind(p, 'review').start.cells[0].quality = 31; }, { measures: null, authoring: null }), []);
});

test(`check 11 fails on a section over ${MAX_BYTES} bytes or ${MAX_LINES} lines, one that does not render, and a document that differs`, () => {
  const pad = (n) => (p, g) => { g.text = g.text.replace(/\(ve-604\.\.607\)\.\n$/, `(ve-604..607).${'x'.repeat(n)}\n`); };
  const extra = MAX_BYTES - Buffer.byteLength(expected);
  assert.ok(extra >= 0);
  assert.deepEqual(problemsWith(pad(extra), { authoring: null }), []);
  fails(11, problemsWith(pad(extra + 1), { authoring: null }), new RegExp(`the section is ${MAX_BYTES + 1} bytes, over ${MAX_BYTES}`));
  const lines = expected.split('\n').length - 1;
  fails(11, problemsWith((p, g) => { g.text = g.text.replace(/\n+$/, '\n1'.repeat(MAX_LINES - lines + 1)); }, { authoring: null }), new RegExp(`${MAX_LINES + 1} lines, over ${MAX_LINES}`));
  assert.deepEqual(problemsWith((p, g) => { g.text = g.text.replace(/\n+$/, '\n1'.repeat(MAX_LINES - lines)); }, { authoring: null }), []);
  fails(11, problemsWith((p, g) => { g.text += '{{f:nope}}'; }, { authoring: null }), /does not render: \{\{f:nope\}\} names no fact/);
  fails(11, problemsWith((p, g) => { g.text += '{{tabel}}'; }, { authoring: null }), /the render leaves \{\{tabel\}\}/);
  fails(11, problemsWith(() => {}, { authoring: authoring.replace('Start at medium on the default model', 'Start at medium') }), /differs from the render/);
  fails(11, problemsWith(() => {}, { authoring: authoring.replace(END, '') }), /has no model-guide markers/);
});

test('replaceSection swaps only the text between the markers', () => {
  const doc = `before\n\n${START}\nold\n${END}\n\nafter $& $1\n`;
  assert.equal(replaceSection(doc, `${START}\nnew $&\n${END}\n`), `before\n\n${START}\nnew $&\n${END}\n\nafter $& $1\n`);
  assert.throws(() => replaceSection('no markers\n', 'x'), /markers/);
});

test('syncPicks fills each cell, fact and curve row from the measures and moves no pick', () => {
  const p = picks();
  assert.deepEqual(syncPicks(p, measures, { catalog, data: { batches: 16, amendments: 0 } }), [], 'the seed\'s picks already hold the measured values');
  assert.deepEqual(p, { ...picks(), data: { batches: 16, amendments: 0 } });

  const stale = picks();
  const cell = kind(stale, 'review').stepUp.cells[0];
  Object.assign(cell, { quality: 3, delta: { points: 1, cost: 1, time: 1 }, beatenBy: { model: 'x', effort: 'low' }, rows: { quality: 'benchmarks-1' } });
  delete stale.facts.opusHigh.cost;
  stale.curve.rows[0].cells = [];
  const moved = syncPicks(stale, { ...measures, asOf: '2026-12-01' }, { catalog, data: { batches: 17, amendments: 2 } });
  assert.deepEqual(moved, [
    'fact opusHigh on aa-index: 51.8 · $3.46 · 9.5m (+3.6 for 1.4x $, 1.3x min, beaten by claude-fable-5-2 low), was 51.8 · 9.5m',
    'review stepUp cell 0 (claude-fable-5-2 medium) on bughunt: 41.5 · $26.55 · 20m (+11.2 for 1.7x $, 1.2x min), was 3.0 · $26.55 · 20m',
    'curve claude-fable-5-2 on aa-index: 53.9 56.4 61.8 62.2 64.6, was ',
  ]);
  assert.deepEqual(stale, { ...picks(), asOf: '2026-12-01', data: { batches: 17, amendments: 2 } });
  assert.deepEqual(validatePicks(stale, guideMd, opts({ authoring: null })), []);

  // Without the catalog the runner of a cell is unknown, so beatenBy is left as it is.
  const noCatalog = picks();
  kind(noCatalog, 'general').stepUp.cells[1].beatenBy = false;
  assert.deepEqual(syncPicks(noCatalog, measures), []);
  assert.equal(kind(noCatalog, 'general').stepUp.cells[1].beatenBy, false);
});

// D113, amended by D99: the examples use the defaults at medium, except review steps, which take the guide's review
// start. An effort above medium may appear only in a constant whose model and effort the guide names as a start, and
// every block that uses it gives its calls that kind.
test('the pattern examples use the defaults at medium, and xhigh or max only as a start the guide names, for its kind; each one parses', () => {
  const { authoring: doc } = live;
  const patterns = doc.slice(doc.indexOf('\n## Patterns\n'), doc.indexOf('\n## Profiles: mixing vendors\n'));
  assert.ok(patterns.length > 1000);
  const blocks = [...patterns.matchAll(/```js\n([\s\S]*?)```/g)].map((m) => m[1]);
  assert.ok(blocks.length >= 8);
  for (const code of blocks) parse(`async function f() {\n${code}\n}`, { ecmaVersion: 'latest', sourceType: 'module' });
  assert.match(patterns, /^const CODEX = \{ runner: 'codex', model: 'gpt-6.2-sol', effort: 'medium' \};$/m);
  assert.match(patterns, /^const CLAUDE = \{ model: 'claude-opus-5-5', effort: 'medium' \};$/m);
  assert.match(patterns, /^const ROUTINE = \{ runner: 'codex', model: 'gpt-6.1-terra', effort: 'medium', kind: 'general' \};$/m);
  assert.match(patterns, /^const REVIEW = \{ runner: 'codex', model: 'gpt-6.2-sol', effort: 'medium', kind: 'review' \};$/m);
  // REVIEW is a review start the guide names (D99; Sol 6.2 medium since the research run of 2026-11-18).
  assert.ok(picksOf(live.picks()).some(({ kind, column, cell }) => kind === 'review' && column === 'start' && !cell.aside && cell.model === 'gpt-6.2-sol' && cell.effort === 'medium'));
  assert.doesNotMatch(patterns, /effort: '(low|high)'/);
  // The guide's starts above medium, as "model effort kind".
  const starts = new Set(picksOf(live.picks()).filter(({ column, cell }) => column === 'start' && ['xhigh', 'max'].includes(cell.effort)).map(({ kind, cell }) => `${cell.model} ${cell.effort} ${kind}`));
  const top = [...patterns.matchAll(/^const (\w+) = \{[^}]*model: '([^']+)', effort: '(xhigh|max)', kind: '([^']+)' \};$/gm)];
  // No constant is above medium now; one that is must be such a start, for its kind.
  assert.deepEqual(top.map((m) => m[1]), []);
  for (const [, name, model, effort, kind] of top) {
    assert.ok(starts.has(`${model} ${effort} ${kind}`), `${name}: ${model} ${effort} is no ${kind} start in the guide`);
    // It carries its kind, and nothing after the spread sets another.
    for (const line of patterns.split('\n').filter((l) => l.includes(`...${name}`))) assert.doesNotMatch(line.slice(line.indexOf(`...${name}`)), /kind:/, line);
  }
  // No code names xhigh, max, low or high but that constant.
  for (const code of blocks) assert.doesNotMatch(code.replace(/^const REVIEW = .*$/m, ''), /xhigh|\bmax\b|effort: '(low|high)'/, code);
});

// D99: the Profiles section's example reviews at the guide's review start and implements and fixes on the opus profile.
test('the implement-and-review example reviews at the guide\'s review start and fixes on the default, each step with its kind', () => {
  const example = /```js\n(export const meta = \{\n {2}name: 'implement-and-review'[\s\S]*?)```/.exec(live.authoring)?.[1];
  assert.ok(example, 'the example is in the skill\'s text');
  const calls = [...example.matchAll(/agent(?:Detail)?\([\s\S]*?\{([\s\S]*?)\}\s*\)/g)].map((m) => m[1]);
  const opts = (label) => calls.find((c) => c.includes(`label: '${label}'`));
  assert.match(opts('implement'), /kind: 'implement',[\s\S]*profile: 'opus'/);
  assert.match(opts('codex-review'), /kind: 'review', model: 'gpt-6\.2-sol', effort: 'medium'/);
  assert.match(opts('fix'), /kind: 'implement',[\s\S]*profile: 'opus'/);
  const starts = picksOf(live.picks()).filter(({ kind, column }) => kind === 'review' && column === 'start').map(({ cell }) => `${cell.model} ${cell.effort}`);
  assert.ok(starts.includes('gpt-6.2-sol medium'), starts.join(', '));
  assert.doesNotMatch(example, /sonnet|profile: 'sol'/);
});

// Since merge 5 of D118 the core (bare swarm --skill) holds this advice, and the guide's (above) is a route.
test('the core sends a lead to the default first, and the guide says where the default is', () => {
  const core = readSegments(ROOT).core;
  assert.match(core, /- Start at medium on the model your kind's row names\. Where the row starts on the default model, leave `model`, `effort` and `profile` out: /);
  assert.match(core, /Where the row names one model for every lead, as `general` and `implement` do, pass that `model`, also from a lead of another vendor\./);
  assert.match(core, /- Leave the default only for a measured reason\./);
  assert.doesNotMatch(live.authoring, /take the model and effort from that table/);
  assert.match(live.guideMd, /leave `model`, `effort` and `profile` out \(`swarm --skill profiles`\); where the row names one model for every lead, pass that `model`/);
  assert.doesNotMatch(live.authoring, /\(above\)/);
});

// NOTES item 2 of merge 5: SKILL.md sends a lead to bare swarm --skill, and the core names each kind's page.
test('the skill points at the guide: the core names swarm --skill models <kind> for each kind it uses', () => {
  assert.match(readSegments(ROOT).core, /read `swarm --skill models <kind>` once for each kind you will use/);
  assert.match(read(ROOT, 'skill', 'SKILL.md'), /Run `swarm --skill` and follow what it prints before you write a script\./);
});

test('--check passes on the repository and ends with the effort line; it fails with the problem on a doctored picks file', () => {
  const ok = spawnSync(process.execPath, [join(ROOT, 'src', 'model-guide.mjs'), '--check'], { encoding: 'utf8', env: { ...process.env, SWARM_MODELS_DIR: '' } });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /^ok: \d+ rows cited; the section is \d+ bytes, \d+ lines\n/m);
  assert.ok(ok.stdout.endsWith(`${effortLine(live.picks())}\n`));

  // The seed's guide with one reason removed, in a folder of its own, against a document that holds its section.
  const dir = tempDir('mg-');
  cpSync(join(FIX, 'guide.md'), join(dir, 'guide.md'));
  writeFileSync(join(dir, 'AUTHORING.md'), authoring);
  const p = picks();
  delete kind(p, 'review').stepUp.cells[1].because;
  kind(p, 'general').start.cells[0].quality = 50;
  writeFileSync(join(dir, 'picks.json'), JSON.stringify(p));
  const bad = spawnSync(process.execPath, [join(ROOT, 'src', 'model-guide.mjs'), '--check', '--doc', join(dir, 'AUTHORING.md')], { encoding: 'utf8', env: { ...process.env, SWARM_MODELS_DIR: dir } });
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /check 5: review stepUp cell 1 \(gpt-6.1-terra max\) is at max, with no because/);
  assert.match(bad.stdout, /check 11: the section in docs\/authoring\/models\.md differs/);
  assert.match(bad.stdout, /check 10 skipped: .*measures.json is missing/);
  assert.ok(bad.stdout.endsWith(`${EFFORT_LINE}\n`));
  // --sync and --drift need the measures.
  const sync = spawnSync(process.execPath, [join(ROOT, 'src', 'model-guide.mjs'), '--sync', '--doc', join(dir, 'AUTHORING.md')], { encoding: 'utf8', env: { ...process.env, SWARM_MODELS_DIR: dir } });
  assert.equal(sync.status, 2);
  assert.match(sync.stderr, /measures\.json is missing/);
  assert.deepEqual(JSON.parse(read(dir, 'picks.json')), p);
});

test('--write rewrites only the section of the document it is given', async () => {
  const dir = tempDir('mg-');
  const doc = join(dir, 'AUTHORING.md');
  writeFileSync(doc, `# Top\n\n${START}\nstale\n${END}\n\n## Running\n`);
  const run = spawnSync(process.execPath, [join(ROOT, 'src', 'model-guide.mjs'), '--write', '--doc', doc], { encoding: 'utf8', env: { ...process.env, SWARM_MODELS_DIR: '' } });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.equal(read(doc), `# Top\n\n${await liveSection()}\n## Running\n`);
  assert.ok(run.stdout.endsWith(`${effortLine(live.picks())}\n`));
});

// The guide as it is now, against the committed batches: at the data state its picks record (D110), which is the whole
// of the data unless rows were imported with no pick reviewed yet.
test('the guide checks against the committed batches and measures, and --sync on them moves nothing', async () => {
  const p = live.picks();
  assert.ok(Number.isInteger(p.data?.batches) && Number.isInteger(p.data?.amendments), 'models/picks.json records the data its values came from');
  const { cite, rowById: liveRow, measures: liveMeasures, now } = await checkInputs(p, live.guideMd);
  assert.ok(liveMeasures, 'models/measures.json exists beside the batches');
  assert.ok(p.data.batches <= now.batches && p.data.amendments <= now.amendments, 'the picks cannot be of more data than there is');
  assert.deepEqual(validatePicks(p, live.guideMd, { catalog, cite, rowById: liveRow, measures: liveMeasures, authoring: live.models }), []);
  if (p.data.batches === now.batches && p.data.amendments === now.amendments) {
    const synced = live.picks();
    assert.deepEqual(syncPicks(synced, liveMeasures, { catalog, data: now }), []);
    assert.deepEqual(synced, live.picks());
  }
});

// D118 merge 3: with no --doc the section is in the skill's models segment, and docs/AUTHORING.md is regenerated with it.
// D130: the plan picks sit on the contest's place board, so the place the guide prints is the measured one.
test('a plan pick prints the place the data measures: a re-score moves the guide, a typed place is caught, and the hazards board gives no delta across runners', async () => {
  const p = live.picks();
  const { cite, rowById: liveRow, measures: liveMeasures } = await checkInputs(p, live.guideMd);
  const o = { catalog, cite, rowById: liveRow, measures: liveMeasures, authoring: null };
  const plan = kind(p, 'plan');
  const start = plan.start.cells[0];
  const cheaper = plan.cheaper.cells[0];
  assert.deepEqual([start.board, start.model, start.effort], ['own-contest-place', 'claude-fable-5-2', 'medium']);
  // The research run of 2026-11-18: Codex's cheaper pick is gone; Astra 6.2 high is shown against the start, not picked.
  assert.deepEqual([cheaper.board, cheaper.model, cheaper.effort, cheaper.aside], ['own-contest-place', 'gpt-6.2-astra', 'high', true]);
  for (const c of [start, cheaper]) assert.equal(liveRow(c.rows.quality).metric, 'head-to-head place');
  // No score is typed into the plan row: every number beside a pick comes from its cell.
  for (const col of ['start', 'stepUp', 'cheaper']) assert.doesNotMatch(plan[col].text.replace(/\([^)]*\)/g, ''), /\d\.\d/, col);
  const row = (picks) => renderGuide(live.guideMd, picks).split('\n').find((l) => l.startsWith('| `plan`'));
  assert.ok(row(p).includes(`| \`claude-fable-5-2\` medium ${num(start.quality, 1)} · `));
  assert.ok(row(p).includes('| No pick: Codex\'s `gpt-6.2-astra` high is '));

  // The contest is scored again and Fable 5.2 medium's place is 50: --sync prints 50.0, and the cheaper pick's delta moves with it.
  const rescored = structuredClone(liveMeasures);
  rescored.boards['own-contest-place'].cells.find((c) => c.model === 'claude-fable-5-2' && c.effort === 'medium').quality = 50;
  const synced = live.picks();
  syncPicks(synced, rescored, { catalog });
  assert.ok(row(synced).includes('| `claude-fable-5-2` medium 50.0 · '), row(synced));
  assert.doesNotMatch(row(synced), new RegExp(`medium ${num(start.quality, 1).replace('.', '\\.')} · `));
  assert.equal(kind(synced, 'plan').cheaper.cells[0].delta.points, Number((cheaper.quality - 50).toPrecision(6)));
  // The picks left as they were fail against the new score.
  fails(10, validatePicks(live.picks(), live.guideMd, { ...o, measures: rescored }), /plan start cell 0 \(claude-fable-5-2 medium\) on own-contest-place: quality is [\d.]+, measured 50/);
  // A place that is not the measured one is caught.
  const typed = live.picks();
  kind(typed, 'plan').start.cells[0].quality = 99.9;
  fails(10, validatePicks(typed, live.guideMd, o), /plan start cell 0 \(claude-fable-5-2 medium\) on own-contest-place: quality is 99\.9, measured [\d.]+/);

  // Fitz's step up (D130): Fable 5.2 high over the start, decided on the index, with its contest place beside it.
  // Carbon, best but slowest before, was taken out by the research run of 2026-11-18.
  const [fableHigh, fablePlace, up, onIndex, prior, againstStart] = plan.stepUp.cells;
  assert.deepEqual([fableHigh.model, fableHigh.effort, fableHigh.board, fableHigh.vs, !!fableHigh.aside], ['claude-fable-5-2', 'high', 'aa-index', { model: start.model, effort: start.effort }, false]);
  assert.deepEqual([fablePlace.board, fablePlace.vs, fablePlace.aside], ['own-contest-place', { model: start.model, effort: start.effort }, true]);
  assert.ok(!plan.stepUp.cells.some((c) => c.model === 'gemini-4-carbon-medium'));
  assert.ok(fableHigh.delta.points > 0 && fablePlace.delta.points < 0, 'the index gains; the re-ranked contest places it below medium');
  // Codex leads' step is Astra 6.2 xhigh (D132), decided on the index over its high, with its contest place, its
  // predecessor's and where it stands against the start beside it; no Codex pick sits under it any more.
  assert.deepEqual([up.board, up.model, up.effort, up.vs, !!up.aside, !!up.because, !!up.despite], ['own-contest-place', 'gpt-6.2-astra', 'xhigh', undefined, false, true, true]);
  assert.deepEqual([onIndex.model, onIndex.vs, onIndex.board, onIndex.aside], ['gpt-6.2-astra', { model: 'gpt-6.2-astra', effort: 'high' }, 'aa-index', true]);
  assert.deepEqual([prior.model, prior.effort, prior.aside], ['gpt-6-astra', 'xhigh', true]);
  assert.deepEqual([againstStart.vs, againstStart.aside], [{ model: start.model, effort: start.effort }, true]);
  assert.match(plan.stepUp.text, /Codex leads \{2\}, never below high: index \{3:d\} over its high /);
  // Astra below high and Fable 5.2 xhigh do not pay, and none is a pick (check 9).
  assert.deepEqual(plan.avoid.cells.map((c) => [c.board, c.model, c.effort]), [['own-contest-place', 'gpt-6-astra', 'medium'], ['own-contest-place', 'claude-fable-5-2', 'xhigh'], ['own-contest-place', 'gpt-6.2-astra', 'low'], ['own-contest-place', 'gpt-6.2-astra', 'medium']]);
  const stale = live.picks();
  kind(stale, 'plan').stepUp.cells[2].vs = { model: 'gpt-6.2-astra', effort: 'medium' };
  syncPicks(stale, liveMeasures, { catalog });
  fails(6, validatePicks(stale, live.guideMd, o), /plan stepUp cell 2 \(gpt-6\.2-astra xhigh\) steps up from gpt-6\.2-astra medium, which is no pick of plan/);

  // On the hazards board a delta against another runner's cell is refused, and --sync fills none.
  const hazards = live.picks();
  kind(hazards, 'plan').cheaper.cells[0].board = 'own-contest';
  fails(10, validatePicks(hazards, live.guideMd, o), /plan cheaper cell 0 \(gpt-6\.2-astra high\): its vs, claude-fable-5-2 medium, is of another runner, and own-contest compares within one runner only/);
  assert.deepEqual(syncPicks(hazards, liveMeasures, { catalog }), []);
});

// The research run of 2026-11-18's review: the 8-PR scores in the review row were typed, so a re-score left them stale.
test('the review row\'s 8-PR scores come from their cells: a re-score moves the text, and the later video\'s scores are cited, not typed', async () => {
  const p = live.picks();
  const { cite, rowById: liveRow, measures: liveMeasures } = await checkInputs(p, live.guideMd);
  const { avoid } = kind(p, 'review');
  const on8pr = avoid.cells.filter((c) => c.board === 'theo-8pr');
  assert.deepEqual(on8pr.map((c) => [c.model, c.effort]), [['gpt-6.1-sol', 'xhigh'], ['gpt-6-astra', 'xhigh'], ['claude-fable-5-2', 'xhigh'], ['claude-sonnet-5-5', 'max']]);
  for (const c of on8pr) assert.equal(liveRow(c.rows.quality).metric, 'score (value plus novelty)');
  const at = on8pr.map((c) => avoid.cells.indexOf(c));
  assert.ok(avoid.text.includes(`they scored {${at[0]}:q} and {${at[1]}:q} at xhigh on Theo's 8-PR board, Claude {${at[2]}:q} to {${at[3]}:q} (r2t-1, r2t-9, vi-195, vi-144)`), avoid.text);
  // The later video's Review scores have no board (tasks, scale, harness and effort not stated): their rows are cited,
  // no number of theirs is typed, and the text says they are not comparable with the 8-PR board.
  const board = ' (r2t-1, r2t-9, vi-195, vi-144)';
  const video = avoid.text.slice(avoid.text.indexOf(board) + board.length);
  assert.match(video, /not comparable.* \(vin-12, vin-4\)$/);
  assert.doesNotMatch(video.replace(/\([^)]*\)/g, '').replace(/(Sol|Astra) 6(\.\d)?/g, ''), /\d/);
  for (const id of citedIds(video, cite)) assert.equal(liveRow(id).metric, 'Review score', id);

  const row = (picks) => renderGuide(live.guideMd, picks).split('\n').find((l) => l.startsWith('| `review`'));
  assert.ok(row(p).includes(`they scored ${num(on8pr[0].quality, 1)} and ${num(on8pr[1].quality, 1)} at xhigh on Theo's 8-PR board, Claude ${num(on8pr[2].quality, 1)} to ${num(on8pr[3].quality, 1)} (`), row(p));
  // The board is scored again and Sol 6.1's score is 99: --sync prints 99.0, and the picks left as they were fail.
  const rescored = structuredClone(liveMeasures);
  rescored.boards['theo-8pr'].cells.find((c) => c.model === 'gpt-6.1-sol' && c.effort === 'xhigh').quality = 99;
  const synced = live.picks();
  syncPicks(synced, rescored, { catalog });
  assert.ok(row(synced).includes(`they scored 99.0 and ${num(on8pr[1].quality, 1)} at xhigh on Theo's 8-PR board`), row(synced));
  fails(10, validatePicks(live.picks(), live.guideMd, { catalog, cite, rowById: liveRow, measures: rescored, authoring: null }), /review avoid cell \d+ \(gpt-6\.1-sol xhigh\) on theo-8pr: quality is 14, measured 99/);
});

// D130: Fitz's merge check is Opus 5.5 high alone; Terra 6.1 max, the gate before, does not pay, with the eval's result.
test('verify\'s merge check is Opus 5.5 high alone, and Terra 6.1 max does not pay, with the eval\'s result beside it', async () => {
  const p = live.picks();
  const { rowById: liveRow } = await checkInputs(p, live.guideMd);
  const { start, stepUp, avoid } = kind(p, 'verify');
  const [gate, measured] = stepUp.cells;
  assert.deepEqual([gate.model, gate.effort, gate.vs, !!gate.aside, measured.board, measured.model, measured.effort, measured.aside], ['claude-opus-5-5', 'high', { model: 'claude-opus-5-5', effort: 'medium' }, false, 'own-verify', 'claude-opus-5-5', 'high', true]);
  assert.match(stepUp.text, /^The merge check: \{0\} alone, also on work a Claude model wrote/);
  assert.match(gate.because, /Opus high alone.*D130/);
  // The start is unchanged: another vendor than the author, at medium.
  assert.deepEqual(start.cells.map((c) => [c.model, c.effort]), [['gpt-6.2-sol', 'medium'], ['claude-opus-5-5', 'medium']]);
  assert.deepEqual(avoid.cells.map((c) => [c.board, c.model, c.effort]), [['own-verify', 'gpt-6.1-terra', 'max']]);
  assert.match(avoid.text, /\{0\} as the gate: \{0:q\} right, the fewest of twelve cells, and an alarm on 9 of the 18 claims that hold \(oen-795593573214, oen-425635046730\)/);
  assert.equal(liveRow('own-evals.20261118-425635046730').value, 50);
  assert.equal(liveRow('own-evals.20261118-425635046730').metric, 'false alarm rate');
});

// D130: Fitz's answers on judge, browser and extract.
test('a judge is Opus 5.5 medium alone, and browser and extract start on Terra 6.1 medium with a faster pick for when the person asks for speed', () => {
  const p = live.picks();
  const judge = kind(p, 'judge');
  assert.deepEqual(judge.start.cells.map((c) => [c.model, c.effort]), [['claude-opus-5-5', 'medium']]);
  assert.ok(judge.stepUp.cells.every((c) => c.aside && c.model === 'claude-opus-5-5' && c.effort === 'high'), 'no step up: Opus 5.5 high is shown, not picked');
  assert.equal(judge.avoid.text, 'Averaging a split verdict: report it');
  for (const [k, fast] of [['browser', ['claude-sonnet-5-5', 'medium']], ['extract', ['claude-opus-5-5', 'low']]]) {
    const row = kind(p, k);
    const picks = row.start.cells.filter((c) => !c.aside);
    assert.deepEqual(picks.map((c) => [c.board, c.model, c.effort]), [[`own-${k}`, 'gpt-6.1-terra', 'medium']], `${k}: one start, for every lead`);
    const speed = row.stepUp.cells[0];
    assert.deepEqual([speed.board, speed.model, speed.effort, speed.vs, !!speed.aside, !!speed.because], [`own-${k}`, ...fast, undefined, false, true]);
    assert.match(row.stepUp.text, /^When the person asks for speed: \{0:b\}/);
    assert.ok(speed.minutes < picks[0].minutes && speed.quality === picks[0].quality, `${k}: faster at the same score`);
    assert.deepEqual(row.cheaper.cells, []);
  }
});

test('--write with no --doc rewrites docs/authoring/models.md and regenerates docs/AUTHORING.md from the segments', () => {
  const dir = tempDir('mg-');
  try {
    cpSync(join(ROOT, 'src'), join(dir, 'src'), { recursive: true });
    cpSync(join(ROOT, 'docs', 'authoring'), join(dir, 'docs', 'authoring'), { recursive: true });
    cpSync(join(ROOT, 'docs', 'AUTHORING.md'), join(dir, 'docs', 'AUTHORING.md'));
    symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'));
    const models = join(dir, 'docs', 'authoring', 'models.md');
    writeFileSync(models, replaceSection(live.models, `${START}\nstale\n${END}\n`));
    const env = { ...process.env, SWARM_MODELS_DIR: join(ROOT, 'models'), SWARM_MODEL_CATALOG: join(ROOT, 'models', 'catalog.json') };
    const stale = spawnSync(process.execPath, [join(dir, 'src', 'model-guide.mjs'), '--check'], { encoding: 'utf8', env });
    assert.equal(stale.status, 1);
    assert.match(stale.stdout, /check 11: the section in docs\/authoring\/models\.md differs from the render; run node src\/model-guide\.mjs --write/);
    const run = spawnSync(process.execPath, [join(dir, 'src', 'model-guide.mjs'), '--write'], { encoding: 'utf8', env });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.match(run.stdout, /docs\/authoring\/models\.md: the section is rewritten\n.*docs\/AUTHORING\.md: already current\n/);
    assert.equal(read(models), live.models);
    assert.equal(read(dir, 'docs', 'AUTHORING.md'), read(ROOT, 'docs', 'AUTHORING.md'));
    // The handbook is regenerated even when only it is stale.
    writeFileSync(join(dir, 'docs', 'AUTHORING.md'), 'old\n');
    const again = spawnSync(process.execPath, [join(dir, 'src', 'model-guide.mjs'), '--write'], { encoding: 'utf8', env });
    assert.match(again.stdout, /models\.md: the section is already current\n.*docs\/AUTHORING\.md: regenerated\n/);
    assert.equal(read(dir, 'docs', 'AUTHORING.md'), read(ROOT, 'docs', 'AUTHORING.md'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A copy of the repository's code, segments, handbook and models, to run the guide's commands against.
const scratchRepo = () => {
  const dir = tempDir('mg-');
  cpSync(join(ROOT, 'src'), join(dir, 'src'), { recursive: true });
  cpSync(join(ROOT, 'docs', 'authoring'), join(dir, 'docs', 'authoring'), { recursive: true });
  cpSync(join(ROOT, 'docs', 'AUTHORING.md'), join(dir, 'docs', 'AUTHORING.md'));
  cpSync(join(ROOT, 'models'), join(dir, 'models'), { recursive: true });
  symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'));
  return dir;
};

test('--write and --sync with --doc naming docs/authoring/models.md itself regenerate docs/AUTHORING.md, as with no --doc', () => {
  const dir = scratchRepo();
  try {
    const models = join(dir, 'docs', 'authoring', 'models.md');
    const env = { ...process.env, SWARM_MODELS_DIR: join(dir, 'models') };
    for (const mode of ['--write', '--sync']) {
      writeFileSync(models, replaceSection(live.models, `${START}\nstale\n${END}\n`));
      writeFileSync(join(dir, 'docs', 'AUTHORING.md'), 'old\n');
      const run = spawnSync(process.execPath, [join(dir, 'src', 'model-guide.mjs'), mode, '--doc', models], { encoding: 'utf8', env });
      assert.equal(run.status, 0, run.stdout + run.stderr);
      assert.match(run.stdout, /docs\/authoring\/models\.md: the section is rewritten\n.*docs\/AUTHORING\.md: regenerated\n/);
      assert.equal(read(dir, 'docs', 'AUTHORING.md'), read(ROOT, 'docs', 'AUTHORING.md'));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--write and --sync stop with one line and write nothing when a segment file is missing', () => {
  const dir = scratchRepo();
  try {
    const models = join(dir, 'docs', 'authoring', 'models.md');
    const stale = replaceSection(live.models, `${START}\nstale\n${END}\n`);
    writeFileSync(models, stale);
    rmSync(join(dir, 'docs', 'authoring', 'agy.md'));
    const picksBefore = read(dir, 'models', 'picks.json');
    const env = { ...process.env, SWARM_MODELS_DIR: join(dir, 'models') };
    for (const mode of ['--write', '--sync']) {
      const run = spawnSync(process.execPath, [join(dir, 'src', 'model-guide.mjs'), mode], { encoding: 'utf8', env });
      assert.equal(run.status, 1, run.stdout + run.stderr);
      assert.match(run.stderr, /^cannot read .*docs\/authoring\/agy\.md: ENOENT; nothing written\n$/);
      assert.equal(run.stdout, '');
      assert.equal(read(models), stale);
      assert.equal(read(dir, 'models', 'picks.json'), picksBefore);
      assert.equal(read(dir, 'docs', 'AUTHORING.md'), read(ROOT, 'docs', 'AUTHORING.md'));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
