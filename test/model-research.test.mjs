// The model research's re-run (D106): the preparer that works out the scope and freezes the args, the workflow
// script (checked by swarm check, and driven in-process with stand-in agents at each depth), the brief, the blind
// step, the skill and its install links.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { compileSchema } from '../src/agents.mjs';
import { readCatalog } from '../src/models.mjs';
import { DEPTHS, SCRIPT, TEMPLATE, blind, fillBrief, prepare, scriptDefaults } from '../models/research/prepare.mjs';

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
const base = { catalog, manifest, index, today: '2026-12-22', defaults, repo: '/repo', runs: '/runs' };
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
    models: out.args.models, sources: defaults.sources, roles: defaults.roles,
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
  assert.deepEqual(roles, { ...defaults.roles, merge: { model: 'x', effort: 'low' } });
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
  assert.deepEqual(Object.keys(defaults.roles).sort(), ['build', 'check', 'cleanup', 'clerk', 'council', 'decide', 'gather', 'gatherDeep', 'graders', 'merge', 'propose', 'review', 'verify']);
  assert.deepEqual(defaults.sources, ['slopalytics', 'video', 'artificialanalysis', 'benchmarks', 'vendors', 'our-runs', 'our-quality']);
});

test('prepare on the command line: exit 3 with nothing to do, the args JSON otherwise, exit 2 on a bad option', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr'));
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
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the brief template keeps the rules and the row format, and every placeholder is filled', () => {
  const template = readFileSync(TEMPLATE, 'utf8');
  for (const rule of ['**Never guess**', '**Flag, never drop.**', 'browser work runs at medium effort or lower', '**Read only** outside the work folder', '**Do not start other AI agents', '## The three scores', '`<source>.<yyyymmdd>-<n>`']) {
    assert.ok(template.includes(rule), rule);
  }
  for (const kind of ['plan', 'implement', 'large-repo', 'review', 'verify', 'research', 'extract', 'judge', 'synthesize', 'browser', 'general']) assert.ok(template.includes(`\`${kind}\``), kind);
  assert.doesNotMatch(template, /\/home\//);
  assert.throws(() => fillBrief('{{nope}}', { work: '/w', repo: '/r', date: '2026-01-01' }), /unknown placeholder \{\{nope\}\}/);
});

test('blind: each member\'s design moves under its letter, the key is written, and a resume counts what moved', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr'));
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
const KNOWN_OPTS = JSON.parse(/const KNOWN_OPTS = (\[[^\]]*\]);/.exec(readFileSync(join(ROOT, 'src', 'agents.mjs'), 'utf8'))[1].replaceAll("'", '"'));
const gathered = (label) => ({ rowsFile: 'r', rows: 3, models: ['m'], summary: 's', gaps: '', needsBrowser: label === 'gather:benchmarks' ? [{ url: 'https://x', what: 'a chart' }] : [] });
const checked = { checked: 3, ok: 3, wrong: 0, unverifiable: 0, verdictsFile: 'v', summary: 's' };
const ANSWERS = [
  [/^(gather|browse|research2):(?!plan)/, gathered],
  [/^check2?:/, () => checked],
  [/^(grade|council2):/, () => ({ files: ['f'], summary: 's' })],
  [/^merge2?$/, () => ({ files: ['rows.jsonl'], rows: 9, summary: 'merged' })],
  [/^council1:/, () => ({ file: 'f', headline: 'h', requests: [{ what: 'w', why: 'y', where: 'x' }] })],
  [/^research2:plan$/, () => ({ tasks: [{ key: 'extra', task: 'get more', browser: true }], dropped: '' })],
  [/^import$/, () => ({ commits: 'abc', rowsImported: 9, batches: ['benchmarks.20261222'], scoresMoved: [], tests: 'pass', notes: '' })],
  [/^propose$/, () => ({ changes: [{ id: 'c1', kind: 'review', column: 'quality', was: 'a', now: 'b', rows: ['bm-1'], why: 'better' }, { id: 'c2', kind: 'plan', column: 'economical', was: 'c', now: 'd', rows: ['bm-2'], why: 'cheaper' }], files: ['p'], summary: 's' })],
  [/^verify$/, () => ({ verdicts: [{ id: 'c1', agree: true, why: 'holds' }, { id: 'c2', agree: false, why: 'one source only' }], citations: { checked: 2, problems: [] }, summary: 's' })],
  [/^apply$/, () => ({ commits: 'def', applied: ['c1'], tests: 'pass', notes: '' })],
  [/^blind$/, () => ({ moved: ['W', 'X', 'Y'], missing: ['Z'] })],
  [/^rank:/, () => ({ ranking: ['W', 'X', 'Y'], entries: [{ letter: 'W', best: 'b', flaws: 'f', citationsChecked: '3 ok' }] })],
  [/^decide$/, () => ({ basis: 'W', why: 'w', taken: [], items: [{ id: 'one', title: 'First', files: ['a'], brief: 'b' }, { id: 'two', title: 'Second', files: ['b'], brief: 'b' }], questions: ['Q1?'], notes: '' })],
  [/^build:/, () => ({ commits: 'x', tests: 'pass', notes: '' })],
  [/^review$/, () => ({ tests: 'pass', findings: [{ severity: 'P2', where: 'a', problem: 'p', fix: 'f' }], summary: 's' })],
  [/^cleanup$/, () => ({ outcomes: [{ finding: 'p', outcome: 'not fixed', why: 'disagree' }], tests: 'pass', commits: 'y' })],
];

