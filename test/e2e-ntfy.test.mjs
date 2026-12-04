// D90 (stated by Fitz, retiring D46's run pushes): ntfy carries critical alerts only, today the nightly model
// refresh's news of models added or removed (D89, tested in models.test.mjs). A run sends nothing, however it goes.
// Every request goes to a stand-in on this machine (ntfyStub), never to ntfy.sh.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { META, deadUrl, endsIn, engineOf, finished, launch, launchClosed, ntfyStub, project, promptFor, returns, sleep, startLead, until } from './harness.mjs';
import { ntfyUrl, push } from '../src/ntfy.mjs';

const TIMEOUT = { timeout: 180000 };
const lit = (value) => JSON.stringify(value);
const broken = [{ status: 'idle' }, { sleep: 30 }, { status: 'working' }, { status: 'error', msg: 'it broke' }];

test('a run sends no push: not at its start, its phases, its end or its lead\'s summary, with ntfy set in the config or FLEET_NTFY', TIMEOUT, async (t) => {
  const stub = await ntfyStub();
  t.after(stub.close);
  const p = project({ config: { ntfy: { url: stub.url } } });
  const input = p.scratch('lead.log');
  const lead = await startLead(p, [{ logInput: input }, { status: 'idle' }]);
  const body = `${META('ship it')}
phase('One');
await parallel([() => agent(${lit(promptFor(returns('A')))}, { label: 'a' }), () => agent(${lit(promptFor(broken))}, { label: 'hurt' })]);
phase('Two');
return await agent(${lit(promptFor(returns('C')))}, { label: 'c' });`;
  const launched = await launch(p, body, [], { env: { HC_TERMINAL_ID: lead, ...stub.env } });
  const { result } = await finished(launched);
  assert.equal(result.status, 'completed', result.error);
  await until(() => endsIn(input) === 1, 'the end message');
  assert.equal((await p.run(['summary', launched.runId, 'Shipped.'])).code, 0);
  // The engine's watcher was the last to send an end push: give it its time.
  await launchClosed(engineOf(launched));
  await sleep(1500);
  assert.deepEqual(stub.requests, []);
  const run = JSON.parse(readFileSync(join(launched.runDir, 'run.json'), 'utf8'));
  assert.ok(!('ntfy' in run) && !('launch' in run), JSON.stringify(run));
  assert.ok(!existsSync(join(launched.runDir, 'ntfy.jsonl')));
  assert.deepEqual(readdirSync(launched.runDir).filter((name) => name.startsWith('ntfy-end.')), []);
});

test('the alert route: ntfyUrl reads FLEET_NTFY before ntfy.url, and push sends one POST, its UTF-8 title as RFC 2047, and says why one failed', TIMEOUT, async (t) => {
  assert.equal(ntfyUrl({ ntfy: { url: ' https://ntfy.example/a ' } }, {}), 'https://ntfy.example/a');
  assert.equal(ntfyUrl({ ntfy: { url: 'https://ntfy.example/a' } }, { FLEET_NTFY: 'https://ntfy.example/b' }), 'https://ntfy.example/b');
  assert.equal(ntfyUrl({ ntfy: { url: 'https://ntfy.example/a' } }, { FLEET_NTFY: '' }), null, 'an empty FLEET_NTFY turns it off');
  assert.equal(ntfyUrl({}, {}), null);
  const stub = await ntfyStub();
  t.after(stub.close);
  assert.equal(await push(stub.url, { title: 'fleet: 1 new model · gpt-7', tags: 'new', priority: 'high', body: 'codex: new gpt-7' }), null);
  assert.equal(stub.requests.length, 1);
  const [sent] = stub.requests;
  assert.deepEqual({ method: sent.method, title: sent.title, tags: sent.tags, priority: sent.priority, body: sent.body }, { method: 'POST', title: 'fleet: 1 new model · gpt-7', tags: 'new', priority: 'high', body: 'codex: new gpt-7' });
  assert.match(sent.rawTitle, /^=\?UTF-8\?B\?/);
  assert.equal(typeof (await push(await deadUrl(), { title: 'x', tags: 'x', body: 'x' })), 'string');
});
