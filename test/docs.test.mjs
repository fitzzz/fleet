// The resolver is generated from guides and rules; npm test also checks the checked-in copy.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { tempDir } from './tmp.mjs';

const root = join(import.meta.dirname, '..');
const guide = 'docs/guide.md';
const rule = '.ai/rules/example.md';
const main = '.ai/guidelines/main.md';
const index = '.ai/index.md';
const guideText = [
  '---',
  'read_when: "Editing the engine: find the owning module."',
  'paths: ["src/**"]',
  'checks:',
  '  - test/engine.test.mjs',
  '---',
  '',
  '# Engine',
  '',
  '[Record](decisions/record.md)',
  '[Jump][example]',
  '',
  '[example]: #engine',
  '',
  '```md',
  '[Example](not-a-link.md)',
  '```',
  '',
].join('\n');

function docs(cwd, command) {
  const result = spawnSync(process.execPath, [join(root, 'src/docs.mjs'), command, '--root', cwd], { encoding: 'utf8' });
  assert.ifError(result.error);
  return result;
}

function write(cwd, path, content) {
  mkdirSync(dirname(join(cwd, path)), { recursive: true });
  writeFileSync(join(cwd, path), content);
}

function fixture() {
  const cwd = tempDir('docs');
  write(cwd, 'docs/manifest.json', JSON.stringify({
    guide: { standalone: [guide], sources: ['docs/authoring/'] },
    generated: [],
    record: ['docs/decisions/'],
    frozen: ['docs/references/'],
  }));
  write(cwd, guide, guideText);
  write(cwd, 'docs/decisions/record.md', '# History\n');
  write(cwd, rule, '---\npaths:\n  - "src/example/**"\n---\n\n# Example rule\n');
  write(cwd, main, '# Working here\n\n[Engine](../../docs/guide.md)\n');
  write(cwd, '.ai/guidelines/resolver.md', '## Resolver\n\n[Rules](../index.md)\n');
  for (const folder of ['.ai/skills', '.claude', '.agents']) mkdirSync(join(cwd, folder), { recursive: true });
  symlinkSync('../.ai/skills', join(cwd, '.claude/skills'));
  symlinkSync('../.ai/skills', join(cwd, '.agents/skills'));
  symlinkSync('../.ai/rules', join(cwd, '.claude/rules'));
  write(cwd, 'src/example/engine.mjs', '');
  write(cwd, 'test/engine.test.mjs', '');
  execFileSync('git', ['init', '--quiet'], { cwd });
  execFileSync('git', ['add', '--', 'src/example/engine.mjs', 'test/engine.test.mjs'], { cwd });
  const built = docs(cwd, 'build');
  assert.equal(built.status, 0, built.stderr);
  return cwd;
}

function fails(cwd, ...messages) {
  const check = docs(cwd, 'check');
  assert.equal(check.status, 1, check.stdout + check.stderr);
  for (const message of messages) assert.match(check.stderr, message);
}

test('docs:check passes on the repository', () => {
  const check = docs(root, 'check');
  assert.equal(check.status, 0, check.stderr);
  assert.match(check.stdout, /docs:check OK/);
});

test('docs:build resolves guides by task, path and check and indexes the path rules', () => {
  const cwd = fixture();
  const agents = readFileSync(join(cwd, 'AGENTS.md'), 'utf8');
  assert.match(agents, /Editing the engine: find the owning module\. \| \[docs\/guide\.md\]/);
  assert.match(agents, /\[Engine\]\(docs\/guide\.md\)/);
  const ruleIndex = readFileSync(join(cwd, index), 'utf8');
  assert.match(ruleIndex, /`src\/\*\*` \| \[docs\/guide\.md\]\(\.\.\/docs\/guide\.md\)/);
  assert.match(ruleIndex, /`test\/engine\.test\.mjs` \| \[docs\/guide\.md\]/);
  assert.match(ruleIndex, /`src\/example\/\*\*` \| \[\.ai\/rules\/example\.md\]\(rules\/example\.md\)/);
  const check = docs(cwd, 'check');
  assert.equal(check.status, 0, check.stderr);

  write(cwd, main, '# Changed guideline\n');
  write(cwd, index, '# Old rules\n');
  fails(cwd, /^AGENTS\.md: stale/m, /^\.ai\/index\.md: stale/m);
  rmSync(join(cwd, 'AGENTS.md'));
  fails(cwd, /^AGENTS\.md: missing generated file/m);
});

