// What happens when something other than the script ends things: signals, a lost engine, lost
// events, a lead that cannot take text, a core going away.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  META, engineOf, enginePid, eventsChildOf, finished, hc, hcJson, hcWrapper, launch, launchClosed, agentTerminals, endsIn, project, promptFor, readEvents,
  readJournal, readState, returns, rowWhen, sleep, startLead, startedSinceResume, statesOf, turn, until,
} from './harness.mjs';

const TIMEOUT = { timeout: 180000 };
const lit = (value) => JSON.stringify(value);
const forever = turn({ sleep: 600000 });
const stillLive = async (terminal) => {
  const { code, stdout } = await hc(['get', '--json', terminal]);
  return code === 0 && JSON.parse(stdout).state === 'live';
};
// What the engine would see in a snapshot, whatever its event stream is doing.
const idleInCore = (terminal) => until(async () => (await hcJson(['get', terminal])).status?.state === 'idle', 'the agent to go idle');
const processExists = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const statusOf = async (p, launched) => JSON.parse((await p.run(['status', launched.runId, '--json'])).stdout);

async function resume(p, launched, options) {
  const out = await p.run(['resume', launched.runId], options);
  assert.equal(out.code, 0, out.stderr);
  return JSON.parse(out.stdout);
}

// Liveness: a valid result on disk closes the agent with no further report.
test('a program that never reports status still closes on a valid return', TIMEOUT, async () => {
  const p = project();
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor([{ return: 'have it' }]))});`);
  assert.equal((await finished(launched, 20000)).result.value, 'have it');
});

test('a return after the nudge with no new working report still closes', TIMEOUT, async () => {
  const p = project();
  const steps = [{ status: 'working' }, { status: 'done' }, { sleep: 800 }, { return: 'late but valid' }];
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(steps))});`);
  assert.equal((await finished(launched, 20000)).result.value, 'late but valid');
});

test('a return during a stream gap with the agent idle closes from the restart snapshot', TIMEOUT, async () => {
  const p = project();
  const gate = p.scratch('gate');
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(turn({ waitFile: gate }, { return: 'gap' })))});`);
  const row = await rowWhen(launched, 0, 'working');
  const stream = eventsChildOf(launched);
  process.kill(stream, 'SIGSTOP');
  writeFileSync(gate, 'go');
  await idleInCore(row.terminal);
  process.kill(stream, 'SIGKILL');
  assert.equal((await finished(launched, 30000)).result.value, 'gap');
});

test('a terminal that dies during a stream gap is seen in the restart snapshot', TIMEOUT, async () => {
  const p = project();
  const launched = await launch(p, `${META()}return { again: await agent(${lit(promptFor({ attempts: { 1: forever, 2: returns('second') } }))}) };`);
  const row = await rowWhen(launched, 0, 'working');
  const stream = eventsChildOf(launched);
  process.kill(stream, 'SIGSTOP');
  await hc(['kill', row.terminal]);
  process.kill(stream, 'SIGKILL');
  assert.deepEqual((await finished(launched, 30000)).result.value, { again: 'second' });
});

test('a turn that ends without a return during a stream gap still gets its nudge', TIMEOUT, async () => {
  const p = project();
  const gate = p.scratch('gate');
  const input = p.scratch('input.log');
  const steps = [{ logInput: input }, ...turn({ waitFile: gate }), { waitLine: true }, { status: 'working' }, { return: 'after' }, { status: 'done' }];
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(steps))});`);
  const row = await rowWhen(launched, 0, 'working');
  const stream = eventsChildOf(launched);
  process.kill(stream, 'SIGSTOP');
  writeFileSync(gate, 'go');
  await idleInCore(row.terminal);
  process.kill(stream, 'SIGKILL');
  assert.equal((await finished(launched, 30000)).result.value, 'after');
  assert.equal(readFileSync(input, 'utf8').split('ended your turn').length - 1, 1);
});

