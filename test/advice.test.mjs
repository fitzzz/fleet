// One renderer for a kind's picks, and fleet check's advice (D118, merge 4). Every view of a kind's picks
// (`fleet --skill models <kind>`, `fleet models --kind <kind>`, `fleet check`) prints the guide's own words for each
// column, so the roles and their order survive. fleet check reads the script without running it and adds advice on
// stderr: never a refusal, never a change to its stdout JSON or to its fatal errors.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ADVICE_BYTES, adviseScript, literalChoices, optionOf, renderAdvice } from '../src/advice.mjs';
import { KINDS } from '../src/kinds.mjs';
import { agentCalls, literalText, parseScript, scanAgentModels } from '../src/meta.mjs';
import { currentPicks, kindPage, kindRow } from '../src/model-guide.mjs';
import { readCatalog } from '../src/models.mjs';
import { TOPICS } from '../src/skill-pages.mjs';
import { newest } from '../src/successors.mjs';
import { tempDir } from './tmp.mjs';

const ROOT = join(import.meta.dirname, '..');
const FLEET = join(ROOT, 'bin', 'fleet');
const MODELS = join(ROOT, 'models');
const PICKS = JSON.parse(readFileSync(join(MODELS, 'picks.json'), 'utf8'));
const CATALOG = readCatalog(join(MODELS, 'catalog.json'));
const scratch = () => tempDir('adv');

