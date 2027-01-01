import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { FAKE, META, finished, launch, project, promptFor, returns } from './harness.mjs';

const TIMEOUT = { timeout: 180000 };
const lit = (value) => JSON.stringify(value);

// No saved workflows (Fitz, 2027-01-01, D172): a target is a script's path or stdin, and the commands for the rest are gone.
test('fleet run takes a path or -, never a name, and there is no fleet save or fleet saved', TIMEOUT, async () => {
  const p = project();
  for (const dir of [join(p.dir, 'xdg', 'fleet', 'workflows'), join(p.dir, '.herdr', 'workflows')]) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'review.js'), "export const meta = { name: 'review', description: 'd' };\nreturn 1;\n");
  }
  const byName = await p.run(['run', 'review']);
  assert.equal(byName.code, 1);
  assert.match(byName.stderr, /no such script: \S+\/review/);
  for (const command of ['save', 'saved']) assert.match((await p.run([command])).stderr, /[Uu]nknown command/);
  assert.doesNotMatch((await p.run(['--help'])).stdout, /saved|by name/);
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