// A plain shell as the lead.
test('nothing is typed into a lead that does not report status: agent text cannot run as commands', TIMEOUT, async () => {
  const p = project();
  const pwned = p.scratch('PWNED');
  const lead = (await hcJson(['run', '--bg', '--no-notify', '--cwd', p.work, '--', 'bash', '--norc', '-i'])).address;
  await sleep(500);
  const path = p.script('x.js', `${META()}return await agent(${lit(promptFor(returns(`findings\ntouch ${pwned}\nend`)))});`);
  const out = await p.run(['run', path], { env: { HC_TERMINAL_ID: lead } });
  assert.equal(out.code, 0, out.stderr);
  assert.match(out.stderr, /does not report status/);
  assert.match(out.stderr, /fleet status/);
  const launched = JSON.parse(out.stdout);
  assert.equal(launched.notify, false);
  await finished(launched);
  await launchClosed(launched.terminal);
  // A shell runs what is typed in order, so this one running means nothing earlier is left to run.
  const mark = p.scratch('mark');
  assert.equal((await hc(['send', lead, `touch ${mark}`])).code, 0);
  await until(() => existsSync(mark), 'the shell to run a later command');
  assert.equal(existsSync(pwned), false);
  assert.equal((await statusOf(p, launched)).end.state, 'not_requested');
  assert.doesNotMatch((await hc(['read', lead])).stdout, /fleet:end/);
  await hc(['kill', lead]);
});

// The stop helper is tied to its own launch.
for (const delay of [0, 300, 800]) {
  test(`hc kill then resume after ${delay} ms: the new agent lives and the lead hears the new launch`, TIMEOUT, async () => {
    const p = project();
    const input = p.scratch('lead.log');
    const lead = await startLead(p, [{ logInput: input }, { status: 'idle' }]);
    const launched = await launch(p, `${META('kr')}return await agent(${lit(promptFor(turn({ sleep: 1500 }, { return: 'ok' })))});`, [], { env: { HC_TERMINAL_ID: lead } });
    await rowWhen(launched, 0, 'working');
    await hc(['kill', engineOf(launched)]);
    if (delay) await sleep(delay);
    const second = await finished(await resume(p, launched, { env: { HC_TERMINAL_ID: lead } }));
    assert.equal(second.result.value, 'ok');
    assert.equal(second.state.agents[0].state, 'done');
    assert.equal(second.journal.filter((r) => r.type === 'failed').length, 0);
    await until(() => /status="completed"/.test(existsSync(input) ? readFileSync(input, 'utf8') : ''), 'the end message of the new launch', 30000);
    await until(async () => (await statusOf(p, launched)).end.state === 'delivered', 'delivered state');
    await hc(['kill', lead]);
  });
}

// --keep-agents
test('skip under --keep-agents ends the terminal', TIMEOUT, async () => {
  const p = project();
  const gate = p.scratch('gate');
  const marker = p.scratch('kept-working');
  const launched = await launch(p, `${META()}const v = await agent(${lit(promptFor(turn({ waitFile: gate }, { writeFile: marker })))}, { label: 'a' }); return { v };`, ['--keep-agents']);
  const row = await rowWhen(launched, 0, 'working');
  const { pid } = await hcJson(['get', row.terminal]);
  assert.equal((await p.run(['skip', launched.runId, '0'])).code, 0);
  const { result } = await finished(launched);
  assert.deepEqual(result.value, { v: null });
  assert.equal(await stillLive(row.terminal), false);
  await until(() => !processExists(pid), 'the agent\'s process to end');
  writeFileSync(gate, 'go');
  assert.equal(existsSync(marker), false);
});

test('retry under --keep-agents ends the old terminal', TIMEOUT, async () => {
  const p = project();
  const attempts = { attempts: { 1: forever, 2: returns('second') } };
  const launched = await launch(p, `${META()}return await agentDetail(${lit(promptFor(attempts))});`, ['--keep-agents']);
  const first = await rowWhen(launched, 0, 'working');
  assert.equal((await p.run(['retry', launched.runId, '0'])).code, 0);
  const { result } = await finished(launched);
  assert.equal(result.value.result, 'second');
  assert.equal(await stillLive(first.terminal), false);
  await hc(['kill', result.value.terminal]);
});

