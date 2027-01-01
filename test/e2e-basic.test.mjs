import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { META, FLEET, enginePid, finished, hcJson, launch, launchClosed, agentTerminals, endsIn, project, promptFor, readJournal, readState, returns, rowWhen, sleep, startLead, turn, typedSoFar, until } from './harness.mjs';

const TIMEOUT = { timeout: 180000 };
const lit = (value) => JSON.stringify(value);

test('the request, report() and the lead summary: kept where the panel reads them, failures once', TIMEOUT, async () => {
  const p = project();
  const body = `${META()}report('first'); const [a, b] = await parallel([() => agent(${lit(promptFor(returns('A')))}, { label: 'a' }), () => agent('x', { label: 'bad', runner: 'nope' })]); report('Plain words for a person'); return { a, b };`;
  const launched = await launch(p, body, ['--request', '  Is it right?  ']);
  const { result } = await finished(launched);
  assert.equal(JSON.parse(readFileSync(join(launched.runDir, 'run.json'))).request, 'Is it right?');
  assert.equal(result.report, 'Plain words for a person');
  assert.deepEqual(result.value, { a: 'A', b: null });
  // The same rows failures() gives the script (an agent's failure once, without its slot's echo).
  assert.deepEqual(result.distinctFailures, [{ label: 'parallel[1]', reason: 'unknown runner "nope". Known: claude, codex, agy, muse, fake' }]);
  assert.match(readFileSync(join(launched.runDir, 'end.txt'), 'utf8'), new RegExp(`Write the panel summary: fleet summary ${launched.runId} `));

  const short = await p.run(['summary', launched.runId, 'Yes: both checks pass.']);
  assert.equal(short.code, 0, short.stderr);
  assert.equal(short.stderr, '');
  const status = JSON.parse((await p.run(['status', launched.runId, '--json'])).stdout);
  assert.equal(status.summary, 'Yes: both checks pass.');
  assert.equal(status.request, 'Is it right?');
  const long = await p.run(['summary', launched.runId, 'A sentence that goes on. '.repeat(30)]);
  assert.equal(long.code, 0);
  assert.match(long.stderr, /kept, but it is \d+ characters/);
  assert.equal((await p.run(['summary', launched.runId, 'x'.repeat(5000)])).code, 0, 'kept, however long');
  assert.equal(JSON.parse((await p.run(['status', launched.runId, '--json'])).stdout).summary.length, 5000);
  assert.equal((await p.run(['summary', launched.runId, '   '])).code, 1);
});

