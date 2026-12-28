// What a lead reads first: skills/fleet/SKILL.md, then everything bare `fleet --skill` prints. Merge 1 of the plan in
// ~/.local/share/agent-work/swarm-skill-slim/PLAN.md recorded it here as fixtures, so a later change to the entry shows
// as a changed fixture, not as a silent drift; when a change is meant, update the fixture in the same commit and say
// why in its about. Merge 2 (D118) made an argument after --skill a route; merge 4 changed the handbook's text on
// purpose. Merge 5 is the switch: SKILL.md is the short bootstrap and bare --skill prints the core
// (docs/authoring/core.md), so the fixture now pins those two and where each part of the lead protocol is named:
// in SKILL.md, in the core, or on a topic page the core routes to.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { KINDS } from '../src/model-data.mjs';
import { END, MAX_BYTES, START, checkInputs, currentPicks, renderGuide, sectionOf } from '../src/model-guide.mjs';
import { CATALOG_PATH, readCatalog } from '../src/models.mjs';
import { PAGES, TOPICS, readSegments, renderAll, renderPage } from '../src/skill-pages.mjs';
import { tempDir } from './tmp.mjs';

const ROOT = join(import.meta.dirname, '..');
const FLEET = join(ROOT, 'bin', 'fleet');
const read = (...parts) => readFileSync(join(ROOT, ...parts), 'utf8');
const FIXTURE = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'skill-entry.json'), 'utf8'));
const bytes = (text) => Buffer.byteLength(text, 'utf8');
const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const scratch = () => tempDir('se');
const LEAD_MARKERS = ['MUSE_SESSION_ID', 'CODEX_THREAD_ID', 'HC_TERMINAL_ID', 'CLAUDECODE'];

// fleet with no lead markers but the ones given, and with no model data, so no data alert, unless the env names some.
function fleet(args, env = {}) {
  const childEnv = { ...process.env, FLEET_MODELS_DIR: join(ROOT, 'no-such-folder'), ...env };
  for (const name of LEAD_MARKERS) if (!(name in env)) delete childEnv[name];
  return spawnSync(FLEET, args, { env: childEnv, encoding: 'utf8', cwd: ROOT });
}

const SEGS = readSegments(ROOT);
// The core as bare --skill prints it, without the warnings before it.
const core = renderPage(SEGS, 'core', KINDS);
const skillFile = read('skills', 'fleet', 'SKILL.md');
// Every topic page, as `all` prints them after the core.
const all = renderAll(SEGS, KINDS);
const topics = all.slice(all.indexOf(core.replace(/\n$/, '')) + core.length);
const CAPS = FIXTURE.caps;

// A model data folder whose data is old and whose catalog lists `newer` models after it: both data alerts print.
function oldData(dir, newer = ['gpt-6.1-sol']) {
  const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
  mkdirSync(join(dir, 'data'), { recursive: true });
  writeFileSync(join(dir, 'data', 'MANIFEST.json'), JSON.stringify({ schema: 1, asOf: day(-60), batches: [] }));
  const catalog = JSON.parse(read('models', 'catalog.json'));
  for (const runner of Object.values(catalog.runners)) for (const [id, m] of Object.entries(runner.models)) m.firstSeen = newer.includes(id) ? day(-10) : day(-90);
  writeFileSync(join(dir, 'catalog.json'), JSON.stringify(catalog));
  writeFileSync(join(dir, 'picks.json'), read('models', 'picks.json'));
  return { FLEET_MODELS_DIR: dir, FLEET_MODEL_CATALOG: join(dir, 'catalog.json') };
}