test('stop under --keep-agents ends the workers still working; a finished one stays', TIMEOUT, async () => {
  const p = project();
  const launched = await launch(p, `${META()}
const kept = await agentDetail(${lit(promptFor(returns('kept'), 'kept'))}, { label: 'kept' });
await agent(${lit(promptFor(forever, 'busy'))}, { label: 'busy' });
return kept;`, ['--keep-agents']);
  await rowWhen(launched, 1, 'working');
  const kept = readState(launched.runDir).agents[0].terminal;
  assert.equal((await p.run(['stop', launched.runId])).code, 0);
  assert.deepEqual((await agentTerminals(launched.runId)).map((t) => t.address), [kept]);
  await hc(['kill', kept]);
});

test('hc kill on the engine under --keep-agents ends the workers still working; a finished one stays', TIMEOUT, async () => {
  const p = project();
  const launched = await launch(p, `${META()}
const kept = await agentDetail(${lit(promptFor(returns('kept'), 'kept'))}, { label: 'kept' });
await agent(${lit(promptFor(forever, 'busy'))}, { label: 'busy' });
return kept;`, ['--keep-agents']);
  await rowWhen(launched, 1, 'working');
  const { terminal: kept } = readState(launched.runDir).agents[0];
  await hc(['kill', engineOf(launched)]);
  await until(async () => (await agentTerminals(launched.runId)).length === 1, 'the worker to end', 20000);
  assert.deepEqual((await agentTerminals(launched.runId)).map((t) => t.address), [kept]);
  await hc(['kill', kept]);
});

test('swarm stop after SIGKILL under --keep-agents leaves no worker running', TIMEOUT, async () => {
  const p = project();
  const gate = p.scratch('gate');
  const marker = p.scratch('m');
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(turn({ waitFile: gate }, { writeFile: marker })))});`, ['--keep-agents']);
  const row = await rowWhen(launched, 0, 'working');
  const { pid } = await hcJson(['get', row.terminal]);
  process.kill(enginePid(launched), 'SIGKILL');
  await until(() => {
    try {
      process.kill(JSON.parse(readFileSync(join(launched.runDir, 'lock'))).pid, 0);
      return false;
    } catch {
      return true;
    }
  }, 'the engine to die');
  assert.equal((await p.run(['stop', launched.runId])).code, 0);
  assert.deepEqual(await agentTerminals(launched.runId), []);
  await until(() => !processExists(pid), 'the agent\'s process to end');
  writeFileSync(gate, 'go');
  assert.equal(existsSync(marker), false);
});

test('a terminal kept by an earlier launch survives a kill of the resumed engine', TIMEOUT, async () => {
  const p = project();
  const launched = await launch(p, `${META()}return await agentDetail(${lit(promptFor(returns('kept')))});`, ['--keep-agents']);
  const { result } = await finished(launched);
  const { terminal } = result.value;
  const edited = p.script('n.js', `${META()}const a = await agentDetail(${lit(promptFor(returns('kept')))}); await agent(${lit(promptFor(forever))}, { label: 'second' }); return a;`);
  const out = await p.run(['resume', launched.runId, '--script', edited]);
  assert.equal(out.code, 0, out.stderr);
  await rowWhen(launched, 1, 'working');
  const engine = engineOf(launched);
  await hc(['kill', engine]);
  // Its watcher has swept what this launch started by then.
  await launchClosed(engine);
  assert.equal(await stillLive(terminal), true);
  await hc(['kill', terminal]);
});

test('a resume that hands the index to a different call does not kill the kept terminal', TIMEOUT, async () => {
  const p = project();
  const launched = await launch(p, `${META()}return await agentDetail(${lit(promptFor(returns('kept')))});`, ['--keep-agents']);
  const { result } = await finished(launched);
  const edited = p.script('n.js', `${META()}return await agentDetail(${lit(promptFor(returns('different')))});`);
  const out = await p.run(['resume', launched.runId, '--script', edited]);
  assert.equal(out.code, 0, out.stderr);
  const second = await finished(JSON.parse(out.stdout));
  assert.equal(second.result.value.result, 'different');
  assert.equal(await stillLive(result.value.terminal), true);
  await hc(['kill', result.value.terminal]);
  await hc(['kill', second.result.value.terminal]);
});

// Trouble inside the engine.
test('a start that fails on disk gives null and frees the slot; the queue behind it goes on', TIMEOUT, async () => {
  const p = project();
  const gate = p.scratch('gate');
  const launched = await launch(p, `${META()}
