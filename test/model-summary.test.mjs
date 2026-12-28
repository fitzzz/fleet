// The model effectiveness summary (D97): `fleet models --summary` over the committed data, the shape of its two
// tables on a small fixture, and the skill install.sh links.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { currentPicks, num, values } from '../src/model-guide.mjs';
import { readCatalog } from '../src/models.mjs';
import { AREAS, buildSummary, familyOf, renderSummary, withoutCitations } from '../src/model-summary.mjs';
import { bothNames } from '../src/env.mjs';
import { tempDir } from './tmp.mjs';

const ROOT = join(import.meta.dirname, '..');
const FLEET = join(ROOT, 'bin', 'fleet');
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const summary = (...more) => {
  const env = { ...process.env };
  for (const key of [...bothNames('MODELS_DIR'), ...bothNames('MODEL_CATALOG'), 'MUSE_SESSION_ID']) delete env[key];
  return spawnSync(FLEET, ['models', '--summary', ...more], { env, encoding: 'utf8' });
};
const ok = (got) => {
  assert.equal(got.status, 0, got.stderr);
  return got.stdout;
};
// The rows of the markdown table under a heading, each split into its cells.
const tableAfter = (text, heading) => {
  const lines = text.slice(text.indexOf(heading)).split('\n');
  const start = lines.findIndex((l) => l.startsWith('| '));
  const rows = [];
  for (const l of lines.slice(start)) {
    if (!l.startsWith('|')) break;
    rows.push(l.slice(2, -2).split(/(?<!\\) \| /));
  }
  return { head: rows[0], body: rows.slice(2) };
};