const fleet = (args, env = {}) => {
  const childEnv = { ...process.env, FLEET_MODELS_DIR: MODELS, ...env };
  for (const name of ['MUSE_SESSION_ID', 'FLEET_MODEL_CATALOG']) delete childEnv[name];
  return spawnSync(FLEET, args, { env: childEnv, encoding: 'utf8', cwd: ROOT });
};
const META = "export const meta = { name: 't', description: 'd' };\n";
const script = (body) => `${META}${body}\n`;
// fleet check on a script written to a scratch folder: { status, stdout, stderr, path }.
function check(body, { env = {}, args = [] } = {}) {
  const dir = scratch();
  const path = join(dir, 's.js');
  writeFileSync(path, typeof body === 'string' && body.startsWith('export') ? body : script(body));
  try {
    return { ...fleet(['check', ...args, path], env), path };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const advise = (body, opts = {}) => adviseScript(script(body), { picks: PICKS, catalog: CATALOG, ...opts }).map((x) => x.text);
const column = (row, col) => row.columns.find((c) => c.col === col).text;

// --- One renderer.

test('one renderer: the review row keeps "First and in loops" and the final pair, in order, in all three views', () => {
  const measures = JSON.parse(readFileSync(join(MODELS, 'measures.json'), 'utf8'));
  const shown = currentPicks(PICKS, CATALOG, measures);
  const review = shown.kinds.find((k) => k.kind === 'review');
  const row = kindRow(shown, 'review');
  const first = review.start.cells[0];
  const label = ({ model, effort }) => `\`${model}\` ${effort}`;
  const [stepUp, finalCodex, finalClaude] = review.stepUp.cells.map(label);
  assert.deepEqual(row.missing, []);
  assert.ok(column(row, 'start').startsWith(`First and in loops: ${label(first)}`));
  const step = column(row, 'stepUp');
  assert.ok(step.startsWith(`One level: ${stepUp} `));
  const final = step.slice(step.indexOf('Final review (merge, or for a person):'));
  assert.ok(final.startsWith(`Final review (merge, or for a person): both ${finalCodex}`));
  assert.ok(final.includes(` and ${finalClaude} `));
  const page = fleet(['--skill', 'models', 'review']);
  assert.equal(page.status, 0, page.stderr);
  const byKind = fleet(['models', '--kind', 'review']);
  assert.equal(byKind.status, 0, byKind.stderr);
  const checked = check("await agent('a diff', { kind: 'review' });");
  assert.equal(checked.status, 0, checked.stderr);
  for (const [name, text] of [['--skill models review', page.stdout], ['models --kind review', byKind.stdout], ['check', checked.stderr]]) {
    const start = text.indexOf(column(row, 'start'));
    const step = text.indexOf(column(row, 'stepUp'));
    assert.ok(start >= 0 && step > start, `${name}: the start, then the step up with its pair, in the guide's words`);
  }
  // models --kind: the guide's words first, then each pick's cell as before; its title and order are the guide's.
  const lines = byKind.stdout.split('\n');
  assert.match(lines[0], /^Picks for review \(.*picks\.json, data of \d{4}-\d\d-\d\d\):$/);
  assert.deepEqual(lines.slice(1, 6).map((l) => l.split(':')[0].trim()), ['Start here', 'Step up when a miss is costly', 'Cheaper, for routine or bulk', 'Does not pay', 'Evidence, strong']);
  assert.equal(lines[6], "Each pick's cell:");
  assert.ok(lines[7].startsWith(`  Start here: ${first.model} ${first.effort}`));
  assert.ok(lines[7].endsWith(`(${first.board})`));
});

test('one renderer: large-repo\'s steering audit comes before its second pass, and a named exception keeps its words', () => {
  // The picks as check prints them, each moved to the newest model of its line (D132), except a cell that keeps its model (D134: large-repo keeps Sol 6.1).
  const shown = currentPicks(PICKS, CATALOG);
  const large = column(kindRow(shown, 'large-repo'), 'stepUp');
  assert.match(large, /^The steering audit: `gpt-6\.1-sol` max TR .*; a second pass `gpt-6\.1-terra` max .*the lead reconciles them/);
  const research = column(kindRow(shown, 'research'), 'stepUp');
  const opus = newest(CATALOG, 'claude', 'claude-opus-5-5');
  assert.ok(research.includes(`Effort keeps paying here, so for the one report the person reads \`${opus}\` xhigh`));
  const checked = check("await agent('a', { kind: 'large-repo' });\nawait agent('b', { kind: 'research' });");
  for (const text of [large, research]) {
    assert.ok(checked.stderr.includes(text), 'check prints the column whole');
    assert.ok(fleet(['models', '--kind', 'large-repo']).stdout.includes(large));
  }
  assert.ok(fleet(['models', '--kind', 'research']).stdout.includes(`  Step up when a miss is costly: ${research}\n`));
});

test('one renderer: a part missing or not renderable is named in every view, never shown as empty', () => {
  const p = structuredClone(PICKS);
  const review = p.kinds.find((k) => k.kind === 'review');
  delete review.evidence;
  review.stepUp.cells[0] = { model: review.stepUp.cells[0].model, effort: review.stepUp.cells[0].effort };
  const row = kindRow(p, 'review');
  assert.deepEqual(row.missing, ['evidence', 'stepUp']);
  assert.equal(row.evidence.problem, 'no evidence');
  assert.match(row.columns[1].problem, /^stepUp does not render: \{d\} needs the cell's delta \(gpt-6\.2-sol high\)/);
  assert.match(column(row, 'start'), /^First and in loops/);
  assert.throws(() => kindPage(p, 'review'), /has no evidence, stepUp \(stepUp does not render: /);
  assert.equal(kindRow(p, 'no-such-kind'), null);
  // models --kind and check say what is missing and still print the rest.
  const dir = scratch();
  try {
    cpSync(MODELS, dir, { recursive: true, filter: (src) => !src.includes(`${join(MODELS, 'data')}`) && !src.includes(join(MODELS, 'research')) });
    writeFileSync(join(dir, 'picks.json'), JSON.stringify(p));
    const byKind = fleet(['models', '--kind', 'review'], { FLEET_MODELS_DIR: dir });
    assert.equal(byKind.status, 0, byKind.stderr);
    assert.match(byKind.stdout, /\n {2}Step up when a miss is costly: not shown \(stepUp does not render: .*\)\n/);
    assert.match(byKind.stdout, /\n {2}Evidence: not shown \(no evidence\)\n/);
    const checked = check("await agent('a', { kind: 'review' });", { env: { FLEET_MODELS_DIR: dir } });
    assert.equal(checked.status, 0);
    assert.match(checked.stderr, /kind review \(line 2\): Start here: First and in loops: .* Step up when a miss is costly: not shown \(stepUp does not render: /);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('fleet models --kind --json is what it was before the shared renderer', () => {
  const fixtures = join(ROOT, 'test', 'fixtures', 'models-v2');
  const json = fleet(['models', '--kind', 'review', '--json'], { FLEET_MODELS_DIR: fixtures });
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
    "await agent(...a);",
    "await agent('g', ...a);",
    "await agent('h', { kind: 'nope', ...o });",
    "await agent('i', { ...o, kind: 'review' });",
    "await agent('j', { kind: 'nope', [k]: 1, kind: 'plan' });",
  ].join('\n')));
  const calls = agentCalls(ast);
  assert.deepEqual(calls.map((c) => [c.line, c.form, c.open]), [[2, 'literal', false], [3, 'none', false], [4, 'dynamic', false], [5, 'literal', true], [6, 'literal', true], [7, 'dynamic', false], [8, 'literal', false], [9, 'dynamic', false], [10, 'dynamic', false], [11, 'literal', true], [12, 'literal', true], [13, 'literal', true]]);
  assert.deepEqual(calls.map((c) => optionOf(c, 'kind').state), ['present', 'absent', 'unknown', 'unknown', 'unknown', 'unknown', 'absent', 'unknown', 'unknown', 'unknown', 'present', 'present']);
  // A later spread or computed key can overwrite a name written before it; one written after the last of them stands.
  assert.equal(literalText(calls[10].props.get('kind')), 'review');
  assert.equal(literalText(calls[11].props.get('kind')), 'plan');
  assert.deepEqual([...calls[9].keys], ['kind']);
  assert.deepEqual(literalChoices(calls[0].props.get('kind')), { values: ['review'], complete: true });
  // The model catalog's scan reads the same calls as before.
  assert.deepEqual(scanAgentModels(script("await agent('a', { kind: 'review', model: 'gpt-6.1-sol' });\nawait agent('b', { profile: 'x', model: 'm' });\nawait agent('c', { runner: r, model: 'm' });")), [{ line: 2, runner: null, model: 'gpt-6.1-sol' }]);
  // ...and, as on main, a repeated name is read at its first property, so check's `flagged` and run's catalog lines
  // are what they were (the advice reads what the call sees: the last).
  assert.deepEqual(scanAgentModels(script("await agent('a', { model: 'gpt-9-nope', model: 'gpt-6.1-sol', runner: 'codex', runner: 'claude' });")), [{ line: 2, runner: 'codex', model: 'gpt-9-nope' }]);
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
  assert.match(out.find((l) => l.startsWith('kind review')), /^kind review \(lines 2, 3, 6\): Start here: First and in loops: .*Step up when a miss is costly: One level: .*Final review .*both `gpt-6\.2-astra` high.* and `claude-fable-5-2` medium .* fleet --skill models review$/);
  assert.match(out.find((l) => l.startsWith('kind implement')), /^kind implement \(lines 4, 5\): /);
  assert.ok(out.includes('line 3: readOnly: fleet --skill readonly'), 'readOnly: false is not a use');
  assert.ok(out.includes("lines 4, 5: isolation: 'worktree': fleet --skill worktrees"));
  assert.ok(out.includes('line 4: helpers: fleet --skill helpers'));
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
    "await agent(...a);",
    "const w = (p, kind) => agent(p, { kind });",
    "await agent('f', { kind: 'nope', ...args.options });",
  ].join('\n'));
  assert.deepEqual(out.filter((l) => /no kind|nope/.test(l)), []);
  assert.match(out.find((l) => /not determined/.test(l)), /^lines 3, 4, 5, 6, 7, 8, 9, 10 and 1 more: options or a kind not written out \(a variable, a spread, a computed key, a call's result, or a kind that is not a plain string\): .* not determined here, which is not the same as absent$/);
  // The review the last call can be is still pointed to.
  assert.match(out.find((l) => l.startsWith('kind review')), /^kind review \(line 8\): /);
});

test('check advice: a profile holds the runner, model and effort, so they are not determined; no runner page from it', () => {
  // A profile holds no kind (resolveProfile reads runner, model, effort, tier and permissions), so line 3 has none.
  const out = advise("await agent('a', { profile: 'sol', kind: 'implement', effort: 'max' });\nawait agent('b', { profile: 'opus' });\nawait agent('c', { profile: 'opus', runner: 'agy', kind: 'review' });\nawait agent('d', { ...o, runner: 'agy', kind: 'review' });", { lead: 'claude' });
  assert.ok(out.includes("line 4: runner has no effect beside a profile: the profile's own runner is the one used"));
  assert.ok(!out.some((l) => /runner agy/.test(l)), 'the runner beside a profile, or beside a spread that may hold one, is not claimed');
  assert.ok(out.includes('lines 2, 3, 4: profile (its runner, model and effort are in the config, not determined here): fleet --skill profiles'));
  assert.ok(out.includes("line 3: agent() with no kind. Name the step's kind (plan, implement, large-repo, review, verify, research, extract, judge, synthesize, browser, general), then read its picks: fleet --skill models <kind>"));
  assert.ok(!out.some((l) => /runner (codex|claude)/.test(l)));
  assert.ok(!out.some((l) => /no measured pick names/.test(l)), 'no model is known, so nothing about it is said');
});

test('check advice: an unknown kind, an unknown or ignored option, browser with another kind, and the run\'s own flags ahead', () => {
  const out = advise([
    "await agent('a', { kind: 'coding', foo: 1, agentType: 'x' });",
    "await agent('b', { kind: big ? 'browser' : 'review', effort: 'high' });",
    "await agent('c', { kind: 'review', model: 'claude-opus-5-5', effort: 'max' });",
    "await agent('d', { kind: ['browser', 'review'] });",
    "await agent('e', { kind: c ? 'nope' : 'plan' });",
    `await agent('f', { kind: '${'x'.repeat(300)}' });`,
  ].join('\n'), { lead: 'claude' });
  assert.match(out[0], /^line 2: unknown option "foo": agent\(\) rejects it when the call runs\. Known: label, /);
  assert.equal(out[1], 'line 2: agentType has no effect in fleet: it is accepted so Claude Code scripts run, logged and ignored');
  assert.match(out[2], /^line 2: kind 'coding' is not a kind of work: agent\(\) rejects it when the call runs\. Kinds: plan, /);
  // A choice is one kind per call: no "one agent is both" for it, only the run's flag for browser at high.
  assert.equal(out[3], "line 3: kind 'browser' at high: browser work runs at medium or lower");
  assert.match(out[4], /^line 4: claude-opus-5-5 at max does not pay for kind 'review' /);
  // A list names both on one agent, and agent() rejects a list.
  assert.equal(out[5], "line 5: kind is a list ('browser', 'review'): agent() takes one kind and rejects a list when the call runs");
  assert.equal(out[6], "line 5: one agent() is asked to be kind 'browser' and 'review': browser work runs at medium or lower, so give it its own agent at medium or lower and have another judge its report");
  assert.match(out[7], /^line 6: kind 'nope' is not a kind of work: agent\(\) rejects it if that is the value when the call runs\. /);
  assert.match(out[8], new RegExp(`^line 7: kind '${'x'.repeat(40)}\\.\\.\\. \\(300 characters\\)' is not a kind of work`));
  assert.ok(!out.some((l) => /^kind (coding|nope)/.test(l)));
  assert.ok(!out.some((l) => /one agent\(\) is asked/.test(l) && l.startsWith('line 3')));
  assert.ok(out.some((l) => l.startsWith('kind browser (lines 3, 5)')));
});

test('check advice: another vendor\'s runner points to its page; the lead\'s own does not; an unknown lead names each', () => {
  const body = "await agent('a', { runner: 'agy', kind: 'review' });\nawait agent('b', { model: 'gpt-6.1-sol', kind: 'review' });\nawait agent('c', { model: 'claude-opus-5-5', kind: 'review' });";
  const asClaude = advise(body, { lead: 'claude' });
  assert.ok(asClaude.includes('line 2: runner agy, where the lead runs claude: fleet --skill agy'));
  assert.ok(asClaude.includes('line 3: runner codex, where the lead runs claude: fleet --skill codex'));
  assert.ok(!asClaude.some((l) => /fleet --skill claude/.test(l)));
  const unknown = advise(body, { lead: null });
  assert.ok(unknown.includes("line 4: runner claude (the lead's runner is not determined): fleet --skill claude"));
  // Promise.all and failures() point to the resume and outcomes pages. Every page named is a route.
  const more = advise("await Promise.all([agent('a', { kind: 'plan' })]);\nreturn failures();");
  assert.ok(more.includes('line 2: Promise.all: fleet --skill resume'));
  assert.ok(more.includes('line 3: failures(): fleet --skill outcomes'));
  const every = adviseScript(script(`${body}\nawait agent('d', { readOnly: true, isolation: 'worktree', helpers: 1, profile: 'p', tier: 'fast', accounts: ['x'], permissions: 'bypass', stallMs: 1, toolStallMs: 1 });\nawait Promise.race([]);\nfailures();`), { lead: 'muse' });
  for (const { command } of every) {
    const route = command?.match(/^fleet --skill (\S+)(?: (\S+))?$/);
    if (!route) continue;
    if (route[1] === 'models') assert.ok(!route[2] || route[2] === '<kind>' || KINDS.includes(route[2]), command);
    else assert.ok(TOPICS.includes(route[1]), command);
  }
});

test('check advice: with no model data each kind says so and names its lookup; nothing is refused', () => {
  assert.deepEqual(advise("await agent('a', { kind: 'review', effort: 'max', model: 'claude-opus-5-5' });", { picks: null, lead: 'claude' }),
    ["kind review (line 2): no model picks to show here (models/picks.json is missing, unreadable or has no review row, so fleet --skill models review cannot show them either); the guide's picks for every kind, as last written: fleet --skill models"]);
  const out = check("await agent('a', { kind: 'review' });", { env: { FLEET_MODELS_DIR: join(ROOT, 'no-such-folder') } });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stderr, /\n- kind review \(line 2\): no model picks to show here .*: fleet --skill models\n/);
});

// --- fleet check's output.

test('fleet check: stdout is the same JSON, advice is on stderr after the existing flagged lines, and an unknown model is flagged as before', () => {
  const plain = check("await agent('a', { kind: 'review' });");
  assert.equal(plain.status, 0, plain.stderr);
  assert.equal(plain.stdout, '{"ok":true,"name":"t","description":"d","whenToUse":null,"phases":[]}\n');
  assert.match(plain.stderr, /^fleet check: advice, not a gate \(nothing here stops a run; check reads agent\(\) calls written with plain options and runs nothing\):\n- kind review /);
  const unknown = check("await agent('a', { kind: 'review', model: 'gpt-9-nope' });");
  assert.equal(unknown.status, 0);
  const json = JSON.parse(unknown.stdout);
  assert.deepEqual(Object.keys(json), ['ok', 'name', 'description', 'whenToUse', 'phases', 'flagged']);
  assert.match(json.flagged[0], /^line 2: flagged: .*gpt-9-nope/);
  assert.match(unknown.stderr, new RegExp(`^fleet check: advice, not a gate [^\\n]*\\n- ${json.flagged[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n`), 'the catalog\'s flag still comes first');
  // One model named in many calls: stdout keeps every flag, stderr one line naming the calls, inside the bound.
  const many = check(Array.from({ length: 100 }, (_, i) => `await agent('a${i}', { kind: 'review', model: 'gpt-9-nope' });`).join('\n'));
  assert.equal(many.status, 0, many.stderr);
  assert.equal(JSON.parse(many.stdout).flagged.length, 100);
  assert.ok(Buffer.byteLength(many.stderr) <= ADVICE_BYTES, `${Buffer.byteLength(many.stderr)} bytes`);
  assert.equal(many.stderr.split('\n').filter((l) => /gpt-9-nope/.test(l)).length, 1);
  assert.match(many.stderr, /\n- lines 2, 3, 4, 5, 6, 7, 8, 9 and 92 more: flagged: .*gpt-9-nope/);
  // No agent() at all: no advice.
  const none = check('return 1;');
  assert.equal(none.stderr, '');
  assert.equal(none.stdout, '{"ok":true,"name":"t","description":"d","whenToUse":null,"phases":[]}\n');
});

test('fleet check: fatal errors and their exit codes are unchanged, with no advice after them', () => {
  for (const [body, error] of [
    [script("const x = Date.now();\nawait agent('a', { kind: 'review' });"), 'fleet: unavailable in workflow scripts (breaks resume): line 2: Date.now. Pass the value in through args, or get it from an agent.\n'],
    ["export const meta = { name: 'a' };\nagent('x');\n", 'fleet: meta.description is required and must be a non-empty string\n'],
    [script("agent('x', { kind: "), 'fleet: syntax error: Unexpected token (3:0)\n'],
  ]) {
    const out = check(body);
    assert.equal(out.status, 1);
    assert.equal(out.stdout, '');
    assert.equal(out.stderr, error);
  }
  const missing = fleet(['check', join(ROOT, 'no-such-script.js')]);
  assert.equal(missing.status, 1);
  assert.equal(missing.stderr, `fleet: no such script: ${join(ROOT, 'no-such-script.js')}\n`);
});

test('fleet check: advice stops at about 5,000 bytes on whole lines, counts the rest and names how to see them; --all prints every line', () => {
  const body = `${KINDS.map((k, i) => `await agent('s${i}', { kind: '${k}', readOnly: true });`).join('\n')}\nawait agent('none', { label: 'x' });`;
  const bounded = check(body);
  assert.equal(bounded.status, 0, bounded.stderr);
  assert.ok(Buffer.byteLength(bounded.stderr) <= ADVICE_BYTES, `${Buffer.byteLength(bounded.stderr)} bytes`);
  const all = check(body, { args: ['--all'] });
  assert.equal(all.status, 0, all.stderr);
  assert.equal(all.stdout, bounded.stdout);
  const every = all.stderr.split('\n').filter((l) => l.startsWith('- '));
  const shown = bounded.stderr.split('\n').filter((l) => l.startsWith('- '));
  assert.equal(every.length, KINDS.length + 2);
  assert.ok(shown.length < every.length);
  assert.ok(shown.every((l) => every.includes(l)), 'whole lines: none is cut');
  assert.deepEqual(shown, every.filter((l) => shown.includes(l)), 'in order');
  // The step with no kind comes before the kinds' picks, so it is shown however many kinds there are.
  assert.match(shown[0], /^- line 13: agent\(\) with no kind\. /);
  const rest = every.length - shown.length;
  assert.match(bounded.stderr, new RegExp(`\\n${rest} more line\\(s\\) of advice not shown: fleet check --all \\S+s\\.js prints every one; or fleet --skill models \\S+`));
  // The renderer itself: a tiny limit still prints the head and the count, never part of a line.
  const items = [{ text: 'a'.repeat(50), command: 'fleet --skill api' }, { text: 'b', command: null }];
  assert.equal(renderAdvice(items, { limit: 10, path: 'x.js' }), `${renderAdvice([], {})}fleet check: advice, not a gate (nothing here stops a run; check reads agent() calls written with plain options and runs nothing):\n2 more line(s) of advice not shown: fleet check --all x.js prints every one; or fleet --skill api\n`);
  assert.equal(renderAdvice(items, { limit: null }).split('\n').length, 4);
  // A line too long to fit does not hide the shorter ones after it.
  const head = renderAdvice([{ text: 'x', command: null }], { limit: null }).split('\n')[0];
  const skipped = renderAdvice([{ text: 'a'.repeat(400), command: null }, { text: 'b', command: null }], { limit: Buffer.byteLength(head) + 150, path: 'x.js' });
  assert.equal(skipped, `${head}\n- b\n1 more line(s) of advice not shown: fleet check --all x.js prints every one\n`);
  // The path in the closing line is one shell word to copy, and a long one is not printed.
  const tailOf = (path) => renderAdvice(items, { limit: 10, path }).split('\n').at(-2);
  assert.match(tailOf('./my workflow.js'), /--all '\.\/my workflow\.js' prints/);
  assert.match(tailOf("it's;rm -rf x.js"), /--all 'it'\\''s;rm -rf x\.js' prints/);
  assert.match(tailOf('-x.js'), /--all \.\/-x\.js prints/);
  assert.match(tailOf(`${'./'.repeat(500)}x.js`), /--all <the script's path> prints/);
});

test('check advice (D138): xhigh or max with no kind, and four or more agents on one model at xhigh or max in one parallel() or pipeline()', () => {
  const out = advise([
    "const KINDS = ['a', 'b', 'c', 'd', 'e'];",
    "await parallel(KINDS.map((k) => () => agent(k, { model: 'claude-fable-5-2', effort: 'xhigh' })));",
    "await pipeline(['a', 'b', 'c', 'd'], (k) => agent(k, { kind: 'plan', model: 'claude-fable-5-2', effort: 'high' }), (v, k) => agent(k, { kind: 'verify', runner: 'codex', model: 'gpt-6.1-terra', effort: 'max' }));",
    "await parallel([() => agent('1', { kind: 'review', effort: 'max' }), () => agent('2', { kind: 'review', effort: 'max' }), () => agent('3', { kind: 'review', effort: 'max' })]);",
    "await parallel(list.map((k) => () => agent(k, { kind: 'review', model: 'claude-opus-5-5', effort: 'max' })));",
    "await parallel([1, 2, 3, 4].map((k) => () => agent('x', { kind: 'review', model: pick, effort: 'max' })));",
    "await parallel([1, 2, 3, 4].map((k) => () => agent('x', { kind: 'review', model: 'claude-opus-5-5', effort: 'medium' })));",
  ].join('\n'));
  assert.ok(out.includes("line 3: claude-fable-5-2 at xhigh with no kind; the guide cannot check it (name the step's kind: fleet --skill models)"), out.join('\n'));
  assert.ok(out.includes('line 3: 5 agents at xhigh at once on claude-fable-5-2 in one parallel(): re-pick for the smaller job (D136)'));
  // A pipeline's stage runs once per item; the stage at high is not counted.
  assert.ok(out.includes('line 4: 4 agents at max at once on gpt-6.1-terra in one pipeline(): re-pick for the smaller job (D136)'));
  assert.ok(!out.some((l) => /at high at once/.test(l)));
  // Three, items not written out, a model not written out, and medium: nothing.
  assert.equal(out.filter((l) => /at once on/.test(l)).length, 2);
  assert.ok(!out.some((l) => /^line [5-8]: .*at once/.test(l)));
  // A step with a kind is never "with no kind".
  assert.equal(out.filter((l) => /with no kind; the guide cannot check it/.test(l)).length, 1);
});