// Case 1
test('text and schema results, parallel barrier, pipeline, phase and log', TIMEOUT, async () => {
  const p = project();
  const gate = p.scratch('gate');
  const source = `${META()}
phase('One');
log('starting', { n: 1 });
const text = await agent(${lit(promptFor(returns('plain text')))}, { label: 'text' });
const obj = await agent(${lit(promptFor(returns({ answer: 42 })))}, { label: 'obj', schema: { type: 'object', required: ['answer'], properties: { answer: { type: 'number' } } } });
phase('Two');
log('barrier-before');
const both = await parallel([
  () => agent(${lit(promptFor(turn({ waitFile: gate }, { return: 'slow' }), 'slow'))}, { label: 'slow' }),
  () => agent(${lit(promptFor(returns('quick'), 'quick'))}, { label: 'quick' }),
]);
log('barrier-after');
const seen = [];
const piped = await pipeline(['a', 'b', 'c'],
  (prev, item, i) => { seen.push([prev, item, i]); return i === 1 ? null : agent(${lit(promptFor(returns('from-agent'), 'stage'))} + i, { label: 'stage-' + i }); },
  (prev, item, i) => { seen.push([prev, item, i]); return prev + ':' + item + ':' + i; });
return { text, obj, both, piped, seen };`;
  const launched = await launch(p, source, ['--args', '{"k":1}']);
  assert.equal(launched.status, 'async_launched');
  assert.match(launched.runId, /^wf_[0-9a-f]{12}$/);
  assert.ok(existsSync(launched.scriptPath));

  await until(() => readState(launched.runDir)?.agents.find((a) => a.label === 'quick' )?.state === 'done', 'quick to finish');
  const during = readState(launched.runDir);
  assert.equal(during.agents.find((a) => a.label === 'slow').state !== 'done', true);
  assert.equal(during.phases.find((x) => x.title === 'One').state, 'done');
  assert.equal(during.phases.find((x) => x.title === 'Two').state, 'running');
  assert.equal(during.logs.some((l) => l.message === 'barrier-before'), true);
  assert.equal(during.logs.some((l) => l.message === 'barrier-after'), false, 'parallel is a barrier');
  writeFileSync(gate, 'go');

  const { result, state, events, journal } = await finished(launched);
  assert.equal(result.status, 'completed');
  const { seen, ...values } = result.value;
  assert.deepEqual(values, { text: 'plain text', obj: { answer: 42 }, both: ['slow', 'quick'], piped: ['from-agent:a:0', null, 'from-agent:c:2'] });
  // Stage one runs item by item; stage two in whichever order the agents finished.
  assert.deepEqual(seen.slice(0, 3), [['a', 'a', 0], ['b', 'b', 1], ['c', 'c', 2]]);
  assert.deepEqual(seen.slice(3).sort(), [['from-agent', 'a', 0], ['from-agent', 'c', 2]]);
  assert.equal(state.status, 'completed');
  assert.ok(state.logs.some((l) => l.message === 'starting {"n":1}'));
  assert.deepEqual(state.phases.map((x) => [x.title, x.state]), [['One', 'done'], ['Two', 'done']]);
  assert.ok(events.some((e) => e.type === 'phase' && e.title === 'Two'));
  assert.ok(events.some((e) => e.type === 'log' && e.message === 'barrier-after'));
  assert.equal(state.counts.done, 6);
  assert.ok(state.agents.every((a) => a.terminal === null && a.state === 'done'));
  assert.equal(journal.filter((r) => r.type === 'result').length, 6);
  assert.equal(journal[0].type, 'launched');
  assert.deepEqual(await agentTerminals(launched.runId), []);
});

// Case 2
test('12 agents with --concurrency 3 never exceed 3, measured from events', TIMEOUT, async () => {
  const p = project();
  const source = `${META()}
return await parallel(Array.from({ length: 12 }, (_, i) => () => agent(${lit(promptFor(returns('r'), 'n'))} + i, { label: 'n' + i })));`;
  const { events, result, state } = await finished(await launch(p, source, ['--concurrency', '3']));
  assert.equal(result.value.length, 12);
  let now = 0;
  let peak = 0;
  const open = new Set();
  for (const e of events) {
    if (e.type !== 'agent') continue;
    if (e.state === 'starting') open.add(e.index);
    else if (['done', 'failed', 'skipped'].includes(e.state)) open.delete(e.index);
    now = open.size;
    peak = Math.max(peak, now);
  }
  assert.equal(peak, 3);
  assert.equal(state.counts.done, 12);
  // FIFO
  const starts = events.filter((e) => e.type === 'agent' && e.state === 'starting').map((e) => e.index);
  assert.deepEqual(starts, [...starts].sort((a, b) => a - b));
});

