// swarm --skill's pages (D118): every topic, models <kind> and all print a whole page under its cap, from
// docs/AUTHORING.md alone; a wrong word prints a short error and the names; no route needs herdr-core.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { KINDS } from '../src/model-data.mjs';
import { KIND_PAGE_BYTES, kindPage } from '../src/model-guide.mjs';
import { PAGES, PageError, SEGMENTS, TOPICS, readSource, renderAll, renderPage, segmentsOf } from '../src/skill-pages.mjs';

const ROOT = join(import.meta.dirname, '..');
const SWARM = join(ROOT, 'bin', 'swarm');
const DOC = readFileSync(join(ROOT, 'docs', 'AUTHORING.md'), 'utf8');
const scratch = () => mkdtempSync(join(process.env.SWARM_TEST_ROOT ?? tmpdir(), 'sk'));

// Data in date: no line before the page unless a test asks for one.
const quietModels = () => {
  const dir = scratch();
  mkdirSync(join(dir, 'data'));
  writeFileSync(join(dir, 'data', 'MANIFEST.json'), JSON.stringify({ schema: 1, asOf: new Date().toISOString().slice(0, 10), batches: [] }));
  copyFileSync(join(ROOT, 'models', 'picks.json'), join(dir, 'picks.json'));
  return dir;
};

const swarm = (args, env = {}) => {
  const childEnv = { ...process.env, ...env };
  if (!('MUSE_SESSION_ID' in env)) delete childEnv.MUSE_SESSION_ID;
  return spawnSync(SWARM, args, { env: childEnv, encoding: 'utf8' });
};

test('the handbook is cut into segments in file order, each line in exactly one, and every segment is on a page', () => {
  const segs = segmentsOf(DOC);
  assert.deepEqual(Object.keys(segs), SEGMENTS.map(([name]) => name));
  assert.equal(Object.values(segs).join(''), DOC);
  const used = new Set(PAGES.flatMap((p) => p.segments));
  assert.deepEqual(SEGMENTS.map(([name]) => name).filter((s) => !used.has(s)), []);
  for (const p of PAGES) for (const s of p.segments) assert.ok(s in segs, `${p.name}: ${s}`);
  assert.deepEqual(TOPICS, PAGES.filter((p) => p.role !== 'core').map((p) => p.name));
  assert.equal(new Set(PAGES.map((p) => p.name)).size, PAGES.length);
  assert.ok(!TOPICS.includes('all') && !TOPICS.includes('core'));
});

