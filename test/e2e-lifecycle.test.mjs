import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { processes } from '../src/platform/index.mjs';
import { FAKE, META, engineOf, finished, hc, hcJson, hcWrapper, launch, launchClosed, agentTerminals, endsIn, project, promptFor, readJournal, readState, returns, sleep, startLead, turn, typedSoFar, until } from './harness.mjs';

const TIMEOUT = { timeout: 180000 };
// Run from a shell, the program after it runs as `claude`, as Claude Code does.
const AS_CLAUDE = `bash -c 'exec -a claude "$0" "$@"'`;
const lit = (value) => JSON.stringify(value);

const fleetScript = `${META()}
return await parallel(Array.from({ length: 6 }, (_, i) => () => agent(${lit(promptFor(turn({ sleep: 600000 })))} + i, { label: 'h' + i })));`;

// Case 9
test('fleet stop ends all children, status killed, no failed rows', TIMEOUT, async () => {
  const p = project();
  const launched = await launch(p, fleetScript, ['--concurrency', '3']);
  await until(() => readState(launched.runDir)?.counts?.running === 3 && readState(launched.runDir).agents.filter((a) => a.state === 'working').length === 3, 'three working');
  assert.equal((await agentTerminals(launched.runId)).length, 3);
  const stopped = await p.run(['stop', launched.runId, '--json']);
  assert.equal(stopped.code, 0, stopped.stderr);
  assert.deepEqual(JSON.parse(stopped.stdout), { runId: launched.runId, status: 'killed' });
  assert.deepEqual(await agentTerminals(launched.runId), []);
  const state = readState(launched.runDir);
  assert.equal(state.status, 'killed');
  assert.equal(readJournal(launched.runDir).filter((r) => r.type === 'failed').length, 0);
  assert.equal(JSON.parse(readFileSync(join(launched.runDir, 'result.json'))).status, 'killed');
  assert.equal(existsSync(join(launched.runDir, 'lock')), false);
});

test('hc kill on the engine ends all children, status killed, no failed rows', TIMEOUT, async () => {
  const p = project();
  const launched = await launch(p, fleetScript, ['--concurrency', '3']);
  await until(() => readState(launched.runDir)?.agents.filter((a) => a.state === 'working').length === 3, 'three working');
  assert.equal((await hc(['kill', engineOf(launched)])).code, 0);
  await until(async () => (await agentTerminals(launched.runId)).length === 0, 'children to end');
  const state = readState(launched.runDir);
  assert.equal(state.status, 'killed');
  assert.equal(readJournal(launched.runDir).filter((r) => r.type === 'failed').length, 0);
  assert.ok(!(await hcJson(['ls'])).terminals.some((t) => t.address === engineOf(launched)), 'the engine has ended');
  assert.equal(existsSync(join(launched.runDir, 'lock')), false);
});

// Case 10
test('the end message reaches the lead through hc send, exactly once', TIMEOUT, async () => {
  const p = project();
  const input = p.scratch('lead.log');
  const lead = await startLead(p, [{ logInput: input }, { status: 'idle' }]);
  const launched = await launch(p, `${META('notify-me')}return await agent(${lit(promptFor(returns('the answer')))});`, [], { env: { HC_TERMINAL_ID: lead } });
  const { state } = await finished(launched);
  assert.equal(state.lead, lead);
  await until(() => endsIn(input) === 1, 'the end message');
  await launchClosed(engineOf(launched));
  await typedSoFar(lead, input);
  assert.equal(endsIn(input), 1);
  const typed = readFileSync(input, 'utf8');
  assert.match(typed, /status="completed" name="notify-me"/);
  assert.match(typed, /<result>the answer<\/result>/);
  assert.match(typed, /<hc from=/);
  assert.equal(JSON.parse((await p.run(['status', launched.runId, '--json'])).stdout).end.state, 'delivered');
  await hc(['kill', lead]);
});

