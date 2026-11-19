// The model research's re-run (D106): the preparer that works out the scope and freezes the args, the workflow
// script (checked by swarm check, and driven in-process with stand-in agents at each depth), the brief, the blind
// step, the skill and its install links.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { KNOWN_OPTS } from '../src/config.mjs';
import { compileSchema } from '../src/brief.mjs';
import { FAMILIES } from '../src/model-data.mjs';
import { readCatalog } from '../src/models.mjs';
import { DEPTHS, SCRIPT, TEMPLATE, blind, fillBrief, prepare, resolveRoles, scriptDefaults } from '../models/research/prepare.mjs';
import { tempDir } from './tmp.mjs';
import { parseTake, splicePicks } from '../models/research/splice.mjs';
import { KINDS, readPicks } from '../src/kinds.mjs';

const here = import.meta.dirname;
const ROOT = join(here, '..');
const SWARM = join(ROOT, 'bin', 'swarm');
const PREPARE = join(ROOT, 'models', 'research', 'prepare.mjs');
const source = readFileSync(SCRIPT, 'utf8');
const defaults = scriptDefaults(source);

const model = (efforts, firstSeen, extra = {}) => ({ name: extra.name ?? 'M', efforts, defaultEffort: null, tiers: [], listed: true, spoken: [], firstSeen, ...extra });
const catalog = {
  schema: 1,
  runners: {
    claude: { command: 'c', version: '1', models: { 'claude-old': model(['low', 'high'], '2026-11-12'), 'claude-hidden': model(['low'], '2026-12-20', { listed: false }) } },
    codex: { command: 'c', version: '1', models: { 'gpt-new': model(['low', 'high', 'ultra'], '2026-12-20', { name: 'GPT-New' }), 'gpt-gone': model(['low'], '2026-12-20', { removed: '2026-12-21' }) } },
    agy: { command: 'c', version: '1', models: { 'gemini-x-high': model(['high'], '2026-11-12'), 'claude-y-high': model(['high'], '2026-12-20') } },
    muse: { command: 'c', version: '1', models: { 'muse-z': model(['none', 'low'], '2026-11-12') } },
  },
};
const manifest = { schema: 1, asOf: '2026-11-12', batches: [] };
const index = { schema: 1, asOf: '2026-11-12', rows: 3, models: { 'claude-old': { high: { rows: 2, family: { quality: 2, cost: 0, time: 0 } } }, 'gemini-x-high': { high: { rows: 1, family: { quality: 0, cost: 1, time: 0 } } } } };
// The repository's own picks: the roles come from them (D138). With the stand-in catalog no newer model replaces a pick.
const PICKS = readPicks(join(ROOT, 'models'));
const base = { catalog, manifest, index, picks: PICKS, today: '2026-12-22', defaults, repo: '/repo', runs: '/runs' };
const resolved = resolveRoles(defaults.roles, PICKS, catalog);
const ids = (out) => out.args.models.map((m) => m.id);

test('prepare: nothing to do when no listed model is newer than the data, and the new one when there is', () => {
  const old = structuredClone(catalog);
  for (const r of Object.values(old.runners)) for (const m of Object.values(r.models)) m.firstSeen = '2026-11-01';
  assert.deepEqual(prepare({ ...base, catalog: old, argv: ['--work', '/w'] }), { run: false, why: 'no listed model is newer than the data of 2026-11-12' });
  // Hidden, removed and agy's Claude models are not offered, so only gpt-new is in scope.
  const out = prepare({ ...base, argv: ['--work', '/w'] });
  assert.equal(out.run, true);
  assert.deepEqual(out.args.models, [{ id: 'gpt-new', runner: 'codex', name: 'GPT-New', efforts: ['low', 'high'] }]);
  assert.deepEqual(out.args, {
    work: '/w', repo: '/repo', runs: '/runs', date: '2026-12-22', since: '2026-11-12', depth: 'update',
    models: out.args.models, sources: defaults.sources.filter((k) => k !== 'own-evals'), roles: resolved.roles, rolesFrom: resolved.from,
  });
});

test('prepare: --models, --models unmeasured, --depth, --sources, --date and --roles', () => {
  assert.deepEqual(ids(prepare({ ...base, argv: ['--work', '/w', '--models', 'muse-z,claude-hidden'] })), ['muse-z', 'claude-hidden']);
  // Unmeasured: offered models with no quality row; gemini-x-high has only a cost row.
  assert.deepEqual(ids(prepare({ ...base, argv: ['--work', '/w', '--models', 'unmeasured'] })), ['gpt-new', 'gemini-x-high', 'muse-z']);
  const measuredAll = { ...index, models: Object.fromEntries(['gpt-new', 'gemini-x-high', 'muse-z', 'claude-old'].map((id) => [id, { '': { family: { quality: 1 } } }])) };
  assert.equal(prepare({ ...base, index: measuredAll, argv: ['--work', '/w', '--models', 'unmeasured'] }).run, false);
  for (const depth of DEPTHS) assert.equal(prepare({ ...base, argv: ['--work', '/w', '--depth', depth] }).args.depth, depth);
  assert.deepEqual(prepare({ ...base, argv: ['--work', '/w', '--sources', 'vendors, benchmarks'] }).args.sources, ['vendors', 'benchmarks']);
  assert.equal(prepare({ ...base, argv: ['--work', '/w', '--date', '2027-01-02'] }).args.date, '2027-01-02');
  const roles = prepare({ ...base, argv: ['--work', '/w', '--roles', '{"merge":{"model":"x","effort":"low"}}'] }).args.roles;
  // A role given with --roles replaces the one from the picks, and takes its step's kind when it names none.
  assert.deepEqual(roles, { ...resolved.roles, merge: { model: 'x', effort: 'low', kind: 'synthesize' } });
  // Explicit models need no manifest.
  assert.equal(prepare({ ...base, manifest: null, argv: ['--work', '/w', '--models', 'gpt-new'] }).args.since, null);
});

test('prepare: refuses an unknown depth, source, model, role or date, and a missing --work', () => {
  const refuse = (argv, pattern, more = {}) => assert.throws(() => prepare({ ...base, ...more, argv }), pattern);
  refuse(['--depth', 'update'], /--work <dir> is required/);
  refuse(['--work', '/w', '--depth', 'deep'], /unknown depth "deep". Known: data, update, council/);
  refuse(['--work', '/w', '--sources', 'vendors,blogs'], /unknown source "blogs". Known: slopalytics, /);
  refuse(['--work', '/w', '--models', 'gpt-nope'], /not in the model catalog: gpt-nope/);
  refuse(['--work', '/w', '--roles', '{"chef":{}}'], /unknown role "chef"/);
  refuse(['--work', '/w', '--date', '22-12-2026'], /--date must be YYYY-MM-DD/);
  refuse(['--work', '/w', '--bogus'], /Unknown option/);
  refuse(['--work', '/w'], /no models\/data\/MANIFEST.json/, { manifest: null });
  refuse(['--work', '/w', '--models', 'unmeasured'], /needs models\/data\/index.json/, { index: null });
});

test('prepare: the same inputs give the same args, and the roles are the script\'s own DEFAULT_ROLES', () => {
  const argv = ['--work', '/w', '--depth', 'data', '--sources', 'benchmarks'];
  assert.equal(JSON.stringify(prepare({ ...base, argv })), JSON.stringify(prepare({ ...base, argv: [...argv] })));
  assert.deepEqual(Object.keys(defaults.roles).sort(), ['browse', 'build', 'check', 'cleanup', 'clerk', 'council', 'decide', 'gather', 'gatherDeep', 'graders', 'merge', 'propose', 'review', 'splice', 'verify']);
  assert.deepEqual(defaults.sources, ['slopalytics', 'video', 'artificialanalysis', 'benchmarks', 'vendors', 'our-runs', 'our-quality', 'own-evals']);
  assert.deepEqual(defaults.optIn, ['own-evals']);
});