await agent(${lit(promptFor(turn({ waitFile: gate }, { return: 'a' })))}, { label: 'A' });
return await parallel(['B', 'C', 'D'].map((n) => () => agent(${lit(promptFor(returns('v')))} + n, { label: n })));`, ['--concurrency', '1']);
  await rowWhen(launched, 0, 'working');
  const agents = join(launched.runDir, 'agents');
  chmodSync(agents, 0o500);
  try {
    writeFileSync(gate, 'go');
    const { result, state, journal } = await finished(launched, 30000);
    assert.equal(result.status, 'completed');
    assert.deepEqual(result.value, [null, null, null]);
    assert.deepEqual(state.agents.map((a) => a.state), ['done', 'failed', 'failed', 'failed']);
    assert.match(state.agents[1].error, /EACCES/);
    assert.equal(journal.filter((r) => r.type === 'failed').length, 3);
  } finally {
    chmodSync(agents, 0o700);
  }
});

test('a spawn that keeps failing is tried 6 times, then rejects with a journal row and the reason', TIMEOUT, async () => {
  const p = project();
  const launched = await launch(p, `${META()}return { v: await agent(${lit(promptFor(returns('x')))}, { cwd: '/nonexistent/dir', label: 'nowhere' }).catch((e) => e.message) };`);
  const { result, state, journal } = await finished(launched);
  assert.match(result.value.v, /^nowhere: agent could not start on all 6 attempts \(last error: .*No such file or directory/);
  assert.equal(state.agents[0].state, 'failed');
  assert.equal(state.agents[0].attempt, 6);
  assert.match(state.agents[0].error, /No such file or directory/);
  const failed = journal.filter((r) => r.type === 'failed');
  assert.equal(failed.length, 1);
  assert.match(failed[0].reason, /No such file or directory/);
  assert.equal(journal.filter((r) => r.type === 'started').length, 0);
});

test('a spawn that fails once starts on the next try', TIMEOUT, async () => {
  const p = project();
  const once = p.scratch('failed-once');
  const wrapper = hcWrapper(p, `if [ "$1" = run ] && [ ! -e ${JSON.stringify(once)} ]; then for a in "$@"; do case "$a" in fleet.call=*) touch ${JSON.stringify(once)}; echo '{"error":{"kind":"unavailable","message":"not now"}}' >&2; exit 3;; esac; done; fi`);
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(returns('started')))});`, [], { env: { SWARM_HC: wrapper } });
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'started');
  assert.equal(state.agents[0].attempt, 2);
});

