// D46: push notifications through ntfy for a run's start, each finished phase and its end. Every request
// goes to a stand-in on this machine (ntfyStub), never to ntfy.sh.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import {
  META, deadUrl, endsIn, engineOf, finished, launch, launchClosed, ntfyStub, project, promptFor, readLines, returns, rowWhen, sleep, startLead, turn, until,
} from './harness.mjs';

const TIMEOUT = { timeout: 180000 };
const lit = (value) => JSON.stringify(value);
const NTFY = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'ntfy.mjs');
const broken = [{ status: 'idle' }, { sleep: 30 }, { status: 'working' }, { status: 'error', msg: 'it broke' }];
const ntfyRows = (launched) => readLines(join(launched.runDir, 'ntfy.jsonl'));
const endClaims = (launched) => readdirSync(launched.runDir).filter((name) => name.startsWith('ntfy-end.'));
const summary = (p, launched, text) => p.run(['summary', launched.runId, text]);
// What arrives once a launch has closed: its watcher is the last of it to send.
const settle = async (launched) => {
  await launchClosed(engineOf(launched));
  await sleep(500);
};
const pick = ({ title, tags, priority, body }) => ({ title, tags, priority, body });

test('a start, each finished phase and the end, with the title and body of each; the last phase is in the end push', TIMEOUT, async (t) => {
  const stub = await ntfyStub();
  t.after(stub.close);
  const p = project();
  const body = `${META('ship it')}
phase('One');
const [a, b] = await parallel([() => agent(${lit(promptFor(returns('A')))}, { label: 'a' }), () => agent(${lit(promptFor(broken))}, { label: 'hurt' })]);
phase('Two');
await agent(${lit(promptFor(returns('C')))}, { label: 'c' });
report('Shipped: two of three parts.');
return { a, b };`;
  const launched = await launch(p, body, [], { env: stub.env });
  const { result } = await finished(launched);
  assert.equal(result.status, 'completed', result.error);
  await settle(launched);
  assert.equal(stub.requests.length, 3, JSON.stringify(stub.requests, null, 1));
  const [start, one, end] = stub.requests;
  for (const r of stub.requests) {
    assert.equal(r.method, 'POST');
    assert.equal(r.path, '/swarm-test');
  }
  assert.deepEqual(pick(start), { title: 'ship it', tags: 'arrow_forward', priority: null, body: 'started outside Herdr in work · 2 phases: One, Two' });
  assert.equal(one.title, 'ship it · One');
  assert.equal(one.tags, 'heavy_check_mark');
  assert.match(one.body, /^1\/2 done · \d+s · 1 failed$/);
  assert.match(end.title, /^ship it completed · \d+s · 3 agents$/);
  assert.equal(end.tags, 'white_check_mark');
  assert.equal(end.priority, null);
  assert.equal(end.body, 'Shipped: two of three parts.');
  // Header values are bytes: UTF-8 goes as RFC 2047, which ntfy reads.
  assert.match(end.rawTitle, /^=\?UTF-8\?B\?/);
  assert.deepEqual(ntfyRows(launched).map(({ type, title }) => ({ type, title })), [{ type: 'start', title: undefined }, { type: 'phase', title: 'One' }]);
  assert.equal(endClaims(launched).length, 1);
});

test('a phase push counts the script\'s agents, as the panel does: one agent and its two helpers read 1/1', TIMEOUT, async (t) => {
  const stub = await ntfyStub();
  t.after(stub.close);
  const p = project({ vendors: true });
  const helper = (answer, tag) => ({ steps: returns(answer), tag });
  const launched = await launch(p, `${META('helped')}
phase('One');
await agent(${lit(promptFor(turn({ askHelpers: [helper('a', 'a'), helper('b', 'b')], returnAnswers: true })))}, { label: 'asker', helpers: 2 });
phase('Two');
return await agent(${lit(promptFor(returns('C')))}, { label: 'c' });`, [], { env: stub.env });
  const { result, state } = await finished(launched);
  assert.equal(result.status, 'completed', result.error);
  assert.equal(state.agents.filter((a) => a.parent === 0).length, 2);
  await settle(launched);
  const one = stub.requests.find((r) => r.title === 'helped · One');
  assert.match(one.body, /^1\/1 done · \d+s$/);
});

test('a failed run: high priority, the error as its body, and no phases', TIMEOUT, async (t) => {
  const stub = await ntfyStub();
  t.after(stub.close);
  const p = project();
  const launched = await launch(p, `export const meta = { name: 'breaks', description: 'd' };\nthrow new Error('the build broke');`, [], { env: stub.env });
  assert.equal((await finished(launched)).result.status, 'failed');
  await settle(launched);
  assert.equal(stub.requests.length, 2);
  assert.equal(stub.requests[0].body, 'started outside Herdr in work · no phases');
  const [end] = stub.ends();
  assert.match(end.title, /^breaks failed · \d+s · 0 agents$/);
  assert.equal(end.tags, 'x');
  assert.equal(end.priority, 'high');
  assert.match(end.body, /the build broke/);
  assert.doesNotMatch(end.body, /\n/);
});