// Case 3
test('keys do not depend on completion order', TIMEOUT, async () => {
  const p = project();
  const gates = [0, 1, 2].map((i) => p.scratch(`g${i}`));
  const source = `${META()}
await parallel(${lit(gates)}.map((gate, i) => () => agent(${lit('SCENARIO<<')} + JSON.stringify(${lit(turn())}.flatMap((s) => s.status === 'done' ? [{ waitFile: gate }, { return: 'p' + i }, s] : [s])) + '>> p' + i, { label: 'par-' + i })));
await pipeline(['x', 'y'],
  (item, _, i) => agent(${lit(promptFor(returns('stage1')))} + item, { label: 'one-' + item }),
  (prev, item) => agent(${lit(promptFor(returns('stage2')))} + item, { label: 'two-' + item }));
await agent(${lit(promptFor(returns('end')))}, { label: 'end' });
return 'ok';`;

  async function runInOrder(order) {
    for (const g of gates) rmSync(g, { force: true });
    const launched = await launch(p, source);
    await until(() => (readState(launched.runDir)?.agents.filter((a) => a.state === 'working').length ?? 0) >= 3, 'three working');
    for (const i of order) {
      writeFileSync(gates[i], 'go');
      await until(() => readState(launched.runDir)?.agents[i].state === 'done', `par-${i} done`);
    }
    const { journal } = await finished(launched);
    const keys = Object.fromEntries(journal.filter((r) => r.type === 'started').map((r) => [r.label, r.key]));
    const finishOrder = journal.filter((r) => r.type === 'result').slice(0, 3).map((r) => r.value);
    return { keys, finishOrder };
  }

  const first = await runInOrder([0, 1, 2]);
  const second = await runInOrder([2, 1, 0]);
  assert.deepEqual(first.finishOrder, ['p0', 'p1', 'p2']);
  assert.deepEqual(second.finishOrder, ['p2', 'p1', 'p0']);
  assert.equal(Object.keys(first.keys).length, 8);
  assert.deepEqual(first.keys, second.keys);
  assert.equal(new Set(Object.values(first.keys)).size, 8);
});

// Case 15
test('state.json stays valid JSON and under 1 MiB with 300 agents', { timeout: 300000 }, async () => {
  const p = project();
  const longLog = 'é'.repeat(400);
  const source = `${META()}
for (let i = 0; i < 250; i++) log(${lit(longLog)} + i);
const results = await parallel(Array.from({ length: 300 }, (_, i) => () => agent(${lit(promptFor(returns('r'.repeat(300))))} + ${lit('x'.repeat(300))} + i, { label: 'agent-with-a-rather-long-label-' + i, phase: 'One' })));
return results.filter(Boolean).length;`;
  const launched = await launch(p, source, ['--concurrency', '24']);
  const statePath = join(launched.runDir, 'state.json');
  let samples = 0;
  let largest = 0;
  let done = false;
  const sampler = (async () => {
    while (!done) {
      if (existsSync(statePath)) {
        const text = readFileSync(statePath);
        largest = Math.max(largest, text.length);
        const parsed = JSON.parse(text.toString('utf8'));
        assert.equal(parsed.v, 1);
        samples++;
      }
      await sleep(40);
    }
  })();
  const { result, state } = await finished(launched, 280000);
  done = true;
  await sampler;
  assert.equal(result.value, 300);
  assert.ok(samples > 5, `samples ${samples}`);
  assert.ok(largest < 1024 * 1024, `largest ${largest}`);
  assert.equal(state.agents.length, 300);
  assert.equal(state.logs.length, 200);
  assert.ok(state.agents.every((a) => a.promptPreview.length <= 200 && (a.resultPreview ?? '').length <= 200));
});

test('a prompt over 100 KB goes through brief.md, past the size limit of one argument', TIMEOUT, async () => {
  const p = project();
  const gate = p.scratch('gate');
  const source = `${META()}
return await agent(${lit(promptFor(turn({ waitFile: gate }, { return: 'big ok' })))} + 'x'.repeat(140000), { label: 'big' });`;
  const launched = await launch(p, source);
  const row = await rowWhen(launched, 0, 'working');
  assert.match((await hcJson(['get', row.terminal])).argv.at(-1), /^Read and follow /);
  writeFileSync(gate, 'go');
  const { result } = await finished(launched);
  assert.equal(result.value, 'big ok');
  assert.ok(readFileSync(join(launched.runDir, 'agents', '0', 'brief.md'), 'utf8').length > 140000);
});