test('docs:check reports invalid metadata, unclassified docs, broken links, and missing wiring', () => {
  const cwd = fixture();
  write(cwd, guide, guideText.replace('checks:\n  - test/engine.test.mjs', 'checks: incorrect').replace('#engine', '#missing'));
  write(cwd, rule, '---\npaths: [unclosed\n---\n\n[Broken](missing.md)\n');
  write(cwd, 'docs/stray.md', '# Unclassified\n');
  write(cwd, 'src/vendor/CLAUDE.md', '# Duplicate instructions\n');
  rmSync(join(cwd, '.claude/skills'));
  symlinkSync('../.ai/rules', join(cwd, '.claude/skills'));
  rmSync(join(cwd, '.agents/skills'));
  rmSync(join(cwd, '.claude/rules'));
  symlinkSync('../.ai/skills', join(cwd, '.claude/rules'));
  fails(cwd,
    /docs\/guide\.md: checks must be a list/,
    /example\.md: invalid YAML front matter/,
    /docs\/stray\.md must have exactly one classification/,
    /docs\/guide\.md: broken heading link: #missing/,
    /src\/vendor\/CLAUDE\.md: remove CLAUDE\.md/,
    /\.agents\/skills: must be a symlink/,
    /\.claude\/skills: must be a symlink/,
    /\.claude\/rules: must be a symlink/,
  );
  write(cwd, '.ai/autonomously-agent-repo.json', '{"schema_version": 1, "skill": "agent-managed-repo"}\n');
  fails(cwd, /\.ai\/autonomously-agent-repo\.json: must be JSON with schema_version 1/);
  write(cwd, '.ai/autonomously-agent-repo.json', '{"schema_version": 1, "skill": "autonomously-agent-repo", "adopted_at": "2026-12-10", "skill_version": "2026-12-10"}\n');
  write(cwd, rule, '---\npaths: [src/**]\n---\n\n[Broken](missing.md) [Empty]()\n');
  fails(cwd, /example\.md: broken link: missing\.md/, /example\.md: broken link: \(empty\)/);
});

test('docs:check holds a stamped repository to its required documents, and refuses GitHub Actions', () => {
  const cwd = fixture();
  write(cwd, '.github/workflows/ci.yml', 'on: push\n');
  fails(cwd, /^\.github\/workflows: remove it/m);
  assert.doesNotMatch(docs(cwd, 'check').stderr, /agent-managed/);
  write(cwd, '.ai/autonomously-agent-repo.json', '{"schema_version": 1, "skill": "autonomously-agent-repo", "adopted_at": "2026-12-10", "skill_version": "2026-12-24"}\n');
  fails(cwd, /^docs\/operations\/human-in-the-loop\.md: missing/m, /^docs\/rules\/naming\.md: missing/m);
});

test('docs:check finds the repository from any folder', () => {
  const check = spawnSync(process.execPath, [join(root, 'src/docs.mjs'), 'check'], { cwd: tempDir('elsewhere'), encoding: 'utf8' });
  assert.equal(check.status, 0, check.stderr);
});

test('docs:check enforces both entry point limits, including multibyte characters', () => {
  const cwd = fixture();
  write(cwd, 'AGENTS.md', 'é'.repeat(4001));
  fails(cwd, /8002 bytes, 1 lines/);
  write(cwd, 'AGENTS.md', 'x\n'.repeat(201));
  fails(cwd, /402 bytes, 201 lines/);
});

test('docs:check validates indexed paths, source links and instruction filenames', () => {
  const cwd = fixture();
  write(cwd, 'src/untracked.mjs', '');
  write(cwd, guide, guideText.replace('src/**', 'src/untracked.mjs').replace('test/engine.test.mjs', 'test/missing.mjs'));
  write(cwd, 'README.md', '[Guide](typo.md)\n');
  write(cwd, 'docs/authoring/core.md', '[Guide](missing.md)\n');
  write(cwd, 'claude.md', '');
  write(cwd, 'CLAUDE.local.md', '');
  fails(cwd, /src\/untracked.mjs: path glob matches no tracked file/, /check file does not exist: test\/missing.mjs/,
    /README.md: broken link: typo.md/, /docs\/authoring\/core.md: broken link: missing.md/,
    /claude.md: remove CLAUDE.md/, /CLAUDE.local.md: remove CLAUDE.md/);
});

test('only always-loaded rules contribute to the shared byte budget', () => {
  const cwd = fixture();
  const content = 'é'.repeat(3999);
  write(cwd, rule, `---\npaths: [src/example/**]\n---\n${content}`);
  const scoped = docs(cwd, 'check');
  assert.equal(scoped.status, 0, scoped.stderr);
  for (const header of ['---\npaths: ["**"]\n---\n', '']) {
    write(cwd, rule, header + content);
    fails(cwd, /always-loaded instructions exceed 8000 bytes/);
  }
});
