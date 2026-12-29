// Every whole workflow in the website's guides, run with fake agents as it is printed: what it returns when all goes
// well, and when an agent gives nothing back. The only change is that agent() and agentDetail() put the fake agent's
// steps, chosen by the call's label, in front of the prompt.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { FAKE, finished, git, launch, project, returns } from './harness.mjs';

const TIMEOUT = { timeout: 180000 };
const GUIDES = join(import.meta.dirname, '..', 'site', 'src', 'guides');
const COMMITS = Symbol('commits');
const commits = (value) => ({ [COMMITS]: value });
// The script asks for this agent's result and gets a failure: its runner cannot be started.
const NOTHING = 'nothing';

const stepsOf = (value) => (value?.[COMMITS]
  ? returns(value[COMMITS], { writeFile: `${value[COMMITS]}.txt` }, { commit: value[COMMITS] })
  : returns(value));

function script(path, plan) {
  const code = readFileSync(join(GUIDES, path), 'utf8').replace(/\bagent(Detail)?\(/g, (_, detail) => (detail ? 'fakeDetail(' : 'fake('));
  const answers = Object.fromEntries(Object.entries(plan).map(([label, value]) => [label, value === NOTHING ? NOTHING : stepsOf(value)]));
  const prelude = `const PLAN = ${JSON.stringify(answers)};
const steps = (label) => { if (!(label in PLAN)) throw new Error('the test has no plan for ' + label); return PLAN[label]; };
const prompted = (prompt, opts) => 'SCENARIO<<' + JSON.stringify(steps(opts.label)) + '>> ' + prompt;
const placed = (opts) => (steps(opts.label) === ${JSON.stringify(NOTHING)} ? { ...opts, runner: 'broken' } : opts);
const fake = (prompt, opts) => agent(prompted(prompt, opts), placed(opts));
const fakeDetail = (prompt, opts) => agentDetail(prompted(prompt, opts), placed(opts));
`;
  const end = code.indexOf('};\n') + 3;
  return `${code.slice(0, end)}${prelude}${code.slice(end)}`;
}

function repository() {
  const fake = { kind: 'custom', command: [process.execPath, FAKE], args: [] };
  const p = project({ config: { runners: { codex: fake, agy: fake, broken: { kind: 'custom', command: ['/no/such/program'], args: [] } } } });
  git(p.work, 'init', '-q', '-b', 'main');
  writeFileSync(join(p.work, 'cart.js'), 'export const total = () => 0;\n');
  git(p.work, 'add', '-A');
  git(p.work, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'start');
  return p;
}

async function run(path, plan, args) {
  const end = await finished(await launch(repository(), script(path, plan), args ? ['--args', JSON.stringify(args)] : []));
  assert.equal(end.result.status, 'completed', `${path}: ${end.result.error ?? ''}`);
  return { value: end.result.value, labels: end.state.agents.map((agent) => agent.label).sort() };
}

test('three views: every answer is merged, and one that failed is named', TIMEOUT, async () => {
  const path = 'ultracode-across-models/three-views.js';
  const [all, two] = await Promise.all([
    run(path, { claude: 'a', codex: 'b', agy: 'c', merge: 'abc' }),
    run(path, { claude: 'a', codex: NOTHING, agy: 'c', merge: 'ac' }, { question: 'Why?' }),
  ]);
  assert.deepEqual(all, { value: { report: 'abc', failures: [] }, labels: ['agy', 'claude', 'codex', 'merge'] });
  assert.equal(two.value.report, 'ac');
  assert.deepEqual(two.value.failures.map(({ label }) => label), ['codex']);
});

test('implement and review: the fix runs only when there are problems, and nothing built ends the run', TIMEOUT, async () => {
  const path = 'claude-code-and-codex/implement-and-review.js';
  const args = { task: 'Add rate limiting to /login' };
  const [fixed, clean, idle] = await Promise.all([
    run(path, { implement: commits('limit'), review: { problems: ['no test'] }, fix: 'done' }, args),
    run(path, { implement: commits('limit'), review: { problems: [] } }, args),
    run(path, { implement: 'nothing to do' }, args),
  ]);
  assert.deepEqual(fixed.value.problems, ['no test']);
  assert.match(fixed.value.branch, /^fleet\//);
  assert.deepEqual(fixed.labels, ['fix', 'implement', 'review']);
  assert.deepEqual(clean.value.problems, []);
  assert.deepEqual(clean.labels, ['implement', 'review']);
  assert.deepEqual(idle.value, { failed: 'nothing was committed' });
});

test('build and integrate: the parts with a branch are merged, and the others are listed', TIMEOUT, async () => {
  const path = 'git-worktrees/build-and-integrate.js';
  const args = { parts: [{ name: 'api', task: 'Build the API.' }, { name: 'page', task: 'Build the page.' }] };
  const [both, one, none] = await Promise.all([
    run(path, { 'build:api': commits('api'), 'build:page': commits('page'), integrate: commits('whole') }, args),
    run(path, { 'build:api': commits('api'), 'build:page': 'nothing to do', integrate: commits('whole') }, args),
    run(path, { 'build:api': 'nothing to do', 'build:page': NOTHING }, args),
  ]);
  assert.deepEqual([both.value.report, both.value.missing], ['whole', []]);
  assert.match(both.value.branch, /^fleet\//);
  assert.deepEqual(one.value.missing, ['page']);
  assert.deepEqual(none.value, { failed: 'nothing was built' });
});

test('find and fix: each file has its result and branch, and one that fails doesn\'t stop the others', TIMEOUT, async () => {
  const { value } = await run('workflow-patterns/find-and-fix.js', {
    'find:cart.js': { bugs: ['total is wrong'] }, 'fix:cart.js': commits('fixed'), 'find:tax.js': { bugs: [] }, 'find:login.js': NOTHING,
  }, { files: ['cart.js', 'tax.js', 'login.js'] });
  const [cart, tax, login] = value.files;
  assert.equal(cart.result, 'fixed');
  assert.match(cart.branch, /^fleet\//);
  assert.deepEqual([tax, login], [{ file: 'tax.js', result: 'no bugs found', branch: null }, { file: 'login.js', result: null, branch: null }]);
  assert.deepEqual(value.failures.map(({ label }) => label), ['find:login.js']);
});

test('three angles: the report comes with the angles that are missing', TIMEOUT, async () => {
  const path = 'workflow-patterns/three-angles.js';
  const [all, some] = await Promise.all([
    run(path, { correctness: 'a', security: 'b', speed: 'c', merge: 'abc' }),
    run(path, { correctness: 'a', security: NOTHING, speed: 'c', merge: 'ac' }),
  ]);
  assert.deepEqual(all.value, { report: 'abc', missing: [] });
  assert.deepEqual(some.value, { report: 'ac', missing: ['security'] });
});

test('prove it wrong: two refutations sink the claim, and a missing check leaves it open', TIMEOUT, async () => {
  const path = 'workflow-patterns/prove-it-wrong.js';
  const args = { claim: 'total([]) is 0' };
  const yes = { refuted: false, why: 'it is' };
  const no = { refuted: true, why: 'it is not' };
  const [kept, sunk, open] = await Promise.all([
    run(path, { 'check:1': yes, 'check:2': no, 'check:3': yes }, args),
    run(path, { 'check:1': no, 'check:2': no, 'check:3': yes }, args),
    run(path, { 'check:1': yes, 'check:2': yes, 'check:3': NOTHING }, args),
  ]);
  assert.deepEqual([kept, sunk, open].map(({ value }) => value.holds), ['yes', 'no', 'not settled']);
  assert.equal(open.value.verdicts.length, 3);
});

test('blind judge: the winner is the entry behind the letter, and an entry that is missing ends it', TIMEOUT, async () => {
  const path = 'workflow-patterns/blind-judge.js';
  const args = { task: 'Name the button.' };
  const [x, y, missing] = await Promise.all([
    run(path, { claude: 'Save', codex: 'Keep', judge: { best: 'X', why: 'short' } }, args),
    run(path, { claude: 'Save', codex: 'Keep', judge: { best: 'Y', why: 'clear' } }, args),
    run(path, { claude: 'Save', codex: NOTHING }, args),
  ]);
  assert.deepEqual([x, y].map(({ value }) => value.winner.tool).sort(), ['claude', 'codex']);
  assert.equal(x.value.winner.text, { claude: 'Save', codex: 'Keep' }[x.value.winner.tool]);
  assert.deepEqual(missing.value, { failed: 'an entry is missing' });
});