test('off: nothing is sent with SWARM_NTFY empty, and the config key turns it on', TIMEOUT, async (t) => {
  const stub = await ntfyStub();
  t.after(stub.close);
  const p = project({ config: { ntfy: { url: stub.url } } });
  const source = `export const meta = { name: 'quiet', description: 'd' };\nreturn await agent(${lit(promptFor(returns('x')))});`;
  const off = await launch(p, source, [], { env: { SWARM_NTFY: '' } });
  await finished(off);
  await settle(off);
  assert.equal(stub.requests.length, 0);
  assert.equal(JSON.parse(readFileSync(join(off.runDir, 'run.json'), 'utf8')).ntfy, null);
  assert.deepEqual(endClaims(off), []);

  const on = await launch(p, source);
  await finished(on);
  await settle(on);
  assert.deepEqual(stub.requests.map((r) => r.title.replace(/\d+s/, 'Ns')), ['quiet', 'quiet completed · Ns · 1 agent']);
});

test('with a lead, the end push waits for its summary and carries it; a rewrite sends nothing more', TIMEOUT, async (t) => {
  const stub = await ntfyStub();
  t.after(stub.close);
  const p = project({ recovery: { summaryWaitMs: 120000 } });
  const input = p.scratch('lead.log');
  const lead = await startLead(p, [{ logInput: input }, { status: 'idle' }]);
  const launched = await launch(p, `${META('asks')}return await agent(${lit(promptFor(returns('the answer')))});`, [], { env: { HC_TERMINAL_ID: lead, ...stub.env } });
  await finished(launched);
  await until(() => endsIn(input) === 1, 'the end message');
  await settle(launched);
  await sleep(1000);
  assert.equal(stub.requests[0].body, `started by ${lead} in work · 2 phases: One, Two`);
  assert.equal(stub.ends().length, 0, 'the end push waits for the summary');
  const out = await summary(p, launched, 'The answer is 42.');
  assert.equal(out.code, 0, out.stderr);
  assert.equal(stub.ends().length, 1);
  assert.match(stub.ends()[0].title, /^asks completed · \d+s · 1 agent$/);
  assert.equal(stub.ends()[0].body, 'The answer is 42.');
  assert.equal((await summary(p, launched, 'Rewritten.')).code, 0);
  await sleep(1500);
  assert.equal(stub.ends().length, 1);
});

test('with a lead that writes no summary, the end push goes after recovery.summaryWaitMs with the run\'s own words', TIMEOUT, async (t) => {
  const stub = await ntfyStub();
  t.after(stub.close);
  const p = project({ recovery: { summaryWaitMs: 1500 } });
  const input = p.scratch('lead.log');
  const lead = await startLead(p, [{ logInput: input }, { status: 'idle' }]);
  const launched = await launch(p, `${META('mute')}return await agent(${lit(promptFor(returns('the answer\nand more')))});`, [], { env: { HC_TERMINAL_ID: lead, ...stub.env } });
  await finished(launched);
  await until(() => endsIn(input) === 1, 'the end message');
  const delivered = Date.now();
  await until(() => stub.ends().length === 1, 'the end push', 30000);
  assert.ok(stub.ends()[0].at - delivered >= 1000, 'it waited for a summary first');
  assert.equal(stub.ends()[0].body, 'the answer');
  assert.equal((await summary(p, launched, 'Too late.')).code, 0);
  await sleep(1000);
  assert.equal(stub.ends().length, 1);
});

