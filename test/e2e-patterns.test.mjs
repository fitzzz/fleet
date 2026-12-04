// Every complete example the skill prints, run against fake agents (D118, merge 4): each pattern page's code (its
// shared constants, then its example, the patterns page's pipeline included), the mixed-vendor script, and since merge
// 5 the core's example (bare `swarm --skill`), as `swarm --skill <page>` prints them. The only
// change is that agent() and agentDetail() go through a wrapper that puts the fake agent's scenario, chosen by the
// call's label, in front of the prompt. An agent the plan marks SKIP waits until the test runs `swarm skip` on it,
// so the example gets a real null from that call: the null cases are the ones a reader's script meets.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { renderPage, readSegments } from '../src/skill-pages.mjs';
import { FAKE, META, finished, git, launch, project, readState, returns, until } from './harness.mjs';

const TIMEOUT = { timeout: 180000 };
const ROOT = join(import.meta.dirname, '..');
const SEGS = readSegments(ROOT);
const SKIP = 'skip';
const hold = [{ status: 'idle' }, { status: 'working' }, { sleep: 600000 }];
// A plan entry that is the fake agent's own steps rather than a value to return.
const STEPS = Symbol('steps');
const steps = (list) => ({ [STEPS]: list });
const stepsOf = (value) => (value === SKIP ? hold : value?.[STEPS] ?? returns(value));

// The page's js blocks, as printed.
const blocks = (page) => [...renderPage(SEGS, page).matchAll(/```js\n([\s\S]*?)```/g)].map((m) => m[1]);

