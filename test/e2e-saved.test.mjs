import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { FAKE, META, finished, launch, project, promptFor, returns } from './harness.mjs';

const TIMEOUT = { timeout: 180000 };
const lit = (value) => JSON.stringify(value);
const saved = (name, description, value = description) => `export const meta = { name: ${lit(name)}, description: ${lit(description)}, whenToUse: 'tests' };\nreturn ${lit(value)};\n`;

const put = (dir, file, source) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, file), source);
};

// Case 11
test('precedence: built-in < user < .claude/.herdr walked up from cwd, nearest wins', TIMEOUT, async () => {
  const p = project();
  const user = join(p.env.XDG_CONFIG_HOME, 'fleet', 'workflows');
  const nested = join(p.work, 'a', 'b');
  mkdirSync(nested, { recursive: true });
  const listing = async () => JSON.parse((await p.run(['saved', '--json'], { cwd: nested })).stdout);
  const pick = async (name) => (await listing()).workflows.find((w) => w.name === name);

  assert.equal((await pick('review-changes')).source, 'builtin');
  put(user, 'review-changes.js', saved('review-changes', 'user copy'));
  assert.equal((await pick('review-changes')).description, 'user copy');
  put(join(p.work, '.claude', 'workflows'), 'review-changes.js', saved('review-changes', 'claude dir'));
  assert.equal((await pick('review-changes')).description, 'claude dir');
  put(join(p.work, '.herdr', 'workflows'), 'review-changes.js', saved('review-changes', 'herdr dir'));
  assert.equal((await pick('review-changes')).description, 'herdr dir');
  put(join(p.work, 'a', '.claude', 'workflows'), 'review-changes.js', saved('review-changes', 'nearer'));
  assert.equal((await pick('review-changes')).description, 'nearer');
  assert.equal((await pick('review-changes')).source, 'project');
});

test('a broken override is listed with its error and does not shadow; running by name uses the good copy', TIMEOUT, async () => {
  const p = project();
  const user = join(p.env.XDG_CONFIG_HOME, 'fleet', 'workflows');
  put(user, 'tool.js', saved('tool', 'good one', 'from user'));
  put(join(p.work, '.herdr', 'workflows'), 'tool.js', 'export const meta = { name: nope, description: "x" };');
  const { workflows, broken } = JSON.parse((await p.run(['saved', '--json'])).stdout);
  assert.equal(workflows.find((w) => w.name === 'tool').description, 'good one');
  assert.equal(broken.length, 1);
  assert.equal(broken[0].name, 'tool');
  assert.match(broken[0].error, /pure literal/);
  assert.match((await p.run(['saved'])).stdout, /BROKEN/);

  const run = await p.run(['run', 'tool', '--wait']);
  assert.equal(run.code, 0, run.stderr);
  assert.equal(run.stdout.trim(), 'from user');
  assert.match((await p.run(['run', 'nothing'])).stderr, /no saved workflow named "nothing"/);
});

test('a saved file that fails the determinism scan is broken and does not shadow a good lower copy', TIMEOUT, async () => {
  const p = project();
  const user = join(p.env.XDG_CONFIG_HOME, 'fleet', 'workflows');
  put(user, 'w.js', saved('w', 'good one', 'from user'));
  put(join(p.work, '.herdr', 'workflows'), 'w.js', `${META('w')}return Date.now();\n`);
  const { workflows, broken } = JSON.parse((await p.run(['saved', '--json'])).stdout);
  assert.equal(workflows.find((w) => w.name === 'w').description, 'good one');
  assert.equal(broken.length, 1);
  assert.match(broken[0].error, /Date\.now/);
  const run = await p.run(['run', 'w', '--wait']);
  assert.equal(run.code, 0, run.stderr);
  assert.equal(run.stdout.trim(), 'from user');
});

test('a file whose stem differs is flagged and works by meta.name', TIMEOUT, async () => {
  const p = project();
  put(join(p.work, '.herdr', 'workflows'), 'other-stem.js', saved('real-name', 'd', 'ran'));
  const { workflows } = JSON.parse((await p.run(['saved', '--json'])).stdout);
  const entry = workflows.find((w) => w.name === 'real-name');
  assert.equal(entry.stemDiffers, 'other-stem');
  assert.equal((await p.run(['run', 'real-name', '--wait'])).stdout.trim(), 'ran');
});

