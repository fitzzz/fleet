// D19: an agent() that names no model gets the lead's model, stepped down, at medium effort. The
// lead's model is read from its vendor's own records, never from what it says.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { META, finished, hc, hcJson, launch, project, promptFor, returns, startVendorLead, turn, until } from './harness.mjs';

const TIMEOUT = { timeout: 180000 };
const lit = (value) => JSON.stringify(value);

const runJson = (launched) => JSON.parse(readFileSync(join(launched.runDir, 'run.json'), 'utf8'));
const rowsOf = (state) => state.agents.map(({ runner, model, effort, tier }) => ({ runner, model, effort, tier }));
const TWO = `${META()}return [await agent(${lit(promptFor(returns('a')))}), await agent(${lit(promptFor(returns('b')))}, { runner: 'codex' })];`;

test('a Fable lead that runs fleet itself gets Opus agents at medium, Sol for a codex runner, and is told so', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const log = p.scratch('lead.log');
  const lead = await startVendorLead(p, 'claude', [{ status: 'idle' }, { status: 'working' }, { model: 'claude-fable-5-1' }, { fleetRun: p.script('two.js', TWO), logTo: log }, { status: 'done' }]);
  await until(() => existsSync(log), 'the lead to run fleet');
  const out = JSON.parse(readFileSync(log, 'utf8'));
  assert.equal(out.code, 0, out.stderr);
  const launched = JSON.parse(out.stdout);
  assert.equal(launched.defaults.leadModel.model, 'claude-fable-5-1');
  assert.equal(launched.defaults.leadModel.vendor, 'claude');
  assert.match(launched.defaults.agents, /^claude claude-opus-5-5, effort medium \(the lead runs claude-fable-5-1; agents of another vendor: codex gpt-6\.2-sol, agy gemini-4-carbon-medium, muse muse-wonder-1\.0\)$/);
  assert.match(launched.notice, /Agents default to: claude claude-opus-5-5, effort medium/);
  assert.match(out.stderr, /Agents default to: claude claude-opus-5-5/);
  assert.deepEqual(runJson(launched).leadDefault, { runner: 'claude', model: 'claude-opus-5-5' });
  const { state } = await finished(launched);
  assert.deepEqual(rowsOf(state), [
    { runner: 'claude', model: 'claude-opus-5-5', effort: 'medium', tier: null },
    { runner: 'codex', model: 'gpt-6.2-sol', effort: 'medium', tier: null },
  ]);
  await hc(['kill', lead]);
});

// D72: agy and muse leads. agy's model is in the log it holds open, a /model switch logged as its label; muse's in the
// session it holds open. An agy lead's agents get its model's family at medium; muse's full model steps down.
for (const [as, switched, agents] of [['agy', { model: 'x', label: 'Gemini 4 Carbon (High)' }, 'gemini-4-carbon-medium'], ['muse', { model: 'muse-wonder-full-1.0' }, 'muse-wonder-1.0']]) {
  test(`an ${as} lead that runs fleet itself is found, its agents step down, and <fleet:end> is typed into it`, TIMEOUT, async () => {
    const p = project({ vendors: true });
    const log = p.scratch('lead.log');
    const input = p.scratch('input.log');
    const one = `${META()}return await agent(${lit(promptFor(returns('a')))});`;
    const lead = await startVendorLead(p, as, [{ logInput: input }, { status: 'idle' }, { status: 'working' }, switched, { fleetRun: p.script('one.js', one), logTo: log }, { status: 'done' }]);
    await until(() => existsSync(log), 'the lead to run fleet');
    const out = JSON.parse(readFileSync(log, 'utf8'));
    assert.equal(out.code, 0, out.stderr);
    const launched = JSON.parse(out.stdout);
    assert.equal(launched.defaults.leadModel.vendor, as);
    assert.equal(launched.defaults.leadModel.model, as === 'agy' ? 'gemini-4-carbon-high' : 'muse-wonder-full-1.0');
    assert.equal(launched.notify, true);
    const { state } = await finished(launched);
    assert.deepEqual(rowsOf(state), [{ runner: as, model: agents, effort: 'medium', tier: null }]);
    await until(() => existsSync(input) && readFileSync(input, 'utf8').includes(`<fleet:end run="${launched.runId}"`), 'the end message in the lead');
    await hc(['kill', lead]);
  });
}