test('the three Fleet skills and their compatibility stubs declare separate names', () => {
  for (const suffix of ['', '-model-research', '-model-effectiveness-summary']) {
    const name = `fleet${suffix}`;
    const alias = `swarm${suffix}`;
    const primary = read('skills', name, 'SKILL.md');
    const stub = read(`skills/aliases/swarm${suffix}`, 'SKILL.md');
    assert.ok(primary.startsWith(`---\nname: ${name}\n`), name);
    assert.ok(stub.startsWith(`---\nname: ${alias}\n`), alias);
    assert.ok(bytes(stub) < 300, alias);
    assert.ok(stub.includes(`Follow the \`${name}\` skill with the original request.`), alias);
  }
});

test('bare fleet --skill prints the core and nothing else, whoever asks', () => {
  const plain = fleet(['--skill']);
  assert.equal(plain.status, 0, plain.stderr);
  assert.equal(plain.stderr, '');
  assert.equal(plain.stdout, core);
  assert.ok(core.startsWith(FIXTURE.routes.bare), 'the core\'s first line');
  assert.equal(core, `${SEGS.core.replace(/\n+$/, '')}\n`, 'the core is docs/authoring/core.md as it is, with no title line');
});

test('an argument after fleet --skill is a route: a topic, models <kind> or all, and anything else is a short error', () => {
  const { pages, kind, refused, errorMaxBytes } = FIXTURE.routes;
  for (const [topic, start] of Object.entries(pages)) {
    const out = fleet(['--skill', topic]);
    assert.equal(out.status, 0, `${topic}: ${out.stderr}`);
    assert.ok(out.stdout.startsWith(start), `--skill ${topic} starts with ${JSON.stringify(start)}`);
    assert.notEqual(out.stdout, core, `--skill ${topic} is not the core`);
  }
  // A kind's page is rendered from the picks, so it reads the real model data (its data alerts may come first).
  const one = fleet(['--skill', ...kind.args], { FLEET_MODELS_DIR: join(ROOT, 'models') });
  assert.equal(one.status, 0, one.stderr);
  assert.ok(one.stdout.startsWith(kind.heading) || one.stdout.includes(`\n${kind.heading}`), `--skill ${kind.args.join(' ')}`);
  for (const args of refused) {
    const out = fleet(['--skill', ...args], { FLEET_MODELS_DIR: join(ROOT, 'models') });
    assert.equal(out.status, 1, `--skill ${args.join(' ')}`);
    assert.equal(out.stdout, '', `--skill ${args.join(' ')} prints no page`);
    assert.ok(out.stderr.length > 0 && bytes(out.stderr) <= errorMaxBytes, `--skill ${args.join(' ')}: a short error, never the manual`);
  }
});

// Every `fleet --skill ...` the core and SKILL.md name, and every topic in the core's table, prints its whole page.
test('every route the core and SKILL.md name exists and prints a full page', () => {
  const named = new Set();
  for (const text of [core, skillFile]) {
    for (const m of text.matchAll(/`fleet --skill(?: ([a-z-]+(?: <kind>)?))?`/g)) named.add(m[1] ?? '');
    // The table's last column: `api`, or `claude`, `codex`, `agy`, `muse`.
    for (const row of text.matchAll(/^\| [^|\n]+ \| (`[a-z-]+`(?:, `[a-z-]+`)*) \|$/gm)) for (const t of row[1].matchAll(/`([a-z-]+)`/g)) named.add(t[1]);
  }
  named.delete('<topic>');
  assert.deepEqual([...named].sort(), [...FIXTURE.routesNamed].sort(), 'the routes the core and SKILL.md name');
  // The core names the kinds it lists: each has its page.
  const kinds = [.../`kind`: ((?:`[a-z-]+`(?:, | or )?)+)\./.exec(core)[1].matchAll(/`([a-z-]+)`/g)].map((m) => m[1]);
  assert.deepEqual(kinds, KINDS, 'the core lists every kind, in order');
  const models = join(ROOT, 'models');
  for (const route of named) {
    if (route === '') continue;
    if (route === 'models <kind>') {
      for (const k of kinds) {
        const out = fleet(['--skill', 'models', k], { FLEET_MODELS_DIR: models });
        assert.equal(out.status, 0, `models ${k}: ${out.stderr}`);
        assert.ok(out.stdout.includes(`# models ${k}: `), `models ${k} prints its page`);
      }
      continue;
    }
    const out = fleet(['--skill', route]);
    assert.equal(out.status, 0, `${route}: ${out.stderr}`);
    assert.equal(out.stdout, route === 'all' ? all : renderPage(SEGS, route, KINDS), `--skill ${route} prints its whole page`);
    const page = PAGES.find((p) => p.name === route);
    if (page) assert.ok(bytes(out.stdout) <= page.cap, `${route} under its cap`);
  }
  assert.ok(TOPICS.every((t) => all.includes(`\n# ${t}: `)), 'all holds every topic');
});