test('--cwd sets where agents run; opts.cwd is relative to it', TIMEOUT, async () => {
  const p = project();
  const base = join(p.work, 'base');
  mkdirSync(join(base, 'sub'), { recursive: true });
  const atBase = p.scratch('at-base');
  const atSub = p.scratch('at-sub');
  const path = p.script('w.js', `${META()}
await agent(${lit(promptFor(returns('a', { recordCwd: atBase }), 'a'))});
await agent(${lit(promptFor(returns('b', { recordCwd: atSub }), 'b'))}, { cwd: 'sub' });
return 1;`);
  const run = await p.run(['run', path, '--cwd', base, '--wait']);
  assert.equal(run.code, 0, run.stderr);
  assert.equal(readFileSync(atBase, 'utf8'), base);
  assert.equal(readFileSync(atSub, 'utf8'), join(base, 'sub'));
});

test('config concurrency sets the limit', TIMEOUT, async () => {
  const p = project({ config: { concurrency: 1 } });
  const launched = await launch(p, `${META()}return await parallel([0, 1].map((i) => () => agent(${lit(promptFor(turn({ sleep: 600000 })))} + i)));`);
  // Both calls were made before the first could start, so with room the second would be past queued.
  await rowWhen(launched, 0, 'working');
  assert.equal(readState(launched.runDir).agents[1].state, 'queued');
  assert.equal((await p.run(['stop', launched.runId])).code, 0);
  assert.deepEqual(readJournal(launched.runDir).filter((r) => r.type === 'started').map((r) => r.index), [0]);
});

test('--wait exits nonzero on a failed run and on a lost engine', TIMEOUT, async () => {
  const p = project();
  const failed = await p.run(['run', p.script('f.js', `${META()}throw new Error('boom');`), '--wait']);
  assert.equal(failed.code, 1);
  assert.match(failed.stderr, /boom/);

  const waiting = p.run(['run', p.script('l.js', `${META()}return await agent(${lit(promptFor(turn({ sleep: 600000 })))});`), '--wait']);
  const runId = await until(() => readdirSync(p.runsRoot).find((id) => readState(join(p.runsRoot, id))?.agents[0]?.state === 'working'), 'the agent');
  process.kill(enginePid({ runDir: join(p.runsRoot, runId) }), 'SIGKILL');
  const lost = await waiting;
  assert.equal(lost.code, 1);
  assert.match(lost.stderr, /died without a result/);
});

test('--wait does not type the end message into the lead', TIMEOUT, async () => {
  const p = project();
  const input = p.scratch('lead.log');
  const lead = await startLead(p, [{ logInput: input }, { status: 'idle' }]);
  const run = await p.run(['run', p.script('w.js', `${META()}return 'quiet';`), '--wait'], { env: { HC_TERMINAL_ID: lead } });
  assert.equal(run.stdout.trim(), 'quiet');
  const [runId] = readdirSync(p.runsRoot);
  await launchClosed(JSON.parse(readFileSync(join(p.runsRoot, runId, 'run.json'), 'utf8')).engineTerminal);
  await typedSoFar(lead, input);
  assert.equal(endsIn(input), 0);
});

test('watch follows a live run until it ends', TIMEOUT, async () => {
  const p = project();
  const gate = p.scratch('gate');
  const finish = p.scratch('finish');
  const steps = turn({ waitFile: gate }, { status: 'working', msg: 'second stretch' }, { waitFile: finish }, { return: 'x' });
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(steps))});`);
  await rowWhen(launched, 0, 'working');
  const watching = spawn(FLEET, ['watch', launched.runId], { env: { ...process.env, ...p.env }, cwd: p.work, stdio: ['ignore', 'pipe', 'ignore'] });
  let stdout = '';
  watching.stdout.on('data', (chunk) => { stdout += chunk; });
  const ended = new Promise((done) => watching.once('close', done));
  await until(() => /working/.test(stdout), 'its first view');
  // A change made after that view: it shows only if watch is still following.
  writeFileSync(gate, 'go');
  await until(() => /second stretch/.test(stdout), 'its view of what changed since');
  writeFileSync(finish, 'go');
  await ended;
  assert.match(stdout, /completed/);
});

test('Claude Code options are accepted and logged as having no effect; a sandbox outside codex is logged too', TIMEOUT, async () => {
  const p = project();
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(returns('x')))}, { agentType: 'a', disallowedTools: [], bashCommandClamp: 1, sandbox: 'read-only' });`);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'x');
  assert.ok(state.logs.some((l) => /agentType has no effect/.test(l.message)));
  assert.ok(state.logs.some((l) => /sandbox has no effect on claude/.test(l.message)));
});