// D18: hc keeps a terminal `reported`, with its last status, after the agent that reported has exited.
test('nothing is typed into a lead that has quit back to its shell: agent text cannot run as commands', TIMEOUT, async () => {
  const p = project();
  const pwned = p.scratch('PWNED');
  const quit = p.scratch('quit');
  const gate = p.scratch('gate');
  const shell = (await hcJson(['run', '--bg', '--no-notify', '--cwd', p.work, '--', 'bash', '--norc', '-i'])).address;
  await sleep(500);
  // An agent started from the shell, as a person starts one, known as Claude Code by its name. It reports status, then quits.
  assert.equal((await hc(['send', shell, `${AS_CLAUDE} ${process.execPath} ${FAKE} '${promptFor([{ status: 'idle' }, { waitFile: quit }, { exit: 0 }])}'`])).code, 0);
  await until(async () => (await hcJson(['get', shell])).status?.state === 'idle', 'the agent in the shell to report');
  const value = `findings\ntouch ${pwned}-line\n$(touch ${pwned}-substitution) \`touch ${pwned}-backtick\`\nend`;
  // hc notices a new foreground program a moment after it starts.
  await until(async () => (await hcJson(['get', shell])).foreground?.name !== 'bash', 'the agent in the foreground');
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(turn({ waitFile: gate }, { return: value })))});`, [], { env: { HC_TERMINAL_ID: shell } });
  assert.equal(launched.notify, true);
  writeFileSync(quit, 'bye');
  await until(async () => (await hcJson(['get', shell])).foreground?.name === 'bash', 'the shell to be back in the foreground');
  assert.equal((await hcJson(['get', shell])).reported, true);
  writeFileSync(gate, 'go');
  const { result } = await finished(launched);
  assert.equal(result.value, value);
  await launchClosed(launched.terminal);
  // A shell runs what is typed in order, so this one running means nothing earlier is left to run.
  const mark = p.scratch('mark');
  assert.equal((await hc(['send', shell, `touch ${mark}`])).code, 0);
  await until(() => existsSync(mark), 'the shell to run a later command');
  for (const how of ['line', 'substitution', 'backtick']) assert.equal(existsSync(`${pwned}-${how}`), false, how);
  const { end } = JSON.parse((await p.run(['status', launched.runId, '--json'])).stdout);
  assert.equal(end.state, 'undelivered');
  assert.match(end.reason, /back at a shell \(bash\)/);
  assert.doesNotMatch((await hc(['read', shell])).stdout, /fleet:end/);
  await hc(['kill', shell]);
});

test('a lead whose foreground program has exited is not typed into before hc notices', async () => {
  const { notTypable } = await import('../src/notify.mjs');
  const gone = spawnSync(process.execPath, ['-e', '']).pid;
  const claude = spawn('bash', ['-c', 'exec -a claude sleep 60'], { stdio: 'ignore' });
  await until(() => processes().argsOf(claude.pid)[0] === 'claude', 'claude to start');
  const record = (pid) => ({ reported: true, pid: process.pid, foreground: { name: 'node-MainThread', argv: ['node'], pid } });
  const other = spawn('sleep', ['60'], { stdio: 'ignore' });
  try {
    assert.equal(notTypable(record(claude.pid)), null);
    assert.match(notTypable(record(gone)), /has exited/);
    // A program with no children, standing in for a REPL or an editor.
    assert.match(notTypable(record(other.pid)), /runs node-MainThread, not Claude Code, Codex, agy or muse/);
  } finally {
    claude.kill();
    other.kill();
  }
  assert.match(notTypable({ ...record(process.pid), foreground: { name: 'zsh', argv: ['-zsh'], pid: process.pid } }), /back at a shell \(zsh\)/);
  assert.match(notTypable({ reported: false }), /does not report status/);
});

// D18: the shell list cannot name every program a lead's terminal may run next. Only Claude Code or Codex gets text.
test('nothing is typed into a lead that has quit to another program, such as a REPL, a database client or an editor', TIMEOUT, async () => {
  const p = project();
  const quit = p.scratch('quit');
  const gate = p.scratch('gate');
  const typed = p.scratch('typed');
  const shell = (await hcJson(['run', '--bg', '--no-notify', '--cwd', p.work, '--', 'bash', '--norc', '-i'])).address;
  await sleep(500);
  assert.equal((await hc(['send', shell, `${AS_CLAUDE} ${process.execPath} ${FAKE} '${promptFor([{ status: 'idle' }, { waitFile: quit }, { exit: 0 }])}'`])).code, 0);
  await until(async () => (await hcJson(['get', shell])).status?.state === 'idle', 'the agent in the shell to report');
  await until(async () => (await hcJson(['get', shell])).foreground?.name !== 'bash', 'the agent in the foreground');
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(turn({ waitFile: gate }, { return: 'findings' })))});`, [], { env: { HC_TERMINAL_ID: shell } });
  assert.equal(launched.notify, true);
  writeFileSync(quit, 'bye');
  await until(async () => (await hcJson(['get', shell])).foreground?.name === 'bash', 'the shell to be back in the foreground');
  // A program that takes each line typed as its input, standing in for python, psql, ssh or vim.
  assert.equal((await hc(['send', shell, `cat > ${typed}`])).code, 0);
  await until(async () => (await hcJson(['get', shell])).foreground?.name === 'cat', 'cat in the foreground');
  assert.equal((await hcJson(['get', shell])).reported, true);
  writeFileSync(gate, 'go');
  await finished(launched);
  await launchClosed(launched.terminal);
  // What reaches a terminal arrives in order, so once this line is in, so is anything typed before it.
  assert.equal((await hc(['send', shell, 'last line'])).code, 0);
  await until(() => existsSync(typed) && readFileSync(typed, 'utf8').includes('last line'), 'cat to take a later line');
  assert.equal(readFileSync(typed, 'utf8'), 'last line\n');
  const { end } = JSON.parse((await p.run(['status', launched.runId, '--json'])).stdout);
  assert.equal(end.state, 'undelivered');
  assert.match(end.reason, /runs cat, not Claude Code, Codex, agy or muse/);
  await hc(['kill', shell]);
});

