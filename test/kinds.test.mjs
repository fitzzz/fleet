// The kind option on agent() (D105, D114): one of eleven names, recorded, never in the cache key, and at most one
// flagged: line: a browser step above medium, a model and effort models/picks.json lists as not paying for the kind, or
// xhigh, max or ultra that no pick of the kind names. The fixture is the version 2 seed's picks.json.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkOpts, loadConfig, resolveProfile } from '../src/config.mjs';
import { canonicalOpts } from '../src/keys.mjs';
import { KINDS, kindFlag, readPicks } from '../src/kinds.mjs';
import { readCatalog } from '../src/models.mjs';
import { META, finished, launch, project, promptFor, returns } from './harness.mjs';
import { tempDir } from './tmp.mjs';

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'kinds');
const picks = readPicks(FIXTURE);
const catalog = readCatalog();
const lit = (value) => JSON.stringify(value);
const TAIL = (kind) => `; fleet models --kind ${kind} shows what each effort buys`;
const TOP = (kind) => `; fleet models --kind ${kind} shows what the step up buys and costs`;
const clone = (value) => JSON.parse(JSON.stringify(value));

test('KINDS is the eleven names, and agent() takes only those', () => {
  assert.deepEqual(KINDS, ['plan', 'implement', 'large-repo', 'review', 'verify', 'research', 'extract', 'judge', 'synthesize', 'browser', 'general']);
  assert.throws(() => checkOpts({ kind: 'coding' }), { name: 'TypeError', message: `agent(): unknown kind "coding". Known: ${KINDS.join(', ')}` });
  assert.throws(() => checkOpts({ kind: 3 }), /unknown kind "3"/);
  for (const kind of KINDS) assert.doesNotThrow(() => checkOpts({ kind }), kind);
  assert.doesNotThrow(() => checkOpts({}));
});

test('kindFlag: a cell that does not pay, by its gain over the cell it is set against, or by its values', () => {
  assert.ok(picks && catalog, 'the fixture and the catalog are read');
  assert.equal(kindFlag(picks, catalog, 'general', 'claude-opus-5-5', 'max'),
    `flagged: claude-opus-5-5 at max does not pay for kind 'general' (+1.7 for 1.7x $, 1.6x min over claude-opus-5-5 xhigh on aa-index)${TAIL('general')}`);
  assert.equal(kindFlag(picks, catalog, 'implement', 'claude-opus-5-5', 'low'),
    `flagged: claude-opus-5-5 at low does not pay for kind 'implement' (-21.2 for 0.5x $, 0.5x min over claude-opus-5-5 medium on tb4-aa)${TAIL('implement')}`);
  // A board scored in whole numbers keeps its decimals (Briefcase Elo).
  assert.equal(kindFlag(picks, catalog, 'research', 'claude-fable-5-2', 'medium'),
    `flagged: claude-fable-5-2 at medium does not pay for kind 'research' (+2 for 1.6x $, 1.1x min over claude-opus-5-5 medium on briefcase)${TAIL('research')}`);
  // A cell with no delta says its own values; haiku is the catalog's claude-haiku-5-5.
  assert.equal(kindFlag(picks, catalog, 'general', 'claude-sonnet-5-5', 'medium'),
    `flagged: claude-sonnet-5-5 at medium does not pay for kind 'general' (30.8 · $0.78 · 3.7m on aa-index)${TAIL('general')}`);
  assert.equal(kindFlag(picks, catalog, 'browser', 'haiku', 'medium'),
    `flagged: claude-haiku-5-5 at medium does not pay for kind 'browser' (28.6 · $0.02 · 1.3m on automation-aa)${TAIL('browser')}`);
  // Not paying for one kind is not a flag for another.
  assert.equal(kindFlag(picks, catalog, 'implement', 'claude-fable-5-2', 'medium'), null);
});