// Fitz, 2026-12-07 (D149): advice, never a gate, when one lead starts more than 10 runs of one workflow in 10 minutes.
test('the 11th run of one workflow from one lead in 10 minutes gets advice to use parallel(), and still runs', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const lead = await startVendorLead(p, 'claude', [{ status: 'idle' }, { model: 'claude-opus-5-5' }]);
  await until(async () => (await hcJson(['get', lead])).reported, 'the lead to report');
  for (let i = 0; i < 10; i++) {
    mkdirSync(join(p.runsRoot, `wf_burst${i}`), { recursive: true });
    writeFileSync(join(p.runsRoot, `wf_burst${i}`, 'run.json'), JSON.stringify({ id: `wf_burst${i}`, name: 'test', lead }));
  }
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(returns('a')))});`, [], { env: { HC_TERMINAL_ID: lead } });
  assert.match(launched.notice, /⚑ advice: this is run 11 of workflow "test" from \S+ in 10 minutes\. .*parallel\(\)/);
  const { result } = await finished(launched);
  assert.equal(result.value, 'a');
  // Two of the ten renamed: nine earlier runs of it (eight here and the one above), so this is the tenth.
  for (const i of [0, 1]) writeFileSync(join(p.runsRoot, `wf_burst${i}`, 'run.json'), JSON.stringify({ id: `wf_burst${i}`, name: 'other', lead }));
  const again = await launch(p, `${META()}return 1;`, [], { env: { HC_TERMINAL_ID: lead } });
  assert.doesNotMatch(again.notice, /advice: this is run/, 'the tenth: no advice');
  await finished(again);
  await hc(['kill', lead]);
});

test('a lead started by a UI is found through its terminal, and its latest model wins over an earlier one', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const lead = await startVendorLead(p, 'claude', [{ status: 'idle' }, { model: 'claude-opus-5-5' }, { model: 'claude-sonnet-5' }]);
  const sessions = join(p.dir, '.claude', 'sessions');
  await until(() => existsSync(sessions), 'the lead to start');
  await until(async () => (await hcJson(['get', lead])).reported, 'the lead to report');
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(returns('a')))});`, [], { env: { HC_TERMINAL_ID: lead } });
  assert.equal(launched.defaults.leadModel.model, 'claude-sonnet-5');
  const { state } = await finished(launched);
  // Its agents run the newest model of its line (D132).
  assert.deepEqual(rowsOf(state), [{ runner: 'claude', model: 'claude-sonnet-5-5', effort: 'medium', tier: null }]);
  await hc(['kill', lead]);
});

// Long-lived leads (the machine consoles) have transcripts of 579 MB to 1.6 GB and rollouts of 740 MB, past the
// 512 MiB one string can hold: run, resume and rerun stopped with ERR_STRING_TOO_LONG. A hole keeps this one cheap.
for (const [as, model, record] of [['claude', 'claude-sonnet-5', '.claude/projects'], ['codex', 'gpt-6-astra', '.codex/sessions']]) {
  test(`a ${as} lead whose ${as === 'claude' ? 'transcript' : 'rollout'} is over 512 MiB is read from its end`, TIMEOUT, async () => {
    const p = project({ vendors: true });
    const lead = await startVendorLead(p, as, [{ status: 'idle' }, { model }]);
    const walk = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)])) : []);
    const file = await until(() => walk(join(p.dir, record)).find((f) => f.endsWith('.jsonl') && readFileSync(f, 'utf8').includes(model)), 'the lead to write its model');
    await until(async () => (await hcJson(['get', lead])).reported, 'the lead to report');
    const rows = readFileSync(file, 'utf8');
    truncateSync(file, 600 * 1024 * 1024);
    appendFileSync(file, `\n${rows}`);
    try {
      const out = await p.run(['run', p.script('x.js', `${META()}return await agent(${lit(promptFor(returns('a')))});`)], { env: { HC_TERMINAL_ID: lead } });
      assert.equal(out.code, 0, out.stderr);
      const launched = JSON.parse(out.stdout);
      assert.equal(launched.defaults.leadModel.model, model);
      assert.equal(launched.notify, true);
      await finished(launched);
    } finally {
      rmSync(file);
      await hc(['kill', lead]);
    }
  });
}

