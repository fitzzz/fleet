// fleet --skill's pages (D118): every topic, models <kind> and all print a whole page under its cap, from the segment
// files in docs/authoring/ alone; a wrong word prints a short error and the names; no route needs herdr-core.
// docs/AUTHORING.md is generated from those files (merge 3), and is checked here against them.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { KINDS } from '../src/model-data.mjs';
import { END, KIND_PAGE_BYTES, START, currentPicks, kindPage } from '../src/model-guide.mjs';
import { CATALOG_PATH, readCatalog } from '../src/models.mjs';
import { GENERATED_LINE, PAGES, PageError, SEGMENTS, TOPICS, corpusFiles, corpusProblems, handbookOf, joinSegments, readSegments, renderAll, renderPage, undefinedSchemas } from '../src/skill-pages.mjs';
import { tempDir } from './tmp.mjs';

const ROOT = join(import.meta.dirname, '..');
const FLEET = join(ROOT, 'bin', 'fleet');
// Every segment's text, and their join: docs/AUTHORING.md without its generated line. Bare --skill prints the core.
const SEGS = readSegments(ROOT);
const DOC = joinSegments(SEGS);
const CORE = renderPage(SEGS, 'core', KINDS);
const scratch = () => tempDir('sk');

// Data in date: no line before the page unless a test asks for one.
const quietModels = () => {
  const dir = scratch();
  mkdirSync(join(dir, 'data'));
  writeFileSync(join(dir, 'data', 'MANIFEST.json'), JSON.stringify({ schema: 1, asOf: new Date().toISOString().slice(0, 10), batches: [] }));
  copyFileSync(join(ROOT, 'models', 'picks.json'), join(dir, 'picks.json'));
  return dir;
};

const fleet = (args, env = {}, { bin = FLEET, cwd } = {}) => {
  const childEnv = { ...process.env, ...env };
  if (!('MUSE_SESSION_ID' in env)) delete childEnv.MUSE_SESSION_ID;
  return spawnSync(bin, args, { env: childEnv, encoding: 'utf8', cwd });
};

test('the segments are read in their order, and every segment is on a page', () => {
  const segs = SEGS;
  assert.deepEqual(Object.keys(segs), SEGMENTS);
  assert.equal(Object.values(segs).join(''), DOC);
  const used = new Set(PAGES.flatMap((p) => p.segments));
  assert.deepEqual(SEGMENTS.filter((s) => !used.has(s)), []);
  for (const p of PAGES) for (const s of p.segments) assert.ok(s in segs, `${p.name}: ${s}`);
  assert.deepEqual(TOPICS, PAGES.filter((p) => p.role !== 'core').map((p) => p.name));
  assert.equal(new Set(PAGES.map((p) => p.name)).size, PAGES.length);
  assert.ok(!TOPICS.includes('all') && !TOPICS.includes('core'));
});

test('the model guide\'s two markers are both on the models page, and neither in the core', () => {
  const segs = SEGS;
  assert.ok(segs.models.startsWith(START), 'the models page starts at the generated part\'s start marker');
  assert.ok(segs.models.includes(END));
  const core = PAGES.find((p) => p.role === 'core').segments.map((x) => segs[x]).join('');
  assert.ok(!core.includes('<!-- model-guide:'), 'no marker in the core');
  const page = renderPage(SEGS, 'models');
  assert.equal(page.includes(START), page.includes(END), 'both markers or neither');
  assert.ok(page.includes(START));
});