test('kindFlag: an avoid cell gives its because when it has no delta, and an aside cell is no flag', () => {
  const p = clone(picks);
  const row = p.kinds.find((k) => k.kind === 'review');
  row.avoid.cells.push({ model: 'gpt-6-astra', effort: 'high', board: 'bughunt', because: 'Fewer bugs than Sol 6.1 medium for more dollars.' });
  row.avoid.cells.push({ model: 'gpt-6-astra', effort: 'low', board: 'bughunt', aside: true, delta: { points: -9, cost: 0.5, time: 0.5 } });
  assert.equal(kindFlag(p, catalog, 'review', 'gpt-6-astra', 'high'),
    `flagged: gpt-6-astra at high does not pay for kind 'review' (Fewer bugs than Sol 6.1 medium for more dollars.)${TAIL('review')}`);
  assert.equal(kindFlag(p, catalog, 'review', 'gpt-6-astra', 'low'), null);
});

test('kindFlag: xhigh, max or ultra that no pick of the kind names, with the kind\'s start picks', () => {
  assert.equal(kindFlag(picks, catalog, 'review', 'gpt-6-astra', 'xhigh'),
    `flagged: kind 'review' at xhigh: no measured pick names gpt-6-astra at xhigh; the picks start at claude-opus-5-5 medium and gpt-6.1-sol medium${TOP('review')}`);
  assert.equal(kindFlag(picks, catalog, 'research', 'claude-opus-5-5', 'max'),
    `flagged: kind 'research' at max: no measured pick names claude-opus-5-5 at max; the picks start at claude-opus-5-5 medium${TOP('research')}`);
  assert.equal(kindFlag(picks, catalog, 'implement', 'gpt-6.1-sol', 'ultra'),
    `flagged: kind 'implement' at ultra: no measured pick names gpt-6.1-sol at ultra; the picks start at claude-opus-5-5 medium and gpt-6.1-sol medium${TOP('implement')}`);
  // agy's bare family name at xhigh: no pick names Carbon there.
  assert.match(kindFlag(picks, catalog, 'review', 'gemini-4-carbon', 'xhigh'), /^flagged: kind 'review' at xhigh: no measured pick names gemini-4-carbon at xhigh;/);
  // An aside cell at xhigh is not a pick: GDPval's Opus 5.5 xhigh is aside, Briefcase's is the pick, so only a kind
  // whose only xhigh cell is aside flags.
  const p = clone(picks);
  const research = p.kinds.find((k) => k.kind === 'research');
  research.stepUp.cells = research.stepUp.cells.filter((c) => c.effort !== 'xhigh' || c.aside);
  assert.match(kindFlag(p, catalog, 'research', 'claude-opus-5-5', 'xhigh'), /^flagged: kind 'research' at xhigh: no measured pick names claude-opus-5-5 at xhigh;/);
  // Below xhigh, a model and effort that is neither a pick nor in "does not pay" is no flag.
  assert.equal(kindFlag(picks, catalog, 'review', 'gpt-6-astra', 'high'), null);
  assert.equal(kindFlag(picks, catalog, 'implement', 'gpt-6-astra', 'medium'), null);
});

test('kindFlag: a pick is never flagged, at any effort and through an alias', () => {
  for (const row of picks.kinds) {
    for (const col of ['start', 'stepUp', 'cheaper']) {
      for (const c of row[col].cells ?? []) {
        if (c.aside) continue;
        assert.equal(kindFlag(picks, catalog, row.kind, c.model, c.effort), null, `${row.kind} ${col} ${c.model} ${c.effort}`);
      }
    }
  }
  // The six picks at xhigh or max.
  assert.equal(kindFlag(picks, catalog, 'review', 'gpt-6.1-terra', 'max'), null);
  assert.equal(kindFlag(picks, catalog, 'verify', 'gpt-6.1-terra', 'max'), null);
  assert.equal(kindFlag(picks, catalog, 'large-repo', 'gpt-6.1-sol', 'max'), null);
  assert.equal(kindFlag(picks, catalog, 'plan', 'gpt-6-astra', 'xhigh'), null);
  assert.equal(kindFlag(picks, catalog, 'research', 'claude-opus-5-5', 'xhigh'), null);
  // agy's bare family name at medium is the picked gemini-4-carbon-medium.
  assert.equal(kindFlag(picks, catalog, 'review', 'gemini-4-carbon', 'medium'), null);
  // A pick that is also listed in "does not pay" (the checks forbid it) is still not flagged.
  const p = clone(picks);
  p.kinds.find((k) => k.kind === 'review').avoid.cells.push({ model: 'gpt-6.1-terra', effort: 'max', board: 'bughunt', because: 'x' });
  assert.equal(kindFlag(p, catalog, 'review', 'gpt-6.1-terra', 'max'), null);
});

