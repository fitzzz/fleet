// What a lead reads first, as it stands before the skill is made short (merge 1 of the plan in
// ~/.local/share/agent-work/swarm-skill-slim/PLAN.md): skill/SKILL.md, then everything bare `swarm --skill` prints.
// test/fixtures/skill-entry.json declares its sizes and where each part of the lead protocol is named, so a later
// change to the entry shows here as a changed fixture, not as a silent drift. When a change is meant, update the
// fixture in the same commit and say why. Merge 2 (D118) did so once: an argument after --skill is now a route. Merge 4
// did so again: 4a's running segment says what swarm check's advice is, and 4b changed the handbook's text on purpose
// (the fixture's about says what moved).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { END, MAX_BYTES, START, renderGuide, sectionOf } from '../src/model-guide.mjs';
import { joinSegments, readSegments } from '../src/skill-pages.mjs';

const ROOT = join(import.meta.dirname, '..');
const SWARM = join(ROOT, 'bin', 'swarm');
const read = (...parts) => readFileSync(join(ROOT, ...parts), 'utf8');
const FIXTURE = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'skill-entry.json'), 'utf8'));
const bytes = (text) => Buffer.byteLength(text, 'utf8');
const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const scratch = () => mkdtempSync(join(process.env.SWARM_TEST_ROOT ?? tmpdir(), 'se'));

// swarm with no lead markers but the ones given, and with no model data, so no data alert, unless the env names some.
function swarm(args, env = {}) {
  const childEnv = { ...process.env, SWARM_MODELS_DIR: join(ROOT, 'no-such-folder'), ...env };
  for (const name of ['MUSE_SESSION_ID', 'CODEX_THREAD_ID', 'HC_TERMINAL_ID']) if (!(name in env)) delete childEnv[name];
  return spawnSync(SWARM, args, { env: childEnv, encoding: 'utf8', cwd: ROOT });
}

// The handbook as bare --skill prints it: the segments joined (D118, merge 3), which is docs/AUTHORING.md without its
// generated first line. The fixture still names it docs/AUTHORING.md.
const handbook = joinSegments(readSegments(ROOT));
const skillFile = read('skill', 'SKILL.md');
const generated = sectionOf(handbook);

test('bare swarm --skill prints the whole handbook and nothing else, whoever asks', () => {
  const plain = swarm(['--skill']);
  assert.equal(plain.status, 0, plain.stderr);
  assert.equal(plain.stderr, '');
  assert.equal(plain.stdout, handbook);
});

// At merge 1 an argument after --skill was ignored and printed the handbook; merge 2 (D118) gave it a meaning.
test('an argument after swarm --skill is a route: a topic, models <kind> or all, and anything else is a short error', () => {
  const { pages, kind, refused, errorMaxBytes } = FIXTURE.routes;
  for (const [topic, start] of Object.entries(pages)) {
    const out = swarm(['--skill', topic]);
    assert.equal(out.status, 0, `${topic}: ${out.stderr}`);
    assert.ok(out.stdout.startsWith(start), `--skill ${topic} starts with ${JSON.stringify(start)}`);
    assert.notEqual(out.stdout, handbook, `--skill ${topic} is not the bare handbook`);
  }
  assert.ok(swarm(['--skill', 'models']).stdout.includes(generated), 'the models page carries the generated guide');
  // A kind's page is rendered from the picks, so it reads the real model data (its data alerts may come first).
  const one = swarm(['--skill', ...kind.args], { SWARM_MODELS_DIR: join(ROOT, 'models') });
  assert.equal(one.status, 0, one.stderr);
  assert.ok(one.stdout.startsWith(kind.heading) || one.stdout.includes(`\n${kind.heading}`), `--skill ${kind.args.join(' ')}`);
  for (const args of refused) {
    const out = swarm(['--skill', ...args], { SWARM_MODELS_DIR: join(ROOT, 'models') });
    assert.equal(out.status, 1, `--skill ${args.join(' ')}`);
    assert.equal(out.stdout, '', `--skill ${args.join(' ')} prints no page`);
    assert.ok(out.stderr.length > 0 && bytes(out.stderr) <= errorMaxBytes, `--skill ${args.join(' ')}: a short error, never the manual`);
  }
});

