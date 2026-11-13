// One renderer for a kind's picks, and swarm check's advice (D118, merge 4). Every view of a kind's picks
// (`swarm --skill models <kind>`, `swarm models --kind <kind>`, `swarm check`) prints the guide's own words for each
// column, so the roles and their order survive. swarm check reads the script without running it and adds advice on
// stderr: never a refusal, never a change to its stdout JSON or to its fatal errors.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ADVICE_BYTES, adviseScript, literalChoices, optionOf, renderAdvice } from '../src/advice.mjs';
import { KINDS } from '../src/kinds.mjs';
import { agentCalls, parseScript, scanAgentModels } from '../src/meta.mjs';
import { kindPage, kindRow } from '../src/model-guide.mjs';
import { readCatalog } from '../src/models.mjs';
import { TOPICS } from '../src/skill-pages.mjs';

const ROOT = join(import.meta.dirname, '..');
const SWARM = join(ROOT, 'bin', 'swarm');
const MODELS = join(ROOT, 'models');
const PICKS = JSON.parse(readFileSync(join(MODELS, 'picks.json'), 'utf8'));
const CATALOG = readCatalog(join(MODELS, 'catalog.json'));
const scratch = () => mkdtempSync(join(process.env.SWARM_TEST_ROOT ?? tmpdir(), 'adv'));