test('a page ends with where the things it refers to are, when they are on another page', () => {
  const footer = (name) => /\*\*Not on this page:\*\* (.*)\n/.exec(renderPage(SEGS, name))?.[1] ?? '';
  // Merge 5 (D118): text that pointed "above" or "below" at another page's text says its route, and the see clause
  // that said the same is gone.
  const routes = { permissions: 'A quiet one does not (`fleet --skill recovery`).', recovery: '(`fleet --skill accounts`)', accounts: '(`fleet --skill\n  recovery`)',
    agy: 'as for the other vendors (`fleet --skill permissions`)', patterns: 'as each pattern\'s example does.', api: '`fleet --skill outcomes` says how to read it.' };
  for (const [page, route] of Object.entries(routes)) assert.ok(renderPage(SEGS, page).includes(route), `${page}: ${route}`);
  for (const page of ['patterns', ...PAGES.filter((p) => p.role === 'pattern' && p.name !== 'mixed-vendor').map((p) => p.name)]) {
    assert.ok(renderPage(SEGS, page).includes('Six common ones have\npages (`fleet --skill patterns`); their examples use'), page);
  }
  assert.match(renderPage(SEGS, 'models'), /leave `model`, `effort` and `profile` out \(`fleet --skill profiles`\); where the row names one model for every lead, pass that `model`/);
  assert.match(renderPage(SEGS, 'profiles'), /## Which model your agents get[\s\S]*else the default above/, 'the default is above it on its own page');
  for (const page of ['agy', 'models', 'accounts', 'permissions']) assert.equal(footer(page), '', page);
  assert.equal(footer('profiles'), 'A whole script with a Claude implementer and a Codex reviewer: `fleet --skill mixed-vendor`.');
  assert.equal(footer('recovery'), 'Blocked agents and permission prompts: `fleet --skill permissions`.');
  assert.match(footer('api'), /Accounts and the proxy's pool: `fleet --skill accounts`/);
  assert.doesNotMatch(footer('api'), /outcomes/);
  assert.match(footer('running'), /`fleet --skill codex`.*`fleet --skill resume`/);
  // Merge 4: a lead that types its vendor's name finds where the rest of that vendor's text is.
  assert.match(footer('claude'), /permission mode.*`AskUserQuestion`: `fleet --skill permissions`; `CLAUDE\.md` in a worktree: `fleet --skill worktrees`; Tiers.*`fleet --skill profiles`/);
  assert.match(footer('codex'), /Codex sandbox, `developer_instructions`.*: `fleet --skill permissions`; Tiers: `fleet --skill profiles`/);
  // profiles and mixed-vendor each name the other.
  assert.match(footer('profiles'), /`fleet --skill mixed-vendor`/);
  assert.match(footer('mixed-vendor'), /`fleet --skill profiles`/);
  // The mixed-vendor example ends on its own page; the agy and muse pages start their lead text cleanly.
  assert.match(renderPage(SEGS, 'mixed-vendor'), /Then the lead keeps working and reads the `<fleet:end>` when it arrives\. A Codex, agy or muse lead runs\nthe same script with the same commands\.\n/);
  for (const page of ['agy', 'muse']) {
    const text = renderPage(SEGS, page);
    assert.ok(!text.includes('Then the lead keeps working'), page);
    assert.ok(!text.includes('mixed-vendor'), page);
    assert.match(text, /\n\*\*agy and muse as leads\.\*\* They run each `fleet` command outside their sandbox/, page);
  }
  // Every example defines the schemas it uses (merge 4), so no page points at a schema the reader must write.
  assert.deepEqual(undefinedSchemas('const A = {};\nagent(x, { schema: A }); agent(y, { schema: B, x }); agent(z, { schema: B })'), ['B']);
  for (const p of PAGES.filter((x) => x.role !== 'core')) {
    const text = renderPage(SEGS, p.name);
    assert.deepEqual(undefinedSchemas(text), [], p.name);
    assert.ok(!/is a JSON schema|are JSON schemas/.test(footer(p.name)), p.name);
  }
  assert.deepEqual(undefinedSchemas(DOC.slice(DOC.indexOf('\n## Patterns\n'))), []);
  assert.ok(!renderAll(SEGS).includes('**Not on this page:**'), 'all holds every page, so it needs no pointers');
});

// Merge 4 (D118): one word for the patterns page, the 1,000-call cap stated once, and a bold lead or a heading on every file.
test('the patterns page says pattern; the agent() cap is stated once; every segment says what it is', () => {
  const patterns = renderPage(SEGS, 'patterns');
  assert.ok(patterns.startsWith('# patterns: choosing a pattern: pipeline or barrier\n'));
  assert.match(patterns, /\nOne page per pattern: `fleet --skill classify-and-act`/);
  assert.ok(!/shape:|per shape/.test(patterns.split('\n')[0] + patterns.slice(patterns.lastIndexOf('\nOne page'))));
  assert.equal(DOC.match(/1000 `agent\(\)` calls/g).length, 1, 'the cap is in one sentence');
  assert.ok(!('agent-cap' in SEGS));
  assert.match(SEGS['script-limits'], /state="agent-cap"/);
  assert.match(SEGS['shorter-shapes'], /a worker cannot start a nested workflow either, as `fleet run` refuses from inside one/);
  assert.ok(!SEGS.blocked.includes('nested workflow'));
  assert.match(SEGS.api, /`accounts` \(ignored on the proxy's\npool, which the config sets on this deployment; see Accounts\)/);
  for (const [name, text] of Object.entries(SEGS)) {
    if (name === 'models') continue; // it starts at the generated guide's marker, then its heading
    assert.match(text, /^(#{1,3} |\*\*[^*\n]+\*\*)/, `${name}.md opens with a heading or a bold lead`);
  }
});

test('a missing or empty segment file is an error naming it, never a page with a part left out', () => {
  assert.throws(() => renderPage(SEGS, 'nope'), PageError);
  const dir = scratch();
  try {
    assert.throws(() => readSegments(dir), (e) => e instanceof PageError && e.message.includes(join(dir, 'docs', 'authoring', 'core.md')) && /ENOENT/.test(e.message));
    cpSync(join(ROOT, 'docs', 'authoring'), join(dir, 'docs', 'authoring'), { recursive: true });
    assert.equal(joinSegments(readSegments(dir)), DOC);
    writeFileSync(join(dir, 'docs', 'authoring', 'helpers.md'), '\n');
    assert.throws(() => readSegments(dir), (e) => e instanceof PageError && /helpers\.md is empty \(segment helpers\)/.test(e.message));
    rmSync(join(dir, 'docs', 'authoring', 'helpers.md'));
    assert.throws(() => readSegments(dir), (e) => e instanceof PageError && /cannot read .*helpers\.md: ENOENT/.test(e.message), 'any missing segment fails every page');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('docs/AUTHORING.md is generated: its comment line, then the segments joined, byte for byte; --check fails when it differs', () => {
  const handbook = readFileSync(join(ROOT, 'docs', 'AUTHORING.md'), 'utf8');
  const [first, ...rest] = handbook.split('\n');
  assert.equal(first, GENERATED_LINE);
  assert.match(first, /^<!-- .*generated from docs\/authoring\/\*\.md by `node src\/skill-pages\.mjs --write`.*edit those/i);
  assert.equal(rest.join('\n'), DOC, 'AUTHORING.md minus its first line is the join');
  assert.equal(handbook, handbookOf(SEGS));
  assert.deepEqual(corpusProblems(ROOT), []);
  const check = spawnSync(process.execPath, [join(ROOT, 'src', 'skill-pages.mjs'), '--check'], { encoding: 'utf8' });
  assert.equal(check.status, 0, check.stdout + check.stderr);
  assert.match(check.stdout, /^ok: docs\/AUTHORING\.md is docs\/authoring\/\*\.md joined/);

  // A copy of the repository's text: an edit to a segment, an extra file and a missing AUTHORING.md each fail, and --write mends the first and last.
  const dir = scratch();
  try {
    mkdirSync(join(dir, 'src'));
    for (const f of ['skill-pages.mjs']) copyFileSync(join(ROOT, 'src', f), join(dir, 'src', f));
    cpSync(join(ROOT, 'docs', 'authoring'), join(dir, 'docs', 'authoring'), { recursive: true });
    copyFileSync(join(ROOT, 'docs', 'AUTHORING.md'), join(dir, 'docs', 'AUTHORING.md'));
    const cli = (mode) => spawnSync(process.execPath, [join(dir, 'src', 'skill-pages.mjs'), mode], { encoding: 'utf8' });
    assert.equal(cli('--check').status, 0);
    writeFileSync(join(dir, 'docs', 'authoring', 'other-leads.md'), `${SEGS['other-leads']}One more line.\n`);
    const stale = cli('--check');
    assert.equal(stale.status, 1);
    assert.match(stale.stdout, /docs\/AUTHORING\.md differs from docs\/authoring\/\*\.md joined; run node src\/skill-pages\.mjs --write/);
    assert.equal(cli('--write').status, 0);
    assert.ok(readFileSync(join(dir, 'docs', 'AUTHORING.md'), 'utf8').endsWith(`${SEGS['other-leads']}One more line.\n`));
    assert.equal(cli('--check').status, 0);
    writeFileSync(join(dir, 'docs', 'authoring', 'stray.md'), 'text\n');
    assert.match(cli('--check').stdout, /docs\/authoring\/stray\.md is not a segment in SEGMENTS/);
    rmSync(join(dir, 'docs', 'authoring', 'stray.md'));
    // A dotfile, such as an open editor's swap file, is not a stray segment.
    writeFileSync(join(dir, 'docs', 'authoring', '.models.md.swp'), 'swap\n');
    assert.equal(cli('--check').status, 0);
    rmSync(join(dir, 'docs', 'authoring', '.models.md.swp'));
    // Run through a symlink, the script still checks: a stale handbook is not a pass.
    symlinkSync(join(dir, 'src', 'skill-pages.mjs'), join(dir, 'pages-link.mjs'));
    writeFileSync(join(dir, 'docs', 'AUTHORING.md'), 'old\n');
    const linked = spawnSync(process.execPath, [join(dir, 'pages-link.mjs'), '--check'], { encoding: 'utf8' });
    assert.equal(linked.status, 1);
    assert.match(linked.stdout, /docs\/AUTHORING\.md differs/);
    rmSync(join(dir, 'docs', 'AUTHORING.md'));
    assert.match(cli('--check').stdout, /docs\/AUTHORING\.md is missing/);
    assert.equal(cli('--write').status, 0);
    assert.equal(cli('--check').status, 0);
    assert.equal(cli('--nope').status, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('every file in docs/authoring/ is a segment listed once, and every segment\'s file is there and not empty', () => {
  assert.equal(new Set(SEGMENTS).size, SEGMENTS.length, 'no segment listed twice');
  const files = corpusFiles(ROOT);
  assert.deepEqual(files, SEGMENTS.map((n) => `${n}.md`).sort());
  for (const name of SEGMENTS) assert.ok(SEGS[name].trim().length > 0, `${name}.md is not empty`);
});

test('every segment but the last ends with a blank line, so the handbook (the segments joined with nothing between) keeps its paragraphs apart', () => {
  for (const name of SEGMENTS.slice(0, -1)) assert.ok(SEGS[name].endsWith('\n\n'), `${name}.md ends with a blank line`);
});

test('every heading the handbook had before merge 3 is still in docs/AUTHORING.md, in the same order, so its anchors hold, but the two merge 5 retired and the saved workflows (D172)', () => {
  const { headings: before, merge5 } = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'authoring-headings.json'), 'utf8'));
  const headings = [...merge5.core, ...before.filter((h) => !merge5.retired.includes(h))];
  assert.equal(before.length - headings.length + merge5.core.length, merge5.retired.length);
  const now = [];
  let code = false;
  for (const line of readFileSync(join(ROOT, 'docs', 'AUTHORING.md'), 'utf8').split('\n')) {
    if (line.startsWith('```')) code = !code;
    else if (!code && /^#{1,6} /.test(line)) now.push(line);
  }
  assert.deepEqual(now, headings);
});

test('no segment names agent-accounts: what a lead reads describes only the proxy\'s pool (D93)', () => {
  for (const [name, text] of Object.entries(SEGS)) assert.ok(!/agent-accounts/i.test(text), `${name}.md names agent-accounts`);
});

test('every topic prints its whole page under its cap, titled, with no warnings, and the core is no topic: bare --skill prints it', () => {
  const models = quietModels();
  try {
    for (const p of PAGES.filter((x) => x.role !== 'core')) {
      const out = fleet(['--skill', p.name], { FLEET_MODELS_DIR: models });
      assert.equal(out.status, 0, `${p.name}: ${out.stderr}`);
      assert.equal(out.stderr, '');
      assert.equal(out.stdout, renderPage(SEGS, p.name, KINDS), p.name);
      assert.ok(out.stdout.startsWith(`# ${p.name}: `), p.name);
      // The title line names the page once: "# resume: running a run again", never "# resume: resume: ..." (merge 5's fixes, item 11).
      assert.ok(!p.title.startsWith(`${p.name}:`), `${p.name}: ${p.title}`);
      assert.ok(Buffer.byteLength(out.stdout) <= p.cap, `${p.name} is ${Buffer.byteLength(out.stdout)} bytes, cap ${p.cap}`);
      for (const s of p.segments) assert.ok(out.stdout.includes(SEGS[s].replace(/\n+$/, '')), `${p.name} has all of ${s}`);
    }
    assert.match(fleet(['--skill', 'models'], { FLEET_MODELS_DIR: models }).stdout, /`fleet --skill models <kind>`, for `plan`, `implement`/);
    const patterns = fleet(['--skill', 'patterns']).stdout;
    for (const leaf of PAGES.filter((p) => p.role === 'pattern')) assert.ok(patterns.includes(`\`fleet --skill ${leaf.name}\``), leaf.name);
    assert.equal(fleet(['--skill', 'core']).status, 1);
  } finally {
    rmSync(models, { recursive: true, force: true });
  }
});

test('models <kind> prints each kind\'s four columns with their roles, under 3,000 bytes, and says where the rest is', () => {
  const models = quietModels();
  try {
    const picks = JSON.parse(readFileSync(join(ROOT, 'models', 'picks.json'), 'utf8'));
    // The picks as fleet prints them (D132). With no measures, a successor is marked unmeasured.
    const shown = currentPicks(picks, readCatalog(CATALOG_PATH));
    for (const kind of KINDS) {
      const out = fleet(['--skill', 'models', kind], { FLEET_MODELS_DIR: models });
      assert.equal(out.status, 0, out.stderr);
      assert.equal(out.stdout, kindPage(shown, kind));
      assert.ok(Buffer.byteLength(out.stdout) <= KIND_PAGE_BYTES, `${kind}: ${Buffer.byteLength(out.stdout)} bytes`);
      for (const title of ['Start here', 'Step up when a miss is costly', 'Cheaper, for routine or bulk', 'Does not pay']) assert.ok(out.stdout.includes(`**${title}:**`), `${kind}: ${title}`);
      assert.ok(out.stdout.includes(`\`fleet models --kind ${kind}\``));
      // A kind's page holds nothing above its row: a label's "above" (the guide's table) is the models page's route.
      assert.doesNotMatch(out.stdout, /\babove\b/, kind);
    }
    assert.match(fleet(['--skill', 'models', 'general'], { FLEET_MODELS_DIR: models }).stdout, /anything unnamed\. The index on `fleet --skill models`\.\n/);
    // The review row's two roles, the final-review pair, and large-repo's sequence, in their order.
    const review = fleet(['--skill', 'models', 'review'], { FLEET_MODELS_DIR: models }).stdout;
    const reviewPicks = shown.kinds.find((k) => k.kind === 'review');
    const pickLabel = ({ model, effort }) => `\`${model}\` ${effort}`;
    const [next, finalCodex, finalClaude] = reviewPicks.stepUp.cells.map(pickLabel);
    assert.ok(review.includes(`Start here:** First and in loops: ${pickLabel(reviewPicks.start.cells[0])}`));
    assert.match(review, /First and in loops: .*verify a finding before fixing it/);
    const step = review.split('\n').find((line) => line.includes('Step up when a miss is costly'));
    assert.ok(step.includes(`One level: ${next} `));
    const final = step.slice(step.indexOf('Final review (merge, or for a person):'));
    assert.ok(final.startsWith(`Final review (merge, or for a person): both ${finalCodex}`));
    assert.ok(final.includes(` and ${finalClaude} `));
    const largePicks = shown.kinds.find((k) => k.kind === 'large-repo');
    const large = fleet(['--skill', 'models', 'large-repo'], { FLEET_MODELS_DIR: models }).stdout;
    assert.ok(large.includes('The steering audit: `gpt-6.1-sol` max TR '));
    assert.ok(large.includes(`a second pass ${pickLabel(largePicks.stepUp.cells[1])} `));
    assert.match(large, /The steering audit: .*a second pass .*the lead reconciles them\. Then design as `plan` at its step up/);
    // No picks: an error with the route to the boards, not an empty page.
    const none = scratch();
    const missing = fleet(['--skill', 'models', 'review'], { FLEET_MODELS_DIR: none });
    rmSync(none, { recursive: true, force: true });
    assert.equal(missing.status, 1);
    assert.equal(missing.stdout, '');
    assert.match(missing.stderr, /no picks for review: .*picks\.json is missing .*fleet models --kind review/);
  } finally {
    rmSync(models, { recursive: true, force: true });
  }
});

test('models <kind>: a row with a part missing or a bad placeholder is a short error with the role-complete route, never "none listed" or a stack', () => {
  const picks = JSON.parse(readFileSync(join(ROOT, 'models', 'picks.json'), 'utf8'));
  const run = (edit) => {
    const dir = quietModels();
    try {
      const p = structuredClone(picks);
      edit(p.kinds.find((k) => k.kind === 'review'));
      writeFileSync(join(dir, 'picks.json'), JSON.stringify(p));
      return fleet(['--skill', 'models', 'review'], { FLEET_MODELS_DIR: dir });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  for (const [edit, what] of [
    [(k) => { delete k.stepUp; delete k.evidence; }, /has no evidence, stepUp/],
    [(k) => { k.avoid.text = ''; }, /has no avoid/],
    [(k) => { k.start.text += ' {9}'; }, /\{9\} names no cell/],
  ]) {
    const out = run(edit);
    assert.equal(out.status, 1, out.stdout);
    assert.equal(out.stdout, '');
    assert.match(out.stderr, what);
    assert.match(out.stderr, /`fleet --skill models` has every kind's picks with their roles, and `fleet models --kind review` its boards/);
    assert.ok(!/\n\s+at /.test(out.stderr), 'no stack trace');
  }
  assert.throws(() => kindPage({ kinds: [{ kind: 'review', label: 'x', start: { text: 'a' } }] }, 'review'), /no evidence, stepUp, cheaper, avoid/);
});

test('models <kind>: a page over 3,000 bytes points to the whole row with its roles; picks behind the data say so after the data lines', () => {
  const picks = JSON.parse(readFileSync(join(ROOT, 'models', 'picks.json'), 'utf8'));
  const dir = quietModels();
  try {
    const p = structuredClone(picks);
    p.kinds.find((k) => k.kind === 'review').label += ` ${'padding '.repeat(400)}`;
    writeFileSync(join(dir, 'picks.json'), JSON.stringify(p));
    const out = fleet(['--skill', 'models', 'review'], { FLEET_MODELS_DIR: dir });
    assert.equal(out.status, 0, out.stderr);
    assert.equal(out.stdout, "# models review\n\nThis kind's picks do not fit on a short page. Read its row, with every pick and its role, in `fleet --skill models`; `fleet models --kind review` has its boards.\n");
    assert.match(fleet(['--skill', 'models', 'plan'], { FLEET_MODELS_DIR: dir }).stdout, /^# models plan: /, 'another kind is unaffected');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const behind = scratch();
  try {
    mkdirSync(join(behind, 'data'));
    writeFileSync(join(behind, 'data', 'MANIFEST.json'), JSON.stringify({ schema: 1, asOf: '2026-01-01', batches: [{ prefix: 'later', cite: 'lt' }] }));
    writeFileSync(join(behind, 'picks.json'), JSON.stringify({ ...picks, asOf: '2026-11-12', data: { batches: 0, amendments: 0 } }));
    writeFileSync(join(behind, 'measures.json'), JSON.stringify({ asOf: '2026-11-20' }));
    const catalog = JSON.parse(readFileSync(join(ROOT, 'models', 'catalog.json'), 'utf8'));
    for (const runner of Object.values(catalog.runners)) for (const m of Object.values(runner.models)) m.firstSeen = '2026-02-01';
    writeFileSync(join(behind, 'catalog.json'), JSON.stringify(catalog));
    const out = fleet(['--skill', 'models', 'review'], { FLEET_MODELS_DIR: behind, FLEET_MODEL_CATALOG: join(behind, 'catalog.json') }).stdout.split('\n');
    assert.match(out[0], /^Model data of 2026-01-01 has nothing on: /, 'the data alert first');
    assert.match(out[1], /^Model data is \d+ days old \(2026-01-01\)/);
    assert.equal(out[2], '');
    assert.match(out[3], /^The picks are of 2026-11-12, before the newest rows \(data of 2026-11-20\).*fleet models --kind review shows the boards as they are now/);
    assert.equal(out[4], '');
    assert.match(out[5], /^# models review: /);
  } finally {
    rmSync(behind, { recursive: true, force: true });
  }
});

test('through the command, a missing or empty segment exits 1 with the reason and prints nothing, bare --skill too', () => {
  const dir = scratch();
  try {
    for (const part of ['bin', 'src', 'package.json']) cpSync(join(ROOT, part), join(dir, part), { recursive: true });
    symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'));
    const bin = join(dir, 'bin', 'fleet');
    const models = quietModels();
    const env = { FLEET_MODELS_DIR: models };
    for (const args of [[], ['api'], ['all'], ['models']]) {
      const out = fleet(['--skill', ...args], env, { bin });
      assert.equal(out.status, 1, args.join(' '));
      assert.equal(out.stdout, '');
      assert.match(out.stderr, new RegExp(`fleet --skill${args.length ? ` ${args.join(' ')}` : ''}: its text is missing, so nothing was printed: cannot read .*docs/authoring/core\\.md: ENOENT`));
    }
    cpSync(join(ROOT, 'docs', 'authoring'), join(dir, 'docs', 'authoring'), { recursive: true });
    writeFileSync(join(dir, 'docs', 'authoring', 'helpers.md'), '');
    for (const args of [[], ['resume'], ['all']]) {
      const out = fleet(['--skill', ...args], env, { bin });
      assert.equal(out.status, 1, args.join(' '));
      assert.equal(out.stdout, '');
      assert.match(out.stderr, /its text is missing, so nothing was printed: .*docs\/authoring\/helpers\.md is empty \(segment helpers\)/);
    }
    // No AUTHORING.md in this copy: every route reads the segments, never the generated file.
    writeFileSync(join(dir, 'docs', 'authoring', 'helpers.md'), SEGS.helpers);
    assert.equal(fleet(['--skill'], env, { bin }).stdout, CORE);
    assert.equal(fleet(['--skill', 'models', 'review'], env, { bin }).status, 0, 'models <kind> reads picks.json, not the handbook');
    rmSync(models, { recursive: true, force: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a mistyped topic or kind, or a word too many, is a short error with the names, never the manual', () => {
  const cases = [
    [['--skill', 'nope'], /unknown topic "nope"/],
    [['--skill', 'Models'], /unknown topic "Models"/],
    [['--skill', 'models', 'reveiw'], /unknown kind "reveiw"/],
    [['--skill', 'models', 'review', 'extra'], /models takes one kind/],
    [['--skill', 'api', 'extra'], /takes one topic/],
    [['--skill', 'all', 'api'], /takes one topic/],
  ];
  for (const [args, why] of cases) {
    const out = fleet(args);
    assert.equal(out.status, 1, args.join(' '));
    assert.equal(out.stdout, '', args.join(' '));
    assert.match(out.stderr, why);
    assert.match(out.stderr, /Kinds: plan, implement, large-repo, review/);
    if (!/kind "/.test(out.stderr)) assert.match(out.stderr, /Topics: running, api, outcomes, models, .*mixed-vendor\n/);
    assert.ok(Buffer.byteLength(out.stderr) < 1000, `${args.join(' ')}: ${Buffer.byteLength(out.stderr)} bytes`);
  }
});

test('--skill --help and -h print the usage, the topics and the kinds, and exit 0', () => {
  for (const flag of ['--help', '-h']) {
    const out = fleet(['--skill', flag]);
    assert.equal(out.status, 0, flag);
    assert.equal(out.stderr, '');
    assert.match(out.stdout, /^usage: fleet --skill \[<topic> \| models <kind> \| all\]\nTopics: running, api, outcomes, models, .*mixed-vendor\nKinds: plan, implement, large-repo, review/);
  }
});

test('all prints the core, then each page in order, every segment once and none left out', () => {
  const models = quietModels();
  try {
    const out = fleet(['--skill', 'all'], { FLEET_MODELS_DIR: models });
    assert.equal(out.status, 0, out.stderr);
    assert.equal(out.stdout, renderAll(SEGS, KINDS));
    assert.ok(out.stdout.startsWith('# Write and run a fleet workflow\n'));
    assert.ok(out.stdout.startsWith(CORE.replace(/\n$/, '')), 'the core first');
    const at = PAGES.filter((p) => p.title).map((p) => out.stdout.indexOf(`\n# ${p.name}: ${p.title}\n`));
    assert.ok(at.every((i) => i > 0), 'every page has its title');
    assert.deepEqual(at, [...at].sort((a, b) => a - b), 'in PAGES order');
    for (const [name, text] of Object.entries(SEGS)) {
      const body = text.replace(/\n+$/, '');
      const first = out.stdout.indexOf(body);
      assert.ok(first >= 0, `${name} is in all`);
      assert.equal(out.stdout.indexOf(body, first + 1), -1, `${name} is in all once`);
    }
    assert.ok(Buffer.byteLength(out.stdout) < 104000, 'under 104 KB, with what differs on macOS (D128, D170)');
  } finally {
    rmSync(models, { recursive: true, force: true });
  }
});

test('bare --skill prints the core (merge 5): docs/authoring/core.md, untitled, under its 12,000 bytes (D128, D131)', () => {
  const models = quietModels();
  try {
    const out = fleet(['--skill'], { FLEET_MODELS_DIR: models }).stdout;
    assert.equal(out, CORE);
    assert.equal(out, `${SEGS.core.replace(/\n+$/, '')}\n`);
    assert.ok(Buffer.byteLength(out) <= 12000);
    assert.deepEqual(PAGES.find((p) => p.name === 'core'), { name: 'core', role: 'core', cap: 12000, title: null, segments: ['core'] });
    assert.ok(!out.includes(GENERATED_LINE));
  } finally {
    rmSync(models, { recursive: true, force: true });
  }
});

test('the warnings: muse\'s first on every page, then the model data\'s on the core, all and the model pages; at most five models named, within 1,200 bytes', () => {
  const dir = scratch();
  try {
    const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
    mkdirSync(join(dir, 'data'));
    writeFileSync(join(dir, 'data', 'MANIFEST.json'), JSON.stringify({ schema: 1, asOf: day(-60), batches: [] }));
    copyFileSync(join(ROOT, 'models', 'picks.json'), join(dir, 'picks.json'));
    const catalog = JSON.parse(readFileSync(join(ROOT, 'models', 'catalog.json'), 'utf8'));
    for (const runner of Object.values(catalog.runners)) for (const m of Object.values(runner.models)) m.firstSeen = day(-10);
    writeFileSync(join(dir, 'catalog.json'), JSON.stringify(catalog));
    const env = { FLEET_MODELS_DIR: dir, FLEET_MODEL_CATALOG: join(dir, 'catalog.json') };
    const muse = { ...env, MUSE_SESSION_ID: 's1', XDG_CONFIG_HOME: dir };
    const MUSE = /^⚠️ {2}muse lead: /;
    const DATA = /^Model data of \S+ has nothing on: /;
    const AGE = /^Model data is 60 days old/;
    const at = { cwd: dir };

    // The core, like a page since merge 5 (item f of D118), names five newer models and counts the rest.
    const bare = fleet(['--skill'], muse, at).stdout.split('\n');
    assert.match(bare[0], MUSE);
    assert.equal(bare[1], '');
    assert.match(bare[2], DATA);
    assert.match(bare[2], / and \d+ more\. They/);
    const newer = bare[2].replace(DATA, '').split(' and ')[0].split(', ');
    assert.equal(newer.length, 5);
    assert.match(bare[3], AGE);
    assert.equal(bare[5], '# Write and run a fleet workflow');

    const all = fleet(['--skill', 'all'], muse, at).stdout;
    const lines = all.split('\n');
    assert.match(lines[0], MUSE);
    assert.equal(lines[2], bare[2]);
    assert.match(lines[3], AGE);
    assert.equal(lines[5], '# Write and run a fleet workflow');
    assert.ok(Buffer.byteLength(lines.slice(0, 5).join('\n')) <= 1200, 'the lines before a page stay under 1,200 bytes');

    for (const args of [['--skill', 'models'], ['--skill', 'models', 'review']]) {
      const out = fleet(args, muse, at).stdout.split('\n');
      assert.match(out[0], MUSE, args.join(' '));
      assert.match(out[2], DATA, args.join(' '));
      assert.match(out[2], / and \d+ more\. They/);
      assert.match(out[3], AGE);
      assert.match(out[5], /^# models/);
      const plain = fleet(args, env, at).stdout.split('\n');
      assert.match(plain[0], DATA, 'not a muse lead: the model-data lines lead');
    }
    // Every other topic: muse's warning, then the page; no model-data lines.
    for (const topic of TOPICS.filter((t) => t !== 'models')) {
      const out = fleet(['--skill', topic], muse, at).stdout.split('\n');
      assert.match(out[0], MUSE, topic);
      assert.equal(out[1], '');
      assert.ok(out[2].startsWith(`# ${topic}: `), topic);
      assert.ok(fleet(['--skill', topic], env, at).stdout.startsWith(`# ${topic}: `), `${topic}: no warning for a lead that is not muse`);
    }

    // muse's approvals: none or one of run and summary keeps the warning, both in this folder take it off every route.
    const policy = (subs, root = dir) => writeFileSync(join(dir, 'muse', 'approval-policy.json'),
      JSON.stringify({ sandbox_escalation_prefixes: subs.map((sub) => ({ argv_prefix: ['fleet', sub], workspace_root: root })) }));
    mkdirSync(join(dir, 'muse'));
    for (const [subs, root, warned] of [[['run'], dir, true], [['summary'], dir, true], [['run', 'summary'], join(dir, 'elsewhere'), true], [['run', 'summary'], dir, false]]) {
      policy(subs, root);
      for (const args of [[], ['api'], ['all'], ['models'], ['models', 'review']]) {
        const first = fleet(['--skill', ...args], muse, at).stdout.split('\n')[0];
        assert.equal(MUSE.test(first), warned, `${subs.join('+')} in ${root}: --skill ${args.join(' ')}`);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the lines before a page stay within 1,200 bytes, even with a very long model id in the catalog', () => {
  const dir = scratch();
  try {
    mkdirSync(join(dir, 'data'));
    writeFileSync(join(dir, 'data', 'MANIFEST.json'), JSON.stringify({ schema: 1, asOf: '2026-01-01', batches: [] }));
    copyFileSync(join(ROOT, 'models', 'picks.json'), join(dir, 'picks.json'));
    const catalog = JSON.parse(readFileSync(join(ROOT, 'models', 'catalog.json'), 'utf8'));
    for (const runner of Object.values(catalog.runners)) for (const m of Object.values(runner.models)) m.firstSeen = '2026-11-01';
    const runner = catalog.runners.claude;
    const template = Object.values(runner.models).find((m) => m.listed !== false && !m.removed);
    const long = `x${'y'.repeat(1605)}`;
    runner.models = { [long]: { ...template, firstSeen: '2026-11-01' }, ...runner.models };
    writeFileSync(join(dir, 'catalog.json'), JSON.stringify(catalog));
    const env = { FLEET_MODELS_DIR: dir, FLEET_MODEL_CATALOG: join(dir, 'catalog.json'), MUSE_SESSION_ID: 's1', XDG_CONFIG_HOME: dir };
    for (const args of [[], ['all'], ['models'], ['models', 'review']]) {
      const out = fleet(['--skill', ...args], env, { cwd: dir }).stdout;
      const envelope = out.slice(0, out.indexOf('\n# '));
      assert.ok(Buffer.byteLength(envelope) <= 1200, `--skill ${args.join(' ')}: ${Buffer.byteLength(envelope)} bytes before the page`);
      assert.ok(!envelope.includes(long), args.join(' '));
      assert.match(envelope, /^Model data of 2026-01-01 has nothing on: (\S+, ){4}\S+ and \d+ more\. They are unmeasured/m, 'five that fit are named, the rest counted');
      assert.match(envelope, /^⚠️ {2}muse lead: /);
    }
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
    const env = { FLEET_HC: hc, PATH: `${dir}:${process.env.PATH}`, HC_TERMINAL_SOCKET: join(dir, 'none.sock'), XDG_RUNTIME_DIR: join(dir, 'run'), HC_SESSION: 'nothing-here' };
    const child = { ...process.env, ...env };
    for (const name of ['HC_TERMINAL_ID', 'HC_SOCKET', 'CLAUDECODE', 'CODEX_THREAD_ID', 'MUSE_SESSION_ID', 'HERDR_PANE_ID']) delete child[name];
    for (const args of [[], ['all'], ['models'], ['models', 'review'], ...TOPICS.map((t) => [t])]) {
      const out = spawnSync(FLEET, ['--skill', ...args], { env: child, encoding: 'utf8' });
      assert.equal(out.status, 0, `${args.join(' ')}: ${out.stderr}`);
      assert.ok(out.stdout.length > 500, args.join(' '));
    }
    assert.equal(existsSync(marker), false, 'hc was not run');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a reader that stops early is not an error: fleet --skill | head', () => {
  for (const args of ['', 'all', 'api', 'models', 'models review']) {
    const out = spawnSync('bash', ['-c', `"${FLEET}" --skill ${args} | head -c 10 >/dev/null; echo "\${PIPESTATUS[0]}"`], { encoding: 'utf8' });
    assert.equal(out.stdout.trim(), '0', `--skill ${args}: ${out.stderr}`);
    assert.equal(out.stderr, '');
  }
});