test('swarm --skill reads no lead: an unknown, undetected or missing lead and an unreachable core change nothing', () => {
  const nowhere = join(ROOT, 'no-such-folder');
  for (const env of [
    {},
    { HC_TERMINAL_ID: 't-no-such-terminal' },
    { HC_TERMINAL_ID: 't-no-such-terminal', HC_SOCKET: join(nowhere, 'hc.sock'), SWARM_HC: join(nowhere, 'hc') },
    { CODEX_THREAD_ID: '00000000-0000-0000-0000-000000000000' },
    { HC_SESSION: 'no-such-session', XDG_RUNTIME_DIR: nowhere },
  ]) {
    const out = swarm(['--skill'], env);
    assert.equal(out.status, 0, `${JSON.stringify(env)}: ${out.stderr}`);
    assert.equal(out.stderr, '', JSON.stringify(env));
    assert.equal(out.stdout, handbook, JSON.stringify(env));
  }
});

test('swarm --skill puts the muse warning first (D82), then the data alerts (D104), then the handbook', () => {
  const dir = scratch();
  try {
    const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
    mkdirSync(join(dir, 'data'));
    writeFileSync(join(dir, 'data', 'MANIFEST.json'), JSON.stringify({ schema: 1, asOf: day(-60), batches: [] }));
    const catalog = JSON.parse(read('models', 'catalog.json'));
    for (const runner of Object.values(catalog.runners)) for (const [id, m] of Object.entries(runner.models)) m.firstSeen = id === 'gpt-6.1-sol' ? day(-10) : day(-90);
    writeFileSync(join(dir, 'catalog.json'), JSON.stringify(catalog));
    const data = { SWARM_MODELS_DIR: dir, SWARM_MODEL_CATALOG: join(dir, 'catalog.json') };
    const config = join(dir, 'config');
    const muse = { MUSE_SESSION_ID: 's1', XDG_CONFIG_HOME: config };

    const all = swarm(['--skill'], { ...data, ...muse });
    assert.equal(all.status, 0, all.stderr);
    const parts = all.stdout.split('\n\n');
    const [museWarning, dataAlerts] = parts;
    assert.match(museWarning, /^⚠️ {2}muse lead: .*"Always allow outside the sandbox in this workspace"/);
    assert.ok(!museWarning.includes('\n'), 'the muse warning is one line');
    assert.deepEqual(dataAlerts.split('\n').map((line) => line.replace(/\d{4}-\d\d-\d\d/g, 'DATE').replace(/\d+ days/, 'N days')), [
      'Model data of DATE has nothing on: gpt-6.1-sol. They are unmeasured, not better; see swarm models --gaps.',
      'Model data is N days old (DATE); the picks below may be stale. /swarm-model-research refreshes it.',
    ]);
    assert.equal(all.stdout, `${museWarning}\n\n${dataAlerts}\n\n${handbook}`);
    assert.deepEqual(FIXTURE.warnings, ['muse', 'data-newer-model', 'data-old'], 'the declared order');

    // Each alone, and neither.
    assert.equal(swarm(['--skill'], muse).stdout, `${museWarning}\n\n${handbook}`);
    assert.equal(swarm(['--skill'], data).stdout, `${dataAlerts}\n\n${handbook}`);
    assert.equal(swarm(['--skill']).stdout, handbook);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('nothing a lead reads names agent-accounts or shows an --accounts example (D93)', () => {
  const dir = scratch();
  try {
    const surfaces = { 'skill/SKILL.md': skillFile, 'swarm --skill (muse lead)': swarm(['--skill'], { MUSE_SESSION_ID: 's1', XDG_CONFIG_HOME: dir }).stdout, 'swarm --help': swarm(['--help']).stdout };
    for (const command of FIXTURE.commands) surfaces[`swarm help ${command}`] = swarm(['help', command]).stdout;
    for (const [where, text] of Object.entries(surfaces)) {
      assert.ok(text.length > 0, where);
      assert.doesNotMatch(text, /agent-accounts/i, where);
      // The help's synopsis shows the option's form, P=ID,ID; the skill shows no example of it.
      if (!where.startsWith('swarm help') && where !== 'swarm --help') assert.doesNotMatch(text, /--accounts \w+=/, `${where}: no --accounts example`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the model guide section is the one generated part of the entry, rendered from models/guide.md and models/picks.json', () => {
  assert.equal(handbook.split(START).length, 2, 'one start marker');
  assert.equal(handbook.split(END).length, 2, 'one end marker');
  assert.equal(generated, renderGuide(read('models', 'guide.md'), JSON.parse(read('models', 'picks.json'))));
  assert.ok(generated.startsWith(`${START}\n${FIXTURE.generated.heading}\n`));
  assert.ok(bytes(generated) <= MAX_BYTES);
  assert.ok(!skillFile.includes('model-guide:'), 'SKILL.md has nothing generated');
  assert.equal(FIXTURE.generated.source, 'models/guide.md + models/picks.json, by node src/model-guide.mjs --write');
});

test('the entry\'s declared size: SKILL.md and the handbook\'s hand-written part exactly, the generated part under its cap', () => {
  const { skillMd, handWritten, generatedAtBaseline, entry } = FIXTURE.bytes;
  const say = 'a change to what a lead reads; if it is meant, update test/fixtures/skill-entry.json in the same commit';
  assert.equal(bytes(skillFile), skillMd, `skill/SKILL.md: ${say}`);
  assert.equal(bytes(handbook) - bytes(generated), handWritten, `docs/AUTHORING.md outside the model guide: ${say}`);
  // The same size can hide a changed meaning ("Always" for "Never "), so the hand-written text is pinned too.
  assert.equal(sha256(skillFile), FIXTURE.sha256.skillMd, `skill/SKILL.md: ${say}`);
  assert.equal(sha256(handbook.replace(generated, '')), FIXTURE.sha256.handWritten, `docs/AUTHORING.md outside the model guide: ${say}`);
  // The baseline's size, kept for later merges to compare with; the generated part is not pinned (a refresh rewrites it).
  assert.equal(entry, skillMd + handWritten + generatedAtBaseline);
  // A model research refresh rewrites the generated part; its own --check holds it under MAX_BYTES.
  assert.ok(bytes(skillFile) + bytes(handbook) <= skillMd + handWritten + MAX_BYTES);
});

test('the lead protocol: each command, marker and call is named where the fixture says, and each command exists', () => {
  const where = (needle) => [skillFile.includes(needle) && 'skill', handbook.includes(needle) && 'handbook'].filter((w) => w);
  const actual = Object.fromEntries(Object.keys(FIXTURE.protocol).map((needle) => [needle, where(needle)]));
  assert.deepEqual(actual, FIXTURE.protocol);
  for (const command of FIXTURE.commands) assert.equal(swarm(['help', command]).status, 0, `swarm help ${command}`);
  const listed = [...swarm(['--help']).stdout.matchAll(/^ {2}swarm (\w+)/gm)].map((m) => m[1]);
  assert.deepEqual([...new Set(listed)].sort(), [...FIXTURE.commands].sort());
});

test('the lead protocol\'s contracts: each sentence a lead acts on is in its file, word for word', () => {
  const flat = (text) => text.replace(/\s+/g, ' ');
  const files = { 'skill/SKILL.md': skillFile, 'docs/AUTHORING.md': handbook };
  assert.deepEqual(Object.keys(FIXTURE.contracts).sort(), Object.keys(files).sort());
  for (const [file, sentences] of Object.entries(FIXTURE.contracts)) {
    for (const sentence of sentences) assert.ok(flat(files[file]).includes(flat(sentence)), `${file} no longer says: ${sentence}`);
  }
});
