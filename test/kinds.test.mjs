// The kind option on agent() (D105): one of eleven names, recorded, never in the cache key, and a flagged: line for a
// model and effort models/picks.json measures as weak for that kind, or a browser step above medium.
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkOpts, loadConfig, resolveProfile } from '../src/agents.mjs';
import { canonicalOpts } from '../src/keys.mjs';
import { KINDS, kindFlag, readPicks } from '../src/kinds.mjs';
import { readCatalog } from '../src/models.mjs';
import { META, finished, launch, project, promptFor, returns } from './harness.mjs';

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'kinds');
const picks = readPicks(FIXTURE);
const catalog = readCatalog();
const lit = (value) => JSON.stringify(value);
const TAIL = "; swarm models --kind implement lists the measured cells";

test('KINDS is the eleven names, and agent() takes only those', () => {
  assert.deepEqual(KINDS, ['plan', 'implement', 'large-repo', 'review', 'verify', 'research', 'extract', 'judge', 'synthesize', 'browser', 'general']);
  assert.throws(() => checkOpts({ kind: 'coding' }), { name: 'TypeError', message: `agent(): unknown kind "coding". Known: ${KINDS.join(', ')}` });
  assert.throws(() => checkOpts({ kind: 3 }), /unknown kind "3"/);
  for (const kind of KINDS) assert.doesNotThrow(() => checkOpts({ kind }), kind);
  assert.doesNotThrow(() => checkOpts({}));
});

test('kindFlag: a measured weak choice, an alias of one, a pick, a reason in place of a score, and browser effort', () => {
  assert.ok(picks && catalog, 'the fixture and the catalog are read');
  assert.equal(kindFlag(picks, catalog, 'implement', 'gpt-6.1-terra', 'xhigh'), `flagged: gpt-6.1-terra at xhigh is a measured weak choice for kind 'implement' (Q2 on bughunt)${TAIL}`);
  // haiku is the catalog's claude-haiku-5-5.
  assert.equal(kindFlag(picks, catalog, 'implement', 'haiku', 'low'), `flagged: claude-haiku-5-5 at low is a measured weak choice for kind 'implement' (Q2 on bughunt)${TAIL}`);
  // The economical pick for implement, and an aside cell, are no flag.
  assert.equal(kindFlag(picks, catalog, 'implement', 'gpt-6.1-terra', 'max'), null);
  assert.equal(kindFlag(picks, catalog, 'implement', 'claude-opus-5-5', 'xhigh'), null);
  // Weak for one kind is not weak for another.
  assert.equal(kindFlag(picks, catalog, 'review', 'gpt-6.1-terra', 'xhigh'), null);
  assert.equal(kindFlag(picks, catalog, 'review', 'gemini-4-carbon-high', 'high'),
    "flagged: gemini-4-carbon-high at high is a measured weak choice for kind 'review' (5 of 16 findings confirmed in one run of ours (oq-62, oq-63)); swarm models --kind review lists the measured cells");
  // agy's bare family name, asked with an effort, is the same model.
  assert.match(kindFlag(picks, catalog, 'review', 'gemini-4-carbon', 'high'), /^flagged: gemini-4-carbon-high at high /);
  assert.equal(kindFlag(picks, catalog, 'review', 'gemini-4-carbon', 'medium'), null);
  assert.equal(kindFlag(picks, catalog, 'browser', 'claude-sonnet-5-5', 'high'), "flagged: kind 'browser' at high: browser work runs at medium or lower");
  assert.equal(kindFlag(null, null, 'browser', 'claude-sonnet-5-5', 'max'), "flagged: kind 'browser' at max: browser work runs at medium or lower");
  assert.equal(kindFlag(picks, catalog, 'browser', 'claude-sonnet-5-5', 'medium'), null);
  assert.equal(kindFlag(picks, catalog, undefined, 'gpt-6.1-terra', 'xhigh'), null);
  assert.equal(kindFlag(picks, catalog, 'implement', undefined, 'xhigh'), null);
});

test('readPicks: null when picks.json is missing or broken, and then no weak flag', () => {
  const empty = mkdtempSync(join(tmpdir(), 'kinds-'));
  assert.equal(readPicks(empty), null);
  const broken = mkdtempSync(join(tmpdir(), 'kinds-'));
  writeFileSync(join(broken, 'picks.json'), '{ "kinds": [');
  assert.equal(readPicks(broken), null);
  assert.equal(kindFlag(readPicks(broken), catalog, 'implement', 'gpt-6.1-terra', 'xhigh'), null);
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
  const resolved = resolveProfile({ runner: 'codex', model: 'gpt-6.1-terra', effort: 'xhigh' }, loadConfig(join(tmpdir(), 'no-such-swarm-config.json')));
  assert.equal(canonicalOpts({ kind: 'implement' }, resolved), canonicalOpts({}, resolved));
});

// The engine is started by the hc core with the core's own environment, so SWARM_MODELS_DIR set here does not reach it;
// the browser flag needs no picks.json, and the weak-cell lines are checked on kindFlag above.
test('a run records the kind on the agent and its starting row, and flags once per kind, model and effort', { timeout: 180000 }, async () => {
  const p = project({ vendors: true });
  const opts = (label, effort) => ({ profile: 'cx', model: 'gpt-6.1-sol', effort, kind: 'browser', label, stallMs: 10000 });
  const source = `${META()}const a = await agent(${lit(promptFor(returns('A'), 'a'))}, ${lit(opts('a', 'high'))});
const b = await agent(${lit(promptFor(returns('B'), 'b'))}, ${lit(opts('b', 'high'))});
const c = await agent(${lit(promptFor(returns('C'), 'c'))}, ${lit(opts('c', 'medium'))});
const d = await agent(${lit(promptFor(returns('D'), 'd'))}, { profile: 'cx', model: 'gpt-6.1-sol', effort: 'high', label: 'd', stallMs: 10000 });
return [a, b, c, d];`;
  const { result, state, journal } = await finished(await launch(p, source));
  assert.deepEqual(result.value, ['A', 'B', 'C', 'D']);
  assert.deepEqual(state.agents.map((a) => [a.label, a.kind]), [['a', 'browser'], ['b', 'browser'], ['c', 'browser'], ['d', null]]);
  const starting = journal.filter((r) => r.type === 'starting');
  assert.deepEqual(starting.map((r) => [r.label, r.kind]), [['a', 'browser'], ['b', 'browser'], ['c', 'browser'], ['d', null]]);
  const flags = state.logs.filter((l) => /kind '/.test(l.message));
  assert.deepEqual(flags.map((l) => l.message), ["agent(): flagged: kind 'browser' at high: browser work runs at medium or lower"], JSON.stringify(state.logs));
});