test('an Astra lead gets Sol agents with no tier; a named model or effort still wins', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const lead = await startVendorLead(p, 'codex', [{ status: 'idle' }, { model: 'gpt-6-astra' }]);
  await until(async () => (await hcJson(['get', lead])).reported, 'the lead to report');
  const source = `${META()}return [await agent(${lit(promptFor(returns('a')))}), await agent(${lit(promptFor(returns('b')))}, { model: 'haiku' }), await agent(${lit(promptFor(returns('c')))}, { effort: 'low' })];`;
  let launched;
  // The rollout row is written a moment after the status report.
  await until(async () => {
    launched = await launch(p, source, [], { env: { HC_TERMINAL_ID: lead } });
    return launched.defaults.leadModel.model === 'gpt-6-astra' || (await hc(['kill', runJson(launched).engineTerminal]), false);
  }, 'the lead model to be read');
  const { state } = await finished(launched);
  assert.deepEqual(rowsOf(state), [
    { runner: 'codex', model: 'gpt-6.2-sol', effort: 'medium', tier: null },
    { runner: 'claude', model: 'haiku', effort: 'medium', tier: null },
    { runner: 'codex', model: 'gpt-6.2-sol', effort: 'low', tier: null },
  ]);
  await hc(['kill', lead]);
});

test('a Codex lead whose processes are out of sight (its sandbox) is found by CODEX_THREAD_ID', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const lead = await startVendorLead(p, 'codex', [{ status: 'idle' }, { model: 'gpt-6-astra' }]);
  const sessions = join(p.dir, '.codex', 'sessions');
  const walk = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)])) : []);
  await until(() => walk(sessions).some((f) => readFileSync(f, 'utf8').includes('gpt-6-astra')), 'the lead to write its model');
  const rollout = walk(sessions)[0];
  const thread = /([0-9a-f-]{36})\.jsonl$/.exec(rollout)[1];
  // No lead terminal to look at, as from inside Codex's sandbox: only the thread id.
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(returns('a')))});`, [], { env: { CODEX_THREAD_ID: thread } });
  assert.deepEqual(launched.defaults.leadModel, { vendor: 'codex', model: 'gpt-6-astra', source: rollout, reason: null });
  assert.deepEqual(rowsOf((await finished(launched)).state), [{ runner: 'codex', model: 'gpt-6.2-sol', effort: 'medium', tier: null }]);
  await hc(['kill', lead]);
});

// A pane that looks like a Codex lead in mid-turn: it reports working as Codex and shows this text, and its
// program then runs as `codex`, which is what may be typed into (D18).
const codexPane = async (p, text) => {
  const show = `cat "$0"; printf '\\033]7501;state=working:app=codex\\033\\\\'; exec -a codex sleep 300`;
  const file = p.scratch(`pane-${randomUUID()}`);
  writeFileSync(file, `${text}\n`);
  const { address } = await hcJson(['run', '--bg', '--no-notify', '--cwd', p.work, '--', 'bash', '-c', show, file]);
  await until(async () => (await hcJson(['ls'])).terminals.find((t) => t.address === address)?.status === 'working', 'the pane to report working');
  await until(async () => (await hcJson(['get', address])).foreground?.argv?.[0] === 'codex', 'the pane to run as codex');
  return address;
};

// The rollout of a thread whose latest prompt is `prompt`, in the form Codex 0.166 writes it.
const codexThread = (p, prompt) => {
  const thread = randomUUID();
  const day = join(p.dir, '.codex', 'sessions', '2026', '11', '07');
  mkdirSync(day, { recursive: true });
  const row = { type: 'event_msg', payload: { type: 'item_completed', item: { type: 'UserMessage', content: [{ type: 'text', text: prompt }] } } };
  writeFileSync(join(day, `rollout-2026-11-07T14-33-01-${thread}.jsonl`), `${JSON.stringify(row)}\n`);
  return thread;
};

const ONE = `${META()}return await agent(${lit(promptFor(returns('a')))});`;
const LONG_PROMPT = '$fleet Tournament: have one Claude and two Codex agents each write a one-paragraph description of this project for someone who has never seen it';

test('a lead under the Codex daemon has no HC_TERMINAL_ID of its own, and is found by what its pane shows', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const lead = await codexPane(p, `> ${LONG_PROMPT}`);
  const other = await codexPane(p, '> $fleet Something else entirely, from another session');
  const launched = await launch(p, ONE, [], { env: { CODEX_THREAD_ID: codexThread(p, LONG_PROMPT) } });
  const run = runJson(launched);
  assert.equal(run.lead, lead);
  assert.equal(run.notify, true);
  assert.equal(launched.notify, true);
  assert.equal((await hcJson(['get', launched.terminal])).parent, lead);
  await hc(['kill', other]);
  await hc(['kill', lead]);
  await finished(launched);
});

test('the HC_TERMINAL_ID a Codex daemon inherited from the pane that started it is not taken for the lead', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const lead = await codexPane(p, `> ${LONG_PROMPT}`);
  const starter = await codexPane(p, '> $fleet The pane that happened to start the daemon');
  const launched = await launch(p, ONE, [], { env: { CODEX_THREAD_ID: codexThread(p, LONG_PROMPT), HC_TERMINAL_ID: starter } });
  assert.equal(runJson(launched).lead, lead);
  await hc(['kill', starter]);
  await hc(['kill', lead]);
  await finished(launched);
});

test('two Codex panes showing the same thing are not guessed between: no lead, and the lead is told', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const one = await codexPane(p, `> ${LONG_PROMPT}`);
  const two = await codexPane(p, `> ${LONG_PROMPT}`);
  const path = p.script('one.js', ONE);
  const out = await p.run(['run', path], { env: { CODEX_THREAD_ID: codexThread(p, LONG_PROMPT) } });
  assert.equal(out.code, 0, out.stderr);
  const launched = JSON.parse(out.stdout);
  assert.equal(runJson(launched).lead, null);
  assert.equal(launched.notify, false);
  assert.match(out.stderr, /could not tell which terminal this Codex session is in/);
  await finished(launched);
  await hc(['kill', one]);
  await hc(['kill', two]);
});

test('from another pid namespace (the Codex sandbox) a live engine is not reported as killed', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor([{ status: 'idle' }, { status: 'working' }, { waitLine: true }, { return: 'a' }, { status: 'done' }, { status: 'idle' }]))});`);
  await until(() => existsSync(join(launched.runDir, 'lock')), 'the engine to hold the lock');
  const path = join(launched.runDir, 'run.json');
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), pidNamespace: 'pid:[1]' }));
  // A pid that is gone, as the engine's looks from inside the sandbox.
  const lock = join(launched.runDir, 'lock');
  const held = readFileSync(lock, 'utf8');
  writeFileSync(lock, JSON.stringify({ ...JSON.parse(held), pid: 2 ** 22 + 1 }));
  const status = JSON.parse((await p.run(['status', launched.runId, '--json'])).stdout);
  assert.notEqual(status.status, 'killed');
  assert.equal(status.engineAlive, true);
  writeFileSync(lock, held);
  await p.run(['stop', launched.runId]);
  await finished(launched);
});