test('fleet --skill reads no lead: an unknown, undetected or missing lead and an unreachable core change nothing', () => {
  const nowhere = join(ROOT, 'no-such-folder');
  for (const env of [
    {},
    { HC_TERMINAL_ID: 't-no-such-terminal' },
    { HC_TERMINAL_ID: 't-no-such-terminal', HC_SOCKET: join(nowhere, 'hc.sock'), FLEET_HC: join(nowhere, 'hc') },
    { CODEX_THREAD_ID: '00000000-0000-0000-0000-000000000000' },
    { HC_SESSION: 'no-such-session', XDG_RUNTIME_DIR: nowhere },
  ]) {
    const out = fleet(['--skill'], env);
    assert.equal(out.status, 0, `${JSON.stringify(env)}: ${out.stderr}`);
    assert.equal(out.stderr, '', JSON.stringify(env));
    assert.equal(out.stdout, core, JSON.stringify(env));
  }
});

// The bootstrap: each lead reads SKILL.md, finds its own CLI's line, then runs bare fleet --skill from its environment.
test('the bootstrap for a Claude, a Codex, an agy and a muse lead: its line in SKILL.md, then the core, muse\'s warning first', () => {
  assert.deepEqual(Object.keys(FIXTURE.leads), ['claude', 'codex', 'agy', 'muse']);
  const lines = skillFile.split('\n');
  const dir = scratch();
  try {
    for (const [lead, { env, line, says, warning }] of Object.entries(FIXTURE.leads)) {
      const own = lines.filter((l) => l.startsWith(`- ${line}`));
      assert.equal(own.length, 1, `${lead}: one line in SKILL.md starts with ${line}`);
      for (const words of says) assert.ok(own[0].includes(words), `${lead}'s line says ${words}`);
      // An empty muse config: nothing is allowed yet, so a muse lead gets the warning.
      const out = fleet(['--skill'], { ...env, ...(lead === 'muse' ? { XDG_CONFIG_HOME: join(dir, 'muse-config') } : {}) });
      assert.equal(out.status, 0, `${lead}: ${out.stderr}`);
      assert.equal(out.stderr, '', lead);
      if (warning) {
        const [first, blank, ...rest] = out.stdout.split('\n');
        assert.match(first, /^⚠️ {2}muse lead: /, `${lead}: the warning is the first line`);
        assert.ok(first.startsWith('⚠️'), 'SKILL.md\'s muse line keys on a first line that starts with ⚠️');
        assert.equal(blank, '');
        assert.equal(rest.join('\n'), core, `${lead}: then the core`);
      } else {
        assert.equal(out.stdout, core, `${lead}: the core, with nothing before it`);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('fleet --skill puts the muse warning first (D82), then the data alerts (D104), then the core; topic pages get no data alerts', () => {
  const dir = scratch();
  try {
    const data = oldData(dir);
    const muse = { MUSE_SESSION_ID: 's1', XDG_CONFIG_HOME: join(dir, 'config') };
    const both = fleet(['--skill'], { ...data, ...muse });
    assert.equal(both.status, 0, both.stderr);
    const [museWarning, dataAlerts] = both.stdout.split('\n\n');
    assert.match(museWarning, /^⚠️ {2}muse lead: .*"Always allow outside the sandbox in this workspace"/);
    assert.ok(!museWarning.includes('\n'), 'the muse warning is one line');
    assert.deepEqual(dataAlerts.split('\n').map((line) => line.replace(/\d{4}-\d\d-\d\d/g, 'DATE').replace(/\d+ days/, 'N days')), [
      'Model data of DATE has nothing on: gpt-6.1-sol. They are unmeasured, not better; see fleet models --gaps.',
      'Model data is N days old (DATE); the picks below may be stale. /fleet-model-research refreshes it.',
    ]);
    assert.equal(both.stdout, `${museWarning}\n\n${dataAlerts}\n\n${core}`);
    assert.deepEqual(FIXTURE.warnings, ['muse', 'data-newer-model', 'data-old'], 'the declared order');
    // Each alone, and neither.
    assert.equal(fleet(['--skill'], muse).stdout, `${museWarning}\n\n${core}`);
    assert.equal(fleet(['--skill'], data).stdout, `${dataAlerts}\n\n${core}`);
    assert.equal(fleet(['--skill']).stdout, core);
    // Item f of merge 5: the data lines print on the core, all, models and models <kind>, and on no other topic.
    for (const route of [['all'], ['models'], ['models', 'review']]) assert.ok(fleet(['--skill', ...route], data).stdout.startsWith(dataAlerts), route.join(' '));
    for (const topic of TOPICS.filter((t) => t !== 'models')) assert.equal(fleet(['--skill', topic], data).stdout, renderPage(SEGS, topic, KINDS), topic);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the entry\'s caps: SKILL.md within 2,000 bytes, the core within 12,000 (D128, D131), and the lines before it within 1,200, however many models are new', () => {
  assert.ok(bytes(skillFile) <= CAPS.skillMd, `skills/fleet/SKILL.md is ${bytes(skillFile)} bytes`);
  assert.ok(bytes(core) <= CAPS.core, `the core is ${bytes(core)} bytes`);
  assert.equal(PAGES.find((p) => p.name === 'core').cap, CAPS.core, 'the registry holds the same cap');
  const dir = scratch();
  try {
    // Every model in the catalog newer than the data, and a muse lead: the most that can come before the core.
    const catalog = JSON.parse(read('models', 'catalog.json'));
    const every = Object.values(catalog.runners).flatMap((r) => Object.keys(r.models));
    const env = { ...oldData(dir, every), MUSE_SESSION_ID: 's1', XDG_CONFIG_HOME: join(dir, 'config') };
    const out = fleet(['--skill'], env).stdout;
    assert.ok(out.endsWith(core));
    const before = out.slice(0, out.length - core.length);
    assert.match(before, /and \d+ more\./, 'the newer models past five are counted, not named');
    assert.ok(bytes(before) <= CAPS.warnings, `the lines before the core are ${bytes(before)} bytes`);
    assert.ok(bytes(skillFile) + bytes(out) <= CAPS.skillMd + CAPS.core + CAPS.warnings, 'the whole entry');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the entry\'s declared size and text: SKILL.md and the core exactly', () => {
  const say = 'a change to what a lead reads first; if it is meant, update test/fixtures/skill-entry.json in the same commit';
  assert.equal(bytes(skillFile), FIXTURE.bytes.skillMd, `skills/fleet/SKILL.md: ${say}`);
  assert.equal(bytes(core), FIXTURE.bytes.core, `the core: ${say}`);
  assert.equal(FIXTURE.bytes.entry, FIXTURE.bytes.skillMd + FIXTURE.bytes.core);
  // The same size can hide a changed meaning ("Always" for "Never "), so the text is pinned too.
  assert.equal(sha256(skillFile), FIXTURE.sha256.skillMd, `skills/fleet/SKILL.md: ${say}`);
  assert.equal(sha256(core), FIXTURE.sha256.core, `the core: ${say}`);
});

test('nothing a lead reads names agent-accounts or shows an --accounts example (D93)', () => {
  const dir = scratch();
  try {
    const surfaces = { 'skills/fleet/SKILL.md': skillFile, 'fleet --skill (muse lead)': fleet(['--skill'], { MUSE_SESSION_ID: 's1', XDG_CONFIG_HOME: dir }).stdout, 'fleet --skill all': fleet(['--skill', 'all']).stdout, 'fleet --help': fleet(['--help']).stdout };
    for (const topic of TOPICS) surfaces[`fleet --skill ${topic}`] = fleet(['--skill', topic]).stdout;
    for (const command of FIXTURE.commands) surfaces[`fleet help ${command}`] = fleet(['help', command]).stdout;
    for (const [where, text] of Object.entries(surfaces)) {
      assert.ok(text.length > 0, where);
      assert.doesNotMatch(text, /agent-accounts/i, where);
      // The help's synopsis shows the option's form, P=ID,ID; the skill shows no example of it.
      if (!where.startsWith('fleet help') && where !== 'fleet --help') assert.doesNotMatch(text, /--accounts \w+=/, `${where}: no --accounts example`);
    }
    assert.match(core, /Do not name accounts/);
    // The pool is this deployment's configuration, not fleet's built-in default (merge 5's fixes, item 5).
    assert.ok(core.includes('Claude and Codex agents use the pool only where this deployment configures it, other runners their own logins.'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the model guide is not in the entry: it is the models page\'s generated part, rendered from models/guide.md and models/picks.json', async () => {
  assert.ok(!core.includes('model-guide:') && !skillFile.includes('model-guide:'), 'nothing generated in the entry');
  const page = renderPage(SEGS, 'models', KINDS);
  const generated = sectionOf(page);
  assert.equal(page.split(START).length, 2, 'one start marker');
  assert.equal(page.split(END).length, 2, 'one end marker');
  // The picks as fleet prints them, each moved to the newest model of its line (D132).
  const picks = JSON.parse(read('models', 'picks.json'));
  const { measures } = await checkInputs(picks, read('models', 'guide.md'));
  assert.equal(generated, renderGuide(read('models', 'guide.md'), currentPicks(picks, readCatalog(CATALOG_PATH), measures)));
  assert.ok(generated.startsWith(`${START}\n${FIXTURE.generated.heading}\n`));
  assert.ok(bytes(generated) <= MAX_BYTES);
  assert.equal(FIXTURE.generated.source, 'models/guide.md + models/picks.json, by node src/model-guide.mjs --write');
});

// Notify, both branches: the core says what to do for each, the way the launch output names it.
test('both notify branches: the core says what to do when fleet types <fleet:end> and when it does not', () => {
  const flat = core.replace(/\s+/g, ' ');
  // Spelled as the launch prints it (printJson's compact JSON), as on the running and codex pages (merge 5's fixes, item 6).
  assert.ok(flat.includes('With `"notify":true`, fleet types `<fleet:end>` into your terminal when the run ends: start no watcher, polling, sleep or `codex-job`; carry on with other work or end your turn.'));
  assert.doesNotMatch(core, /notify: (true|false)/);
  // --wait is chosen at the launch, where nothing can notify the lead; a launch that already printed "notify":false is
  // followed, never launched again, since that would start a second run (item 3).
  assert.ok(flat.includes('with `--args` if needed and `--wait` from a plain terminal.'));
  assert.ok(flat.includes('With `"notify":false`, follow it with `fleet watch <id>`, never a new launch.'));
  // Without <fleet:end>, the end message is end.txt in the run dir that fleet status prints (item 4; run end to end in
  // test/e2e-patterns.test.mjs): what the end message carries, and the summary command.
  assert.ok(flat.includes('read the result, with its failures, skips and the models that really ran. Without `<fleet:end>`, `end.txt` holds it, in the run dir `fleet status <id>` names. Run the `fleet summary` command the end message gives'));
  // What the launch output says on each branch (tellEnd in src/cli.mjs).
  const cli = read('src', 'cli.mjs');
  assert.match(cli, /if \(run\.notify\) process\.stderr\.write\(`fleet: when the run ends, <fleet:end> is typed into this session's terminal .* Do not wait for it: no codex-job, no fleet watch, no polling\. Carry on, or end your turn\./);
  assert.match(cli, /const follow = `Follow it with: fleet watch \$\{run\.id\} or fleet status \$\{run\.id\}, never a new launch \(--wait is chosen at a launch\)\.`;/);
  assert.match(fleet(['help', 'run']).stdout, /--wait/);
  // The running page has the rest of both branches.
  assert.match(topics, /With\n`"notify":true`, when the run ends you receive one `<fleet:end>` message/);
  assert.match(topics, /`"notify":false` \(no lead terminal, or a lead terminal back at a shell or running another program\) nothing is typed/);
});

// The commands a Codex lead runs outside its sandbox: the same nine on the codex page as in SKILL.md (item 8).
test('the codex page and SKILL.md name the same commands to run outside Codex\'s sandbox', () => {
  const nine = ['run', 'resume', 'summary', 'stop', 'skip', 'retry', 'rerun', 'approve', 'deny'];
  const listed = (text) => [...text.replace(/\s+/g, ' ').matchAll(/`(?:fleet )?(\w+)`/g)].map((m) => m[1]).filter((c) => nine.includes(c));
  const codexLine = skillFile.split('\n').find((l) => l.startsWith('- **Codex:**'));
  assert.deepEqual(listed(codexLine.slice(codexLine.indexOf('Run `fleet run`'))), nine);
  const page = renderPage(SEGS, 'codex').replace(/\s+/g, ' ');
  assert.deepEqual(listed(page.slice(page.indexOf('so run `fleet run`'), page.indexOf('each as a command of its own'))), nine);
});

// fleet --help's line for --skill says what each route prints now: the short core bare, the full text with all (item 9).
test('fleet --help: bare --skill prints the short core, --skill all the full text', () => {
  const help = fleet(['--help']).stdout.replace(/\s+/g, ' ');
  assert.ok(help.includes("fleet --skill [<topic> | models <kind> | all | --help] authoring reference for agents: the short core, one page of it, one kind's model picks, or the full text (all); --help lists the topics and kinds"), help);
  assert.doesNotMatch(help, /handbook/);
});

test('the lead protocol: each command, marker and call is named where the fixture says, and each command exists', () => {
  const where = (needle) => [skillFile.includes(needle) && 'skill', core.includes(needle) && 'core', topics.includes(needle) && 'topics'].filter((w) => w);
  const actual = Object.fromEntries(Object.keys(FIXTURE.protocol).map((needle) => [needle, where(needle)]));
  assert.deepEqual(actual, FIXTURE.protocol);
  for (const command of FIXTURE.commands) assert.equal(fleet(['help', command]).status, 0, `fleet help ${command}`);
  const listed = [...fleet(['--help']).stdout.matchAll(/^ {2}fleet (\w+)/gm)].map((m) => m[1]);
  assert.deepEqual([...new Set(listed)].sort(), [...FIXTURE.commands].sort());
});

test('the lead protocol\'s contracts: each sentence a lead acts on is in its file, word for word', () => {
  const flat = (text) => text.replace(/\s+/g, ' ');
  const files = { 'skills/fleet/SKILL.md': skillFile, 'docs/authoring/core.md': core };
  assert.deepEqual(Object.keys(FIXTURE.contracts).sort(), Object.keys(files).sort());
  for (const [file, sentences] of Object.entries(FIXTURE.contracts)) {
    for (const sentence of sentences) assert.ok(flat(files[file]).includes(flat(sentence)), `${file} no longer says: ${sentence}`);
  }
});