test('a missing source or a missing line start is an error naming it, never a page with a part left out', () => {
  assert.throws(() => segmentsOf(DOC.replace('\n**Folders Codex has never seen.**', '\nFolders Codex has never seen.')), (e) => e instanceof PageError && /no line starting "\*\*Folders Codex has never seen\.\*\*" \(segment codex-folders\)/.test(e.message));
  assert.throws(() => segmentsOf(`${DOC}\n## Recovery\n`), (e) => e instanceof PageError && /2 lines starting "## Recovery"/.test(e.message));
  assert.throws(() => renderPage(DOC.replace('\n## Helpers', '\n## Helper agents'), 'resume'), PageError, 'any missing start fails every page');
  assert.throws(() => renderPage(DOC, 'nope'), PageError);
  const dir = scratch();
  try {
    assert.throws(() => readSource(dir), (e) => e instanceof PageError && e.message.includes(join(dir, 'docs', 'AUTHORING.md')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('every topic prints its whole page under its cap, titled, with no warnings, and the core is not a topic yet', () => {
  const models = quietModels();
  try {
    for (const p of PAGES.filter((x) => x.role !== 'core')) {
      const out = swarm(['--skill', p.name], { SWARM_MODELS_DIR: models });
      assert.equal(out.status, 0, `${p.name}: ${out.stderr}`);
      assert.equal(out.stderr, '');
      assert.equal(out.stdout, renderPage(DOC, p.name, KINDS), p.name);
      assert.ok(out.stdout.startsWith(`# ${p.name}: `), p.name);
      assert.ok(Buffer.byteLength(out.stdout) <= p.cap, `${p.name} is ${Buffer.byteLength(out.stdout)} bytes, cap ${p.cap}`);
      for (const s of p.segments) assert.ok(out.stdout.includes(segmentsOf(DOC)[s].replace(/\n+$/, '')), `${p.name} has all of ${s}`);
    }
    assert.match(swarm(['--skill', 'models'], { SWARM_MODELS_DIR: models }).stdout, /`swarm --skill models <kind>`, for `plan`, `implement`/);
    const patterns = swarm(['--skill', 'patterns']).stdout;
    for (const leaf of PAGES.filter((p) => p.role === 'pattern')) assert.ok(patterns.includes(`\`swarm --skill ${leaf.name}\``), leaf.name);
    assert.equal(swarm(['--skill', 'core']).status, 1);
  } finally {
    rmSync(models, { recursive: true, force: true });
  }
});

test('models <kind> prints each kind\'s four columns with their roles, under 3,000 bytes, and says where the rest is', () => {
  const models = quietModels();
  try {
    const picks = JSON.parse(readFileSync(join(ROOT, 'models', 'picks.json'), 'utf8'));
    for (const kind of KINDS) {
      const out = swarm(['--skill', 'models', kind], { SWARM_MODELS_DIR: models });
      assert.equal(out.status, 0, out.stderr);
      assert.equal(out.stdout, kindPage(picks, kind));
      assert.ok(Buffer.byteLength(out.stdout) <= KIND_PAGE_BYTES, `${kind}: ${Buffer.byteLength(out.stdout)} bytes`);
      for (const title of ['Start here', 'Step up when a miss is costly', 'Cheaper, for routine or bulk', 'Does not pay']) assert.ok(out.stdout.includes(`**${title}:**`), `${kind}: ${title}`);
      assert.ok(out.stdout.includes(`\`swarm models --kind ${kind}\``));
    }
    // The review row's two roles, the final-review pair, and large-repo's sequence, in their order.
    const review = swarm(['--skill', 'models', 'review'], { SWARM_MODELS_DIR: models }).stdout;
    assert.match(review, /Start here:\*\* First and in loops: `gpt-6\.1-terra` max .*verify a finding before fixing it/);
    assert.match(review, /Step up when a miss is costly:\*\* Final review \(merge, or read by a person\): `claude-fable-5-2` medium .* plus Terra 6\.1 max\./);
    const large = swarm(['--skill', 'models', 'large-repo'], { SWARM_MODELS_DIR: models }).stdout;
    assert.match(large, /The steering audit: `gpt-6\.1-sol` max .*a second pass `gpt-6\.1-terra` max .*the lead reconciles them\. Then design as `plan` at its step up/);
    // No picks: an error with the route to the boards, not an empty page.
    const none = scratch();
    const missing = swarm(['--skill', 'models', 'review'], { SWARM_MODELS_DIR: none });
    rmSync(none, { recursive: true, force: true });
    assert.equal(missing.status, 1);
    assert.equal(missing.stdout, '');
    assert.match(missing.stderr, /no picks for review: .*picks\.json is missing .*swarm models --kind review/);
  } finally {
    rmSync(models, { recursive: true, force: true });
  }
});

test('a mistyped topic or kind, or a word too many, is a short error with the names, never the manual', () => {
  const cases = [
    [['--skill', 'nope'], /unknown topic "nope"/],
    [['--skill', 'Models'], /unknown topic "Models"/],
    [['--skill', '--help'], /unknown topic "--help"/],
    [['--skill', 'models', 'reveiw'], /unknown kind "reveiw"/],
    [['--skill', 'models', 'review', 'extra'], /models takes one kind/],
    [['--skill', 'api', 'extra'], /takes one topic/],
    [['--skill', 'all', 'api'], /takes one topic/],
  ];
  for (const [args, why] of cases) {
    const out = swarm(args);
    assert.equal(out.status, 1, args.join(' '));
    assert.equal(out.stdout, '', args.join(' '));
    assert.match(out.stderr, why);
    assert.match(out.stderr, /Kinds: plan, implement, large-repo, review/);
    if (!/kind "/.test(out.stderr)) assert.match(out.stderr, /Topics: api, outcomes, models, .*mixed-vendor\n/);
    assert.ok(Buffer.byteLength(out.stderr) < 1000, `${args.join(' ')}: ${Buffer.byteLength(out.stderr)} bytes`);
  }
});

test('all prints the core, then each page in order, every segment once and none left out', () => {
  const models = quietModels();
  try {
    const out = swarm(['--skill', 'all'], { SWARM_MODELS_DIR: models });
    assert.equal(out.status, 0, out.stderr);
    assert.equal(out.stdout, renderAll(DOC, KINDS));
    assert.ok(out.stdout.startsWith('# Writing and running swarm workflows\n'));
    const at = PAGES.filter((p) => p.title).map((p) => out.stdout.indexOf(`\n# ${p.name}: ${p.title}\n`));
    assert.ok(at.every((i) => i > 0), 'every page has its title');
    assert.deepEqual(at, [...at].sort((a, b) => a - b), 'in PAGES order');
    for (const [name, text] of Object.entries(segmentsOf(DOC))) {
      const body = text.replace(/\n+$/, '');
      const first = out.stdout.indexOf(body);
      assert.ok(first >= 0, `${name} is in all`);
      assert.equal(out.stdout.indexOf(body, first + 1), -1, `${name} is in all once`);
    }
    assert.ok(Buffer.byteLength(out.stdout) < 90000, 'under the 90 KB ceiling of the plan');
  } finally {
    rmSync(models, { recursive: true, force: true });
  }
});

test('bare --skill prints the handbook unchanged', () => {
  const models = quietModels();
  try {
    assert.equal(swarm(['--skill'], { SWARM_MODELS_DIR: models }).stdout, DOC);
  } finally {
    rmSync(models, { recursive: true, force: true });
  }
});

test('the warnings: muse\'s first, then the model data\'s, on the handbook and all; the data\'s alone on the model pages; at most five models named on a page', () => {
  const dir = scratch();
  try {
    const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
    mkdirSync(join(dir, 'data'));
    writeFileSync(join(dir, 'data', 'MANIFEST.json'), JSON.stringify({ schema: 1, asOf: day(-60), batches: [] }));
    copyFileSync(join(ROOT, 'models', 'picks.json'), join(dir, 'picks.json'));
    const catalog = JSON.parse(readFileSync(join(ROOT, 'models', 'catalog.json'), 'utf8'));
    for (const runner of Object.values(catalog.runners)) for (const m of Object.values(runner.models)) m.firstSeen = day(-10);
    writeFileSync(join(dir, 'catalog.json'), JSON.stringify(catalog));
    const env = { SWARM_MODELS_DIR: dir, SWARM_MODEL_CATALOG: join(dir, 'catalog.json') };
    const muse = { ...env, MUSE_SESSION_ID: 's1', XDG_CONFIG_HOME: dir };
    const MUSE = /^⚠️ {2}muse lead: /;
    const DATA = /^Model data of \S+ has nothing on: /;
    const AGE = /^Model data is 60 days old/;

    // The handbook names every newer model, as it always did.
    const bare = swarm(['--skill'], muse).stdout.split('\n');
    assert.match(bare[0], MUSE);
    assert.equal(bare[1], '');
    assert.match(bare[2], DATA);
    const newer = bare[2].replace(DATA, '').split('. They')[0].split(', ');
    assert.ok(newer.length > 5, `the fixture makes ${newer.length} models newer`);
    assert.match(bare[3], AGE);

    const all = swarm(['--skill', 'all'], muse).stdout;
    const lines = all.split('\n');
    assert.match(lines[0], MUSE);
    assert.match(lines[2], new RegExp(`^Model data of \\S+ has nothing on: ${newer.slice(0, 5).join(', ')} and ${newer.length - 5} more\\. They`));
    assert.match(lines[3], AGE);
    assert.equal(lines[5], '# Writing and running swarm workflows');
    assert.ok(Buffer.byteLength(lines.slice(0, 5).join('\n')) <= 1200, 'the lines before a page stay under 1,200 bytes');

    for (const args of [['--skill', 'models'], ['--skill', 'models', 'review']]) {
      const out = swarm(args, muse).stdout.split('\n');
      assert.match(out[0], DATA, args.join(' '));
      assert.match(out[0], / and \d+ more\. They/);
      assert.match(out[1], AGE);
      assert.match(out[3], /^# models/);
    }
    assert.ok(swarm(['--skill', 'api'], muse).stdout.startsWith('# api: '), 'no warning on another topic');
    // Not a muse lead: the model-data lines lead.
    assert.match(swarm(['--skill', 'all'], env).stdout, DATA);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('no route reaches herdr-core or needs a known lead', () => {
  const dir = scratch();
  try {
    const marker = join(dir, 'hc-was-called');
    const hc = join(dir, 'hc');
    writeFileSync(hc, `#!/bin/sh\ntouch ${marker}\nexit 1\n`, { mode: 0o755 });
    const env = { SWARM_HC: hc, PATH: `${dir}:${process.env.PATH}`, HC_TERMINAL_SOCKET: join(dir, 'none.sock'), XDG_RUNTIME_DIR: join(dir, 'run'), HC_SESSION: 'nothing-here' };
    const child = { ...process.env, ...env };
    for (const name of ['HC_TERMINAL_ID', 'HC_SOCKET', 'CLAUDECODE', 'CODEX_THREAD_ID', 'MUSE_SESSION_ID', 'HERDR_PANE_ID']) delete child[name];
    for (const args of [[], ['all'], ['models'], ['models', 'review'], ...TOPICS.map((t) => [t])]) {
      const out = spawnSync(SWARM, ['--skill', ...args], { env: child, encoding: 'utf8' });
      assert.equal(out.status, 0, `${args.join(' ')}: ${out.stderr}`);
      assert.ok(out.stdout.length > 500, args.join(' '));
    }
    assert.equal(existsSync(marker), false, 'hc was not run');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a reader that stops early is not an error: swarm --skill | head', () => {
  for (const args of ['', 'all']) {
    const out = spawnSync('bash', ['-c', `"${SWARM}" --skill ${args} | head -c 100 >/dev/null; echo "\${PIPESTATUS[0]}"`], { encoding: 'utf8' });
    assert.equal(out.stdout.trim(), '0', `--skill ${args}: ${out.stderr}`);
    assert.equal(out.stderr, '');
  }
});