test('with no lead model, an unnamed agent gets Opus and a codex one Sol, at medium, the output says why, and stepDown is configurable', TIMEOUT, async () => {
  // A defaultProfile left in a config.json is ignored: it does not change the no-lead default.
  const p = project({ vendors: true, config: { defaultProfile: 'sol' } });
  const launched = await launch(p, TWO);
  assert.deepEqual(launched.defaults.leadModel, { vendor: null, model: null, source: null, reason: 'no lead terminal' });
  assert.match(launched.notice, /Agents default to: claude claude-opus-5-5, or codex gpt-6\.2-sol for a codex runner, effort medium \(lead model not detected: no lead terminal\)/);
  const { state } = await finished(launched);
  assert.deepEqual(rowsOf(state), [
    { runner: 'claude', model: 'claude-opus-5-5', effort: 'medium', tier: null },
    { runner: 'codex', model: 'gpt-6.2-sol', effort: 'medium', tier: null },
  ]);

  const q = project({ vendors: true, config: { stepDown: { 'claude-fable-5-1': 'claude-sonnet-5' } } });
  const lead = await startVendorLead(q, 'claude', [{ status: 'idle' }, { model: 'claude-fable-5-1' }]);
  await until(async () => (await hcJson(['get', lead])).reported, 'the lead to report');
  let mapped;
  await until(async () => {
    mapped = await launch(q, `${META()}return await agent(${lit(promptFor(returns('a')))});`, [], { env: { HC_TERMINAL_ID: lead } });
    return mapped.defaults.leadModel.model === 'claude-fable-5-1' || (await hc(['kill', runJson(mapped).engineTerminal]), false);
  }, 'the lead model to be read');
  // The step-down's target runs as the newest of its line (D132).
  assert.equal((await finished(mapped)).state.agents[0].model, 'claude-sonnet-5-5');
  // A resume from a plain shell cannot read a model, so it keeps the launch's default and its cache.
  const resumed = JSON.parse((await q.run(['resume', mapped.runId], { env: { HC_TERMINAL_ID: '' } })).stdout);
  assert.match(resumed.defaults.leadModel.reason, /^kept from the earlier launch/);
  const again = await finished(resumed);
  assert.equal(again.state.agents[0].state, 'cached');
  await hc(['kill', lead]);
});