test('SIGINT to the engine writes the outcome and tells the lead', TIMEOUT, async () => {
  const p = project();
  const input = p.scratch('lead.log');
  const lead = await startLead(p, [{ logInput: input }, { status: 'idle' }]);
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(forever))});`, [], { env: { HC_TERMINAL_ID: lead } });
  await rowWhen(launched, 0, 'working');
  await hc(['keys', engineOf(launched), 'ctrl+c']);
  await until(() => endsIn(input) === 1, 'the end message', 30000);
  assert.match(readFileSync(input, 'utf8'), /status="killed"/);
  assert.equal(JSON.parse(readFileSync(join(launched.runDir, 'result.json'))).status, 'killed');
  assert.equal(readState(launched.runDir).agents[0].state, 'stopped');
  await hc(['kill', lead]);
});

test('SIGKILL of the engine: the lead still hears, with the resume command', TIMEOUT, async () => {
  const p = project();
  const input = p.scratch('lead.log');
  const lead = await startLead(p, [{ logInput: input }, { status: 'idle' }]);
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(forever))});`, [], { env: { HC_TERMINAL_ID: lead } });
  await rowWhen(launched, 0, 'working');
  process.kill(enginePid(launched), 'SIGKILL');
  await until(() => endsIn(input) === 1, 'the end message', 30000);
  const typed = readFileSync(input, 'utf8');
  assert.match(typed, /status="killed"/);
  assert.match(typed, /engine died/);
  assert.match(typed, new RegExp(`fleet resume ${launched.runId}`));
  await until(async () => (await statusOf(p, launched)).end.state === 'delivered', 'delivered state');
  const status = await statusOf(p, launched);
  assert.equal(status.status, 'killed');
  // Its end is state.json's last write, so its time in the panel stops there.
  assert.equal(status.endedAt, Math.floor(statSync(join(launched.runDir, 'state.json')).mtimeMs));
  await hc(['kill', lead]);
});

test('an exception inside the engine fails the run and tells the lead', TIMEOUT, async () => {
  const p = project();
  const input = p.scratch('lead.log');
  const lead = await startLead(p, [{ logInput: input }, { status: 'idle' }]);
  const launched = await launch(p, `${META()}return await parallel([0, 1].map((i) => () => agent(${lit(promptFor(forever))} + i)));`, [], { env: { HC_TERMINAL_ID: lead } });
  await rowWhen(launched, 1, 'working');
  // The next state.json write hits a directory where its temp file belongs.
  mkdirSync(join(launched.runDir, `state.json.${enginePid(launched)}.tmp`));
  await p.run(['skip', launched.runId, '0']);
  await until(() => endsIn(input) === 1, 'the end message', 30000);
  const outcome = JSON.parse(readFileSync(join(launched.runDir, 'result.json')));
  assert.equal(outcome.status, 'failed');
  assert.match(outcome.error, /EISDIR/);
  assert.match(readFileSync(input, 'utf8'), /status="failed"/);
  await hc(['kill', lead]);
});

test('a signal during delivery does not lose the end message', TIMEOUT, async () => {
  const p = project();
  const input = p.scratch('lead.log');
  const gate = p.scratch('unblock');
  const lead = await startLead(p, [{ logInput: input }, { status: 'blocked', kind: 'permission' }, { waitFile: gate }, { status: 'idle' }]);
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(returns('the only copy of the answer')))});`, [], { env: { HC_TERMINAL_ID: lead } });
  await until(() => readState(launched.runDir)?.status === 'completed', 'completed');
  await sleep(300);
  await hc(['kill', engineOf(launched)]);
  await sleep(800);
  writeFileSync(gate, 'go');
  await until(() => endsIn(input) === 1, 'the end message', 30000);
  assert.match(readFileSync(input, 'utf8'), /the only copy of the answer/);
  await until(async () => (await statusOf(p, launched)).end.state === 'delivered', 'delivered state');
  assert.equal(existsSync(join(launched.runDir, 'lock')), false);
  await hc(['kill', lead]);
});

test('a signal while the end of the run is being finished keeps the outcome', TIMEOUT, async () => {
  const p = project();
  const launched = await launch(p, `${META()}