test('kindFlag: browser above medium comes first and needs no picks; nothing else without a kind, a model or picks', () => {
  assert.equal(kindFlag(picks, catalog, 'browser', 'claude-sonnet-5-5', 'high'), "flagged: kind 'browser' at high: browser work runs at medium or lower");
  assert.equal(kindFlag(picks, catalog, 'browser', 'gpt-6.1-sol', 'xhigh'), "flagged: kind 'browser' at xhigh: browser work runs at medium or lower");
  assert.equal(kindFlag(null, null, 'browser', 'claude-sonnet-5-5', 'max'), "flagged: kind 'browser' at max: browser work runs at medium or lower");
  assert.equal(kindFlag(picks, catalog, 'browser', 'claude-sonnet-5-5', 'medium'), null);
  assert.equal(kindFlag(picks, catalog, undefined, 'gpt-6-astra', 'xhigh'), null);
  assert.equal(kindFlag(picks, catalog, 'review', undefined, 'xhigh'), null);
  assert.equal(kindFlag(null, catalog, 'review', 'gpt-6-astra', 'xhigh'), null);
  assert.equal(kindFlag(null, catalog, 'general', 'claude-opus-5-5', 'max'), null);
  // A kind picks.json has no row for flags nothing.
  assert.equal(kindFlag({ ...picks, kinds: picks.kinds.filter((k) => k.kind !== 'review') }, catalog, 'review', 'gpt-6-astra', 'xhigh'), null);
});

test('readPicks: null when picks.json is missing, broken or not schema 2, and then no picks flag', () => {
  const empty = tempDir('kinds-');
  assert.equal(readPicks(empty), null);
  const broken = tempDir('kinds-');
  writeFileSync(join(broken, 'picks.json'), '{ "kinds": [');
  assert.equal(readPicks(broken), null);
  assert.equal(kindFlag(readPicks(broken), catalog, 'review', 'gpt-6-astra', 'xhigh'), null);
  // Version 1's picks.json (schema 1: quality, economical, fast and weak columns) is not read.
  const v1 = tempDir('kinds-');
  writeFileSync(join(v1, 'picks.json'), JSON.stringify({ schema: 1, kinds: [{ kind: 'review', weak: { cells: [] } }] }));
  assert.equal(readPicks(v1), null);
  const prior = process.env.SWARM_MODELS_DIR;
  process.env.SWARM_MODELS_DIR = FIXTURE;
  try {
    assert.deepEqual(readPicks(), picks);
  } finally {
    if (prior === undefined) delete process.env.SWARM_MODELS_DIR;
    else process.env.SWARM_MODELS_DIR = prior;
  }
});

test('kind is not part of the cache key', () => {
  const resolved = resolveProfile({ runner: 'codex', model: 'gpt-6.1-terra', effort: 'xhigh' }, loadConfig(join(tmpdir(), 'no-such-fleet-config.json')));
  assert.equal(canonicalOpts({ kind: 'implement' }, resolved), canonicalOpts({}, resolved));
});