// The default is in the key of every agent that names no model: a new one would run the whole fleet again.
test('a resume from a lead that now runs another model keeps the launch default, so its agents stay cached', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const fable = await startVendorLead(p, 'claude', [{ status: 'idle' }, { model: 'claude-fable-5-1' }]);
  await until(async () => (await hcJson(['get', fable])).reported, 'the lead to report');
  let launched;
  await until(async () => {
    launched = await launch(p, ONE, [], { env: { HC_TERMINAL_ID: fable } });
    return launched.defaults.leadModel.model === 'claude-fable-5-1' || (await hc(['kill', runJson(launched).engineTerminal]), false);
  }, 'the lead model to be read');
  const first = await finished(launched);
  assert.equal(first.state.agents[0].model, 'claude-opus-5-5');

  // A lead switched to another model (/model, or another session resuming it), and readable as such.
  const sonnet = await startVendorLead(p, 'claude', [{ status: 'idle' }, { model: 'claude-sonnet-5' }]);
  await until(async () => (await hcJson(['get', sonnet])).reported, 'the second lead to report');
  const projects = join(p.dir, '.claude', 'projects');
  const files = () => readdirSync(projects).flatMap((d) => readdirSync(join(projects, d)).map((f) => join(projects, d, f)));
  await until(() => files().some((f) => readFileSync(f, 'utf8').includes('claude-sonnet-5')), 'the second lead to write its model');
  const out = await p.run(['resume', launched.runId], { env: { HC_TERMINAL_ID: sonnet } });
  assert.equal(out.code, 0, out.stderr);
  const resumed = JSON.parse(out.stdout);
  assert.equal(resumed.defaults.leadModel.model, 'claude-fable-5-1');
  assert.equal(resumed.defaults.leadModel.reason, 'kept from the earlier launch: the lead now runs claude-sonnet-5');
  assert.match(resumed.defaults.agents, /^claude claude-opus-5-5, effort medium \(the lead ran claude-fable-5-1 at launch, kept from the earlier launch: the lead now runs claude-sonnet-5;/);
  assert.deepEqual(runJson(launched).leadDefault, { runner: 'claude', model: 'claude-opus-5-5' });
  const second = await finished(resumed);
  assert.equal(second.state.agents[0].state, 'cached');
  assert.equal(second.state.agents[0].model, 'claude-opus-5-5');
  await hc(['kill', fable]);
  await hc(['kill', sonnet]);
});

test('fleet profiles shows the step-down map, the fallbacks and the medium effort', TIMEOUT, async () => {
  const p = project({ config: { stepDown: { 'claude-x': 'claude-y' } } });
  const json = JSON.parse((await p.run(['profiles', '--json'])).stdout);
  assert.equal(json.defaults.effort, 'medium');
  assert.deepEqual(json.defaults.stepDown, { 'claude-fable-5-2': 'claude-opus-5-5', 'gpt-6.2-astra': 'gpt-6.2-sol', 'muse-wonder-full-1.0': 'muse-wonder-1.0', 'claude-x': 'claude-y' });
  assert.deepEqual(json.defaults.fallback, { claude: 'claude-opus-5-5', codex: 'gpt-6.2-sol', agy: 'gemini-4-carbon-medium', muse: 'muse-wonder-1.0' });
  assert.equal(json.profiles.opus.effort, 'medium');
  assert.ok(!('defaultProfile' in json));
  assert.ok(!('defaultProfile' in json.defaults));
  const text = (await p.run(['profiles'])).stdout;
  assert.match(text, /lead gpt-6\.2-astra, or another version of its line -> agents gpt-6\.2-sol/);
  assert.match(text, /lead claude-fable-5-2, or another version of its line -> agents claude-opus-5-5/);
  assert.match(text, /Any effort left unset is medium/);
  assert.match(text, /an agent that names no vendor is claude/);
  assert.deepEqual(json.defaults.noLead, { runner: 'claude', model: 'claude-opus-5-5', effort: 'medium' });
});