// A wedged hc call is given up on after CONTROL_LIMIT_MS (30 s), so stop tries the kill again.
test('fleet stop ends a spinning script when its first hc kill hangs', TIMEOUT, async () => {
  const p = project();
  const once = p.scratch('kill-hung');
  const launched = await launch(p, `${META()}while (true) {}`);
  await until(() => existsSync(join(launched.runDir, 'lock')), 'the engine');
  const env = { FLEET_HC: hcWrapper(p, `if [ "$1" = kill ] && [ ! -e ${once} ]; then touch ${once}; exec sleep 600; fi`) };
  const stopped = await p.run(['stop', launched.runId, '--json'], { env });
  assert.equal(stopped.code, 0, stopped.stderr);
  assert.equal(existsSync(once), true);
  assert.equal(JSON.parse(stopped.stdout).status, 'killed');
});

test('the end message still goes when the watcher\'s sweep listing hangs', TIMEOUT, async () => {
  const p = project();
  const input = p.scratch('lead.log');
  const lead = await startLead(p, [{ logInput: input }, { status: 'idle' }]);
  const env = { HC_TERMINAL_ID: lead, FLEET_HC: hcWrapper(p, 'if [ "$1" = ls ]; then case "$*" in *fleet.engine=*) exec sleep 600;; esac; fi') };
  const launched = await launch(p, fleetScript, ['--concurrency', '2'], { env });
  await until(() => readState(launched.runDir)?.agents.filter((a) => a.state === 'working').length === 2, 'working');
  await hc(['kill', engineOf(launched)]);
  await until(() => endsIn(input) === 1, 'the end message', 90000);
  assert.match(readFileSync(input, 'utf8'), /status="killed"/);
  // Left by the sweep that was given up on.
  for (const t of await agentTerminals(launched.runId)) await hc(['kill', t.address]);
  await hc(['kill', lead]);
});