test('save writes the script, renames meta.name, refuses to overwrite without --force', TIMEOUT, async () => {
  const p = project();
  const launched = await launch(p, `${META('original')}return await agent(${lit(promptFor(returns('saved run')))});`);
  await finished(launched);

  const user = await p.run(['save', launched.runId]);
  assert.equal(user.code, 0, user.stderr);
  const userPath = JSON.parse(user.stdout).path;
  assert.equal(userPath, join(p.env.XDG_CONFIG_HOME, 'fleet', 'workflows', 'original.js'));

  const renamed = await p.run(['save', launched.runId, '--name', 'better', '--project']);
  assert.equal(renamed.code, 0, renamed.stderr);
  const path = join(p.work, '.herdr', 'workflows', 'better.js');
  assert.equal(JSON.parse(renamed.stdout).path, path);
  assert.match(readFileSync(path, 'utf8'), /name: "better"/);
  assert.equal(JSON.parse((await p.run(['check', path])).stdout).name, 'better');

  const again = await p.run(['save', launched.runId, '--name', 'better', '--project']);
  assert.equal(again.code, 1);
  assert.match(again.stderr, /--force/);
  assert.equal((await p.run(['save', launched.runId, '--name', 'better', '--project', '--force'])).code, 0);

  const bad = await p.run(['save', launched.runId, '--name', '../evil']);
  assert.equal(bad.code, 1);
  assert.equal(existsSync(join(p.env.XDG_CONFIG_HOME, 'fleet', 'evil.js')), false);

  const byName = await p.run(['run', 'better', '--wait']);
  assert.equal(byName.stdout.trim(), 'saved run');
});

// `fleet run audit.js` reads a path, so a workflow named audit.js could never run by name: save wrote
// audit.js.js, and the Companion's start panel, which runs saved workflows by name, ran a local file instead.
test('a name ending in .js is no saved name: save refuses it, and a hand-made one is listed broken', TIMEOUT, async () => {
  const p = project();
  const launched = await launch(p, `${META('audit.js')}return 'from the run';`);
  await finished(launched);
  for (const flags of [[], ['--name', 'audit.js'], ['--name', 'audit.js', '--project']]) {
    const out = await p.run(['save', launched.runId, ...flags]);
    assert.equal(out.code, 1, flags.join(' '));
    assert.match(out.stderr, /"audit\.js" cannot be a saved workflow name: fleet run reads it as a file path or stdin/);
  }
  assert.equal(existsSync(join(p.env.XDG_CONFIG_HOME, 'fleet', 'workflows', 'audit.js.js')), false);
  assert.equal(existsSync(join(p.work, '.herdr', 'workflows', 'audit.js.js')), false);
  assert.equal((await p.run(['save', launched.runId, '--name', 'audit'])).code, 0);

  put(join(p.work, '.herdr', 'workflows'), 'hand.js', saved('hand.js', 'made by hand'));
  const { workflows, broken } = JSON.parse((await p.run(['saved', '--json'])).stdout);
  assert.deepEqual(workflows.filter((w) => w.name.endsWith('.js')), []);
  assert.equal(workflows.find((w) => w.name === 'audit').description, 'a test workflow');
  assert.equal(broken.length, 1);
  assert.equal(broken[0].name, 'hand');
  assert.match(broken[0].error, /meta\.name "hand\.js": fleet run reads it as a file path or stdin, so it cannot run by name; rename it/);
  assert.equal((await p.run(['run', 'audit', '--wait'])).stdout.trim(), 'from the run');
});

// Case 12
test('check and run refuse Date.now; a route past the scan throws at runtime', TIMEOUT, async () => {
  const p = project();
  const direct = p.script('direct.js', `${META()}return Date.now();`);
  const check = await p.run(['check', direct]);
  assert.equal(check.code, 1);
  assert.match(check.stderr, /line 2: Date\.now/);
  const run = await p.run(['run', direct]);
  assert.equal(run.code, 1);
  assert.match(run.stderr, /unavailable in workflow scripts/);

  const aliased = `${META()}const D = Date;\nreturn D.now();`;
  const aliasedPath = p.script('aliased.js', aliased);
  assert.equal((await p.run(['check', aliasedPath])).code, 0);
  const { result } = await finished(await launch(p, aliased));
  assert.equal(result.status, 'failed');
  assert.match(result.error, /unavailable in workflow scripts \(breaks resume\)/);
});