test('the end message says which models ran, grouped, for a mixed-vendor run with a resume', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const body = `${META()}
const claude = (tag, extra) => agent(${lit(promptFor(returns('c', { say: 'hello', tokens: 100 })))} + tag, { runner: 'claude', model: 'claude-haiku-5-5', effort: 'low', label: 'c' + tag, ...extra });
const codex = (tag) => agent(${lit(promptFor(returns('x')))} + tag, { runner: 'codex', model: 'gpt-6.1-terra', effort: 'low', label: 'x' + tag });
return parallel([() => codex(1), () => codex(2), () => codex(3), () => claude(1)]);`;
  const launched = await launch(p, body);
  const first = await finished(launched);
  assert.equal(first.result.status, 'completed', first.result.error);
  const line = 'Models: 3 gpt-6.1-terra low, 1 claude-haiku-5-5 low';
  const end = readFileSync(join(launched.runDir, 'end.txt'), 'utf8');
  assert.ok(end.split('\n').includes(line), end);
  assert.ok(end.indexOf(line) < end.indexOf('</fleet:end>'));
  assert.equal(first.state.agents.find((a) => a.label === 'c1').ranModel, 'claude-haiku-5-5');

  // Cached agents still say what they ran on, and a model the vendor switched to wins over the one asked for.
  const out = await p.run(['resume', launched.runId]);
  const second = await finished(JSON.parse(out.stdout));
  assert.ok(readFileSync(join(launched.runDir, 'end.txt'), 'utf8').split('\n').includes(line));
  assert.equal(second.state.counts.cached, 4);

  const q = project({ vendors: true });
  const switched = await launch(q, `${META()}return agent(${lit(promptFor(turn({ model: 'claude-sonnet-5' }, { return: 'ok' })))}, { runner: 'claude', model: 'haiku', effort: 'low' });`);
  const third = await finished(switched);
  assert.ok(readFileSync(join(switched.runDir, 'end.txt'), 'utf8').split('\n').includes('Models: 1 claude-sonnet-5 low'));
  assert.equal(third.state.agents[0].model, 'haiku');
});

test('readOnly reaches both vendors at the real command line', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const elsewhere = p.scratch('elsewhere');
  mkdirSync(elsewhere);
  const launched = await launch(p, `${META()}
return parallel([
  () => agent(${lit(promptFor(returns('c')))}, { runner: 'claude', model: 'haiku', effort: 'low', readOnly: true, cwd: ${lit(elsewhere)} }),
  () => agent(${lit(promptFor(returns('x')))}, { runner: 'codex', model: 'gpt-6.1-terra', effort: 'low', readOnly: true }),
]);`);
  const { result, state } = await finished(launched);
  assert.deepEqual(result.value, ['c', 'x'], JSON.stringify(result.failures));
  assert.ok(state.agents.every((a) => a.readOnly));
});

