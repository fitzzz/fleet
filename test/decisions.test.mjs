// The decision record (src/decisions.mjs): one file per decision under docs/decisions/, the generated index
// docs/DECISIONS.md, every D<n> the repository names has its file, the DESIGN.md headings other files name exist, and
// DESIGN.md's Layout names every source file.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { GENERATED_LINE, indexProblems, parseDecision, readDecisions, renderIndex, writeIndex } from '../src/decisions.mjs';
import { tempDir } from './tmp.mjs';

const ROOT = join(import.meta.dirname, '..');
const scratch = () => tempDir('dec');
const decisionFile = (id, { title = `Decision ${id}`, header = 'Source: inferred', body = `Text of D${id}.` } = {}) =>
  `# D${id}: ${title}\n\n${header}\n\n${body}\n`;
const folderWith = (files) => {
  const root = scratch();
  mkdirSync(join(root, 'docs', 'decisions'), { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(root, 'docs', 'decisions', name), text);
  return root;
};

test('the repository: D1 to the last id, each a decision file, and DECISIONS.md is what --write makes', () => {
  assert.deepEqual(indexProblems(ROOT), []);
  const { decisions } = readDecisions(ROOT);
  assert.ok(decisions.length >= 121);
  assert.deepEqual(decisions.map((d) => d.id), decisions.map((_, i) => i + 1));
  const index = readFileSync(join(ROOT, 'docs', 'DECISIONS.md'), 'utf8');
  assert.ok(index.startsWith(`${GENERATED_LINE}\n`));
  // In id order, whatever order the old table had (D86 sat between D79 and D80).
  assert.ok(index.indexOf('| D85 |') < index.indexOf('| D86 |') && index.indexOf('| D86 |') < index.indexOf('| D87 |'));
});

test('a decision file: title line, header lines, a blank line, its text', () => {
  const d = parseDecision(decisionFile(7, { header: 'Source: stated\nDate: 2026-11-17\nReplaces: D3', body: 'One.\n\nTwo.' }), 'D7.md');
  assert.deepEqual(d, { id: 7, title: 'Decision 7', fields: { Source: 'stated', Date: '2026-11-17', Replaces: 'D3' }, body: 'One.\n\nTwo.' });
  const wrong = [
    [decisionFile(7), 'D07.md', /not a decision file name/],
    [decisionFile(8), 'D7.md', /its title says D8/],
    [decisionFile(7, { header: 'Date: 2026-11-17' }), 'D7.md', /no Source: line/],
    [decisionFile(7, { header: 'Source: a\nStatus: done' }), 'D7.md', /"Status: done" is not one of the header lines/],
    [decisionFile(7, { header: 'Source: a\nSource: b' }), 'D7.md', /two Source: lines/],
    ['# D7: x\nSource: a\n\nText.\n', 'D7.md', /followed by a blank line/],
    [decisionFile(7).slice(0, -1), 'D7.md', /exactly one newline/],
  ];
  for (const [text, name, error] of wrong) assert.throws(() => parseDecision(text, name), error);
});

test('the folder: a gap in the ids and a stray file are problems, and --write refuses to write over them', () => {
  const root = folderWith({ 'D1.md': decisionFile(1), 'D3.md': decisionFile(3), 'notes.md': 'x' });
  const { problems } = readDecisions(root);
  assert.ok(problems.some((p) => /D2 is missing/.test(p)), problems.join('\n'));
  assert.ok(problems.some((p) => /notes\.md: not a decision file name/.test(p)), problems.join('\n'));
  assert.throws(() => writeIndex(root), /D2 is missing/);
});

test('the index: one row per decision, pipes escaped, notes from Date:, Replaces: and the text\'s own "Retired by"', () => {
  const root = folderWith({
    'D1.md': decisionFile(1, { title: 'A `a | b` title', header: 'Source: stated | inferred' }),
    'D2.md': decisionFile(2, { body: '**Retired by D3 on 2026-11-12: gone.** Kept for the record.' }),
    'D3.md': decisionFile(3, { header: 'Source: stated\nDate: 2026-11-17\nReplaces: D2' }),
  });
  assert.equal(writeIndex(root), true);
  assert.equal(writeIndex(root), false, 'a second --write changes nothing');
  const index = readFileSync(join(root, 'docs', 'DECISIONS.md'), 'utf8');
  assert.equal(index, renderIndex(readDecisions(root).decisions));
  assert.match(index, /^\| D1 \| \[A `a \\\| b` title\]\(decisions\/D1\.md\) \| stated \\\| inferred \|  \|$/m);
  assert.match(index, /^\| D2 \| \[Decision 2\]\(decisions\/D2\.md\) \| inferred \| retired by D3 \|$/m);
  assert.match(index, /^\| D3 \| \[Decision 3\]\(decisions\/D3\.md\) \| stated \| 2026-11-17; replaces D2 \|$/m);
  writeFileSync(join(root, 'docs', 'DECISIONS.md'), `${index}edited\n`);
  assert.deepEqual(indexProblems(root), ['docs/DECISIONS.md differs from docs/decisions/; run node src/decisions.mjs --write']);
});

test('node src/decisions.mjs --check passes on the repository; a wrong word prints the usage', () => {
  const check = spawnSync(process.execPath, [join(ROOT, 'src', 'decisions.mjs'), '--check'], { encoding: 'utf8' });
  assert.equal(check.status, 0, check.stdout + check.stderr);
  assert.match(check.stdout, /^ok: docs\/DECISIONS\.md lists docs\/decisions\/ \(\d+ decisions\)$/m);
  const usage = spawnSync(process.execPath, [join(ROOT, 'src', 'decisions.mjs'), '--wrte'], { encoding: 'utf8' });
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /usage: node src\/decisions\.mjs --write\|--check/);
});