test('fleet models --summary prints both tables from the committed picks and measures: every kind, every measured family', () => {
  const picks = readJson(join(ROOT, 'models', 'picks.json'));
  const measures = readJson(join(ROOT, 'models', 'measures.json'));
  const out = ok(summary());
  assert.ok(out.startsWith(`Model effectiveness summary: picks of ${picks.asOf}, model data of ${measures.asOf}.\n`), out.slice(0, 200));
  // No placeholder, citation or backticked id is left in the text.
  assert.doesNotMatch(out, /\{\d|\{\{/);
  assert.doesNotMatch(out, /\((?:aa|bm|r2c|r2o|r2t|r2w|vi|oq|or)-\d+/);
  assert.doesNotMatch(out, /`(?:claude|gpt|gemini|muse)-/);

  const areas = tableAfter(out, '**By area:**');
  assert.deepEqual(areas.head, ['Area (strength of evidence; boards)', 'Start', 'When a miss is costly', 'Cheap option', "Doesn't pay"]);
  assert.deepEqual(areas.body.map((r) => r[0].replace(/ \(.*$/, '')), picks.kinds.map((k) => AREAS[k.kind]));
  for (const r of areas.body) assert.equal(r.length, 5, r[0]);
  // Each start pick's values, as the guide prints them ({i:v} or {i:b}), are in its area's Start cell. A start
  // that prints only its score has no full values to carry. Plan's start prints its measured place this way (D130).
  // The picks are as fleet shows them (D132): one moved to a measured successor carries the successor's own values.
  const shown = currentPicks(picks, readCatalog(join(ROOT, 'models', 'catalog.json')), measures);
  shown.kinds.forEach((k, i) => {
    assert.ok(areas.body[i][0].includes(`(${k.evidence.strength}`), k.kind);
    k.start.cells.forEach((c, j) => {
      if (!c.board || !new RegExp(`\\{${j}:[vb]\\}`).test(k.start.text)) return;
      assert.ok(areas.body[i][1].includes(values(c)), `${k.kind}: ${values(c)}`);
    });
  });
  assert.ok(picks.kinds.filter((k) => /\{\d:[vb]\}/.test(k.start.text)).length >= 7);
  assert.match(picks.kinds.find((k) => k.kind === 'plan').start.text, /^\{0:b\} /);

  const byModel = tableAfter(out, '**By model.**');
  assert.deepEqual(byModel.head.slice(0, 5), ['Model', 'Runner', 'Quality', 'Speed', 'Price']);
  const board = measures.boards[picks.curve.board];
  const opusMedium = board.cells.find((c) => c.model === 'claude-opus-5-5' && c.effort === 'medium');
  const opus = byModel.body.find((r) => r[0] === 'Opus 5.5');
  assert.deepEqual(opus.slice(1, 5), ['claude', num(opusMedium.quality, 1), `${num(opusMedium.minutes, 1)}m`, `$${num(opusMedium.cost, 2)}`]);
  // Sorted by score, the row of models with no score last.
  const scores = byModel.body.slice(0, -1).map((r) => Number.parseFloat(r[2]));
  assert.deepEqual(scores, [...scores].sort((a, b) => b - a));
  assert.equal(byModel.body.at(-1)[2], 'unknown, not good: no score on this board');
  // A family measured only above medium says at which effort.
  const muse = byModel.body.find((r) => r[0] === 'muse-wonder-full-1.0');
  assert.match(muse[2], / at max$/);
  assert.equal(muse[4], 'unknown');

  const json = JSON.parse(ok(summary('--json')));
  assert.equal(json.areas.length, picks.kinds.length);
  assert.equal(json.models.length + 1, byModel.body.length);
  // A pick can point to a measured model or to a successor in the shared unscored row.
  for (const [kind, column, label] of [
    ['review', 'start', 'start'], ['general', 'start', 'start'], ['implement', 'start', 'start'],
    ['general', 'stepUp', 'step up'], ['implement', 'stepUp', 'step up'],
  ]) {
    for (const { model, effort, aside } of shown.kinds.find((k) => k.kind === kind)[column].cells) {
      if (aside) continue;
      const family = familyOf(model, effort);
      const row = [...json.models, ...json.unknown].find((m) => m.family === family);
      assert.ok(row, `${kind} ${column}: ${family}`);
      assert.ok(row.picked.some((p) => p.kind === kind && p.column === column && p.effort === effort), `${kind} ${column}: ${family}`);
      const printed = row.headline ? byModel.body.find((r) => r[0] === row.name) : byModel.body.at(-1);
      assert.ok(printed[6].split('; ').find((c) => c.startsWith(`${label}: `))?.slice(label.length + 2).split(', ').includes(`${kind} ${effort}`), printed[6]);
    }
  }
  const sol = json.models.find((m) => m.family === 'gpt-6.1-sol');
  const solMedium = board.cells.find((c) => c.model === 'gpt-6.1-sol' && c.effort === 'medium');
  assert.deepEqual(sol.headline, { effort: 'medium', quality: solMedium.quality, cost: solMedium.cost, minutes: solMedium.minutes });
  assert.equal(new Set(json.models.map((m) => m.family)).size, json.models.length);
});

test('fleet models --summary takes no other lookup', () => {
  const both = summary('--kind', 'general');
  assert.equal(both.status, 1);
  assert.match(both.stderr, /give one of --summary, --kind, --row, --gaps or a model id, not --summary and --kind/);
});

test('the summary renders a small fixture in its exact shape', () => {
  const cell = (model, effort, quality, cost, minutes) => ({ model, effort, family: familyOf(model, model.startsWith('gemini') ? effort : null), quality, cost, minutes });
  const measures = {
    asOf: '2026-12-01',
    boards: {
      'aa-index': { name: 'Composite index', decimals: 1, cells: [
        cell('claude-opus-5-5', 'low', 34.75, 0.98, 2.97), cell('claude-opus-5-5', 'medium', 48.21, 2.451, 7.12),
        cell('gpt-6.1-sol', 'medium', 46.35, 0.359, 4.24), cell('gemini-4-carbon-high', 'high', 60.0, 7.2, 25),
        cell('muse-wonder-1.0', 'max', 43.6, null, null), cell('claude-haiku-4-5', 'medium', 20, 0.1, 1),
      ] },
      bughunt: { name: 'Bug Hunt', decimals: 1, cells: [] },
    },
  };
  const at = (model, effort) => ({ board: 'aa-index', ...measures.boards['aa-index'].cells.find((c) => c.model === model && c.effort === effort), decimals: 1 });
  const picks = {
    asOf: '2026-11-30',
    curve: { board: 'aa-index' },
    kinds: [
      {
        kind: 'general',
        evidence: { strength: 'medium', text: 'nine benchmarks (aa-1)', cells: [] },
        start: { text: '{0:b} (aa-1880). Codex {1:b} (aa-5369, aa-5370)', cells: [at('claude-opus-5-5', 'medium'), at('gpt-6.1-sol', 'medium')] },
        stepUp: { text: 'agy {0} {0:d} (aa-7; rule 7)', cells: [{ ...at('gemini-4-carbon-high', 'high'), vs: { model: 'claude-opus-5-5', effort: 'medium' }, delta: { points: 11.79, cost: 2.94, time: 3.51 } }] },
        cheaper: { text: 'None holds up: Opus low is {0:p} (aa-9)', cells: [{ ...at('claude-opus-5-5', 'low'), aside: true, vs: { model: 'claude-opus-5-5', effort: 'medium' }, delta: { points: -13.46 } }] },
        avoid: { text: 'One judge alone', cells: [] },
      },
      { kind: 'judge', evidence: { strength: 'weak', text: 'none', cells: [] }, start: { text: '{0} (r2o-1..8)', cells: [{ model: 'gpt-6.1-sol', effort: 'medium', proxy: true }] }, stepUp: { text: 'None', cells: [] }, cheaper: { text: '', cells: [] }, avoid: { text: '{0}', cells: [{ model: 'claude-opus-5-5', effort: 'low' }] } },
    ],
  };
  const catalog = { runners: {
    claude: { models: { 'claude-opus-5-5': { name: 'Opus 5.5', efforts: ['low', 'medium'] }, 'claude-haiku-4-5': { name: 'Haiku 4.5', efforts: [], listed: false }, 'claude-mythos-5-2': { name: 'Mythos 5.2', efforts: ['medium'] } } },
    codex: { models: { 'gpt-6.1-sol': { name: 'GPT-6.1-Sol', efforts: ['low', 'medium'] } } },
    agy: { models: { 'gemini-4-carbon-high': { name: 'Gemini 4 Carbon (High)', efforts: ['high'] }, 'gemini-4-carbon-medium': { name: 'Gemini 4 Carbon (Medium)', efforts: ['medium'] } } },
    muse: { models: { 'muse-wonder-1.0': { name: 'muse-wonder-1.0', efforts: ['medium', 'max'] } } },
  } };
  const offered = (runner, id, m) => m.listed !== false;
  const s = buildSummary(picks, measures, catalog, { offered, picksBehind: 'The picks are older.' });
  assert.equal(renderSummary(s), `Model effectiveness summary: picks of 2026-11-30, model data of 2026-12-01.
The picks are older.
A value reads score · dollars · minutes for one task of a board; compare within a board, never across boards. A step up reads the points gained for the multiple of dollars and minutes.

**By area:**

| Area (strength of evidence; boards) | Start | When a miss is costly | Cheap option | Doesn't pay |
|---|---|---|---|---|
| General (medium; Composite index) | Opus 5.5 medium 48.2 · $2.45 · 7.1m. Codex GPT-6.1-Sol medium 46.4 · $0.36 · 4.2m | agy Gemini 4 Carbon high +11.8 for 2.9x $, 3.5x min | None holds up: Opus low is -13.5 | One judge alone |
| Judge (weak) | GPT-6.1-Sol medium | None | - | Opus 5.5 low |

**By model.** Quality, speed and price are one task of the Composite index (aa-index) at medium, or at the lowest effort measured where it says so.

| Model | Runner | Quality | Speed | Price | Composite index: low / medium / high / xhigh / max | Picked for | Doesn't pay for |
|---|---|---|---|---|---|---|---|
| Gemini 4 Carbon | agy | 60.0 at high | 25m | $7.20 | - / - / 60.0 / - / - | step up: general high | - |
| Opus 5.5 | claude | 48.2 | 7.1m | $2.45 | 34.8 / 48.2 / - / - / - | start: general medium | judge low |
| GPT-6.1-Sol | codex | 46.4 | 4.2m | $0.36 | - / 46.4 / - / - / - | start: general medium, judge medium | - |
| muse-wonder-1.0 | muse | 43.6 at max | unknown | unknown | - / - / - / - / 43.6 | - | - |
| Mythos 5.2 | claude | unknown, not good: no score on this board | unknown | unknown | - | - | - |
`);
  // The unlisted Haiku 4.5 has a cell and is not offered, so it has no row.
  assert.ok(!s.models.some((m) => m.family === 'claude-haiku-4-5'));
});

test('a citation in parentheses is left out, and other parentheses are kept', () => {
  assert.equal(withoutCitations('a (aa-1880). b (r2c-58682, r2c-60942); c (vi-81..82, or-485) d (aa-747; rule 7)'), 'a. b; c d');
  assert.equal(withoutCitations('steps (reformat, rename, route) and (Terra 6.1 only)'), 'steps (reformat, rename, route) and (Terra 6.1 only)');
});

test('the skill has a name and a description, runs the command, and install.sh links it for each CLI', () => {
  const skill = readFileSync(join(ROOT, 'skills', 'fleet-model-effectiveness-summary', 'SKILL.md'), 'utf8');
  const front = /^---\n([\s\S]*?)\n---\n/.exec(skill)?.[1] ?? '';
  assert.match(front, /^name: fleet-model-effectiveness-summary$/m);
  assert.match(front, /^description: \S.{40,}$/m);
  assert.ok(skill.includes('```\nfleet models --summary\n```'));
  const home = tempDir('ms');
  try {
    const env = { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: '', CODEX_HOME: '', FLEET_BIN_DIR: join(home, 'bin'), XDG_CONFIG_HOME: join(home, 'c'), BAHAMUT: join(home, 'Bahamut') };
    const out = execFileSync('bash', [join(ROOT, 'install.sh'), '--dry-run', '--no-app'], { env, encoding: 'utf8' });
    for (const dir of [join(home, '.claude', 'skills'), join(home, '.codex', 'skills'), join(home, '.gemini', 'config', 'skills')]) {
      const link = join(dir, 'fleet-model-effectiveness-summary');
      assert.ok(out.includes(`would link ${link} -> ${join(ROOT, 'skills', 'fleet-model-effectiveness-summary')}`), link);
    }
    assert.ok(!out.includes(`would link ${join(home, '.gemini', 'config', 'skills', 'swarm-model-effectiveness-summary')}`));
    assert.equal(existsSync(join(home, '.claude')), false);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