test('a blocked lead is retried until it can take the text', TIMEOUT, async () => {
  const p = project();
  const input = p.scratch('lead.log');
  const gate = p.scratch('unblock');
  const lead = await startLead(p, [{ logInput: input }, { status: 'blocked', kind: 'permission' }, { waitFile: gate }, { status: 'idle' }]);
  // Each send's answer from core, so the test can see one come back refused.
  const sends = p.scratch('sends.log');
  const env = { HC_TERMINAL_ID: lead, FLEET_HC: hcWrapper(p, `if [ "$1" = send ]; then hc "$@"; code=$?; echo $code >> ${JSON.stringify(sends)}; exit $code; fi`) };
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(returns('later')))});`, [], { env });
  await until(() => readState(launched.runDir)?.status === 'completed', 'completed');
  const refused = await until(() => existsSync(sends) && readFileSync(sends, 'utf8').trim().split('\n')[0], 'a send to be answered', 30000);
  assert.notEqual(refused, '0');
  assert.equal(endsIn(input), 0);
  assert.equal(JSON.parse((await p.run(['status', launched.runId, '--json'])).stdout).end.state, 'undelivered');
  writeFileSync(gate, 'go');
  await until(() => endsIn(input) === 1, 'the end message after unblocking');
  // The lock goes with the outcome written, before the end message: its send is over once the launch has closed.
  await launchClosed(engineOf(launched));
  assert.equal(JSON.parse((await p.run(['status', launched.runId, '--json'])).stdout).end.state, 'delivered');
  await hc(['kill', lead]);
});

test('a run outlives its lead; a gone lead leaves the outbox and status says undelivered', TIMEOUT, async () => {
  const p = project();
  const gate = p.scratch('gate');
  const lead = await startLead(p, [{ status: 'idle' }]);
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(turn({ waitFile: gate }, { return: 'orphaned' })))});`, [], { env: { HC_TERMINAL_ID: lead } });
  await until(() => readState(launched.runDir)?.agents[0]?.state === 'working', 'agent working');
  // An ordinary child of the lead: once it is gone, core has dealt with the lead's children.
  const ordinary = (await hcJson(['run', '--bg', '--no-notify', '--parent', lead, '--', 'sleep', '600'])).address;
  await hc(['kill', lead]);
  await until(async () => (await hcJson(['get', ordinary]).catch(() => null))?.state !== 'live', 'the lead\'s ordinary child to end');
  assert.equal((await hcJson(['get', engineOf(launched)])).state, 'live');
  assert.equal((await agentTerminals(launched.runId)).length, 1);
  writeFileSync(gate, 'go');
  const { result } = await finished(launched);
  assert.equal(result.value, 'orphaned');
  assert.match(readFileSync(join(launched.runDir, 'end.txt'), 'utf8'), /<result>orphaned<\/result>/);
  const status = JSON.parse((await p.run(['status', launched.runId, '--json'])).stdout);
  assert.equal(status.end.state, 'undelivered');
  assert.match((await p.run(['status', launched.runId])).stdout, /end: undelivered/);
});

test('killing the engine during a burst of starts leaves no agent behind', TIMEOUT, async () => {
  const p = project();
  const launched = await launch(p, fleetScript, ['--concurrency', '6']);
  await until(() => engineOf(launched), 'the engine');
  await hc(['kill', engineOf(launched)]);
  await until(() => readState(launched.runDir)?.status === 'killed', 'killed');
  await until(async () => (await agentTerminals(launched.runId)).length === 0, 'children to end', 10000);
  await launchClosed(engineOf(launched));
  assert.deepEqual(await agentTerminals(launched.runId), []);
});

test('stopping sends the lead a short end message', TIMEOUT, async () => {
  const p = project();
  const input = p.scratch('lead.log');
  const lead = await startLead(p, [{ logInput: input }, { status: 'idle' }]);
  const launched = await launch(p, fleetScript, ['--concurrency', '2'], { env: { HC_TERMINAL_ID: lead } });
  await until(() => readState(launched.runDir)?.agents.filter((a) => a.state === 'working').length === 2, 'working');
  await hc(['kill', engineOf(launched)]);
  await until(() => endsIn(input) === 1, 'the stop end message');
  const typed = readFileSync(input, 'utf8');
  assert.match(typed, /status="killed"/);
  assert.doesNotMatch(typed, /<result>/);
  await hc(['kill', lead]);
});

test('a stop while the end message is still on its way types it into the lead once', TIMEOUT, async () => {
  const p = project();
  const input = p.scratch('lead.log');
  const lead = await startLead(p, [{ logInput: input }, { status: 'idle' }]);
  // The end message is typed, and its sender is still busy past the 5 s after which fleet stop used to
  // kill the engine. The watcher then saw a send in flight and typed it again (seen in herdr-app).
  const env = { HC_TERMINAL_ID: lead, FLEET_HC: hcWrapper(p, 'if [ "$1" = send ]; then hc "$@"; code=$?; sleep 7; exit $code; fi') };
  const launched = await launch(p, fleetScript, ['--concurrency', '2'], { env });
  await until(() => readState(launched.runDir)?.agents.filter((a) => a.state === 'working').length === 2, 'working');
  const out = await p.run(['stop', launched.runId], { env });
  assert.equal(out.code, 0);
  assert.match(out.stdout, /killed/);
  await until(() => endsIn(input) >= 1, 'the stop end message', 30000);
  // The watcher decides on a second send before it ends, and its send types first and waits after.
  await launchClosed(engineOf(launched));
  await typedSoFar(lead, input);
  assert.equal(endsIn(input), 1);
  await hc(['kill', lead]);
});