test('meta problems are refused by check and run, from a path and from stdin', TIMEOUT, async () => {
  const p = project();
  for (const [source, why] of [
    ["export const meta = { name: 'n' + 1, description: 'd' };", /pure literal/],
    ["export const meta = { description: 'd' };", /meta\.name is required/],
    ["export const meta = { name: 'n' };", /meta\.description is required/],
    ['return 1;', /must start with/],
    ['this is not javascript', /syntax error/],
  ]) {
    const path = p.script('bad.js', source);
    const check = await p.run(['check', path]);
    assert.equal(check.code, 1);
    assert.match(check.stderr, why);
    const piped = await p.run(['run', '-'], { input: source });
    assert.equal(piped.code, 1);
    assert.match(piped.stderr, why);
  }
  const ok = await p.run(['run', '-', '--wait'], { input: `${META()}return args;` });
  assert.equal(ok.code, 0, ok.stderr);
  assert.equal(ok.stdout.trim(), '');
  const withArgs = await p.run(['run', '-', '--wait', '--args', '{"a":1}'], { input: `${META()}return args;` });
  assert.deepEqual(JSON.parse(withArgs.stdout), { a: 1 });
  assert.match((await p.run(['run', '-', '--args', '{bad'], { input: `${META()}return 1;` })).stderr, /--args is not JSON/);
  assert.match((await p.run(['run', '-', '--concurrency', '999'], { input: `${META()}return 1;` })).stderr, /1 to 256/);
});

test('--skill prints the reference and profiles lists the merged config', TIMEOUT, async () => {
  const p = project();
  const skill = await p.run(['--skill']);
  assert.match(skill.stdout, /opt-in/i);
  assert.match(skill.stdout, /agentDetail/);
  // Agents run on the proxy's pool, so what a lead reads says nothing of agent-accounts (D93, stated by Fitz).
  const [skillFile, readme] = ['skills/fleet/SKILL.md', 'README.md'].map((f) => readFileSync(join(import.meta.dirname, '..', f), 'utf8'));
  for (const text of [skill.stdout, skillFile, readme]) {
    assert.doesNotMatch(text, /agent-accounts/i);
    assert.doesNotMatch(text, /--accounts \w+=/, 'no --accounts example');
  }
  const { profiles, runners } = JSON.parse((await p.run(['profiles', '--json'])).stdout);
  assert.deepEqual(Object.keys(profiles).sort(), ['fake', 'opus', 'sol']);
  assert.equal(runners.codex.command[1], '--no-daemon');
});

test('--skill starts with a muse lead\'s warning until fleet run and fleet summary are always allowed in its folder (D82)', TIMEOUT, async () => {
  const p = project();
  const WARN = /^⚠️ {2}muse lead: .*"Always allow outside the sandbox in this workspace"/;
  const skill = async (env) => (await p.run(['--skill'], { env })).stdout;
  assert.doesNotMatch(await skill({}), /⚠️/, 'not a muse lead');
  assert.match(await skill({ MUSE_SESSION_ID: 's1' }), WARN, 'no approval-policy.json yet');
  const policy = join(p.env.XDG_CONFIG_HOME, 'muse', 'approval-policy.json');
  mkdirSync(join(p.env.XDG_CONFIG_HOME, 'muse'), { recursive: true });
  const allow = (bin, ...subs) => writeFileSync(policy, JSON.stringify({ sandbox_escalation_prefixes: subs.map((sub) => ({ argv_prefix: [`/x/bin/${bin}`, sub], workspace_root: p.work })) }));
  allow('swarm', 'run', 'summary');
  assert.match(await skill({ MUSE_SESSION_ID: 's1' }), WARN, 'old approvals apply to the old command');
  allow('fleet', 'run');
  assert.match(await skill({ MUSE_SESSION_ID: 's1' }), WARN, 'summary still asks');
  allow('fleet', 'run', 'summary');
  const quiet = await skill({ MUSE_SESSION_ID: 's1' });
  assert.doesNotMatch(quiet, /⚠️/);
  assert.match(quiet, /agentDetail/);
});

// The fake agent stands in for the codex runner as it does for claude, so the agents keep the models fleet gives them.
const fakeCodex = (runnerArgs) => ({ codex: { kind: 'custom', command: [process.execPath, FAKE], args: runnerArgs } });