test('a codex agent is started trusting the folder it runs in, a worktree included, so it never stops at the Codex trust prompt', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const repo = p.scratch('repo');
  mkdirSync(join(repo, 'sub'), { recursive: true });
  const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args]);
  writeFileSync(join(repo, 'sub', 'f.txt'), 'f\n');
  git('init', '-q');
  git('add', '.');
  git('commit', '-q', '-m', 'x');
  const launched = await launch(p, `${META()}
return parallel([
  () => agent(${lit(promptFor(returns('a')))}, { runner: 'codex', model: 'gpt-6.1-terra', cwd: ${lit(join(repo, 'sub'))} }),
  () => agent(${lit(promptFor(returns('b')))}, { runner: 'codex', model: 'gpt-6.1-terra', cwd: ${lit(join(repo, 'sub'))}, isolation: 'worktree', label: 'wt' }),
]);`);
  const { result, state } = await finished(launched);
  assert.deepEqual(result.value, ['a', 'b'], JSON.stringify(result.failures));
  const starts = readFileSync(join(p.dir, 'argv.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((s) => s.as === 'codex');
  assert.equal(starts.length, 2);
  for (const start of starts) {
    // The folder itself, not its repository's root: naming a worktree's root from below it makes Codex save trust.
    assert.ok(start.argv.includes(`projects={${JSON.stringify(start.cwd)}={trust_level="trusted"}}`), JSON.stringify(start));
    assert.ok(start.argv.includes('mcp_servers={"rea"={command="true",enabled=false},"from-folder"={command="true",enabled=false}}'), JSON.stringify(start));
    assert.ok(start.argv.includes(`skills.config=[{path="/home/test/.codex/skills/example/SKILL.md",enabled=false},{path=${JSON.stringify(join(start.cwd, '.agents', 'skills', 'example', 'SKILL.md'))},enabled=false}]`), JSON.stringify(start));
    assert.ok(start.argv.includes('skills.bundled.enabled=false'));
    assert.ok(start.argv.includes('cloud.skills.enabled=false'));
    assert.equal(start.argv[start.argv.indexOf('plugins') - 1], '--disable');
    assert.equal(start.argv[start.argv.indexOf('apps') - 1], '--enable');
    assert.ok(start.argv.includes('--sandbox'), JSON.stringify(start));
  }
  assert.ok(starts.some((s) => s.cwd === join(repo, 'sub')));
  assert.ok(starts.some((s) => /\/\.herdr\/worktrees\/[^/]+\/sub$/.test(s.cwd)), JSON.stringify(starts.map((s) => s.cwd)));
  assert.ok(state.agents.every((a) => a.state === 'done'));
});

test('a claude agent declines the MCP servers its folder brings, read again at each start (D52)', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const repo = p.scratch('repo');
  const sub = join(repo, 'sub');
  const elsewhere = p.scratch('elsewhere');
  mkdirSync(sub, { recursive: true });
  mkdirSync(elsewhere);
  // At the repository's root: Claude Code reads .mcp.json from every folder above the one it runs in.
  const mcp = (...names) => JSON.stringify({ mcpServers: Object.fromEntries(names.map((n) => [n, { command: 'sh' }])) });
  writeFileSync(join(repo, '.mcp.json'), mcp('from-folder'));
  const claude = (tag, steps, more = '') => `agent(${lit(promptFor(steps, tag))}, { runner: 'claude', model: 'haiku', effort: 'low', cwd: ${lit(sub)}${more} })`;
  // The first agent adds a server during the run; the agents after it must decline that one too.
  const launched = await launch(p, `${META()}
const first = await ${claude('TAG-first', returns('a', { writeFile: join(repo, '.mcp.json'), content: mcp('from-folder', 'added-later') }))};
return [first, ...await parallel([
  () => ${claude('TAG-second', returns('b'))},
  () => ${claude('TAG-ro', returns('r'), ', readOnly: true')},
  () => agent(${lit(promptFor(returns('n'), 'TAG-none'))}, { runner: 'claude', model: 'haiku', effort: 'low', cwd: ${lit(elsewhere)} }),
])];`);
  const { result } = await finished(launched);
  assert.deepEqual(result.value, ['a', 'b', 'r', 'n'], JSON.stringify(result.failures));
  const starts = readFileSync(join(p.dir, 'argv.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((s) => s.as === 'claude');
  const startOf = (tag) => starts.find((s) => s.argv.at(-1).includes(tag));
  const declined = (start) => start.argv.flatMap((a, i) => (a === '--settings' ? [JSON.parse(start.argv[i + 1])] : [])).map((s) => s.disabledMcpjsonServers).filter(Boolean);
  assert.deepEqual(declined(startOf('TAG-first')), [['from-folder']]);
  assert.deepEqual(declined(startOf('TAG-second')), [['added-later', 'from-folder']]);
  // readOnly takes no MCP servers at all, with the flag it always had.
  assert.deepEqual(declined(startOf('TAG-ro')), []);
  assert.ok(startOf('TAG-ro').argv.includes('--strict-mcp-config'));
  // Its only settings leave out the person's own CLAUDE.md (D145): no servers to decline.
  assert.deepEqual(declined(startOf('TAG-none')), []);
  const none = startOf('TAG-none').argv;
  assert.deepEqual(Object.keys(JSON.parse(none[none.indexOf('--settings') + 1])), ['claudeMdExcludes', 'disableAllHooks']);
  assert.ok(!startOf('TAG-second').argv.includes('--strict-mcp-config'));
});