// The script a reader would run: the printed code, with agent() and agentDetail() given the plan's scenario by label.
function script(page, plan) {
  const code = blocks(page).join('\n').replace(/\bagent(Detail)?\(/g, (m, detail) => (detail ? 'fakeDetail(' : 'fake('));
  const prelude = `const PLAN = ${JSON.stringify(Object.fromEntries(Object.entries(plan).map(([label, value]) => [label, stepsOf(value)])))};
const scenario = (label) => { if (!(label in PLAN)) throw new Error('the test has no plan for ' + label); return 'SCENARIO<<' + JSON.stringify(PLAN[label]) + '>> '; };
const fake = (prompt, opts) => agent(scenario(opts.label) + prompt, opts);
const fakeDetail = (prompt, opts) => agentDetail(scenario(opts.label) + prompt, opts);
`;
  if (code.startsWith('export const meta')) {
    const end = code.indexOf('};\n') + 3;
    return `${code.slice(0, end)}${prelude}${code.slice(end)}`;
  }
  return `${META()}${prelude}${code}`;
}

// Merge 5 (D118): the core, what bare swarm --skill prints, has one complete example. It passes swarm check as printed,
// and runs against fake agents: both views come back, and a view that gives null is dropped and named by failures().
test('the core\'s example passes swarm check as printed, and runs: both answers, or one and the failure', TIMEOUT, async () => {
  const code = blocks('core');
  assert.equal(code.length, 1, 'the core prints one complete example');
  assert.match(code[0], /^export const meta = \{/);
  const p = fakes();
  const path = join(p.work, 'two-views.js');
  writeFileSync(path, code[0]);
  const checked = await p.run(['check', path]);
  assert.equal(checked.code, 0, checked.stderr);
  assert.equal(JSON.parse(checked.stdout).ok, true, checked.stdout);
  const both = await run('core', { 'view:claude': 'from claude', 'view:codex': 'from codex' }, { args: { question: 'Explain this.' }, p });
  assert.deepEqual(both.value, { answers: ['from claude', 'from codex'], failures: [] });
  // With no --args, args is null and the example falls back to its own question. A skipped view, either one, gives
  // null, which the example drops; a skip is not a failure, so failures() has nothing and only the count of answers
  // shows a view is missing. So the core says to claim full coverage only when nothing came back null (merge 5's
  // fixes, item 1).
  for (const [gone, kept, text] of [['view:codex', 'view:claude', 'from claude'], ['view:claude', 'view:codex', 'from codex']]) {
    const skipped = await run('core', { [kept]: text, [gone]: SKIP }, { args: null, p });
    assert.deepEqual(skipped.value, { answers: [text], failures: [] }, gone);
    // No lead terminal, so "notify":false: nothing is typed. The core's path to the end (item 4): swarm status names
    // the run dir, its end.txt is the end message (the models that ran, the skip, the summary command), and that
    // command writes the panel summary.
    assert.equal(skipped.launched.notify, false);
    const status = await p.run(['status', skipped.launched.runId]);
    assert.equal(status.code, 0, status.stderr);
    const runDir = /^run dir: (.+)$/m.exec(status.stdout)[1];
    assert.equal(runDir, skipped.launched.runDir);
    const end = readFileSync(join(runDir, 'end.txt'), 'utf8');
    assert.match(end, /^<fleet:end run="wf_\w+" status="completed"/);
    assert.match(end, /\nModels: \d+ /);
    assert.match(end, /<usage [^>]*\bskipped="1"/);
    const command = /^Write the panel summary: fleet (summary .+) "<plain answer to the request>"$/m.exec(end)[1].split(' ');
    const summary = await p.run([...command, 'One view answered; the other was skipped.']);
    assert.equal(summary.code, 0, summary.stderr);
    assert.equal(JSON.parse(readFileSync(join(runDir, 'summary.json'), 'utf8')).text, 'One view answered; the other was skipped.');
  }
  // A view whose runner cannot start fails: its slot is null, and failures() names it.
  const broken = project({ config: { runners: { codex: { kind: 'custom', command: [join(p.dir, 'no-such-program')], args: [] } }, profiles: { opus: { runner: 'claude' } } } });
  const failed = await run('core', { 'view:claude': 'from claude', 'view:codex': 'never' }, { args: null, p: broken });
  assert.deepEqual(failed.value.answers, ['from claude']);
  assert.deepEqual(failed.value.failures.map((f) => f.label), ['view:codex']);
});

// A project whose claude and codex runners, and the opus profile, are the fake agent.
const fakes = () => project({
  config: {
    runners: { codex: { kind: 'custom', command: [process.execPath, FAKE], args: [] } },
    profiles: { opus: { runner: 'claude' } },
  },
});

// Runs a page's example with a plan; skips each SKIP agent once it is working; returns the run's end.
async function run(page, plan, { args = {}, p = fakes() } = {}) {
  const launched = await launch(p, script(page, plan), args === null ? [] : ['--args', JSON.stringify(args)]);
  for (const label of Object.keys(plan).filter((l) => plan[l] === SKIP)) {
    const row = await until(() => readState(launched.runDir)?.agents.find((a) => a.label === label && a.state === 'working'), `${label} working`);
    const out = await p.run(['skip', launched.runId, String(row.index)]);
    assert.equal(out.code, 0, out.stderr);
  }
  const end = await finished(launched);
  assert.equal(end.result.status, 'completed', `${page}: ${end.result.error ?? ''}`);
  return { value: end.result.value, labels: end.state.agents.map((a) => a.label), launched };
}

test('every pattern example and the mixed-vendor script define the schemas they use, and nothing else is printed for them', () => {
  for (const page of ['patterns', 'classify-and-act', 'fanout-and-synthesize', 'adversarial-verification', 'generate-and-filter', 'tournament', 'loop-until-done', 'mixed-vendor']) {
    const code = blocks(page).join('\n');
    const named = [...code.matchAll(/schema: ([A-Z][A-Z_]*)\b/g)].map((m) => m[1]);
    assert.ok(named.length > 0, page);
    for (const name of named) assert.match(code, new RegExp(`\\bconst ${name} = `), `${page}: ${name}`);
    assert.doesNotMatch(code, /filter\(Boolean\)/, page);
  }
});

test('classify and act: the matching handler runs; a classifier that gives null ends with why', TIMEOUT, async () => {
  const args = { request: 'total() is wrong for an empty cart' };
  const ok = await run('classify-and-act', { classify: { kind: 'bug', reason: 'it is wrong' }, 'handle:bug': 'Return 0 for an empty list.' }, { args });
  assert.deepEqual(ok.value, { classification: { kind: 'bug', reason: 'it is wrong' }, answer: 'Return 0 for an empty list.' });
  const none = await run('classify-and-act', { classify: SKIP }, { args });
  assert.deepEqual(none.value, { failed: 'the classifier returned nothing' });
});

test('fanout and synthesize: every angle merged; an angle that gives null is named as missing', TIMEOUT, async () => {
  const plan = { 'review:correctness': { findings: ['a'] }, 'review:input validation': { findings: ['b'] }, 'review:readability': { findings: [] }, synthesize: { bullets: ['one'] } };
  const ok = await run('fanout-and-synthesize', plan);
  assert.deepEqual(ok.value, { merged: { bullets: ['one'] }, missing: [] });
  const one = await run('fanout-and-synthesize', { ...plan, 'review:input validation': SKIP });
  assert.deepEqual(one.value, { merged: { bullets: ['one'] }, missing: ['input validation'] });
  const noMerge = await run('fanout-and-synthesize', { ...plan, synthesize: SKIP });
  assert.deepEqual(noMerge.value, { failed: 'the merge returned nothing', reviews: [{ angle: 'correctness', findings: ['a'] }, { angle: 'input validation', findings: ['b'] }, { angle: 'readability', findings: [] }], missing: [] });
  const all = await run('fanout-and-synthesize', { 'review:correctness': SKIP, 'review:input validation': SKIP, 'review:readability': SKIP });
  assert.deepEqual(all.value, { failed: 'no reviewer returned anything', missing: ['correctness', 'input validation', 'readability'] });
  assert.ok(!all.labels.includes('synthesize'));
});

test('adversarial verification: two refutations sink it, it survives only on every verdict; a missing verdict is carried and leaves it open', TIMEOUT, async () => {
  const claim = { claim: 'total([]) is 0', input: '[]' };
  const held = { refuted: false, why: 'it is 0' };
  const refuted = { refuted: true, why: 'it threw' };
  const ok = await run('adversarial-verification', { claim, 'verify:0': held, 'verify:1': refuted, 'verify:2': held });
  assert.deepEqual(ok.value, { claim, verdicts: [held, refuted, held], missing: 0, survived: true });
  const down = await run('adversarial-verification', { claim, 'verify:0': refuted, 'verify:1': refuted, 'verify:2': held });
  assert.equal(down.value.survived, false);
  const split = await run('adversarial-verification', { claim, 'verify:0': refuted, 'verify:1': SKIP, 'verify:2': held });
  assert.deepEqual(split.value, { claim, verdicts: [refuted, null, held], missing: 1, survived: null });
  const partial = await run('adversarial-verification', { claim, 'verify:0': held, 'verify:1': SKIP, 'verify:2': held });
  assert.deepEqual(partial.value, { claim, verdicts: [held, null, held], missing: 1, survived: null }, 'two upheld of three asked is not verified');
  const sunk = await run('adversarial-verification', { claim, 'verify:0': refuted, 'verify:1': SKIP, 'verify:2': refuted });
  assert.equal(sunk.value.survived, false);
  const noClaim = await run('adversarial-verification', { claim: SKIP });
  assert.deepEqual(noClaim.value, { failed: 'no claim' });
});

test('generate and filter: every id accounted for; a missing generator is named; ids are the script\'s own; no ideas or no filter ends with why', TIMEOUT, async () => {
  const kase = (n) => ({ input: `[${n}]`, expected: String(n), risk: 'r' });
  const plan = { 'generate:claude': { cases: [kase(1), kase(2)] }, 'generate:codex': { cases: [kase(3)] }, filter: { kept: [{ id: '0-0', why: 'w' }], dropped: [{ id: '0-1', why: 'dup' }] } };
  const ok = await run('generate-and-filter', plan);
  assert.deepEqual(ok.value.unaccounted, ['1-0']);
  assert.deepEqual(ok.value.missing, []);
  // A case that carries its own id (the schema allows extra fields) does not replace the script's.
  const clash = await run('generate-and-filter', { ...plan, 'generate:claude': { cases: [{ ...kase(1), id: 'x' }, { ...kase(2), id: 'x' }] } });
  assert.deepEqual(clash.value.unaccounted, ['1-0']);
  const oneGone = await run('generate-and-filter', { ...plan, 'generate:codex': SKIP });
  assert.deepEqual(oneGone.value, { filtered: plan.filter, missing: ['codex'], unaccounted: [] });
  const noFilter = await run('generate-and-filter', { ...plan, 'generate:codex': SKIP, filter: SKIP });
  assert.deepEqual(noFilter.value, { failed: 'the filter returned nothing', ideas: [{ ...kase(1), id: '0-0' }, { ...kase(2), id: '0-1' }], missing: ['codex'] });
  const none = await run('generate-and-filter', { 'generate:claude': SKIP, 'generate:codex': SKIP });
  assert.deepEqual(none.value, { failed: 'no ideas', missing: ['claude', 'codex'] });
  assert.ok(!none.labels.includes('filter'));
});

test('tournament: judges pick the champion; a judge that gives null crowns nobody and says which; a missing attempt is a walkover; under two attempts crowns nobody', TIMEOUT, async () => {
  const plan = { 'attempt:A': { summary: 'A' }, 'attempt:B': { summary: 'B' }, 'attempt:C': { summary: 'C' }, 'judge:semi': { winner: 'X' }, 'judge:final': { winner: 'Y' } };
  const attempts = [{ summary: 'A' }, { summary: 'B' }, { summary: 'C' }];
  // shuffle([a, b], 0) is [b, a] and shuffle([w, c], 1) is [w, c] (src/sandbox.mjs), so the semi's X is B and the final's Y is C.
  const ok = await run('tournament', plan);
  assert.deepEqual(ok.value, { attempts, champion: { summary: 'C' }, why: null });
  const semiX = await run('tournament', { ...plan, 'judge:final': { winner: 'X' } });
  assert.deepEqual(semiX.value.champion, { summary: 'B' });
  const semiY = await run('tournament', { ...plan, 'judge:semi': { winner: 'Y' }, 'judge:final': { winner: 'X' } });
  assert.deepEqual(semiY.value.champion, { summary: 'A' });
  const semi = await run('tournament', { ...plan, 'judge:semi': SKIP });
  assert.deepEqual(semi.value, { attempts, champion: null, why: 'judge:semi returned nothing' });
  assert.ok(!semi.labels.includes('judge:final'), 'c is not crowned unjudged');
  const final = await run('tournament', { ...plan, 'judge:final': SKIP });
  assert.deepEqual(final.value, { attempts, champion: null, why: 'judge:final returned nothing' });
  // B missing: A goes through without a judge, and the final (A as X, C as Y) is judged.
  const walkover = await run('tournament', { ...plan, 'attempt:B': SKIP });
  assert.ok(!walkover.labels.includes('judge:semi'), 'A goes through without a judge');
  assert.deepEqual(walkover.value, { attempts: [{ summary: 'A' }, null, { summary: 'C' }], champion: { summary: 'C' }, why: null });
  const unjudged = 'under two attempts returned, so no judge compared them';
  const one = await run('tournament', { ...plan, 'attempt:A': SKIP, 'attempt:B': SKIP });
  assert.deepEqual(one.value, { attempts: [null, null, { summary: 'C' }], champion: null, why: unjudged });
  assert.ok(!one.labels.some((l) => l.startsWith('judge:')), 'no judge runs');
  const none = await run('tournament', { 'attempt:A': SKIP, 'attempt:B': SKIP, 'attempt:C': SKIP });
  assert.deepEqual(none.value, { attempts: [null, null, null], champion: null, why: unjudged });
});

test('loop until done: stops on a dry round, and says so when a round gives null', TIMEOUT, async () => {
  const item = { input: '[-1]', why: 'negative' };
  const dry = await run('loop-until-done', { 'find:1': { items: [item] }, 'find:2': { items: [item] } });
  assert.deepEqual(dry.value, { stopReason: 'round 2 found nothing new', known: [item] });
  const gone = await run('loop-until-done', { 'find:1': { items: [item] }, 'find:2': SKIP });
  assert.deepEqual(gone.value, { stopReason: 'round 2 returned nothing', known: [item] });
});

// A fake project that is a git repository with one commit, for agents in a worktree.
const repo = () => {
  const p = fakes();
  git(p.work, 'init', '-q', '-b', 'main');
  writeFileSync(join(p.work, 'file.txt'), 'hello\n');
  git(p.work, 'add', 'file.txt');
  git(p.work, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'first');
  return p;
};

test('the patterns page\'s pipeline: a file with findings is fixed, one with none or whose finder gives null drops out', TIMEOUT, async () => {
  const plan = { 'find:a.js': { findings: ['off by one'] }, 'fix:a.js': 'fixed', 'find:b.js': { findings: [] }, 'find:c.js': SKIP };
  const out = await run('patterns', plan, { args: { files: ['a.js', 'b.js', 'c.js'] }, p: repo() });
  assert.deepEqual(out.value, ['fixed']);
  assert.deepEqual(out.labels.sort(), ['find:a.js', 'find:b.js', 'find:c.js', 'fix:a.js']);
});

test('the mixed-vendor script: implement in a worktree, review, fix; a review that gives null skips the fix', TIMEOUT, async () => {
  const implement = steps(returns('done', { writeFile: 'limit.txt' }, { commit: 'rate limiting' }));
  const args = { task: 'add rate limiting to /login' };
  const ok = await run('mixed-vendor', { implement, 'codex-review': { problems: ['no test'] }, fix: 'fixed' }, { args, p: repo() });
  assert.deepEqual(ok.value.problems, ['no test']);
  assert.ok(ok.value.worktree && ok.value.branch, 'the implementer\'s worktree is kept');
  assert.deepEqual(ok.labels, ['implement', 'codex-review', 'fix']);
  const none = await run('mixed-vendor', { implement, 'codex-review': SKIP }, { args, p: repo() });
  assert.equal(none.value.problems, null);
  assert.deepEqual(none.labels, ['implement', 'codex-review']);
});