test('stallMs that is not a number of milliseconds rejects', TIMEOUT, async () => {
  const p = project();
  const launched = await launch(p, `${META()}return await parallel(['soon', -1].map((stallMs) => () => agent('x', { stallMs })));`);
  const { result } = await finished(launched);
  assert.deepEqual(result.value, [null, null]);
  assert.equal(result.failures.filter((f) => /stallMs must be a number/.test(f.reason)).length, 2);
});

test('clearTimeout cancels; an empty text return is refused', TIMEOUT, async () => {
  const p = project();
  const { result, events } = await finished(await launch(p, `${META()}
const id = setTimeout(() => log('FIRED'), 30);
clearTimeout(id);
await new Promise((done) => setTimeout(done, 120));
return 'ok';`));
  assert.equal(result.value, 'ok');
  assert.ok(!events.some((e) => e.type === 'log' && e.message === 'FIRED'));

  const gate = p.scratch('gate');
  const log = p.scratch('empty.log');
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(turn({ raw: '', logTo: log }, { waitFile: gate }, { return: 'real' })))});`);
  await until(() => existsSync(log), 'the empty return');
  const [call] = readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(call.code, 1);
  assert.match(call.stderr, /stdin was empty/);
  writeFileSync(gate, 'go');
  const { state } = await finished(launched);
  assert.ok(existsSync(join(launched.runDir, 'agents', '0', 'screen.txt')), 'a returned agent has its screen saved');
  assert.equal(state.agents[0].error, null);
});

// The handbook's "What agent() can give you": a schema can allow false, 0, '' and null, and null is also what a failure
// gives, so a bare null cannot be told from one, while filter((r) => r !== null) keeps every other valid value.
test('falsy schema values come through; a valid null looks like a failure to parallel, pipeline and the filter', TIMEOUT, async () => {
  const p = project();
  const any = lit({ type: ['boolean', 'number', 'string', 'null'] });
  const { result } = await finished(await launch(p, `${META()}