test('prepare on the command line: exit 3 with nothing to do, the args JSON otherwise, exit 2 on a bad option', () => {
  const dir = tempDir('mr');
  try {
    mkdirSync(join(dir, 'models', 'data'), { recursive: true });
    writeFileSync(join(dir, 'catalog.json'), JSON.stringify(catalog));
    writeFileSync(join(dir, 'models', 'data', 'MANIFEST.json'), JSON.stringify({ ...manifest, asOf: '2027-01-01' }));
    const env = { ...process.env, SWARM_MODEL_CATALOG: join(dir, 'catalog.json'), SWARM_MODELS_DIR: join(dir, 'models') };
    const none = spawnSync(process.execPath, [PREPARE, '--work', join(dir, 'w')], { env, encoding: 'utf8' });
    assert.equal(none.status, 3, none.stderr);
    assert.equal(none.stdout, '');
    assert.match(none.stderr, /nothing to do: no listed model is newer than the data of 2027-01-01/);
    const out = execFileSync(process.execPath, [PREPARE, '--work', join(dir, 'w'), '--models', 'gpt-new', '--date', '2027-01-05'], { env, encoding: 'utf8' });
    const args = JSON.parse(out);
    assert.equal(args.repo, ROOT);
    assert.deepEqual(args.models.map((m) => m.id), ['gpt-new']);
    const bad = spawnSync(process.execPath, [PREPARE, '--work', join(dir, 'w'), '--depth', 'deep'], { env, encoding: 'utf8' });
    assert.equal(bad.status, 2);
    assert.match(bad.stderr, /prepare: unknown depth/);
    // The brief, from the template, with the run's folder, checkout and date in place.
    execFileSync(process.execPath, [PREPARE, 'brief', '--args', out], { env, encoding: 'utf8' });
    const brief = readFileSync(join(dir, 'w', 'BRIEF.md'), 'utf8');
    assert.doesNotMatch(brief, /\{\{/);
    assert.match(brief, /"id":"artificialanalysis\.20270105-17"/);
    assert.ok(brief.includes(`never write to the swarm checkout \`${ROOT}\``));
    assert.ok(brief.includes(`\`node ${ROOT}/src/model-data.mjs family --rows <file>\``));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the brief template keeps the rules and the row format, and every placeholder is filled', () => {
  const template = readFileSync(TEMPLATE, 'utf8');
  // The contract the lookups depend on: every family by name, and how a number is replaced.
  for (const family of FAMILIES) assert.ok(template.includes(`- \`${family}\`: `), family);
  assert.ok(template.includes('`"replaces":"<earlier id>"`') && template.includes('`"family": null`') && template.includes('`"source":"vendors"`'));
  for (const rule of ['**Never guess**', '**Flag, never drop.**', 'browser work runs at medium effort or lower', '**Read only** outside the work folder', '**Do not start other AI agents', '## What swarm computes', '`<source>.<yyyymmdd>-<n>`']) {
    assert.ok(template.includes(rule), rule);
  }
  for (const kind of ['plan', 'implement', 'large-repo', 'review', 'verify', 'research', 'extract', 'judge', 'synthesize', 'browser', 'general']) assert.ok(template.includes(`\`${kind}\``), kind);
  assert.doesNotMatch(template, /\/home\//);
  // Version 2's method (D111): raw values, each effort against medium, the board roles; and every effort recorded.
  for (const words of ['**only they decide effort**', '`ladder`', '`spot`', '`near`', '`fallbackLadder`', '`step`', '`dominatedBy`', '**Start here**', '**Step up when a miss is costly**', '**Cheaper, for routine or bulk**', '**Does not pay**', '**record every effort a source publishes, not only its headline effort**']) {
    assert.ok(template.includes(words), words);
  }
  assert.doesNotMatch(template, /three scores|Best quality|Economical|Fastest|Q7/);
  assert.throws(() => fillBrief('{{nope}}', { work: '/w', repo: '/r', date: '2026-01-01' }), /unknown placeholder \{\{nope\}\}/);
});

test('blind: each member\'s design moves under its letter, the key is written, and a resume counts what moved', () => {
  const dir = tempDir('mr');
  try {
    for (const key of ['astra', 'fable']) {
      mkdirSync(join(dir, 'council2', key), { recursive: true });
      writeFileSync(join(dir, 'council2', key, 'DESIGN.md'), `by ${key}`);
    }
    const options = { from: join(dir, 'council2'), to: join(dir, 'blind'), keys: join(dir, 'keys', 'council2.json'), map: 'W=fable,X=astra,Y=carbon' };
    assert.deepEqual(blind(options), { moved: ['W', 'X'], missing: ['Y'] });
    assert.equal(readFileSync(join(dir, 'blind', 'W', 'DESIGN.md'), 'utf8'), 'by fable');
    assert.equal(existsSync(join(dir, 'council2', 'fable')), false);
    assert.deepEqual(JSON.parse(readFileSync(options.keys, 'utf8')), { W: 'fable', X: 'astra', Y: 'carbon' });
    assert.deepEqual(blind(options), { moved: ['W', 'X'], missing: ['Y'] });
    assert.throws(() => blind({ ...options, map: 'w=astra' }), /--map must be/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('swarm check passes the workflow, and it names no /home/ path and no model outside DEFAULT_ROLES', () => {
  const check = JSON.parse(execFileSync(SWARM, ['check', SCRIPT], { encoding: 'utf8' }));
  assert.equal(check.ok, true);
  assert.equal(check.name, 'model-research');
  assert.doesNotMatch(source, /\/home\//);
  const [start, end] = defaults.rolesRange;
  const outside = source.slice(0, start) + source.slice(end);
  const real = readCatalog(join(ROOT, 'models', 'catalog.json'));
  const names = new Set(['opus', 'sonnet', 'haiku', 'fable']);
  for (const runner of Object.values(real.runners)) {
    for (const [id, m] of Object.entries(runner.models)) [id, ...(m.accepts ?? [])].forEach((n) => names.add(n));
  }
  for (const name of names) assert.doesNotMatch(outside, new RegExp(`(^|[^a-z0-9.-])${name.replace(/[.]/g, '\\.')}($|[^a-z0-9.-])`, 'i'), name);
  // Every default role names a model the catalog has.
  const roleModels = JSON.stringify(defaults.roles).match(/"model":"[^"]+"/g).map((s) => s.slice(9, -1));
  for (const id of roleModels) assert.ok(Object.values(real.runners).some((r) => r.models[id] && !r.models[id].removed), id);
});

// ---- The script itself, run in-process with stand-in agents that answer each step in its schema.
const gathered = (label) => ({ rowsFile: 'r', rows: 3, models: ['m'], summary: 's', gaps: '', needsBrowser: label === 'gather:benchmarks' ? [{ url: 'https://x', what: 'a chart' }] : [] });
const checked = { checked: 3, ok: 3, wrong: 0, unverifiable: 0, verdictsFile: 'v', summary: 's' };
// What a test adds to the import's and the applier's stand-in answers, and whether the verifier agrees with anything.
let importMore = {};
let applyMore = {};
let spliceMore = {};
let finishMore = {};
let verifierAgrees = true;
let buildNotes = '';
// The effort lines `node src/model-guide.mjs --check` prints, as the import, the reviewer and the cleanup report them.
let efforts = {};
const LINE = "The table's 46 picks by effort: low 3, medium 30, high 7, xhigh 2, max 4.";
const MOVED = { superseded: ['superseded bm-1254: replaced by benchmarks.20261222-4'], scoresMoved: ['implement stepUp: m high on bughunt 38.0 · $4.10 · 30m, was 41.0 · $4.10 · 30m'], picksFailing: ['check 6: implement stepUp cell 0 (m high) gains -1.0 over m medium'] };
const ANSWERS = [
  [/^(gather|browse|research2):(?!plan)/, gathered],
  [/^check2?:/, () => checked],
  [/^(grade|council2):/, () => ({ files: ['f'], summary: 's' })],
  [/^merge2?$/, () => ({ files: ['rows.jsonl'], rows: 9, summary: 'merged' })],
  [/^council1:/, () => ({ file: 'f', headline: 'h', requests: [{ what: 'w', why: 'y', where: 'x' }] })],
  [/^research2:plan$/, () => ({ tasks: [{ key: 'extra', task: 'get more', browser: true }], dropped: '' })],
  [/^import$/, () => ({ commits: 'abc', rowsImported: 9, batches: ['benchmarks.20261222'], superseded: [], scoresMoved: [], picksFailing: [], effortsBefore: efforts.before ?? LINE, tests: 'pass', notes: '', ...importMore })],
  // Depth update (D135): review's proposer changes its step up, plan's its cheaper pick; the other parts change nothing.
  [/^propose:/, (label) => ({ changes: { 'propose:review': [{ id: 'c1', column: 'stepUp', was: 'a', now: 'b', rows: ['bm-1'], why: 'better' }], 'propose:plan': [{ id: 'c1', column: 'cheaper', was: 'c', now: 'd', rows: ['bm-2'], why: 'cheaper' }] }[label] ?? [], crossKind: [], summary: 's' })],
  [/^verify:/, (label) => ({ verdicts: [label === 'verify:review' ? { id: 'c1', agree: verifierAgrees, why: 'holds' } : { id: 'c1', agree: false, why: 'one source only' }], citations: { checked: 1, problems: [] }, summary: 's' })],
  [/^splice$/, () => ({ taken: ['review stepUp'], skipped: [], picksFailing: [], checkOk: true, tests: { ok: true, summary: 'pass' }, commit: 's1', efforts: LINE, ...spliceMore })],
  [/^apply$/, () => ({ commits: 'def', applied: applyMore.applied ?? ['review stepUp'], kept: applyMore.kept ?? [], deferred: applyMore.deferred ?? [], tests: 'pass', notes: '' })],
  [/^blind$/, () => ({ moved: ['W', 'X', 'Y'], missing: ['Z'] })],
  [/^rank:/, () => ({ ranking: ['W', 'X', 'Y'], entries: [{ letter: 'W', best: 'b', flaws: 'f', citationsChecked: '3 ok' }] })],
  [/^decide$/, () => ({ basis: 'W', why: 'w', taken: [], items: [{ id: 'one', title: 'First', files: ['a'], brief: 'b' }, { id: 'two', title: 'Second', files: ['b'], brief: 'b' }], questions: ['Q1?'], notes: '' })],
  [/^build:/, () => ({ commits: 'x', tests: 'pass', notes: buildNotes })],
  // Review by area (D135): only the text area has a finding; the picks reviewer reports the effort line.
  [/^review:/, (label) => ({ tests: label === 'review:data' ? 'pass' : 'not run', efforts: label === 'review:picks' ? efforts.review ?? LINE : '', findings: label === 'review:text' ? [{ severity: 'P2', where: 'a', problem: 'p', fix: 'f' }] : [], summary: 's' })],
  [/^cleanup:(data|picks|text)$/, () => ({ outcomes: [{ finding: 'p', outcome: 'not fixed', why: 'disagree' }], files: [] })],
  [/^finish$/, () => ({ taken: [], skipped: [], picksFailing: [], checkOk: true, tests: { ok: true, summary: 'pass' }, commit: 'f1', efforts: efforts.cleanup ?? LINE, ...finishMore })],
  [/^cleanup:fix$/, () => ({ outcomes: [], tests: 'pass', commits: 'y', efforts: efforts.cleanup ?? LINE })],
];

async function runScript(args, more = {}) {
  importMore = more.imported ?? {};
  applyMore = more.applied ?? {};
  spliceMore = more.spliced ?? {};
  finishMore = more.finished ?? {};
  verifierAgrees = more.verifierAgrees ?? true;
  buildNotes = more.buildNotes ?? '';
  efforts = more.efforts ?? {};
  const calls = [];
  const logs = [];
  let reported = null;
  const answer = (prompt, opts) => {
    for (const key of Object.keys(opts)) assert.ok(KNOWN_OPTS.includes(key), `${opts.label}: unknown option ${key}`);
    assert.ok(opts.model, `${opts.label}: no model`);
    // Every research step names its kind of work, so swarm's own flags compare it with the guide (D138).
    assert.ok(KINDS.includes(opts.kind), `${opts.label}: kind ${opts.kind}`);
    calls.push({ prompt, opts });
    const found = ANSWERS.find(([pattern]) => pattern.test(opts.label));
    assert.ok(found, `no stand-in answer for ${opts.label}`);
    const value = found[1](opts.label);
    const valid = compileSchema(opts.schema);
    assert.ok(valid(value), `${opts.label}: ${JSON.stringify(valid.errors)}`);
    return value;
  };
  const globals = {
    args,
    agent: async (prompt, opts) => answer(prompt, opts),
    agentDetail: async (prompt, opts) => ({ result: answer(prompt, opts), worktree: '/repo/.herdr/worktrees/import', branch: 'swarm/import', terminal: null, attempt: 1 }),
    parallel: (thunks) => Promise.all(thunks.map((t) => Promise.resolve().then(t).catch(() => null))),
    pipeline: (items, ...stages) => Promise.all(items.map(async (item, i) => {
      let value = item;
      for (const stage of stages) {
        try { value = await stage(value, item, i); } catch { return null; }
        if (value === null) return null;
      }
      return value;
    })),
    shuffle: (items) => [...items].reverse(),
    phase: (title) => logs.push(`phase ${title}`),
    log: (line) => logs.push(line),
    report: (text) => { reported = text; },
    failures: () => [],
  };
  const body = (more.source ?? source).replace(/^export const meta/, 'const meta');
  const AsyncFunction = (async () => {}).constructor;
  const value = await new AsyncFunction(...Object.keys(globals), body)(...Object.values(globals));
  return { value, calls, logs, reported, labels: calls.map((c) => c.opts.label) };
}

const scope = (more) => prepare({ ...base, argv: ['--work', '/work', '--models', 'gpt-new', ...more] }).args;

test('the workflow at depth data: gathers, checks by another vendor, merges, imports, reviews, and changes no pick', async () => {
  const roles = JSON.stringify({ browse: { model: 'claude-sonnet-5-5', effort: 'high' } });
  const args = prepare({ ...base, argv: ['--work', '/work', '--models', 'gpt-new', '--depth', 'data', '--sources', 'slopalytics,benchmarks', '--roles', roles] }).args;
  const run = await runScript(args);
  // Each source goes through its own stages; the two sources interleave.
  assert.deepEqual(run.labels.slice(0, 5).sort(), ['browse:benchmarks', 'check:benchmarks', 'check:slopalytics', 'gather:benchmarks', 'gather:slopalytics']);
  assert.ok(run.labels.indexOf('browse:benchmarks') < run.labels.indexOf('check:benchmarks'));
  assert.deepEqual(run.labels.slice(5), ['merge', 'import', 'review:data', 'review:picks', 'review:text', 'cleanup:text', 'finish']);
  const opts = Object.fromEntries(run.calls.map((c) => [c.opts.label, c.opts]));
  // Browser work at medium or lower, whatever the role says.
  assert.equal(opts['gather:slopalytics'].effort, 'medium');
  assert.equal(opts['browse:benchmarks'].effort, 'medium');
  assert.ok(run.value.flagged.some((line) => /gather:slopalytics: role effort high lowered to medium/.test(line)));
  // Each checker is of another vendor than its gatherer: benchmarks is gathered on Claude (research's step up), so a
  // Codex verifier checks it; slopalytics by the browse role, given here as Claude, so a Codex verifier checks it too.
  assert.equal(opts['gather:benchmarks'].runner, undefined);
  assert.equal(opts['check:benchmarks'].runner, 'codex');
  assert.equal(opts['check:slopalytics'].runner, 'codex');
  // Every step names its kind of work (D138).
  for (const c of run.calls) assert.ok(KINDS.includes(c.opts.kind), `${c.opts.label}: kind ${c.opts.kind}`);
  assert.equal(opts.import.isolation, 'worktree');
  assert.equal(opts.import.cwd, '/repo');
  assert.equal(opts['review:data'].cwd, '/repo/.herdr/worktrees/import');
  const gather = run.calls[1].prompt;
  assert.match(gather, /^Read \/work\/BRIEF\.md first/);
  assert.match(gather, /Gather only for these models: gpt-new\./);
  assert.match(gather, /Row ids are "benchmarks\.20261222-<n>"/);
  assert.match(gather, /\/work\/prior\/rows\.jsonl/);
  const importPrompt = run.calls.find((c) => c.opts.label === 'import').prompt;
  assert.match(importPrompt, /node src\/model-data\.mjs import --from \/work\/data\/rows\.jsonl --date 2026-12-22 --notes \/work\/data/);
  // At depth data the import is told to leave the picks and the guide alone, and only to report what would move.
  assert.match(importPrompt, /Do not change models\/picks\.json, models\/guide\.md, docs\/authoring\/models\.md or docs\/AUTHORING\.md, and do not run `node src\/model-guide\.mjs --sync` or `--write`/);
  assert.match(importPrompt, /`node src\/model-guide\.mjs --drift`, which writes nothing/);
  assert.doesNotMatch(importPrompt, /3\. `node src\/model-guide\.mjs --sync`/);
  assert.match(run.calls.find((c) => c.opts.label === 'review:picks').prompt, /must leave models\/picks\.json, models\/guide\.md, docs\/authoring\/models\.md and docs\/AUTHORING\.md unchanged/);
  // A replacement is a field the checker confirms and the merge keeps only then; the merge sets every row's family.
  assert.match(gather, /add a new row with the field "replaces":"<prior id>"/);
  assert.match(run.calls.find((c) => c.opts.label === 'check:benchmarks').prompt, /For a row with "replaces", read the earlier row it names .*"sameMeasurement": true or false/);
  const merge = run.calls.find((c) => c.opts.label === 'merge').prompt;
  assert.match(merge, /Set "family" on every row by the rule in BRIEF/);
  assert.match(merge, /`node \/repo\/src\/model-data\.mjs family --rows <file>`/);
  assert.match(merge, /set "family": null, say why in note/);
  assert.match(merge, /Keep "replaces" on a row only when its check is ok and the checker found it the same measurement/);
  assert.deepEqual({ ...run.value, sources: undefined, imported: undefined, review: undefined, cleanup: undefined, merged: undefined, flagged: undefined },
    { branch: 'swarm/import', worktree: '/repo/.herdr/worktrees/import', rowsAdded: 9, picksChanged: [], questions: ['review finding not fixed: p (disagree)'], efforts: { before: LINE, after: LINE }, council1: [], round2: null, built: null, sources: undefined, imported: undefined, review: undefined, cleanup: undefined, merged: undefined, flagged: undefined });
  assert.match(run.reported, /9 rows imported on branch swarm\/import/);
  assert.match(run.reported, /Nothing is merged/);
  // The same args give the same prompts, so a resume hits the cache.
  assert.deepEqual((await runScript(args)).calls.map((c) => c.prompt), run.calls.map((c) => c.prompt));
});

test('own-evals: gathered only when named; the gatherer copies the eval\'s rows under the run\'s date, and a checker of another vendor re-scores them', async () => {
  // Opt-in: not in the default sources, and no eval folder in the args unless it is named.
  assert.ok(!prepare({ ...base, argv: ['--work', '/w', '--models', 'gpt-new'] }).args.sources.includes('own-evals'));
  assert.equal(prepare({ ...base, argv: ['--work', '/w', '--models', 'gpt-new'] }).args.ownEvals, undefined);
  const named = prepare({ ...base, argv: ['--work', '/w', '--models', 'gpt-new', '--sources', 'own-evals'] }).args;
  assert.deepEqual(named.sources, ['own-evals']);
  assert.equal(named.ownEvals, join(homedir(), '.local', 'share', 'agent-work', 'swarm-model-evals', 'eval'));
  const args = prepare({ ...base, argv: ['--work', '/work', '--models', 'gpt-new', '--depth', 'data', '--sources', 'own-evals,vendors', '--own-evals', '/evals'] }).args;
  assert.equal(args.ownEvals, '/evals');
  const run = await runScript(args);
  const call = (label) => run.calls.find((c) => c.opts.label === label);
  const gather = call('gather:own-evals');
  assert.match(gather.prompt, /`node \/evals\/rows\.mjs copy --stamp 20261222 --to \/work\/rows --prior \/work\/prior\/rows\.jsonl`/);
  assert.match(gather.prompt, /\/work\/rows\/own-evals\.jsonl \(ids "own-evals\.20261222-<n>"\) and \/work\/rows\/own-evals-quota\.jsonl \(ids "r2-quota-units\.20261222-<n>"/);
  assert.match(gather.prompt, /read nothing under \/evals\/keys/);
  assert.equal(gather.opts.browser, undefined);
  const check = call('check:own-evals');
  assert.match(check.prompt, /^Read \/work\/BRIEF\.md first/);
  assert.match(check.prompt, /`node \/evals\/rows\.mjs check --rows \/work\/rows\/own-evals\.jsonl --rows \/work\/rows\/own-evals-quota\.jsonl --out \/work\/checks\/own-evals\.jsonl`/);
  assert.match(check.prompt, /with \/evals\/score\.mjs/);
  assert.match(check.prompt, /Return your result in the schema given\.$/);
  // The checker is of another vendor than the gatherer (research's cheaper pick, on Codex); the other sources keep the
  // generic check.
  assert.equal(gather.opts.runner, 'codex');
  assert.equal(check.opts.runner, undefined);
  assert.match(call('check:vendors').prompt, /You check the data gathered for source "vendors"/);
  assert.deepEqual(run.labels.slice(-7), ['merge', 'import', 'review:data', 'review:picks', 'review:text', 'cleanup:text', 'finish']);
  // The skill says what such a run needs: the eval's keys unlocked, as the checker re-scores with them, and the eval's
  // own models as the scope, or the proposal would look at the catalog's newest models (D125).
  const skill = readFileSync(join(ROOT, 'skill-model-research', 'SKILL.md'), 'utf8').replace(/\s+/g, ' ');
  assert.ok(skill.includes('only with the eval\'s answer keys unlocked') && skill.includes('`node keys.mjs unlock`'));
  assert.ok(skill.includes('give `--models` the models they hold'));
});

test('the workflow at depth data with rows that move the picks: nothing is applied, and what would move is flagged and reported', async () => {
  const args = prepare({ ...base, argv: ['--work', '/work', '--models', 'gpt-new', '--depth', 'data', '--sources', 'benchmarks'] }).args;
  const run = await runScript(args, { imported: MOVED });
  assert.ok(!run.labels.some((l) => /^(propose|verify|splice|apply)/.test(l)));
  assert.deepEqual(run.value.picksChanged, []);
  assert.ok(run.value.flagged.some((line) => /^depth data applied no pick change: the new rows move 1 score\(s\) of the picks, and 1 guide check\(s\) would then fail \(check 6: implement stepUp/.test(line)));
  assert.match(run.reported, /Scores the new rows would move \(not applied at depth data\): implement stepUp: m high on bughunt 38\.0/);
  assert.match(run.reported, /Earlier rows replaced: superseded bm-1254: replaced by benchmarks\.20261222-4\./);
});

// What a depth-update run's labels come to after the import (D135): a proposer per kind and the global part, a
// verifier for each part that changed something, the splice, then the review by area.
const KIND_LIST = ['plan', 'implement', 'large-repo', 'review', 'verify', 'research', 'extract', 'judge', 'synthesize', 'browser', 'general'];
const afterImport = (run) => run.labels.slice(run.labels.indexOf('import') + 1);
const SPLICE_FAILS = { checkOk: false, picksFailing: ['check 6: implement stepUp cell 0 (m high) gains -1.0 over m medium'], tests: { ok: false, summary: 'not run: the guide\'s check fails' }, commit: '' };

test('the workflow at depth update with a pick the new rows made fail and no agreed change: check 6 or 7 puts the guide\'s update off, check 8 keeps the pick with a note (D116)', async () => {
  // The verifier agrees with nothing. No written reason settles check 6, so the splice leaves it failing, the applier
  // puts the guide back and Fitz is asked.
  const [CHECK6] = MOVED.picksFailing;
  const run = await runScript(scope(['--sources', 'vendors']), { imported: MOVED, verifierAgrees: false, spliced: { ...SPLICE_FAILS, taken: [] }, applied: { applied: [], deferred: [CHECK6] } });
  assert.deepEqual(run.labels.slice(0, 4), ['gather:vendors', 'check:vendors', 'merge', 'import']);
  assert.deepEqual(afterImport(run).slice(-7), ['splice', 'apply', 'review:data', 'review:picks', 'review:text', 'cleanup:text', 'finish']);
  const prompt = (label) => run.calls.find((c) => c.opts.label === label).prompt;
  assert.match(prompt('import'), /3\. `node src\/model-guide\.mjs --sync`: it copies into models\/picks\.json every value, row and delta of a pick, the curve and the facts/);
  assert.match(prompt('import'), /this commit is the rows and the synced scores, not the finished change/);
  assert.doesNotMatch(prompt('import'), /--drift/);
  // The failing check goes to the proposer of its kind, and to no other.
  assert.match(prompt('propose:implement'), /these guide checks now fail in your part:\n- check 6: implement stepUp cell 0 \(m high\) gains -1\.0 over m medium\nYour proposal must settle each of them with a change of its own: another cell that passes takes the pick's place, or the pick is taken out, or, only where the check takes a written reason \(check 8, /);
  assert.match(prompt('propose:implement'), /No written reason settles a step up that no longer gains \(check 6\) or a cheaper pick that is no longer cheaper or faster \(check 7\)\./);
  for (const label of ['propose:review', 'propose:global']) assert.doesNotMatch(prompt(label), /guide checks now fail/, label);
  // Nothing agreed: the splice takes no column, and its failing check brings the applier in.
  assert.match(prompt('splice'), /splice\.mjs apply --tree \/repo\/\.herdr\/worktrees\/import --work \/work --take "" --global ""/);
  const apply = prompt('apply');
  assert.match(apply, /column by column: \[\]\n/);
  assert.match(apply, /The checks that fail now:\n- check 6: implement stepUp/);
  assert.match(apply, /\n- Check 8 \(another cell of its runner beats the pick\) takes a written reason: keep the pick as it is and give its cell a "despite"/);
  assert.match(apply, /\n- Any other check takes none\. No written reason settles a step up that no longer gains \(check 6\) or a cheaper pick that is no longer cheaper or faster \(check 7\)\. Do not write around such a check: add no note, take no pick out and drop no vs for it\. Put the guide's update off instead/);
  assert.match(apply, /`git checkout \$\(git merge-base main HEAD\) -- models\/picks\.json models\/guide\.md docs\/authoring\/models\.md docs\/AUTHORING\.md`/);
  assert.match(apply, /`npm test` must pass when you are done/);
  assert.doesNotMatch(apply, /"because" its check takes/, 'no note is offered for a check that takes none');
  assert.deepEqual(run.value.picksChanged, []);
  assert.ok(run.value.questions.includes(`the guide's update is put off: the new rows make a pick fail a check no written reason settles, and no change for it was agreed: ${CHECK6}`));
  assert.ok(run.value.flagged.includes('the guide was not updated: 1 guide check(s) fail with the new rows and no agreed change settles them; the rows are imported, and the picks stay as they were, of the earlier data'));
  assert.match(run.reported, /\nNo pick changed\.\n/);
  assert.match(run.reported, /Scores the new rows would move \(not applied: the guide's update is put off\): implement stepUp/);
  // The update is whole or not at all: a change the verifier agreed with waits too, and is a question.
  const both = await runScript(scope(['--sources', 'vendors']), { imported: MOVED, spliced: SPLICE_FAILS, applied: { applied: [], deferred: [CHECK6] } });
  assert.deepEqual(both.value.picksChanged, []);
  assert.ok(both.value.questions.includes('review stepUp: agreed but not applied: "b"'));

  // Check 8 takes a written reason: the pick stays with its despite, Fitz is asked, and the update goes through.
  const beaten = { ...MOVED, picksFailing: ['check 8: review start cell 1 (m medium): n max beats it on every axis of bughunt, with no despite'] };
  const kept = await runScript(scope(['--sources', 'vendors']), { imported: beaten, verifierAgrees: false, spliced: { ...SPLICE_FAILS, taken: [], picksFailing: beaten.picksFailing }, applied: { applied: [], kept: ['review start: m medium'] } });
  assert.ok(kept.value.questions.includes('kept with a note, though the new rows made it fail a guide check: review start: m medium'));
  assert.ok(!kept.value.flagged.some((line) => /the guide was not updated/.test(line)));
  assert.match(kept.reported, /Scores the new rows moved: implement stepUp/);
  assert.match(kept.calls.find((c) => c.opts.label === 'propose:review').prompt, /now fail in your part:\n- check 8: review start/);
  // With no failing check and nothing agreed, there is nothing to splice or apply.
  const quiet = await runScript(scope(['--sources', 'vendors']), { verifierAgrees: false });
  assert.ok(!quiet.labels.includes('splice') && !quiet.labels.includes('apply'));
});

test('the workflow at depth council with a pick the new rows made fail: the plan must settle it, and only the last item must pass in full', async () => {
  const run = await runScript(scope(['--depth', 'council', '--sources', 'vendors']), { imported: MOVED });
  const prompt = (label) => run.calls.find((c) => c.opts.label === label).prompt;
  assert.match(prompt('decide'), /The plan's items must settle each of them \(another cell takes the pick's place, or the pick is taken out, or, only for check 8, .*so that `npm test` passes after the last item\. No written reason settles a step up that no longer gains \(check 6\)/);
  assert.match(prompt('build:one'), /`npm test` may fail in those guide checks and nowhere else/);
  assert.match(prompt('build:two'), /Yours is the last item: when you are done `npm test` must pass in full, so settle any of these that still fails as the plan says\. Where the plan is silent: for check 8 .* keep the pick with a "despite"/);
  assert.match(prompt('build:two'), /No written reason settles .* Take such a pick out of its column, its cell and the words that show it, and leave the rest as it is\. Say each one in notes; Fitz is asked\./);
  for (const label of ['decide', 'build:two']) assert.doesNotMatch(prompt(label), /"despite" or "because"/, label);
  // What the last builder says it did about them reaches Fitz; with no failing check its notes are not a question.
  const NOT_FIXED = 'review finding not fixed: p (disagree)';
  assert.deepEqual(run.value.questions, ['Q1?', NOT_FIXED]);
  const said = await runScript(scope(['--depth', 'council', '--sources', 'vendors']), { imported: MOVED, buildNotes: 'took m high out of implement stepUp' });
  assert.deepEqual(said.value.questions, ['Q1?', 'the last item, on the guide checks the new rows made fail: took m high out of implement stepUp', NOT_FIXED]);
  assert.deepEqual((await runScript(scope(['--depth', 'council', '--sources', 'vendors']), { buildNotes: 'n' })).value.questions, ['Q1?', NOT_FIXED]);
});

test('the research reads a kind\'s boards with --all, so a measured model the guide does not name yet is in the evidence of the proposer, the verifier and the applier', async () => {
  const run = await runScript(scope(['--sources', 'vendors']), { imported: MOVED, spliced: SPLICE_FAILS });
  const prompt = (label) => run.calls.find((c) => c.opts.label === label).prompt;
  // The seed's boards and picks: muse-ember-1.0 is measured on the index at xhigh and max, and no pick or curve row names it.
  const emberCells = (argv) => {
    const env = { ...process.env, SWARM_MODELS_DIR: join(here, 'fixtures', 'models-v2') };
    delete env.SWARM_MODEL_CATALOG;
    delete env.MUSE_SESSION_ID;
    const view = JSON.parse(execFileSync(SWARM, argv, { env, encoding: 'utf8' }));
    return view.boards.flatMap((b) => b.cells).filter((c) => c.model === 'muse-ember-1.0').map((c) => c.effort);
  };
  for (const label of ['propose:general', 'propose:global', 'verify:review', 'apply']) {
    // The command each is told to take its values from, run as written for one kind.
    const told = /`\/repo\/\.herdr\/worktrees\/import\/bin\/swarm (models --kind <kind> [^`]*--json)`/.exec(prompt(label));
    assert.ok(told, `${label} names the command its values come from`);
    assert.deepEqual(emberCells(told[1].replace('<kind>', 'general').split(' ')), ['xhigh', 'max'], label);
  }
  for (const label of ['propose:general', 'verify:review']) assert.match(prompt(label), /`--all` matters: without it the view holds only the models the guide already names, so a new model is missing\. With it there are also cells of models swarm does not offer, which no pick may name/, label);
  // A lead's view of the kind leaves that model out: it is no pick yet.
  assert.deepEqual(emberCells(['models', '--kind', 'general', '--json']), []);
  // The council and the decider read the same view.
  const council = await runScript(scope(['--depth', 'council', '--sources', 'vendors']));
  for (const label of ['council1:astra', 'council2:astra', 'rank:astra', 'decide']) {
    const text = council.calls.find((c) => c.opts.label === label).prompt;
    assert.match(text, /models\b.* --kind <kind> --all|models --kind <kind> --all|`--kind <kind> --all`/, label);
    assert.doesNotMatch(text, /models --kind <kind>`/, `${label}: no view without --all`);
  }
});

test('the workflow at depth update: only the columns the verifier agrees with are spliced in, by code; the rest are questions', async () => {
  const run = await runScript(scope(['--sources', 'vendors']));
  const prompt = (label) => run.calls.find((c) => c.opts.label === label).prompt;
  // The splice takes review's step up and not plan's cheaper pick, and with its check and tests passing no agent applies anything.
  assert.match(prompt('splice'), /^Run exactly this one command and return what it prints, in the schema given: `node \/repo\/models\/research\/splice\.mjs apply --tree \/repo\/\.herdr\/worktrees\/import --work \/work --take "review=stepUp" --global "" --message "model picks: the research run's agreed changes, spliced \(2026-12-22\)" --coauthor "Claude Fable 5\.2 <noreply@anthropic\.com>"`/);
  assert.ok(!run.labels.includes('apply'));
  assert.match(prompt('import'), /`npm test`\. A failure that is not one of the picksFailing checks is yours to fix/);
  const opts = Object.fromEntries(run.calls.map((c) => [c.opts.label, c.opts]));
  assert.equal(opts.splice.cwd, '/repo/.herdr/worktrees/import');
  // Proposer and verifier are of different vendors.
  assert.notEqual(opts['propose:review'].runner ?? 'claude', opts['verify:review'].runner ?? 'claude');
  assert.deepEqual(run.value.picksChanged, ['review stepUp: b']);
  assert.equal(run.value.built.notes, 'spliced in code; no agent edited the picks');
  assert.equal(run.value.questions.length, 2);
  assert.match(run.value.questions[0], /^plan cheaper: "c" -> "d" \(cheaper\); the verifier: one source only$/);
});

test('depth update fans out: one proposer per kind and one for the global part, each going on to its own verifier, and the review by area (D135)', async () => {
  const run = await runScript(scope(['--sources', 'vendors']));
  const after = afterImport(run);
  const proposers = after.filter((l) => l.startsWith('propose:'));
  assert.deepEqual(proposers, [...KIND_LIST, 'global'].map((k) => `propose:${k}`));
  // Only a part that changed something is verified; the in-process pipeline starts every proposer before any verifier.
  assert.deepEqual(after.filter((l) => l.startsWith('verify:')), ['verify:plan', 'verify:review']);
  assert.ok(after.indexOf('verify:plan') > after.indexOf('propose:global'));
  assert.deepEqual(after.slice(-6), ['splice', 'review:data', 'review:picks', 'review:text', 'cleanup:text', 'finish']);
  assert.ok(run.logs.includes('propose: 12 proposers (11 kinds and the global part), each going on to its own verifier; past the run\'s concurrency cap they queue in order'));
  assert.ok(run.logs.includes('agreed columns: review=stepUp'));
  const prompt = (label) => run.calls.find((c) => c.opts.label === label).prompt;
  // Each kind's proposer owns its entry only; the global one the guide's prose, the curve and the facts.
  assert.match(prompt('propose:review'), /You propose the change for one kind of work only: "review", its entry in \/repo\/\.herdr\/worktrees\/import\/models\/picks\.json/);
  assert.match(prompt('propose:review'), /write the whole proposed entry, in models\/picks\.json's shape, to \/work\/propose\/kinds\/review\.json/);
  assert.match(prompt('propose:review'), /A cell with `keep` stays as it is: its reason is Fitz's \(D132\)/);
  assert.match(prompt('propose:global'), /Yours: the guide's prose .*and in \/repo\/\.herdr\/worktrees\/import\/models\/picks\.json the curve and the facts the prose quotes/);
  assert.match(prompt('verify:review'), /the entry of the kind of work "review" in swarm's model picks: \/work\/propose\/kinds\/review\.json/);
  assert.match(prompt('verify:review'), /one that drops a cell with `keep` \(D132\)/);
  const opts = Object.fromEntries(run.calls.map((c) => [c.opts.label, c.opts]));
  assert.deepEqual(opts['propose:review'].schema.properties.changes.items.properties.column.enum, ['label', 'start', 'stepUp', 'cheaper', 'avoid', 'evidence']);
  assert.deepEqual(opts['propose:global'].schema.properties.changes.items.properties.column.enum, ['guide', 'curve', 'facts']);
  // The reviewers each take an area; only the data reviewer runs the tests; the cleanup does not commit, the finish step does.
  assert.match(prompt('review:data'), /Your area: models\/data\/, models\/measures\.json and models\/boards\.json/);
  assert.match(prompt('review:data'), /Run `npm ci` first/);
  assert.match(prompt('review:text'), /Do not run `npm test`: the data reviewer runs it/);
  assert.match(prompt('cleanup:text'), /Do not commit, do not run `npm test`/);
  assert.match(prompt('finish'), /splice\.mjs finish --tree \/repo\/\.herdr\/worktrees\/import --message "model research: the reviewers' findings fixed \(2026-12-22\)" --coauthor "Claude Opus 5\.5 <noreply@anthropic\.com>"/);
  assert.ok(!run.labels.includes('cleanup:fix'));
});

test('depth update: a check or a test that fails after the splice, or after the fixes, brings an agent in; otherwise none (D135)', async () => {
  const failed = await runScript(scope(['--sources', 'vendors']), { spliced: { ...SPLICE_FAILS, taken: ['review stepUp'] } });
  assert.ok(failed.labels.includes('apply'));
  const apply = failed.calls.find((c) => c.opts.label === 'apply').prompt;
  assert.match(apply, /The splice put these columns in: \["review stepUp"\], ran `node src\/model-guide\.mjs --sync` and `--check`, and left its edits uncommitted\./);
  assert.match(apply, /"part": "review",\n  "column": "stepUp"/);
  assert.match(apply, /never by dropping a row or a check, and never by dropping a cell with `keep` \(D132\)/);
  assert.deepEqual(failed.value.picksChanged, ['review stepUp: b']);
  // A test that fails after a passing check is the same.
  const tests = await runScript(scope(['--sources', 'vendors']), { spliced: { tests: { ok: false, summary: 'fail 1; ✖ x' } } });
  assert.match(tests.calls.find((c) => c.opts.label === 'apply').prompt, /npm test: fail 1; ✖ x/);
  // A splice that skipped a column (a kept cell) says so to Fitz.
  const skipped = await runScript(scope(['--sources', 'vendors']), { spliced: { skipped: ['large-repo start: it drops gpt-6.1-sol medium, kept on Fitz\'s word (keep, D132)'] } });
  assert.ok(skipped.value.questions.includes('not spliced: large-repo start: it drops gpt-6.1-sol medium, kept on Fitz\'s word (keep, D132)'));
  // The fixes fail their checks: one agent finishes the branch.
  const fix = await runScript(scope(['--sources', 'vendors']), { finished: { checkOk: false, picksFailing: ['check 11: the section is 15000 bytes, over 14000'], tests: { ok: false, summary: 'not run' } } });
  assert.ok(fix.labels.includes('cleanup:fix'));
  assert.match(fix.calls.find((c) => c.opts.label === 'cleanup:fix').prompt, /the failing guide checks \["check 11: the section is 15000 bytes, over 14000"\]/);
  assert.equal(fix.value.cleanup.commits, 'y');
});

test('depth update keeps every call up to the import byte for byte as main had it, so a run resumed with this script takes them from the cache (D135)', async () => {
  const main = spawnSync('git', ['-C', ROOT, 'show', 'main:models/research/model-research.js'], { encoding: 'utf8' });
  if (main.status !== 0) return; // no main branch in this checkout
  // main's script is before the fan-out: its first calls are the ones a live run has cached.
  if (!/phase\('Propose'\);\n  const proposal = await one\('propose'/.test(main.stdout)) return;
  const args = scope(['--sources', 'vendors,benchmarks,our-quality']);
  const was = await runScript(args, { source: main.stdout });
  const now = await runScript(args);
  const upTo = (run) => run.calls.slice(0, run.labels.indexOf('import') + 1).map((c) => ({ prompt: c.prompt, opts: { ...c.opts, schema: JSON.stringify(c.opts.schema) } }));
  assert.ok(upTo(was).length > 4);
  assert.deepEqual(upTo(now).map((c) => c.opts.label).slice(-2), ['merge', 'import']);
  assert.deepEqual(upTo(now), upTo(was));
});

test('the workflow at depth council: designs are moved under letters before ranking, and the decider sees no author', async () => {
  const run = await runScript(scope(['--depth', 'council', '--sources', 'our-quality']));
  // One grader: Fitz's "Opus alone always" for judges (D130).
  assert.deepEqual(run.labels.slice(0, 4), ['gather:our-quality', 'grade:1', 'check:our-quality', 'merge']);
  // The council ranks as judges, on their own plan picks (D138).
  assert.ok(run.calls.filter((c) => c.opts.label.startsWith('rank:')).every((c) => c.opts.kind === 'judge'));
  assert.ok(run.labels.includes('research2:extra') && run.labels.includes('check2:extra') && run.labels.includes('merge2'));
  const order = ['council1:wonder', 'research2:plan', 'import', 'council2:wonder', 'blind', 'rank:wonder', 'decide', 'build:one', 'build:two', 'review:data'];
  assert.deepEqual(order.map((l) => run.labels.indexOf(l)), [...order.map((l) => run.labels.indexOf(l))].sort((a, b) => a - b));
  assert.ok(order.every((l) => run.labels.includes(l)));
  // The research2 task needs a browser, so it runs at medium or lower.
  assert.equal(run.calls.find((c) => c.opts.label === 'research2:extra').opts.effort, 'medium');
  const blindCall = run.calls.find((c) => c.opts.label === 'blind');
  assert.match(blindCall.prompt, /prepare\.mjs blind --from \/work\/council2 --to \/work\/blind --keys \/work\/keys\/council2\.json --map W=wonder,X=carbon,Y=fable,Z=astra/);
  for (const c of run.calls.filter((x) => /^(rank:|decide$)/.test(x.opts.label))) {
    for (const key of ['astra', 'fable', 'carbon', 'wonder']) assert.ok(!c.prompt.includes(key), `${c.opts.label} names ${key}`);
    assert.match(c.prompt, /\/work\/blind\/<letter>\//);
  }
  // Z arrived as no design (missing from the blind step), so it is not ranked, and the result says so in the log.
  assert.match(run.calls.find((c) => c.opts.label === 'decide').prompt, /3 of 4 designs arrived and 4 of 4 members ranked them/);
  assert.ok(run.logs.includes('council 2: 3 of 4 designs present'));
  assert.deepEqual(run.value.picksChanged, ['First', 'Second']);
  assert.deepEqual(run.value.questions, ['Q1?', 'review finding not fixed: p (disagree)']);
});

test('the workflow proposes, verifies and decides by version 2\'s method: effort only from ladder boards, medium first, xhigh and max with a reason (D111, D115)', async () => {
  const run = await runScript(scope(['--sources', 'vendors']));
  const call = (label) => run.calls.find((c) => c.opts.label === label);
  const propose = call('propose:review').prompt;
  assert.match(propose, /whether the start pick still holds \(the default model at medium unless the ladder board shows otherwise\), whether a step up now shows a gain over the cell it steps from, whether a cheaper cell exists, and what no longer pays/);
  assert.match(propose, /Effort is decided only on a kind's ladder boards .*a board that ran top efforts only \(`spot`\) may change which model, never which effort/);
  assert.match(propose, /A pick at xhigh or max needs `because` with its price\./);
  assert.match(propose, /If the entry asks for a measurement and the data now has it, drop the request and propose from the rows\./);
  assert.match(call('verify:review').prompt, /Refuse a change that raises a pick's effort without a gain measured on a ladder board/);
  assert.match(call('propose:global').prompt, /Effort is decided only on a kind's ladder boards/);
  // The picks per effort are taken before the import changes anything, and again by the reviewer and the cleanup.
  assert.match(call('import').prompt, /1\. Before you change anything, `node src\/model-guide\.mjs --check`: put the line it ends with, the one that starts "The table's" and counts the picks per effort, in effortsBefore/);
  assert.match(call('review:picks').prompt, /`node src\/model-guide\.mjs --check`.*put the line it ends with, the one that starts "The table's", in efforts/);
  const fixing = await runScript(scope(['--sources', 'vendors']), { finished: { checkOk: false } });
  assert.match(fixing.calls.find((c) => c.opts.label === 'cleanup:fix').prompt, /`node src\/model-guide\.mjs --check`.*put the line it ends with, the one that starts "The table's", in efforts/);
  const council = await runScript(scope(['--depth', 'council', '--sources', 'vendors']));
  for (const label of ['council1:astra', 'council2:astra', 'decide']) {
    assert.match(council.calls.find((c) => c.opts.label === label).prompt, /effort only from boards that measured every effort|Effort is decided only on a kind's ladder boards/, label);
  }
  // Nothing a re-run reads still asks for version 1's columns or scores.
  for (const c of [...run.calls, ...council.calls]) assert.doesNotMatch(c.prompt, /Best quality|Economical|Fastest|weak cell|\(Q, E, S\)|acceptable Q/, c.opts.label);
});

test('the run reports the picks per effort before and after, and flags a rise in xhigh or max without blocking anything', async () => {
  const quiet = await runScript(scope(['--sources', 'vendors']));
  assert.deepEqual(quiet.value.efforts, { before: LINE, after: LINE });
  assert.ok(!quiet.value.flagged.some((line) => /picks rose/.test(line)));
  assert.ok(quiet.reported.includes(`Picks by effort, before: ${LINE}; after: ${LINE}`));
  // The cleanup's line is the branch as it ends; fewer top-effort picks are no flag.
  const fewer = "The table's 45 picks by effort: low 3, medium 31, high 7, xhigh 1, max 3.";
  assert.deepEqual((await runScript(scope(['--sources', 'vendors']), { efforts: { cleanup: fewer } })).value.efforts, { before: LINE, after: fewer });
  assert.ok(!(await runScript(scope(['--sources', 'vendors']), { efforts: { cleanup: fewer } })).value.flagged.some((line) => /picks rose/.test(line)));
  const more = "The table's 48 picks by effort: low 3, medium 29, high 7, xhigh 3, max 6.";
  const run = await runScript(scope(['--sources', 'vendors']), { efforts: { cleanup: more } });
  assert.deepEqual(afterImport(run).slice(-6), ['splice', 'review:data', 'review:picks', 'review:text', 'cleanup:text', 'finish']);
  assert.ok(run.value.flagged.includes('picks rose at xhigh from 2 to 3 and at max from 4 to 6; each needs its "because" (swarm models --kind <kind> prints it)'));
  assert.ok(run.reported.includes(`after: ${more}`));
  assert.deepEqual(run.value.picksChanged, ['review stepUp: b']);
  // With no cleanup line the reviewer's is the after; with neither, it is not reported and nothing is flagged.
  const noCleanup = await runScript(scope(['--sources', 'vendors']), { efforts: { review: more, cleanup: '' } });
  assert.equal(noCleanup.value.efforts.after, more);
  const none = await runScript(scope(['--sources', 'vendors']), { efforts: { review: '', cleanup: '' } });
  assert.equal(none.value.efforts.after, null);
  assert.match(none.reported, /after: not reported/);
  assert.ok(!none.value.flagged.some((line) => /picks rose/.test(line)));
});

test('the workflow starts no agent without the preparer\'s args', async () => {
  const run = await runScript({});
  assert.equal(run.calls.length, 0);
  assert.match(run.value.failed, /args missing/);
});

test('the skill\'s work-folder setup runs as written in a new folder: the brief, the catalog, then the earlier rows under prior/', () => {
  const skill = readFileSync(join(ROOT, 'skill-model-research', 'SKILL.md'), 'utf8');
  const setup = /## 2\. The work folder\n\n```\n([\s\S]*?)```/.exec(skill)[1];
  assert.match(setup, /prepare\.mjs" brief --args "\$ARGS"/);
  assert.match(setup, /cp "\$S\/models\/catalog\.json" <folder>\/catalog\.json/);
  assert.match(setup, /model-data\.mjs" export --to <folder>\/prior\/rows\.jsonl/);
  const dir = tempDir('mr');
  try {
    const models = join(dir, 'models');
    const env = { ...process.env, SWARM_MODELS_DIR: models };
    const fixture = join(here, 'fixtures', 'model-data', 'rows.jsonl');
    execFileSync(process.execPath, [join(ROOT, 'src', 'model-data.mjs'), 'import', '--from', fixture, '--date', '2026-11-12'], { env, encoding: 'utf8' });
    // The folder as `agent-work own` leaves it: there, and empty. Then the skill's commands, in its order.
    const folder = join(dir, 'work');
    mkdirSync(folder);
    const args = execFileSync(process.execPath, [PREPARE, '--work', folder, '--models', 'gpt-6.1-sol', '--date', '2026-12-01'], { env, encoding: 'utf8' });
    execFileSync(process.execPath, [PREPARE, 'brief', '--args', args], { env, encoding: 'utf8' });
    execFileSync('cp', [join(ROOT, 'models', 'catalog.json'), join(folder, 'catalog.json')]);
    const out = execFileSync(process.execPath, [join(ROOT, 'src', 'model-data.mjs'), 'export', '--to', join(folder, 'prior', 'rows.jsonl')], { env, encoding: 'utf8' });
    assert.match(out, /^wrote 28 rows to /);
    assert.equal(readFileSync(join(folder, 'prior', 'rows.jsonl'), 'utf8').trimEnd().split('\n').length, 28);
    assert.ok(existsSync(join(folder, 'BRIEF.md')) && existsSync(join(folder, 'catalog.json')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the skill has a name and a description, and install.sh links it for each CLI', () => {
  const skill = readFileSync(join(ROOT, 'skill-model-research', 'SKILL.md'), 'utf8');
  const front = /^---\n([\s\S]*?)\n---\n/.exec(skill)?.[1] ?? '';
  assert.match(front, /^name: swarm-model-research$/m);
  assert.match(front, /^description: \S.{40,}$/m);
  assert.ok(skill.includes('models/research/prepare.mjs') && skill.includes('models/research/model-research.js'));
  const home = tempDir('mr');
  try {
    const env = { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: '', CODEX_HOME: '', SWARM_BIN_DIR: join(home, 'bin'), XDG_CONFIG_HOME: join(home, 'c'), BAHAMUT: join(home, 'Bahamut') };
    const out = execFileSync('bash', [join(ROOT, 'install.sh'), '--dry-run', '--no-app'], { env, encoding: 'utf8' });
    for (const link of [join(home, '.claude', 'skills', 'swarm-model-research'), join(home, '.codex', 'skills', 'swarm-model-research'), join(home, '.gemini', 'config', 'skills', 'swarm-model-research')]) {
      assert.ok(out.includes(`would link ${link} -> ${join(ROOT, 'skill-model-research')}`), link);
    }
    assert.equal(existsSync(join(home, '.claude')), false);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

// ---- The apply step in code (D135): models/research/splice.mjs.
test('splice: the agreed columns of each kind go in whole, a kept cell is never dropped and its keep is carried, and the global parts go in', () => {
  const cell = (model, effort, more = {}) => ({ board: 'b', model, effort, ...more });
  const picks = {
    curve: { rows: ['old'] },
    facts: { a: 1 },
    kinds: [
      { kind: 'review', label: 'old label', start: { text: '{0}', cells: [cell('m', 'medium')] }, stepUp: { text: '{0}', cells: [cell('m', 'high')] } },
      { kind: 'large-repo', label: 'lr', start: { text: '{0}', cells: [cell('sol-old', 'medium', { keep: 'Fitz said so' })] } },
    ],
  };
  const proposals = {
    review: { kind: 'review', label: 'new label', start: { text: 'x', cells: [cell('n', 'medium')] }, stepUp: { text: 'up {0}', cells: [cell('n', 'high')] } },
    'large-repo': { kind: 'large-repo', start: { text: 'y {0}', cells: [cell('sol-new', 'medium')] }, stepUp: { text: 'z {0}', cells: [cell('sol-old', 'medium')] } },
  };
  const out = splicePicks(picks, proposals, { review: ['label', 'stepUp'], 'large-repo': ['start'] }, { facts: { a: 2 } }, ['facts', 'curve']);
  assert.equal(picks.kinds[0].label, 'new label');
  assert.deepEqual(picks.kinds[0].stepUp, { text: 'up {0}', cells: [cell('n', 'high')] });
  // A column not agreed stays as it was.
  assert.deepEqual(picks.kinds[0].start, { text: '{0}', cells: [cell('m', 'medium')] });
  // The proposal drops a cell kept on Fitz's word: that column is skipped and says why.
  assert.deepEqual(picks.kinds[1].start.cells, [cell('sol-old', 'medium', { keep: 'Fitz said so' })]);
  assert.deepEqual(picks.facts, { a: 2 });
  assert.deepEqual(picks.curve, { rows: ['old'] });
  assert.deepEqual(out.taken, ['review label', 'review stepUp', 'global facts']);
  assert.deepEqual(out.skipped, ["large-repo start: it drops sol-old medium, kept on Fitz's word (keep, D132)", 'global curve: the proposal has none']);
  // A proposed column that keeps the cell gets its keep back when the proposer left it off.
  const again = { kinds: [{ kind: 'large-repo', start: { text: '{0}', cells: [cell('sol-old', 'medium', { keep: 'Fitz said so' })] } }] };
  splicePicks(again, { 'large-repo': { kind: 'large-repo', start: { text: 'new {0}', cells: [cell('sol-old', 'medium')] } } }, { 'large-repo': ['start'] });
  assert.deepEqual(again.kinds[0].start, { text: 'new {0}', cells: [cell('sol-old', 'medium', { keep: 'Fitz said so' })] });
  // A kind with no proposal, or an entry of another kind, is skipped.
  assert.deepEqual(splicePicks(structuredClone(again), {}, { 'large-repo': ['start'] }).skipped, ['large-repo: no proposed entry for it']);
  assert.deepEqual(parseTake('review=start,stepUp plan=cheaper'), { review: ['start', 'stepUp'], plan: ['cheaper'] });
  assert.deepEqual(parseTake(''), {});
  assert.throws(() => parseTake('review=prose'), /prose is not one of label, start, stepUp, cheaper, avoid, evidence/);
  assert.throws(() => parseTake('review'), /is not <kind>=<column>/);
});

test('splice on the command line: usage without its options; apply on a worktree splices, and a failing check leaves the edits uncommitted', () => {
  const SPLICE = join(ROOT, 'models', 'research', 'splice.mjs');
  assert.equal(spawnSync(process.execPath, [SPLICE, 'apply', '--tree', '/x'], { encoding: 'utf8' }).status, 2);
  assert.equal(spawnSync(process.execPath, [SPLICE, 'nothing'], { encoding: 'utf8' }).status, 2);
  // A worktree whose guide check fails (a stand-in model-guide.mjs that prints a failing check): the splice is written,
  // npm test is not run, nothing is committed.
  const dir = tempDir('splice-');
  try {
    const tree = join(dir, 'tree');
    const work = join(dir, 'work');
    mkdirSync(join(tree, 'models'), { recursive: true });
    mkdirSync(join(tree, 'src'), { recursive: true });
    mkdirSync(join(work, 'propose', 'kinds'), { recursive: true });
    writeFileSync(join(tree, 'models', 'picks.json'), JSON.stringify({ kinds: [{ kind: 'review', label: 'a', start: { text: 'x', cells: [] } }] }));
    writeFileSync(join(tree, 'src', 'model-guide.mjs'), "if (process.argv.includes('--check')) { console.log('check 6: review stepUp cell 0 (m high) gains 0 over m medium'); console.log(\"The table's 1 picks by effort: medium 1.\"); process.exit(1); }\n");
    writeFileSync(join(work, 'propose', 'kinds', 'review.json'), JSON.stringify({ kind: 'review', label: 'b', start: { text: 'y', cells: [] } }));
    for (const a of [['init', '-q'], ['add', '.'], ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'base']]) spawnSync('git', a, { cwd: tree });
    const r = spawnSync(process.execPath, [SPLICE, 'apply', '--tree', tree, '--work', work, '--take', 'review=label,start', '--message', 'm', '--coauthor', 'X <x@x>'], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.deepEqual(out, { taken: ['review label', 'review start'], skipped: [], picksFailing: ['check 6: review stepUp cell 0 (m high) gains 0 over m medium'], checkOk: false, tests: { ok: false, summary: "not run: the guide's check fails" }, commit: '', efforts: "The table's 1 picks by effort: medium 1." });
    assert.equal(JSON.parse(readFileSync(join(tree, 'models', 'picks.json'), 'utf8')).kinds[0].label, 'b');
    assert.match(spawnSync('git', ['status', '--porcelain'], { cwd: tree, encoding: 'utf8' }).stdout, / M models\/picks\.json/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the workflow\'s kinds are swarm\'s kinds, as models/picks.json lists them (D135)', () => {
  const declared = /const KINDS_DEFAULT = (\[[^\]]*\]);/.exec(source)[1];
  const kinds = JSON.parse(declared.replaceAll("'", '"'));
  assert.deepEqual(kinds, KINDS);
  assert.deepEqual(JSON.parse(readFileSync(join(ROOT, 'models', 'picks.json'), 'utf8')).kinds.map((k) => k.kind).sort(), [...KINDS].sort());
});

// ---- D138: each step's model and effort come from the guide's current picks for its kind of work.
const REAL_CATALOG = readCatalog(join(ROOT, 'models', 'catalog.json'));
const said = (o) => `${o.runner ?? 'claude'} ${o.model}${o.effort ? ` ${o.effort}` : ''} (${o.kind})`;
const flat = (roles) => Object.fromEntries(Object.entries(roles).map(([k, v]) => [k, Array.isArray(v) ? v.map((x) => said(x.opts ?? x)) : said(v.opts ?? v)]));

test('the roles come from the real picks and catalog: each step\'s model, effort and kind, and the picks line it came from (D138)', () => {
  const { roles, from } = resolveRoles(defaults.roles, PICKS, REAL_CATALOG);
  for (const [k, v] of Object.entries(flat(roles))) console.log(`${k}: ${JSON.stringify(v)} <- ${from[k]}`);
  assert.deepEqual(flat(roles), {
    gather: 'codex gpt-6.2-sol medium (research)',
    gatherDeep: 'claude claude-opus-5-5 high (research)',
    browse: 'codex gpt-6.1-terra medium (browser)',
    check: ['claude claude-opus-5-5 medium (verify)', 'codex gpt-6.2-sol medium (verify)'],
    graders: ['claude claude-opus-5-5 medium (judge)'],
    merge: 'claude claude-opus-5-5 medium (synthesize)',
    clerk: 'codex gpt-6.1-terra low (general)',
    council: ['codex gpt-6.2-astra xhigh (plan)', 'claude claude-fable-5-2 high (plan)', 'agy gemini-4-carbon-medium (plan)', 'muse muse-wonder-1.0 medium (plan)'],
    decide: 'claude claude-fable-5-2 high (plan)',
    propose: 'claude claude-fable-5-2 medium (plan)',
    verify: 'codex gpt-6.2-sol medium (verify)',
    build: 'claude claude-opus-5-5 medium (implement)',
    review: 'codex gpt-6.2-sol medium (review)',
    cleanup: 'claude claude-opus-5-5 medium (implement)',
    splice: 'codex gpt-6.1-terra low (general)',
  });
  // The research run of 2026-11-18 named gpt-6.2-sol in research's cheaper column itself (D139).
  assert.equal(from.gather, 'research cheaper: gpt-6.2-sol medium');
  assert.equal(from.propose, 'plan start: claude-fable-5-2 medium');
  assert.equal(from.review, 'review start: gpt-6.2-sol medium');
  // No muse model is measured on plan, and Carbon left plan's step up in the research run of 2026-11-18 (D139), so
  // those two council seats run their fallback, and say so.
  assert.match(from.council, /^fallback for carbon, wonder; astra: plan stepUp: gpt-6\.2-astra xhigh; fable: plan stepUp: claude-fable-5-2 high; carbon: fallback: models\/picks\.json has no plan stepUp for agy; ran gemini-4-carbon-medium; wonder: fallback: models\/picks\.json has no plan stepUp for muse; ran muse-wonder-1\.0 medium$/);
  // Since D139 implement starts every lead on gpt-6.2-sol, so it has no Claude start; the builder and the cleanup commit
  // with a Claude co-author, so they run their fallback, and say so.
  for (const k of ['build', 'cleanup']) assert.equal(from[k], 'fallback: models/picks.json has no implement start for claude; ran claude-opus-5-5 medium');
  assert.ok(Object.entries(from).every(([k, line]) => ['council', 'build', 'cleanup'].includes(k) || !line.startsWith('fallback')), JSON.stringify(from));
  // Commits name the model of the step whose work they hold: the splice's, the proposers'.
  assert.equal(roles.build.coauthor, 'Claude Opus 5.5 <noreply@anthropic.com>');
  assert.equal(roles.splice.coauthor, 'Claude Fable 5.2 <noreply@anthropic.com>');
  // Fitz's proposer pick (D136) is what plan's start gives.
  assert.deepEqual(roles.propose, { model: 'claude-fable-5-2', effort: 'medium', kind: 'plan' });
  // Every resolved model is one the catalog has.
  for (const o of Object.values(roles).flat().map((x) => x.opts ?? x)) assert.ok(REAL_CATALOG.runners[o.runner ?? 'claude'].models[o.model], o.model);
});

test('another vendor: a checker, the verifier and the reviewer take their kind\'s pick for the other vendor (D138)', () => {
  const real = (given = {}) => resolveRoles(defaults.roles, PICKS, REAL_CATALOG, given).roles;
  // The proposer on Codex: the verifier moves to Claude's verify start; the builder on Codex moves the reviewer to Claude.
  const moved = real({ propose: { runner: 'codex', model: 'gpt-6.2-sol', effort: 'medium' }, splice: { opts: { runner: 'codex', model: 'gpt-6.1-terra', effort: 'low' }, coauthor: 'X <x@x>' }, build: { opts: { runner: 'codex', model: 'gpt-6.2-sol', effort: 'medium' }, coauthor: 'X <x@x>' } });
  assert.deepEqual(moved.verify, { model: 'claude-opus-5-5', effort: 'medium', kind: 'verify' });
  assert.deepEqual(moved.review, { model: 'claude-opus-5-5', effort: 'medium', kind: 'review' });
  assert.equal(real().verify.runner, 'codex');
  // A splice that names a Codex proposer has no co-author line to write, so --roles must give one.
  assert.throws(() => real({ propose: { runner: 'codex', model: 'gpt-6.2-sol', effort: 'medium' } }), /role splice: its commits need a Co-Authored-By line and gpt-6\.2-sol is not a Claude model; give its coauthor with --roles/);
  // Another vendor is Claude or Codex only: agy's review step up is never taken for a Claude author.
  const picks = structuredClone(PICKS);
  const review = picks.kinds.find((k) => k.kind === 'review');
  review.start.cells = [{ model: 'gemini-4-carbon-medium', effort: 'medium' }, ...review.start.cells];
  assert.equal(resolveRoles(defaults.roles, picks, REAL_CATALOG).roles.review.model, 'gpt-6.2-sol');
});

test('keep: a pick that keeps its older model is not moved to the newer one, and the line says why (D132, D138)', () => {
  const spec = { audit: { kind: 'large-repo', column: 'start', runner: 'codex', fallback: { runner: 'codex', model: 'x', effort: 'low' } } };
  const { roles, from } = resolveRoles(spec, PICKS, REAL_CATALOG);
  assert.deepEqual(roles.audit, { runner: 'codex', model: 'gpt-6.1-sol', effort: 'medium', kind: 'large-repo' });
  assert.match(from.audit, /^large-repo start: gpt-6\.1-sol medium, kept: /);
  // Without keep the same cell moves to Sol 6.2.
  const picks = structuredClone(PICKS);
  for (const c of picks.kinds.find((k) => k.kind === 'large-repo').start.cells) delete c.keep;
  assert.equal(resolveRoles(spec, picks, REAL_CATALOG).roles.audit.model, 'gpt-6.2-sol');
});

test('--roles replaces a step\'s model, keeps its kind, and the run logs where each step\'s model came from (D138)', async () => {
  const given = { council: [{ key: 'astra', opts: { runner: 'codex', model: 'gpt-6.2-sol', effort: 'high' } }], check: [{ model: 'claude-sonnet-5-5', effort: 'low' }, { runner: 'codex', model: 'gpt-6.1-terra', effort: 'low' }] };
  const args = prepare({ ...base, argv: ['--work', '/work', '--models', 'gpt-new', '--depth', 'data', '--sources', 'vendors', '--roles', JSON.stringify(given)] }).args;
  assert.deepEqual(args.roles.council, [{ key: 'astra', opts: { runner: 'codex', model: 'gpt-6.2-sol', effort: 'high', kind: 'plan' } }]);
  assert.deepEqual(args.roles.check.map((c) => c.kind), ['verify', 'verify']);
  assert.equal(args.rolesFrom.check, 'given with --roles');
  const run = await runScript(args);
  assert.ok(run.logs.includes('role check: given with --roles'));
  assert.ok(run.logs.includes('role propose: plan start: claude-fable-5-2 medium'));
  // vendors is gathered on Claude, so its checker is the given Codex one.
  assert.equal(run.calls.find((c) => c.opts.label === 'check:vendors').opts.model, 'gpt-6.1-terra');
});

test('the fallback runs only where the picks have no such cell, and the run flags it (D138)', async () => {
  const picks = structuredClone(PICKS);
  picks.kinds = picks.kinds.filter((k) => k.kind !== 'synthesize');
  const args = prepare({ ...base, picks, argv: ['--work', '/work', '--models', 'gpt-new', '--depth', 'data', '--sources', 'vendors'] }).args;
  assert.deepEqual(args.roles.merge, { model: 'claude-opus-5-5', effort: 'medium', kind: 'synthesize' });
  assert.equal(args.rolesFrom.merge, 'fallback: models/picks.json has no synthesize start; ran claude-opus-5-5 medium');
  assert.equal(args.rolesFrom.propose, 'plan start: claude-fable-5-2 medium');
  const run = await runScript(args);
  assert.ok(run.value.flagged.includes('role merge: fallback: models/picks.json has no synthesize start; ran claude-opus-5-5 medium'), JSON.stringify(run.value.flagged));
  // No picks at all: every step runs its fallback.
  const none = prepare({ ...base, picks: null, argv: ['--work', '/work', '--models', 'gpt-new'] }).args;
  assert.ok(Object.values(none.rolesFrom).every((line) => line.startsWith('fallback')));
  // A script run without resolved roles starts nothing.
  const bare = await runScript({ ...args, roles: { merge: args.roles.merge } });
  assert.match(bare.value.failed, /^args name no model for gather, gatherDeep, browse, check, /);
  assert.equal(bare.calls.length, 0);
});

test('a resume replays the roles frozen in the args, whatever the picks say by then (D138)', async () => {
  const argv = ['--work', '/work', '--models', 'gpt-new', '--sources', 'vendors'];
  const args = prepare({ ...base, argv }).args;
  const first = await runScript(args);
  // The picks change after the run started: a fresh prepare would choose another proposer, but the run's args do not.
  const picks = structuredClone(PICKS);
  picks.kinds.find((k) => k.kind === 'plan').start.cells[0] = { model: 'claude-opus-5-5', effort: 'high' };
  assert.equal(prepare({ ...base, picks, argv }).args.roles.propose.model, 'claude-opus-5-5');
  const again = await runScript(JSON.parse(JSON.stringify(args)));
  const shape = (run) => run.calls.map((c) => ({ prompt: c.prompt, opts: { ...c.opts, schema: JSON.stringify(c.opts.schema) } }));
  assert.deepEqual(shape(again), shape(first));
  assert.ok(first.calls.filter((c) => c.opts.label.startsWith('propose:')).every((c) => c.opts.model === 'claude-fable-5-2' && c.opts.effort === 'medium'));
});