test('the built-in review-changes runs the final-review pair, each refuted by the other vendor at medium, read-only (D99)', TIMEOUT, async () => {
  const one = { file: 'a.js', line: 3, severity: 'P2', title: 'first', evidence: 'because' };
  const two = { file: 'b.js', line: 9, severity: 'P1', title: 'second', evidence: 'also' };
  // Reviewers follow the scenario in focus, which only their prompt carries; verifiers fall back to --default.
  // This verifier answers for the first finding only, and for one nobody reported.
  const answer = { findings: [{ id: 1, verdict: 'confirmed', reason: 'seen' }, { id: 7, verdict: 'refuted', reason: 'invented' }] };
  const runnerArgs = ['--default', JSON.stringify(returns(answer))];
  const p = project({ runnerArgs, config: { runners: fakeCodex(runnerArgs) } });
  const check = await p.run(['check', join(import.meta.dirname, '..', 'workflows', 'review-changes.js')]);
  assert.equal(check.code, 0, check.stderr);
  const focus = promptFor(returns({ findings: [one, two] }));
  const launched = JSON.parse((await p.run(['run', 'review-changes', '--args', JSON.stringify({ focus })])).stdout);
  const { result, state } = await finished(launched);
  assert.equal(result.status, 'completed', result.error);
  assert.deepEqual(result.value.reviews.map((r) => [r.reviewer, r.verifier]), [['claude', 'codex'], ['codex', 'claude']]);
  for (const review of result.value.reviews) {
    assert.deepEqual(review.findings, [
      { ...one, verdict: 'confirmed', reason: 'seen' },
      { ...two, verdict: 'unverified', reason: 'the verifier left it out of its answer' },
    ]);
  }
  // The guide's final-review pair reviews; verify's start, the other vendor at medium, checks each one's findings.
  const models = Object.fromEntries(state.agents.map((a) => [a.label, [a.runner, a.model, a.effort, a.kind]]));
  assert.deepEqual(models, {
    'review:claude': ['claude', 'claude-fable-5-2', 'medium', 'review'],
    'review:codex': ['codex', 'gpt-6.2-astra', 'high', 'review'],
    'verify:claude': ['codex', 'gpt-6.2-sol', 'medium', 'verify'],
    'verify:codex': ['claude', 'claude-opus-5-5', 'medium', 'verify'],
  });
  // Astra 6.2 high is a review step up in the guide, so nothing is flagged for its effort (D114; the review row since the research run of 2026-11-18).
  assert.ok(!state.logs.some((l) => /flagged: .*(kind|xhigh|max)/.test(l.message)), JSON.stringify(state.logs));
  // They work in the person's own checkout, which holds the uncommitted changes under review.
  assert.ok(state.agents.every((a) => a.readOnly), JSON.stringify(state.agents.map((a) => [a.label, a.readOnly])));
});

test('review-changes keeps the findings a verifier leaves out of its answer, marked unverified; claudeProfile and codexProfile replace each side', TIMEOUT, async () => {
  const one = { file: 'a.js', line: 3, severity: 'P2', title: 'first', evidence: 'because' };
  const two = { file: 'b.js', line: 9, severity: 'P1', title: 'second', evidence: 'also' };
  // Reviewers follow the scenario in focus, which only their prompt carries; verifiers fall back to --default.
  const p = project({
    runnerArgs: ['--default', JSON.stringify(returns({ findings: [] }))],
    config: { profiles: { mine: { runner: 'fake', model: 'm1' }, theirs: { runner: 'fake', model: 'm2' } } },
  });
  const focus = promptFor(returns({ findings: [one, two] }));
  const launched = JSON.parse((await p.run(['run', 'review-changes', '--args', JSON.stringify({ focus, claudeProfile: 'mine', codexProfile: 'theirs' })])).stdout);
  const { result, state } = await finished(launched);
  // Each vendor's profile is its reviewer and the verifier it gives the other side.
  assert.deepEqual(Object.fromEntries(state.agents.map((a) => [a.label, a.model])), { 'review:claude': 'm1', 'review:codex': 'm2', 'verify:claude': 'm2', 'verify:codex': 'm1' });
  assert.equal(result.status, 'completed', result.error);
  assert.deepEqual(result.value.missing, []);
  for (const review of result.value.reviews) {
    assert.deepEqual(review.findings.map((f) => [f.title, f.verdict]), [['first', 'unverified'], ['second', 'unverified']]);
  }
});