const ask = (step, label) => agent(${lit('')} + step, { label, schema: ${any} });
const got = await parallel([
  () => ask(${lit(promptFor(returns(false)))}, 'false'),
  () => ask(${lit(promptFor(returns(0)))}, 'zero'),
  () => ask(${lit(promptFor(turn({ raw: '""', json: true })))}, 'empty'),
  () => ask(${lit(promptFor(returns(null)))}, 'null'),
  () => agent('x', { label: 'bad', runner: 'nope' }),
]);
const piped = await pipeline([0], () => ask(${lit(promptFor(returns(null), 'piped'))}, 'piped'), () => 'reached');
return { got, kept: got.filter((r) => r !== null), dropped: got.filter(Boolean).length, piped, failed: failures().map((f) => f.label) };`));
  assert.equal(result.status, 'completed');
  assert.deepEqual(result.value, { got: [false, 0, '', null, null], kept: [false, 0, ''], dropped: 0, piped: [null], failed: ['parallel[4]'] });
});

test('state.json stays under 1 MiB for a huge error, description, phase and row phase; result.json keeps the error', TIMEOUT, async () => {
  const p = project();
  const size = (launched) => statSync(join(launched.runDir, 'state.json')).size;
  const thrown = await launch(p, `${META()}throw new Error('x'.repeat(2000000));`);
  const failed = await finished(thrown);
  assert.ok(size(thrown) < 1024 * 1024, String(size(thrown)));
  assert.ok(failed.result.error.length > 2000000);
  assert.ok(failed.state.error.length > 0);

  const described = await launch(p, `export const meta = { name: 'big', description: ${lit('d'.repeat(2000000))} };\nreturn 1;`);
  await finished(described);
  assert.ok(size(described) < 1024 * 1024, String(size(described)));

  const phased = await launch(p, `${META()}phase('t'.repeat(1200000)); return await agent(${lit(promptFor(returns('x')))}, { phase: 'p'.repeat(2000000) });`);
  const done = await finished(phased);
  assert.equal(done.result.value, 'x');
  assert.ok(size(phased) < 1024 * 1024, String(size(phased)));
});

test('fleet status, ls, result, watch and --wait on a finished run', TIMEOUT, async () => {
  const p = project();
  const source = `${META('listed')}return await agent(${lit(promptFor(returns('value')))});`;
  const path = p.script('w.js', source);
  const waited = await p.run(['run', path, '--wait']);
  assert.equal(waited.code, 0);
  assert.equal(waited.stdout.trim(), 'value');
  const ls = JSON.parse((await p.run(['ls', '--json'])).stdout);
  assert.equal(ls.length, 1);
  assert.equal(ls[0].name, 'listed');
  const elsewhere = await p.run(['ls', '--json'], { cwd: p.env.XDG_CONFIG_HOME });
  assert.equal(JSON.parse(elsewhere.stdout).length, 0);
  assert.equal(JSON.parse((await p.run(['ls', '--all', '--json'], { cwd: p.env.XDG_CONFIG_HOME })).stdout).length, 1);
  const id = ls[0].runId;
  assert.equal((await p.run(['result', id])).stdout.trim(), 'value');
  const status = JSON.parse((await p.run(['status', id, '--json'])).stdout);
  assert.equal(status.status, 'completed');
  assert.match((await p.run(['status', id])).stdout, /completed/);
  assert.match((await p.run(['watch', id])).stdout, /completed/);
  assert.equal((await p.run(['status', 'wf_nothinghere'])).code, 1);
});

test('fleet paths names the runs folder a launch writes into, and the config file', TIMEOUT, async () => {
  const p = project();
  const paths = JSON.parse((await p.run(['paths', '--json'])).stdout);
  assert.equal(paths.runs, join(p.env.XDG_STATE_HOME, 'fleet', 'runs'));
  assert.equal(paths.config, join(p.env.XDG_CONFIG_HOME, 'fleet', 'config.json'));
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(returns('x')))});`);
  assert.equal(dirname(launched.runDir), paths.runs);
  await finished(launched);
  assert.match((await p.run(['paths'])).stdout, new RegExp(`^runs +${paths.runs}$`, 'm'));
});

test('script failure is reported with its error and un-awaited agents are stopped', TIMEOUT, async () => {
  const p = project();
  const failed = await finished(await launch(p, `${META()}throw new Error('boom at the end');`));
  assert.equal(failed.result.status, 'failed');
  assert.match(failed.result.error, /boom at the end/);
  assert.equal(failed.state.status, 'failed');

  const launched = await launch(p, `${META()}
agent(${lit(promptFor(turn({ sleep: 600000 })))}, { label: 'forgotten' });
await new Promise((done) => setTimeout(done, 300));
return 'finished early';`);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'finished early');
  assert.equal(state.agents[0].state, 'stopped');
  assert.ok(state.logs.some((l) => /without waiting for: forgotten/.test(l.message)));
  assert.deepEqual(await agentTerminals(launched.runId), []);
});

test('a launch says what started and how to stop it, in its output and in run.json', TIMEOUT, async () => {
  const p = project();
  const path = p.script('notice.js', `${META('notice-run')}return await agent(${lit(promptFor(returns('x')))});`);
  const out = await p.run(['run', path]);
  assert.equal(out.code, 0);
  const launched = JSON.parse(out.stdout);
  const run = JSON.parse(readFileSync(join(launched.runDir, 'run.json')));
  assert.equal(launched.notice, run.notice);
  assert.equal(out.stderr.includes(run.notice), true);
  assert.match(run.notice, /notice-run/);
  assert.match(run.notice, /a test workflow/);
  assert.match(run.notice, new RegExp(`fleet stop ${launched.runId}`));
  assert.match(run.notice, /Accounts: claude native login; codex native login/);
  assert.match(run.notice, /Lead: /);
  await finished(launched);
  const status = await p.run(['status', launched.runId, '--json']);
  assert.equal(JSON.parse(status.stdout).notice, run.notice);
});