agent(${lit(promptFor(turn({ ignoreHup: true }, { sleep: 600000 })))}, { label: 'slow-to-die' });
await new Promise((done) => setTimeout(done, 300));
return 'the script completed with this value';`);
  await until(() => ['failed', 'stopped'].includes(readState(launched.runDir)?.agents[0]?.state), 'the stop of the un-awaited agent');
  await hc(['kill', engineOf(launched)]);
  await until(() => existsSync(join(launched.runDir, 'result.json')), 'the outcome');
  const outcome = JSON.parse(readFileSync(join(launched.runDir, 'result.json')));
  assert.equal(outcome.status, 'completed');
  assert.equal(outcome.value, 'the script completed with this value');
});

// A failed launch
test('a launch that fails names the directory and leaves a run that is finished, not live', TIMEOUT, async () => {
  const p = project();
  const path = p.script('x.js', `${META()}return 1;`);
  const out = await p.run(['run', path, '--cwd', '/nonexistent/dir']);
  assert.equal(out.code, 1);
  assert.match(out.stderr, /\/nonexistent\/dir/);
  const [row] = JSON.parse((await p.run(['ls', '--all', '--json'])).stdout);
  assert.equal(row.status, 'failed');
  assert.equal(row.engineAlive, false);
  assert.equal((await p.run(['stop', row.runId])).code, 0);
  assert.equal((await p.run(['watch', row.runId])).code, 0);
  assert.match((await p.run(['result', row.runId])).stderr, /nonexistent/);
});

test('a resume that cannot start names the directory and the run stays resumable', TIMEOUT, async () => {
  const p = project();
  const cwd = join(p.work, 'going');
  mkdirSync(cwd);
  const path = p.script('x.js', `${META()}return 'value';`);
  const launched = JSON.parse((await p.run(['run', path, '--cwd', cwd])).stdout);
  await finished(launched);
  rmSync(cwd, { recursive: true });
  const out = await p.run(['resume', launched.runId]);
  assert.equal(out.code, 1);
  assert.match(out.stderr, /going/);
  // The run keeps the outcome it had: a resume that never started has not run it.
  assert.equal((await statusOf(p, launched)).status, 'completed');
  mkdirSync(cwd);
  const again = await finished(await resume(p, launched));
  assert.equal(again.result.value, 'value');
});

// The engine records its terminal only once it holds the lock, so until then only the launch knows it.
test('an engine that exits before it records its terminal leaves a failed run: stop and --wait return', TIMEOUT, async () => {
  const p = project();
  // A lock path the engine can neither link into nor replace, so its takeLock throws and it exits.
  const wrapper = hcWrapper(p, 'if [ "$1" = run ]; then for last; do :; done; case "$last" in */runs/wf_*) mkdir -p "$last/lock/x";; esac; fi');
  const path = p.script('x.js', `${META()}return 1;`);
  for (const flags of [[], ['--wait']]) {
    const out = await p.run(['run', path, ...flags], { env: { SWARM_HC: wrapper } });
    assert.equal(out.code, 1, flags.join(' '));
    assert.match(out.stderr, /the engine exited before it started/);
    assert.match(out.stderr, /EISDIR|ENOTEMPTY|ENOTDIR|lock/);
  }
  const rows = JSON.parse((await p.run(['ls', '--all', '--json'])).stdout);
  assert.equal(rows.length, 2);
  for (const row of rows) {
    assert.equal(row.status, 'failed');
    assert.equal(row.engineAlive, false);
    assert.equal((await p.run(['stop', row.runId])).code, 0);
    assert.equal((await p.run(['watch', row.runId])).code, 0);
    assert.match((await p.run(['result', row.runId])).stderr, /exited before it started/);
    assert.deepEqual((await hcJson(['ls', '--all', '--label', `fleet.run=${row.runId}`])).terminals, [], 'the engine record is removed');
  }
});

// From another pid namespace (a Codex lead's sandbox) the lock file is all swarm can read.
test('a SIGKILLed engine leaves no lock behind, so from another pid namespace the run shows killed', TIMEOUT, async () => {
  const p = project();
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(forever))});`);
  await rowWhen(launched, 0, 'working');
  process.kill(enginePid(launched), 'SIGKILL');
  await launchClosed(engineOf(launched));
  assert.equal(existsSync(join(launched.runDir, 'lock')), false);
  const path = join(launched.runDir, 'run.json');
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), pidNamespace: 'pid:[1]' }));
  const status = await statusOf(p, launched);
  assert.equal(status.status, 'killed');
  assert.equal(status.engineAlive, false);
  assert.equal((await p.run(['watch', launched.runId])).code, 0);
});