test('exactly one end push when summaries and the fallback fire together', TIMEOUT, async (t) => {
  const stub = await ntfyStub();
  t.after(stub.close);
  const p = project({ recovery: { summaryWaitMs: 2500 } });
  const input = p.scratch('lead.log');
  const lead = await startLead(p, [{ logInput: input }, { status: 'idle' }]);
  const launched = await launch(p, `${META('raced')}return 'v';`, [], { env: { HC_TERMINAL_ID: lead, ...stub.env } });
  await finished(launched);
  await until(() => endsIn(input) === 1, 'the end message');
  await sleep(2100);
  // Around the moment the fallback is due, staggered across it.
  await Promise.all(Array.from({ length: 8 }, (_, i) => sleep(i * 100).then(() => summary(p, launched, `Summary ${i}.`))));
  await settle(launched);
  await sleep(1000);
  assert.equal(stub.ends().length, 1, JSON.stringify(stub.ends()));

  // The same race between processes, with no watcher in it: one claim, one push.
  const runDir = p.scratch('fabricated');
  mkdirSync(runDir);
  writeFileSync(join(runDir, 'run.json'), JSON.stringify({ id: 'wf_x', name: 'fabricated', ntfy: stub.url, launch: 'l1', engineTerminal: 't1', notify: false }));
  writeFileSync(join(runDir, 'end.txt'), 'x');
  writeFileSync(join(runDir, 'result.json'), JSON.stringify({ status: 'completed', value: null, report: 'r', usage: { agents: 2, duration_ms: 61000 } }));
  const code = `const { sendEnd } = await import(${lit(NTFY)}); await sendEnd(process.env.RUN_DIR, 'test');`;
  await Promise.all(Array.from({ length: 8 }, () => new Promise((done) => {
    spawn(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, RUN_DIR: runDir }, stdio: 'ignore' }).on('close', done);
  })));
  const fabricated = stub.requests.filter((r) => r.title.startsWith('fabricated'));
  assert.deepEqual(fabricated.map(pick), [{ title: 'fabricated completed · 1m · 2 agents', tags: 'white_check_mark', priority: null, body: 'r' }]);
});

test('a resume: a new start and end push, and a phase already sent is not sent again', TIMEOUT, async (t) => {
  const stub = await ntfyStub();
  t.after(stub.close);
  const p = project();
  const gate = p.scratch('gate');
  const body = `${META('again')}
phase('One');
await agent(${lit(promptFor(returns('A')))}, { label: 'a' });
phase('Two');
await agent(${lit(promptFor(turn({ waitFile: gate }, { return: 'B' })))}, { label: 'b' });
return 'ok';`;
  const launched = await launch(p, body, [], { env: stub.env });
  await rowWhen(launched, 1, 'working');
  await until(() => stub.requests.some((r) => r.title === 'again · One'), 'the phase push');
  assert.equal((await p.run(['stop', launched.runId])).code, 0);
  await finished(launched);
  await settle(launched);
  const [stopped] = stub.ends();
  assert.match(stopped.title, /^again stopped · \d+s · 2 agents$/);
  assert.equal(stopped.tags, 'stop_button');
  assert.match(stopped.body, /^again was stopped after \d+s, 2 agents\.$/);

  writeFileSync(gate, '');
  const out = await p.run(['resume', launched.runId], { env: stub.env });
  assert.equal(out.code, 0, out.stderr);
  const second = await finished(JSON.parse(out.stdout));
  assert.equal(second.result.status, 'completed');
  await settle(launched);
  assert.deepEqual(stub.requests.map((r) => r.title.replace(/\d+s/, 'Ns')), [
    'again', 'again · One', 'again stopped · Ns · 2 agents', 'again', 'again completed · Ns · 2 agents',
  ]);
  assert.equal(stub.requests[3].body, 'resumed outside Herdr in work · 2 phases: One, Two');
  assert.equal(stub.requests[4].body, 'ok');
  assert.equal(ntfyRows(launched).filter((r) => r.type === 'phase').length, 1);
  assert.equal(endClaims(launched).length, 2);
});

test('an ntfy that hangs or cannot be reached never holds up the run, and is flagged once', TIMEOUT, async (t) => {
  const stub = await ntfyStub({ hold: true });
  t.after(stub.close);
  const p = project();
  const body = `${META('steady')}
phase('One');
await agent(${lit(promptFor(returns('A')))}, { label: 'a' });
phase('Two');
await agent(${lit(promptFor(returns('B')))}, { label: 'b' });
return 'done';`;
  const hung = await launch(p, body, [], { env: stub.env });
  assert.equal((await finished(hung)).result.status, 'completed');
  // The run ended while its first push still had no answer.
  assert.equal(stub.requests[0].closedAt, null, 'the run waited for ntfy');
  await settle(hung);
  assert.ok(stub.requests.length >= 2);
  for (const r of stub.requests) assert.ok(r.closedAt - r.at < 8000, 'each push gives up after about 5 s');
  assert.ok(ntfyRows(hung).some((r) => r.type === 'failed'), 'the failure is recorded in ntfy.jsonl');

  const dead = await launch(p, body, [], { env: { SWARM_NTFY: await deadUrl() } });
  const { result, state } = await finished(dead);
  assert.equal(result.status, 'completed');
  assert.equal(state.logs.filter((l) => l.message.startsWith('flagged: ntfy')).length, 1, JSON.stringify(state.logs));
  await settle(dead);
  assert.deepEqual(ntfyRows(dead).filter((r) => r.type === 'failed').map((r) => r.of), ['start', 'phase']);
  const claim = JSON.parse(readFileSync(join(dead.runDir, endClaims(dead)[0]), 'utf8'));
  assert.equal(claim.by, 'watcher');
  assert.ok(claim.error, 'the end push failure is kept in its claim');
});