async function runScript(args) {
  const calls = [];
  const logs = [];
  let reported = null;
  const answer = (prompt, opts) => {
    for (const key of Object.keys(opts)) assert.ok(KNOWN_OPTS.includes(key), `${opts.label}: unknown option ${key}`);
    assert.ok(opts.model, `${opts.label}: no model`);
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
  const body = source.replace(/^export const meta/, 'const meta');
  const AsyncFunction = (async () => {}).constructor;
  const value = await new AsyncFunction(...Object.keys(globals), body)(...Object.values(globals));
  return { value, calls, logs, reported, labels: calls.map((c) => c.opts.label) };
}

const scope = (more) => prepare({ ...base, argv: ['--work', '/work', '--models', 'gpt-new', ...more] }).args;

test('the workflow at depth data: gathers, checks by another vendor, merges, imports, reviews, and changes no pick', async () => {
  const roles = JSON.stringify({ gather: { model: 'claude-sonnet-5-5', effort: 'high' } });
  const args = prepare({ ...base, argv: ['--work', '/work', '--models', 'gpt-new', '--depth', 'data', '--sources', 'slopalytics,benchmarks', '--roles', roles] }).args;
  const run = await runScript(args);
  // Each source goes through its own stages; the two sources interleave.
  assert.deepEqual(run.labels.slice(0, 5).sort(), ['browse:benchmarks', 'check:benchmarks', 'check:slopalytics', 'gather:benchmarks', 'gather:slopalytics']);
  assert.ok(run.labels.indexOf('browse:benchmarks') < run.labels.indexOf('check:benchmarks'));
  assert.deepEqual(run.labels.slice(5), ['merge', 'import', 'review', 'cleanup']);
  const opts = Object.fromEntries(run.calls.map((c) => [c.opts.label, c.opts]));
  // Browser work at medium or lower, whatever the role says.
  assert.equal(opts['gather:slopalytics'].effort, 'medium');
  assert.equal(opts['browse:benchmarks'].effort, 'medium');
  assert.ok(run.value.flagged.some((line) => /gather:slopalytics: role effort high lowered to medium/.test(line)));
  // Each checker is of another vendor than its gatherer.
  assert.equal(opts['check:slopalytics'].runner, 'codex');
  assert.equal(opts['check:benchmarks'].runner, undefined);
  assert.equal(opts.import.isolation, 'worktree');
  assert.equal(opts.import.cwd, '/repo');
  assert.equal(opts.review.cwd, '/repo/.herdr/worktrees/import');
  const gather = run.calls[1].prompt;
  assert.match(gather, /^Read \/work\/BRIEF\.md first/);
  assert.match(gather, /Gather only for these models: gpt-new\./);
  assert.match(gather, /Row ids are "benchmarks\.20261222-<n>"/);
  assert.match(gather, /\/work\/prior\/rows\.jsonl/);
  assert.match(run.calls.find((c) => c.opts.label === 'import').prompt, /node src\/model-data\.mjs import --from \/work\/data\/rows\.jsonl --date 2026-12-22 --notes \/work\/data/);
  assert.deepEqual({ ...run.value, sources: undefined, imported: undefined, review: undefined, cleanup: undefined, merged: undefined, flagged: undefined },
    { branch: 'swarm/import', worktree: '/repo/.herdr/worktrees/import', rowsAdded: 9, picksChanged: [], questions: ['review finding not fixed: p (disagree)'], council1: [], round2: null, built: null, sources: undefined, imported: undefined, review: undefined, cleanup: undefined, merged: undefined, flagged: undefined });
  assert.match(run.reported, /9 rows imported on branch swarm\/import/);
  assert.match(run.reported, /Nothing is merged/);
  // The same args give the same prompts, so a resume hits the cache.
  assert.deepEqual((await runScript(args)).calls.map((c) => c.prompt), run.calls.map((c) => c.prompt));
});

test('the workflow at depth update: only the changes the verifier agrees with are applied; the rest are questions', async () => {
  const run = await runScript(scope(['--sources', 'vendors']));
  assert.deepEqual(run.labels, ['gather:vendors', 'check:vendors', 'merge', 'import', 'propose', 'verify', 'apply', 'review', 'cleanup']);
  const apply = run.calls.find((c) => c.opts.label === 'apply');
  assert.match(apply.prompt, /"id": "c1"/);
  assert.doesNotMatch(apply.prompt, /"id": "c2"/);
  assert.equal(apply.opts.cwd, '/repo/.herdr/worktrees/import');
  // Proposer and verifier are of different vendors.
  const opts = Object.fromEntries(run.calls.map((c) => [c.opts.label, c.opts]));
  assert.notEqual(opts.propose.runner ?? 'claude', opts.verify.runner ?? 'claude');
  assert.deepEqual(run.value.picksChanged, ['review quality: b']);
  assert.equal(run.value.questions.length, 2);
  assert.match(run.value.questions[0], /^plan economical: "c" -> "d" \(cheaper\); the verifier: one source only$/);
});

test('the workflow at depth council: designs are moved under letters before ranking, and the decider sees no author', async () => {
  const run = await runScript(scope(['--depth', 'council', '--sources', 'our-quality']));
  assert.deepEqual(run.labels.slice(0, 5), ['gather:our-quality', 'grade:1', 'grade:2', 'check:our-quality', 'merge']);
  assert.ok(run.labels.includes('research2:extra') && run.labels.includes('check2:extra') && run.labels.includes('merge2'));
  const order = ['council1:wonder', 'research2:plan', 'import', 'council2:wonder', 'blind', 'rank:wonder', 'decide', 'build:one', 'build:two', 'review'];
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

test('the workflow starts no agent without the preparer\'s args', async () => {
  const run = await runScript({});
  assert.equal(run.calls.length, 0);
  assert.match(run.value.failed, /args missing/);
});

test('the skill has a name and a description, and install.sh links it for each CLI', () => {
  const skill = readFileSync(join(ROOT, 'skill-model-research', 'SKILL.md'), 'utf8');
  const front = /^---\n([\s\S]*?)\n---\n/.exec(skill)?.[1] ?? '';
  assert.match(front, /^name: swarm-model-research$/m);
  assert.match(front, /^description: \S.{40,}$/m);
  assert.ok(skill.includes('models/research/prepare.mjs') && skill.includes('models/research/model-research.js'));
  const home = mkdtempSync(join(tmpdir(), 'mr'));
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