// The engine is started by the hc core with the core's own environment, so SWARM_MODELS_DIR set here does not reach it:
// it reads this checkout's models/picks.json. So the lines a run must log are what kindFlag gives for that file (the
// lines themselves are checked on the fixture above), and the run checks that each is logged once per kind, model and
// effort and that a pick and a step without a kind log none.
test('a run records the kind on the agent and its starting row, and flags once per kind, model and effort', { timeout: 180000 }, async () => {
  const p = project({ vendors: true });
  const opts = (label, kind, effort) => ({ profile: 'cx', model: 'gpt-6.1-sol', effort, kind, label, stallMs: 10000 });
  const steps = [['a', 'browser', 'high'], ['b', 'browser', 'high'], ['c', 'browser', 'medium'], ['d', undefined, 'high'],
    ['e', 'review', 'xhigh'], ['f', 'review', 'xhigh'], ['g', 'review', 'medium']];
  const source = `${META()}${steps.map(([label, kind, effort]) => `const ${label} = await agent(${lit(promptFor(returns(label.toUpperCase()), label))}, ${lit(opts(label, kind, effort))});\n`).join('')}return [${steps.map(([label]) => label).join(', ')}];`;
  const { result, state, journal } = await finished(await launch(p, source));
  assert.deepEqual(result.value, steps.map(([label]) => label.toUpperCase()));
  const kinds = steps.map(([label, kind]) => [label, kind ?? null]);
  assert.deepEqual(state.agents.map((a) => [a.label, a.kind]), kinds);
  assert.deepEqual(journal.filter((r) => r.type === 'starting').map((r) => [r.label, r.kind]), kinds);
  const repoPicks = readPicks(join(dirname(fileURLToPath(import.meta.url)), '..', 'models'));
  const expected = [...new Set(steps.map(([, kind, effort]) => kindFlag(repoPicks, catalog, kind, 'gpt-6.1-sol', effort)).filter(Boolean))].map((line) => `agent(): ${line}`);
  assert.equal(expected[0], "agent(): flagged: kind 'browser' at high: browser work runs at medium or lower");
  // Sol 6.1 medium is a review pick, so step g adds nothing whatever the file holds.
  assert.equal(kindFlag(repoPicks, catalog, 'review', 'gpt-6.1-sol', 'medium'), null);
  const flags = state.logs.filter((l) => /kind '/.test(l.message));
  assert.deepEqual(flags.map((l) => l.message), expected, JSON.stringify(state.logs));
});

// D138: flags for every workflow, never refusals. A step at xhigh or max with no kind is flagged once per model and
// effort; four agents on one model at xhigh or max started by one parallel() are flagged once, with their count.
test('a run flags xhigh with no kind, and four agents at xhigh at once on one model, once each (D138)', { timeout: 180000 }, async () => {
  const p = project({ vendors: true });
  const opts = (label, more) => lit({ profile: 'cx', model: 'gpt-6.1-sol', label, stallMs: 10000, ...more });
  const call = (label, more) => `agent(${lit(promptFor(returns(label.toUpperCase()), label))}, ${opts(label, more)})`;
  const source = `${META()}const a = await ${call('a', { effort: 'xhigh' })};
const b = await ${call('b', { effort: 'xhigh' })};
const P = ${lit(Object.fromEntries([...'wxyzpqr'].map((l) => [l, promptFor(returns(l.toUpperCase()), l)])))};
const four = await parallel(['w', 'x', 'y', 'z'].map((l) => () => agent(P[l], { profile: 'cx', model: 'gpt-6.1-sol', label: l, stallMs: 10000, effort: 'xhigh', kind: 'review' })));
const three = await parallel(['p', 'q', 'r'].map((l) => () => agent(P[l], { profile: 'cx', model: 'gpt-6.1-sol', label: l, stallMs: 10000, effort: 'max', kind: 'review' })));
return [a, b, ...four, ...three];`;
  const { result, state } = await finished(await launch(p, source));
  assert.deepEqual(result.value, ['A', 'B', 'W', 'X', 'Y', 'Z', 'P', 'Q', 'R']);
  const said = state.logs.map((l) => l.message);
  assert.deepEqual(said.filter((m) => /with no kind/.test(m)), ["agent(): flagged: gpt-6.1-sol at xhigh with no kind; the guide cannot check it (name the step's kind: fleet --skill models)"]);
  assert.deepEqual(said.filter((m) => /at once on/.test(m)), ['agent(): flagged: 4 agents at xhigh at once on gpt-6.1-sol in one parallel(): re-pick for the smaller job (D136)']);
});