// Hangs in hc
test('a hung hc read does not hold the slot forever', { timeout: 240000 }, async () => {
  const p = project();
  const wrapper = hcWrapper(p, 'if [ "$1" = read ]; then exec sleep 600; fi');
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(returns('x')))});`, [], { env: { SWARM_HC: wrapper } });
  const { result } = await finished(launched, 120000);
  assert.equal(result.value, 'x');
});

// The core going away
test('hc server stop stays stopped while a run is active', TIMEOUT, async () => {
  const p = project();
  const runtime = mkdtempSync(join(p.dir, 'r'));
  chmodSync(runtime, 0o700);
  const session = `hftv${process.pid}`;
  const env = { HC_SESSION: session, XDG_RUNTIME_DIR: runtime };
  const socket = join(runtime, 'herdr-core', `${session}.sock`);
  const answers = () => new Promise((done) => {
    const s = connect(socket);
    s.once('connect', () => { s.destroy(); done(true); });
    s.once('error', () => done(false));
  });
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(forever))});`, [], { env });
  await rowWhen(launched, 0, 'working');
  assert.equal(await answers(), true);
  // The engine's watcher is what is left that could make an hc call, and any such call starts a core
  // that is down. It looks at the socket first, gives up, and ends. Until then the core must stay down.
  const watcher = Number(execFileSync('pgrep', ['-f', `notify\\.mjs ${launched.runDir}`], { encoding: 'utf8' }).trim());
  await new Promise((done) => execFile('hc', ['server', 'stop'], { env: { ...process.env, ...p.env, ...env } }, done));
  await until(async () => {
    assert.equal(await answers(), false, 'the core came back');
    return !processExists(watcher);
  }, 'the watcher to end');
  assert.equal(await answers(), false, 'the core came back');
});

// Finished terminals
test('a clean run leaves no terminal record behind, the engine included', TIMEOUT, async () => {
  const p = project();
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(returns('x')))});`);
  await finished(launched);
  await until(async () => (await hcJson(['ls', '--all', '--label', `fleet.run=${launched.runId}`])).terminals.length === 0, 'the records to go', 20000);
});

// Resume after a plain stop
test('a run stopped with swarm stop resumes, with no old control line replayed', TIMEOUT, async () => {
  const p = project();
  const gate = p.scratch('gate');
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(turn({ waitFile: gate }, { return: 'back' })))}, { label: 'a' });`);
  await rowWhen(launched, 0, 'working');
  assert.equal((await p.run(['stop', launched.runId])).code, 0);
  writeFileSync(gate, 'go');
  const { result, journal } = await finished(await resume(p, launched), 30000);
  assert.equal(result.status, 'completed');
  assert.equal(result.value, 'back');
  assert.deepEqual(startedSinceResume(journal), ['a']);
});

test('the promise of a stopped agent never settles', TIMEOUT, async () => {
  const p = project();
  const launched = await launch(p, `${META()}const r = await agent(${lit(promptFor(forever))}); log('AFTER-RESOLVE ' + r); return 1;`);
  await rowWhen(launched, 0, 'working');
  await p.run(['stop', launched.runId]);
  // The engine is gone, and the script with it, so nothing can settle later.
  await finished(launched);
  assert.ok(!readEvents(launched.runDir).some((e) => e.type === 'log' && /AFTER-RESOLVE/.test(e.message)));
});

test('skip during starting takes effect once the terminal is known', TIMEOUT, async () => {
  const p = project();
  const wrapper = hcWrapper(p, 'if [ "$1" = run ]; then for a in "$@"; do case "$a" in fleet.call=*) sleep 1.5; break;; esac; done; fi');
  const launched = await launch(p, `${META()}return { v: await agent(${lit(promptFor(forever))}) };`, [], { env: { SWARM_HC: wrapper } });
  await rowWhen(launched, 0, 'starting');
  assert.equal((await p.run(['skip', launched.runId, '0'])).code, 0);
  const { result, state } = await finished(launched, 30000);
  assert.deepEqual(result.value, { v: null });
  assert.equal(state.agents[0].state, 'skipped');
});