test('every command takes --help, -h and fleet help <command>, from the options it parses; fleet --help lists them all', TIMEOUT, async () => {
  const p = project();
  const top = await p.run(['--help']);
  assert.equal(top.code, 0);
  const commands = [...top.stdout.matchAll(/^ {2}fleet ([a-z]+)\b/gm)].map((m) => m[1]);
  assert.equal(commands.length, 23, commands.join(' '));
  assert.ok(commands.includes('prune'));
  for (const name of commands) {
    // Switched off, as in a sandbox, help still answers: it runs before the command does.
    const help = await p.run([name, '--help'], { env: { FLEET_DISABLE: '1' } });
    assert.equal(help.code, 0, `${name}: ${help.stderr}`);
    const usage = help.stdout.split('\n')[0];
    assert.match(usage, new RegExp(`^usage: fleet ${name}\\b`));
    assert.ok(top.stdout.includes(`  ${usage.slice('usage: '.length)}`), `fleet --help shows ${name}'s whole synopsis`);
    for (const [, flag] of usage.matchAll(/\[--([a-z-]+)/g)) assert.match(help.stdout, new RegExp(`^ {2}--${flag}\\b`, 'm'), `${name} --${flag} has a line`);
    assert.equal((await p.run([name, '-h'])).stdout, help.stdout);
    assert.equal((await p.run(['help', name])).stdout, help.stdout);
    const wrong = await p.run([name, '--no-such-option']);
    assert.equal(wrong.code, 1);
    assert.match(wrong.stderr, new RegExp(`Unknown option '--no-such-option'.*\\(see: fleet ${name} --help\\)`));
  }
  // The gaps the old text had.
  assert.match(top.stdout, /fleet resume <runId> \[--script path\] \[--wait\] \[--json\]/);
  for (const name of ['summary', 'stop', 'approve', 'deny']) assert.match(top.stdout, new RegExp(`fleet ${name} .*\\[--json\\]`));
  assert.match(top.stdout, /fleet --version/);
  const resume = (await p.run(['resume', '--help'])).stdout;
  assert.match(resume, /keeps what the first launch was given: --request, --task, --args, --cwd, --concurrency, --keep-agents, and where its accounts come from, whatever config\.json says now/);
  // -h after -- is an argument, not a request for help.
  const path = await p.run(['check', '--', '-h']);
  assert.equal(path.code, 1);
  assert.match(path.stderr, /no such script: .*-h/);
  assert.equal((await p.run(['help', 'nope'])).code, 1);
  assert.equal((await p.run(['help', 'run', 'resume'])).code, 1);
});

test('FLEET_DISABLE makes run and resume refuse, and leaves everything else working', TIMEOUT, async () => {
  const p = project();
  const path = p.script('off.js', `${META('off-run')}return await agent(${lit(promptFor(returns('x')))});`);
  const refused = await p.run(['run', path], { env: { FLEET_DISABLE: '1' } });
  assert.notEqual(refused.code, 0);
  assert.match(refused.stderr, /FLEET_DISABLE/);
  const launched = await launch(p, `${META('off-run')}return await agent(${lit(promptFor(returns('x')))});`, [], { env: { FLEET_DISABLE: '0' } });
  await finished(launched);
  const resumed = await p.run(['resume', launched.runId], { env: { FLEET_DISABLE: '1' } });
  assert.notEqual(resumed.code, 0);
  assert.match(resumed.stderr, /FLEET_DISABLE/);
  const status = await p.run(['status', launched.runId], { env: { FLEET_DISABLE: '1' } });
  assert.equal(status.code, 0);
});