test('resuming sends a new end message for the new launch', TIMEOUT, async () => {
  const p = project();
  const input = p.scratch('lead.log');
  const lead = await startLead(p, [{ logInput: input }, { status: 'idle' }]);
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(returns('x')))});`, [], { env: { HC_TERMINAL_ID: lead } });
  await finished(launched);
  await until(() => endsIn(input) === 1, 'first end message');
  const out = await p.run(['resume', launched.runId], { env: { HC_TERMINAL_ID: lead } });
  await finished(JSON.parse(out.stdout));
  await until(() => endsIn(input) === 2, 'second end message');
  await hc(['kill', lead]);
});

// The end message waits as long as the lead sits at a dialog. The lock used to wait with it, so resume said
// "Stop it first" and stop, the outcome written, did nothing.
test('a lead still blocked when the run ends does not hold the run: a resume takes it, and only its end message is typed', TIMEOUT, async () => {
  const p = project();
  const input = p.scratch('lead.log');
  const gate = p.scratch('unblock');
  const lead = await startLead(p, [{ logInput: input }, { status: 'blocked', kind: 'permission' }, { waitFile: gate }, { status: 'idle' }]);
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(returns('x')))});`, [], { env: { HC_TERMINAL_ID: lead } });
  const lock = join(launched.runDir, 'lock');
  await until(() => existsSync(join(launched.runDir, 'result.json')) && !existsSync(lock), 'the lock to go with the outcome written', 20000);
  const first = engineOf(launched);
  assert.equal((await hcJson(['get', first])).state, 'live', 'the engine is still sending its end message');
  const status = JSON.parse((await p.run(['status', launched.runId, '--json'])).stdout);
  assert.equal(status.status, 'completed');
  assert.equal(status.engineAlive, false);
  assert.equal(status.end.state, 'undelivered');

  const out = await p.run(['resume', launched.runId], { env: { HC_TERMINAL_ID: lead } });
  assert.equal(out.code, 0, out.stderr);
  const resumed = JSON.parse(out.stdout);
  const again = await finished(resumed);
  assert.equal(again.result.value, 'x');
  assert.equal(again.state.agents[0].state, 'cached');
  // The first launch gives up its send once the resume has taken the run.
  await launchClosed(first);
  writeFileSync(gate, 'go');
  await until(() => endsIn(input) === 1, 'the end message of the resumed launch');
  await launchClosed(engineOf(resumed));
  await typedSoFar(lead, input);
  assert.equal(endsIn(input), 1);
  assert.equal(JSON.parse((await p.run(['status', launched.runId, '--json'])).stdout).end.state, 'delivered');
  await hc(['kill', lead]);
});

// Case 13
test('a nested run is refused from a worker, by env and by label', TIMEOUT, async () => {
  const p = project();
  const path = p.script('n.js', `${META()}return 1;`);
  const byEnv = await p.run(['run', path], { env: { FLEET_CALL: '4' } });
  assert.equal(byEnv.code, 1);
  assert.match(byEnv.stderr, /not available from a workflow agent/);
  assert.equal((await p.run(['resume', 'wf_aaaaaaaaaaaa'], { env: { FLEET_CALL: '4' } })).code, 1);

  for (const prefix of ['fleet', 'swarm']) {
    const labelled = await hcJson(['run', '--bg', '--no-notify', '--label', `${prefix}.call=2`, '--', 'sleep', '600']);
    const byLabel = await p.run(['run', path], { env: { HC_TERMINAL_ID: labelled.address } });
    assert.equal(byLabel.code, 1);
    assert.match(byLabel.stderr, /not available from a workflow agent/);
    const resume = await p.run(['resume', 'wf_aaaaaaaaaaaa'], { env: { HC_TERMINAL_ID: labelled.address } });
    assert.equal(resume.code, 1);
    assert.match(resume.stderr, /not available from a workflow agent/);
    await hc(['kill', labelled.address]);
  }
});