test('a second engine on a live run refuses', TIMEOUT, async () => {
  const p = project();
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(forever))});`);
  await rowWhen(launched, 0, 'working');
  const second = await new Promise((done) => {
    execFile(process.execPath, [join(import.meta.dirname, '..', 'src', 'engine.mjs'), launched.runDir], { env: { ...process.env, ...p.env } }, (err, stdout, stderr) => done({ code: err?.code ?? 0, stderr }));
  });
  assert.equal(second.code, 1);
  assert.match(second.stderr, /locked by a live engine/);
  assert.equal((await p.run(['stop', launched.runId])).code, 0);
});

test('swarm stop ends a script spinning in a loop', TIMEOUT, async () => {
  const p = project();
  const launched = await launch(p, `${META()}while (true) {}`);
  await until(() => existsSync(join(launched.runDir, 'lock')), 'the engine');
  const stopped = await p.run(['stop', launched.runId, '--json']);
  assert.equal(stopped.code, 0);
  assert.equal(JSON.parse(stopped.stdout).status, 'killed');
});

test('stop with agents running and queued reports them as stopped, not failed', TIMEOUT, async () => {
  const p = project();
  const launched = await launch(p, `${META()}return await parallel([0, 1, 2, 3].map((i) => () => agent(${lit(promptFor(forever))} + i)));`, ['--concurrency', '2']);
  await until(() => readState(launched.runDir)?.agents.filter((a) => a.state === 'working').length === 2, 'two working');
  await p.run(['stop', launched.runId]);
  const outcome = JSON.parse(readFileSync(join(launched.runDir, 'result.json')));
  assert.equal(outcome.usage.stopped, 4);
  assert.equal(outcome.usage.failed, 0);
  assert.equal(readState(launched.runDir).counts.stopped, 4);
  assert.match(readFileSync(join(launched.runDir, 'end.txt'), 'utf8'), /<usage agents="4" stopped="4" duration_ms/);
  assert.ok(readState(launched.runDir).agents.every((a) => a.state === 'stopped'));
});

test('resume from a different lead notifies the new one', TIMEOUT, async () => {
  const p = project();
  const one = p.scratch('one.log');
  const two = p.scratch('two.log');
  const first = await startLead(p, [{ logInput: one }, { status: 'idle' }]);
  const second = await startLead(p, [{ logInput: two }, { status: 'idle' }]);
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(returns('x')))});`, [], { env: { HC_TERMINAL_ID: first } });
  await finished(launched);
  await until(() => endsIn(one) === 1, 'the first end message');
  const again = await finished(await resume(p, launched, { env: { HC_TERMINAL_ID: second } }));
  assert.equal(again.result.value, 'x');
  await until(() => endsIn(two) === 1, 'the second end message');
  assert.equal(endsIn(one), 1);
  await hc(['kill', first]);
  await hc(['kill', second]);
});

test('a return before stop is kept and answers from cache on resume', TIMEOUT, async () => {
  const p = project();
  const gate = p.scratch('gate');
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(turn({ return: 'expensive' }, { waitFile: gate })))}, { label: 'x' });`);
  await until(() => existsSync(join(launched.runDir, 'agents', '0', 'result.json')), 'the return');
  await p.run(['stop', launched.runId]);
  assert.ok(readJournal(launched.runDir).some((r) => r.type === 'result' && r.value === 'expensive'));
  const second = await finished(await resume(p, launched));
  assert.equal(second.result.value, 'expensive');
  assert.deepEqual(startedSinceResume(second.journal), []);
  assert.deepEqual(statesOf(second.state), { x: 'cached' });
});