// Every D<n> named in the code, tests and docs has its file: a D id is the reference, so a typo shows here.
test('every D<n> the repository names is a decision that exists', () => {
  const max = readDecisions(ROOT).decisions.length;
  const TEXT = /\.(md|mjs|js|json|sh|qml|css|html|service|timer)$/;
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name === 'decisions' || name.startsWith('.')) continue;
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (TEXT.test(name)) files.push(path);
    }
  };
  for (const dir of ['src', 'test', 'docs', 'ui', '.ai']) walk(join(ROOT, dir));
  files.push(...['README.md', 'AGENTS.md', 'install.sh'].map((f) => join(ROOT, f)));
  const unknown = [];
  for (const file of files) {
    for (const m of readFileSync(file, 'utf8').matchAll(/\bD(\d+)\b/g)) {
      const id = Number(m[1]);
      if (id < 1 || id > max) unknown.push(`${relative(ROOT, file)}: D${m[1]}`);
    }
  }
  assert.deepEqual(unknown, []);
});

// Other files name these headings of docs/DESIGN.md: README.md and models/research/ (the research brief and workflow
// send agents to "Model research"), src/lead.mjs (D19's defaults), AGENTS.md and the Layout check.
test('docs/DESIGN.md keeps the headings other files name', () => {
  const design = readFileSync(join(ROOT, 'docs', 'DESIGN.md'), 'utf8').split('\n');
  for (const heading of ['## Decisions', '## Layout', '## Model research', '### Agent defaults (D19)']) {
    assert.ok(design.includes(heading), `docs/DESIGN.md has no "${heading}" line`);
  }
});

// The Layout section is the short map: every source file is in it, so a new file shows here until it is named.
test('docs/DESIGN.md\'s Layout names every file under src/', () => {
  const design = readFileSync(join(ROOT, 'docs', 'DESIGN.md'), 'utf8');
  const layout = design.slice(design.indexOf('\n## Layout\n'), design.indexOf('\n## ', design.indexOf('\n## Layout\n') + 1));
  const sources = [];
  const walk = (dir) => {
    for (const name of readdirSync(join(ROOT, dir))) {
      if (statSync(join(ROOT, dir, name)).isDirectory()) walk(`${dir}/${name}`);
      else if (name.endsWith('.mjs')) sources.push(`${dir}/${name}`);
    }
  };
  walk('src');
  assert.ok(sources.length > 20);
  assert.deepEqual(sources.filter((path) => !new RegExp(`^${path.replaceAll('.', '\\.')}\\s`, 'm').test(layout)), []);
});