test('a real worker cannot start a run, even after unsetting its env', TIMEOUT, async () => {
  const p = project();
  const log = p.scratch('nested.log');
  const inner = p.script('inner.js', `${META('inner')}return 1;`);
  const steps = turn({ fleetRun: inner, logTo: log }, { fleetRun: inner, dropEnv: true, logTo: log }, { return: 'done' });
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(steps))});`);
  assert.equal((await finished(launched)).result.value, 'done');
  const [byEnv, byLabel] = readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(byEnv.code, 1);
  assert.match(byEnv.stderr, /not available from a workflow agent/);
  assert.equal(byLabel.code, 1);
  assert.match(byLabel.stderr, /not available from a workflow agent/);
  assert.deepEqual(readdirSync(p.runsRoot), [launched.runId]);
});

test('a lost engine shows as killed, leaves the outbox undelivered, and resumes', TIMEOUT, async () => {
  const p = project();
  const gate = p.scratch('gate');
  const lead = await startLead(p, [{ status: 'idle' }]);
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(turn({ waitFile: gate }, { return: 'back' })))});`, [], { env: { HC_TERMINAL_ID: lead } });
  await until(() => readState(launched.runDir)?.agents[0]?.state === 'working', 'working');
  process.kill(JSON.parse(readFileSync(join(launched.runDir, 'lock'))).pid, 'SIGKILL');
  await until(async () => (await agentTerminals(launched.runId)).length === 0, 'children to die with the engine');
  const status = JSON.parse((await p.run(['status', launched.runId, '--json'])).stdout);
  assert.equal(status.status, 'killed');
  assert.equal(status.engineAlive, false);
  assert.equal(readJournal(launched.runDir).filter((r) => r.type === 'failed').length, 0);
  assert.equal((await p.run(['stop', launched.runId])).code, 0);

  writeFileSync(gate, 'go');
  const out = await p.run(['resume', launched.runId], { env: { HC_TERMINAL_ID: lead } });
  assert.equal(out.code, 0, out.stderr);
  assert.equal((await finished(JSON.parse(out.stdout))).result.value, 'back');
  await hc(['kill', lead]);
});

test('--keep-agents leaves the terminal live after the run; a stop right after launch works', TIMEOUT, async () => {
  const p = project();
  const launched = await launch(p, `${META()}return await agentDetail(${lit(promptFor(returns('kept')))});`, ['--keep-agents']);
  const { result, state } = await finished(launched);
  assert.equal(result.value.result, 'kept');
  assert.equal(state.agents[0].terminal, result.value.terminal);
  assert.equal((await hcJson(['get', result.value.terminal])).state, 'live');
  await hc(['kill', result.value.terminal]);

  const quick = await launch(p, fleetScript);
  const stopped = await p.run(['stop', quick.runId, '--json']);
  assert.equal(JSON.parse(stopped.stdout).status, 'killed');
  assert.deepEqual(await agentTerminals(quick.runId), []);
});

// A command that delivers for its agent marks the result final, so the agent's own later return cannot replace it (D67).
test('fleet return --final stands for its attempt; without it a later return still replaces the earlier one', TIMEOUT, async () => {
  const p = project();
  const runDir = p.scratch('run');
  const call = (n) => join(runDir, 'agents', String(n));
  const ret = (n, attempt, text, ...flags) => p.run(['return', ...flags], { input: text, env: { FLEET_RUN_DIR: runDir, FLEET_CALL: String(n), FLEET_ATTEMPT: String(attempt) } });
  const stored = (n) => JSON.parse(readFileSync(join(call(n), 'result.json'), 'utf8'));
  for (const n of [0, 1]) mkdirSync(call(n), { recursive: true });

  assert.equal((await ret(0, 1, 'from the command', '--final')).code, 0);
  const again = await ret(0, 1, 'by hand');
  assert.equal(again.code, 1);
  assert.match(again.stderr, /A final result is already recorded for this attempt, and it stands/);
  assert.deepEqual(stored(0), { attempt: 1, kind: 'text', value: 'from the command', final: true });
  // A new attempt starts clean.
  assert.equal((await ret(0, 2, 'next attempt')).code, 0);
  assert.deepEqual(stored(0), { attempt: 2, kind: 'text', value: 'next attempt' });

  assert.equal((await ret(1, 1, 'first')).code, 0);
  assert.equal((await ret(1, 1, 'second')).code, 0);
  assert.equal(stored(1).value, 'second');
});

test('fleet return outside a worker explains itself', TIMEOUT, async () => {
  const p = project();
  const out = await p.run(['return'], { input: 'x' });
  assert.equal(out.code, 1);
  assert.match(out.stderr, /only from inside a workflow agent/);
});