const swarm = (args, env = {}) => {
  const childEnv = { ...process.env, SWARM_MODELS_DIR: MODELS, ...env };
  for (const name of ['MUSE_SESSION_ID', 'SWARM_MODEL_CATALOG']) delete childEnv[name];
  return spawnSync(SWARM, args, { env: childEnv, encoding: 'utf8', cwd: ROOT });
};
const META = "export const meta = { name: 't', description: 'd' };\n";
const script = (body) => `${META}${body}\n`;
// swarm check on a script written to a scratch folder: { status, stdout, stderr, path }.
function check(body, { env = {}, args = [] } = {}) {
  const dir = scratch();
  const path = join(dir, 's.js');
  writeFileSync(path, typeof body === 'string' && body.startsWith('export') ? body : script(body));
  try {
    return { ...swarm(['check', ...args, path], env), path };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const advise = (body, opts = {}) => adviseScript(script(body), { picks: PICKS, catalog: CATALOG, ...opts }).map((x) => x.text);
const column = (row, col) => row.columns.find((c) => c.col === col).text;

// --- One renderer.

test('one renderer: the review row keeps "First and in loops" and the final pair, in order, in all three views', () => {
  const row = kindRow(PICKS, 'review');
  assert.deepEqual(row.missing, []);
  assert.match(column(row, 'start'), /^First and in loops: `gpt-6\.1-terra` max /);
  assert.match(column(row, 'stepUp'), /^Final review \(merge, or read by a person\): `claude-fable-5-2` medium .* plus Terra 6\.1 max\./);
  const page = kindPage(PICKS, 'review');
  const byKind = swarm(['models', '--kind', 'review']);
  assert.equal(byKind.status, 0, byKind.stderr);
  const checked = check("await agent('a diff', { kind: 'review' });");
  assert.equal(checked.status, 0, checked.stderr);
  for (const [name, text] of [['--skill models review', page], ['models --kind review', byKind.stdout], ['check', checked.stderr]]) {
    const start = text.indexOf(column(row, 'start'));
    const step = text.indexOf(column(row, 'stepUp'));
    assert.ok(start >= 0 && step > start, `${name}: the start, then the step up with its pair, in the guide's words`);
  }
  // models --kind: the guide's words first, then each pick's cell as before; its title and order are the guide's.
  const lines = byKind.stdout.split('\n');
  assert.match(lines[0], /^Picks for review \(.*picks\.json, data of \d{4}-\d\d-\d\d\):$/);
  assert.deepEqual(lines.slice(1, 6).map((l) => l.split(':')[0].trim()), ['Start here', 'Step up when a miss is costly', 'Cheaper, for routine or bulk', 'Does not pay', 'Evidence, strong']);
  assert.equal(lines[6], "Each pick's cell:");
  assert.match(lines[7], /^ {2}Start here: gpt-6\.1-terra max .*\(bughunt\)$/);
});

test('one renderer: large-repo\'s steering audit comes before its second pass, and a named exception keeps its words', () => {
  const large = column(kindRow(PICKS, 'large-repo'), 'stepUp');
  assert.match(large, /^The steering audit: `gpt-6\.1-sol` max .*; a second pass `gpt-6\.1-terra` max .*the lead reconciles them/);
  const research = column(kindRow(PICKS, 'research'), 'stepUp');
  assert.match(research, /Effort keeps paying here, so for the one report the person reads `claude-opus-5-5` xhigh/);
  const checked = check("await agent('a', { kind: 'large-repo' });\nawait agent('b', { kind: 'research' });");
  for (const text of [large, research]) {
    assert.ok(checked.stderr.includes(text), 'check prints the column whole');
    assert.ok(swarm(['models', '--kind', 'large-repo']).stdout.includes(large));
  }
  assert.ok(swarm(['models', '--kind', 'research']).stdout.includes(`  Step up when a miss is costly: ${research}\n`));
});

test('one renderer: a part missing or not renderable is named in every view, never shown as empty', () => {
  const p = structuredClone(PICKS);
  const review = p.kinds.find((k) => k.kind === 'review');
  delete review.evidence;
  review.stepUp.cells[0] = { model: review.stepUp.cells[0].model, effort: review.stepUp.cells[0].effort };
  const row = kindRow(p, 'review');
  assert.deepEqual(row.missing, ['evidence', 'stepUp']);
  assert.equal(row.evidence.problem, 'no evidence');
  assert.match(row.columns[1].problem, /^stepUp does not render: \{d\} needs the cell's delta \(claude-fable-5-2 medium\)/);
  assert.match(column(row, 'start'), /^First and in loops/);
  assert.throws(() => kindPage(p, 'review'), /has no evidence, stepUp \(stepUp does not render: /);
  assert.equal(kindRow(p, 'no-such-kind'), null);
  // models --kind and check say what is missing and still print the rest.
  const dir = scratch();
  try {
    cpSync(MODELS, dir, { recursive: true, filter: (src) => !src.includes(`${join(MODELS, 'data')}`) && !src.includes(join(MODELS, 'research')) });
    writeFileSync(join(dir, 'picks.json'), JSON.stringify(p));
    const byKind = swarm(['models', '--kind', 'review'], { SWARM_MODELS_DIR: dir });
    assert.equal(byKind.status, 0, byKind.stderr);
    assert.match(byKind.stdout, /\n {2}Step up when a miss is costly: not shown \(stepUp does not render: .*\)\n/);
    assert.match(byKind.stdout, /\n {2}Evidence: not shown \(no evidence\)\n/);
    const checked = check("await agent('a', { kind: 'review' });", { env: { SWARM_MODELS_DIR: dir } });
    assert.equal(checked.status, 0);
    assert.match(checked.stderr, /kind review \(line 2\): Start here: First and in loops: .* Step up when a miss is costly: not shown \(stepUp does not render: /);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('swarm models --kind --json is what it was before the shared renderer', () => {
  const fixtures = join(ROOT, 'test', 'fixtures', 'models-v2');
  const json = swarm(['models', '--kind', 'review', '--json'], { SWARM_MODELS_DIR: fixtures });
  assert.equal(json.status, 0, json.stderr);
  // Recorded from main 2bfe40b's bin/swarm on the same fixture data.
  assert.equal(json.stdout, readFileSync(join(fixtures, 'models-kind-review.json'), 'utf8'));
});

// --- The scan's three states.

test('an option is known present, known absent or not determined; a spread, variable, computed key or wrapper is never absent', () => {
  const { ast } = parseScript(script([
    "await agent('a', { kind: 'review', model: 'gpt-6.1-sol' });",
    "await agent('b');",
    "await agent('c', opts);",
    "await agent('d', { ...opts, label: 'd' });",
    "await agent('e', { [key]: 'review' });",
    "const wrap = (p, o) => agent(p, o);",
    "await agent('f', { label: 'f' });",
  ].join('\n')));
  const calls = agentCalls(ast);
  assert.deepEqual(calls.map((c) => [c.line, c.form, c.open]), [[2, 'literal', false], [3, 'none', false], [4, 'dynamic', false], [5, 'literal', true], [6, 'literal', true], [7, 'dynamic', false], [8, 'literal', false]]);
  assert.deepEqual(calls.map((c) => optionOf(c, 'kind').state), ['present', 'absent', 'unknown', 'unknown', 'unknown', 'unknown', 'absent']);
  assert.deepEqual(literalChoices(calls[0].props.get('kind')), { values: ['review'], complete: true });
  // The model catalog's scan reads the same calls as before.
  assert.deepEqual(scanAgentModels(script("await agent('a', { kind: 'review', model: 'gpt-6.1-sol' });\nawait agent('b', { profile: 'x', model: 'm' });\nawait agent('c', { runner: r, model: 'm' });")), [{ line: 2, runner: null, model: 'gpt-6.1-sol' }]);
});

test('check advice: literal options give the kind\'s picks and pages; repeated calls are one line naming each', () => {
  const out = advise([
    "await agent('a', { kind: 'review' });",
    "await agent('b', { kind: 'review', readOnly: true });",
    "await agent('c', { kind: 'implement', isolation: 'worktree', helpers: true });",
    "await agent('d', { kind: 'implement', isolation: 'worktree' });",
    "await agent('e', { kind: 'review', readOnly: false, helpers: false });",
  ].join('\n'), { lead: 'claude' });
  assert.equal(out.filter((l) => l.startsWith('kind review')).length, 1);
  assert.match(out.find((l) => l.startsWith('kind review')), /^kind review \(lines 2, 3, 6\): Start here: First and in loops: .*Step up when a miss is costly: Final review .*plus Terra 6\.1 max\..* swarm --skill models review$/);
  assert.match(out.find((l) => l.startsWith('kind implement')), /^kind implement \(lines 4, 5\): /);
  assert.ok(out.includes('line 3: readOnly: swarm --skill readonly'), 'readOnly: false is not a use');
  assert.ok(out.includes("lines 4, 5: isolation: 'worktree': swarm --skill worktrees"));
  assert.ok(out.includes('line 4: helpers: swarm --skill helpers'));
  assert.ok(!out.some((l) => /no kind|not determined/.test(l)));
});

test('check advice: computed or spread options, a wrapper and a variable are not determined, never "no kind"', () => {
  const out = advise([
    "const opts = { kind: 'review' };",
    "await agent('a', opts);",
    "await agent('b', { ...opts, label: 'b' });",
    "await agent('c', { [k]: 'review' });",
    "const run = (p, o) => agent(p, o);",
    "await agent('d', { kind: pick });",
    "await agent('e', { kind: x ? 'review' : y });",
  ].join('\n'));
  assert.deepEqual(out.filter((l) => /no kind/.test(l)), []);
  assert.match(out.find((l) => /not determined/.test(l)), /^lines 3, 4, 5, 6, 7, 8: options not written as a plain object .* not determined here, which is not the same as absent$/);
  // The review the last call can be is still pointed to.
  assert.match(out.find((l) => l.startsWith('kind review')), /^kind review \(line 8\): /);
});

test('check advice: a profile holds the runner, model and effort, so they are not determined; no runner page from it', () => {
  const out = advise("await agent('a', { profile: 'sol', kind: 'implement', effort: 'max' });\nawait agent('b', { profile: 'opus' });", { lead: 'claude' });
  assert.ok(out.includes('lines 2, 3: profile (its runner, model and effort are in the config, not determined here): swarm --skill profiles'));
  assert.ok(out.includes("line 3: agent() with no kind. Name the step's kind (plan, implement, large-repo, review, verify, research, extract, judge, synthesize, browser, general), then read its picks: swarm --skill models <kind>"));
  assert.ok(!out.some((l) => /runner (codex|claude)/.test(l)));
  assert.ok(!out.some((l) => /no measured pick names/.test(l)), 'no model is known, so nothing about it is said');
});

test('check advice: an unknown kind, an unknown or ignored option, browser with another kind, and the run\'s own flags ahead', () => {
  const out = advise([
    "await agent('a', { kind: 'coding', foo: 1, agentType: 'x' });",
    "await agent('b', { kind: big ? 'browser' : 'review', effort: 'high' });",
    "await agent('c', { kind: 'review', model: 'claude-opus-5-5', effort: 'max' });",
  ].join('\n'), { lead: 'claude' });
  assert.match(out[0], /^line 2: unknown option "foo": agent\(\) rejects it when the call runs\. Known: label, /);
  assert.equal(out[1], 'line 2: agentType has no effect in swarm: it is accepted so Claude Code scripts run, logged and ignored');
  assert.match(out[2], /^line 2: kind 'coding' is not a kind of work: agent\(\) rejects it when the call runs\. Kinds: plan, /);
  assert.equal(out[3], "line 3: one agent() is kind 'browser' or 'review': browser work runs at medium or lower, so give it its own agent at medium or lower and have the other judge its report");
  assert.equal(out[4], "line 3: kind 'browser' at high: browser work runs at medium or lower");
  assert.match(out[5], /^line 4: claude-opus-5-5 at max does not pay for kind 'review' /);
  assert.ok(!out.some((l) => l.startsWith('kind coding')));
});

test('check advice: another vendor\'s runner points to its page; the lead\'s own does not; an unknown lead names each', () => {
  const body = "await agent('a', { runner: 'agy', kind: 'review' });\nawait agent('b', { model: 'gpt-6.1-sol', kind: 'review' });\nawait agent('c', { model: 'claude-opus-5-5', kind: 'review' });";
  const asClaude = advise(body, { lead: 'claude' });
  assert.ok(asClaude.includes('line 2: runner agy, where the lead runs claude: swarm --skill agy'));
  assert.ok(asClaude.includes('line 3: runner codex, where the lead runs claude: swarm --skill codex'));
  assert.ok(!asClaude.some((l) => /swarm --skill claude/.test(l)));
  const unknown = advise(body, { lead: null });
  assert.ok(unknown.includes("line 4: runner claude (the lead's runner is not determined): swarm --skill claude"));
  // Promise.all and failures() point to the resume and outcomes pages. Every page named is a route.
  const more = advise("await Promise.all([agent('a', { kind: 'plan' })]);\nreturn failures();");
  assert.ok(more.includes('line 2: Promise.all: swarm --skill resume'));
  assert.ok(more.includes('line 3: failures(): swarm --skill outcomes'));
  const every = adviseScript(script(`${body}\nawait agent('d', { readOnly: true, isolation: 'worktree', helpers: 1, profile: 'p', tier: 'fast', accounts: ['x'], permissions: 'bypass', stallMs: 1, toolStallMs: 1 });\nawait Promise.race([]);\nfailures();`), { lead: 'muse' });
  for (const { command } of every) {
    const route = command?.match(/^swarm --skill (\S+)(?: (\S+))?$/);
    if (!route) continue;
    if (route[1] === 'models') assert.ok(!route[2] || route[2] === '<kind>' || KINDS.includes(route[2]), command);
    else assert.ok(TOPICS.includes(route[1]), command);
  }
});

test('check advice: with no model data each kind says so and names its lookup; nothing is refused', () => {
  assert.deepEqual(advise("await agent('a', { kind: 'review', effort: 'max', model: 'claude-opus-5-5' });", { picks: null, lead: 'claude' }),
    ["kind review (line 2): no model picks to show here (models/picks.json is missing, unreadable or has no review row); every pick with its role: swarm --skill models review"]);
  const out = check("await agent('a', { kind: 'review' });", { env: { SWARM_MODELS_DIR: join(ROOT, 'no-such-folder') } });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stderr, /\n- kind review \(line 2\): no model picks to show here .*: swarm --skill models review\n/);
});

// --- swarm check's output.

test('swarm check: stdout is the same JSON, advice is on stderr after the existing flagged lines, and an unknown model is flagged as before', () => {
  const plain = check("await agent('a', { kind: 'review' });");
  assert.equal(plain.status, 0, plain.stderr);
  assert.equal(plain.stdout, '{"ok":true,"name":"t","description":"d","whenToUse":null,"phases":[]}\n');
  assert.match(plain.stderr, /^swarm check: advice, not a gate \(nothing here stops a run; check reads agent\(\) calls written with plain options and runs nothing\):\n- kind review /);
  const unknown = check("await agent('a', { kind: 'review', model: 'gpt-9-nope' });");
  assert.equal(unknown.status, 0);
  const json = JSON.parse(unknown.stdout);
  assert.deepEqual(Object.keys(json), ['ok', 'name', 'description', 'whenToUse', 'phases', 'flagged']);
  assert.match(json.flagged[0], /^line 2: flagged: .*gpt-9-nope/);
  assert.ok(unknown.stderr.startsWith(`${json.flagged[0]}\n`), 'the catalog\'s flag still comes first');
  // No agent() at all: no advice.
  const none = check('return 1;');
  assert.equal(none.stderr, '');
  assert.equal(none.stdout, '{"ok":true,"name":"t","description":"d","whenToUse":null,"phases":[]}\n');
});

test('swarm check: fatal errors and their exit codes are unchanged, with no advice after them', () => {
  for (const [body, error] of [
    [script("const x = Date.now();\nawait agent('a', { kind: 'review' });"), 'swarm: unavailable in workflow scripts (breaks resume): line 2: Date.now. Pass the value in through args, or get it from an agent.\n'],
    ["export const meta = { name: 'a' };\nagent('x');\n", 'swarm: meta.description is required and must be a non-empty string\n'],
    [script("agent('x', { kind: "), 'swarm: syntax error: Unexpected token (3:0)\n'],
  ]) {
    const out = check(body);
    assert.equal(out.status, 1);
    assert.equal(out.stdout, '');
    assert.equal(out.stderr, error);
  }
  const missing = swarm(['check', join(ROOT, 'no-such-script.js')]);
  assert.equal(missing.status, 1);
  assert.equal(missing.stderr, `swarm: no such script: ${join(ROOT, 'no-such-script.js')}\n`);
});

test('swarm check: advice stops at about 5,000 bytes on whole lines, counts the rest and names how to see them; --all prints every line', () => {
  const body = KINDS.map((k, i) => `await agent('s${i}', { kind: '${k}', readOnly: true });`).join('\n');
  const bounded = check(body);
  assert.equal(bounded.status, 0, bounded.stderr);
  assert.ok(Buffer.byteLength(bounded.stderr) <= ADVICE_BYTES, `${Buffer.byteLength(bounded.stderr)} bytes`);
  const all = check(body, { args: ['--all'] });
  assert.equal(all.status, 0, all.stderr);
  assert.equal(all.stdout, bounded.stdout);
  const every = all.stderr.split('\n').filter((l) => l.startsWith('- '));
  const shown = bounded.stderr.split('\n').filter((l) => l.startsWith('- '));
  assert.equal(every.length, KINDS.length + 1);
  assert.ok(shown.length < every.length);
  assert.deepEqual(shown, every.slice(0, shown.length), 'whole lines, in order: none is cut');
  const rest = every.length - shown.length;
  assert.match(bounded.stderr, new RegExp(`\\n${rest} more line\\(s\\) of advice not shown: swarm check --all \\S+s\\.js prints every one; or swarm --skill models \\S+`));
  // The renderer itself: a tiny limit still prints the head and the count, never part of a line.
  const items = [{ text: 'a'.repeat(50), command: 'swarm --skill api' }, { text: 'b', command: null }];
  assert.equal(renderAdvice(items, { limit: 10, path: 'x.js' }), `${renderAdvice([], {})}swarm check: advice, not a gate (nothing here stops a run; check reads agent() calls written with plain options and runs nothing):\n2 more line(s) of advice not shown: swarm check --all x.js prints every one; or swarm --skill api\n`);
  assert.equal(renderAdvice(items, { limit: null }).split('\n').length, 4);
});
