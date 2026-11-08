// The Companion mods (ui/companion/mods), loaded under node with the Herdr app's modules stubbed
// (companion-hooks.mjs, companion-stub.mjs). Each test drives one mod through the calls the app makes.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { register } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

register('./companion-hooks.mjs', import.meta.url);
const { texts, byId } = await import('./companion-stub.mjs');
const { default: Companion } = await import('../ui/companion/mods/swarm/main.js');
const { default: SwarmBar } = await import('../ui/companion/mods/swarm-bar/main.js');

const MIB = 1024 * 1024;
const anyColor = new Proxy({}, { get: () => '#000000' });
const never = () => new Promise(() => {});

// The app's herdr module for one test. exec and readTextFile are counted, so settle() can wait for
// every program and read a mod started to finish.
function stubHerdr(over) {
  let busy = 0;
  const counted = (f) => async (...args) => {
    busy++;
    try {
      return await f(...args);
    } finally {
      busy--;
    }
  };
  globalThis.herdrStub = {
    theme: () => anyColor, settings: () => ({}), panes: () => [], terminals: () => [], spaces: () => [], focused: () => null,
    props: () => ({}), run: () => {}, notify: () => {}, setShared: () => {}, shared: () => ({}), layout: () => ({}),
    nextCommand: never, watchFolder: never,
    ...over,
    exec: counted(over.exec ?? (async () => ({ code: 1, stdout: '', stderr: 'not stubbed' }))),
    readTextFile: counted(over.readTextFile ?? (async () => null)),
  };
  return async () => {
    for (let quiet = 0; quiet < 5;) {
      await new Promise((r) => setTimeout(r, 2));
      quiet = busy ? 0 : quiet + 1;
    }
  };
}

function fakeCx() {
  const cx = { ticks: [], timer: { every: (_ms, f) => cx.ticks.push(f) }, spawn: (f) => f(cx), sleep: never, notify() {}, stop_propagation() {} };
  cx.tick = (n) => { for (let i = 0; i < n; i++) for (const f of cx.ticks) f(cx); };
  return cx;
}

const runStatus = (over) => ({
  runId: 'r1', name: 'review', status: 'completed', startedAt: 100, endedAt: 200, lead: null, notice: null, summary: null, error: null,
  runDir: '/runs/r1', counts: { done: 1 }, phases: [], agents: [], logs: [], ...over,
});

function companionFor(stub) {
  const settle = stubHerdr({ shared: () => ({ r1: { tab: 't1', startedAt: 100 } }), props: () => ({ tab: 't1' }), ...stub });
  const cx = fakeCx();
  const pane = new Companion();
  pane.init({}, cx);
  return { pane, cx, settle, shown: () => texts(pane.render()).join('\n') };
}

const statusExec = (get) => async (cmd, args) => (cmd === 'swarm' && args[0] === 'status' ? { code: 0, stdout: JSON.stringify(get()) } : { code: 1, stdout: '', stderr: '' });

// Item E: a resume from the CLI is a new launch; the pane must not keep the last launch's outcome.
test('companion: a run resumed elsewhere that ends between two looks shows its new outcome', async () => {
  let status = runStatus();
  let result = { status: 'completed', value: 'one', report: 'First launch report.', failures: [], usage: { agents: 1 } };
  const { cx, settle, shown } = companionFor({ exec: statusExec(() => status), readTextFile: async () => JSON.stringify(result) });
  await settle();
  assert.match(shown(), /First launch report\./);
  // `swarm resume r1` from a terminal: a new engine, a new startedAt, a new result.json.
  status = runStatus({ startedAt: 300, endedAt: 400 });
  result = { ...result, value: 'two', report: 'Second launch report.' };
  for (let i = 0; i < 12; i++) {
    cx.tick(1);
    await settle();
  }
  assert.match(shown(), /Second launch report\./);
  assert.doesNotMatch(shown(), /First launch report\./);
});

test('companion: a run seen running again drops the old result and reads the new one when it ends', async () => {
  let status = runStatus();
  let result = { status: 'completed', value: 'one', report: 'First launch report.', failures: [], usage: { agents: 1 } };
  const { pane, cx, settle, shown } = companionFor({ exec: statusExec(() => status), readTextFile: async () => JSON.stringify(result) });
  await settle();
  status = runStatus({ status: 'running', startedAt: 300, endedAt: null });
  result = null;
  for (let i = 0; i < 12; i++) {
    cx.tick(1);
    await settle();
  }
  assert.equal(pane.results.r1, undefined);
  status = runStatus({ startedAt: 300, endedAt: 400 });
  result = { status: 'completed', value: 'two', report: 'Second launch report.', failures: [], usage: { agents: 1 } };
  for (let i = 0; i < 3; i++) {
    cx.tick(1);
    await settle();
  }
  assert.match(shown(), /Second launch report\./);
});

// Item F: readTextFile stops at 1 MiB; result.json has no bound.
for (const how of ['rejects', 'stops partway']) {
  test(`companion: a result.json over 1 MiB still shows its report and View result (readTextFile ${how})`, async () => {
    const dir = mkdtempSync(join(process.env.SWARM_TEST_ROOT ?? tmpdir(), 'big'));
    try {
      const items = Array.from({ length: 4000 }, (_, i) => ({ summary: `Item ${i} is fine. ${'x'.repeat(400)}`, detail: 'y'.repeat(300) }));
      writeFileSync(join(dir, 'result.json'), JSON.stringify({ status: 'completed', value: { items }, error: null, report: 'Checked 4000 items.', failures: [], distinctFailures: [], usage: { agents: 2 } }));
      assert.ok(statSync(join(dir, 'result.json')).size > 2 * MIB);
      const calls = [];
      const { pane, cx, settle, shown } = companionFor({
        exec: async (cmd, args, opts) => {
          calls.push({ cmd, on: opts?.on ?? null });
          if (cmd === 'swarm') return { code: 0, stdout: JSON.stringify(runStatus({ runDir: dir })) };
          return new Promise((done) => execFile(process.execPath, args, { maxBuffer: 8 * MIB }, (e, stdout, stderr) => done({ code: e ? 1 : 0, stdout, stderr })));
        },
        readTextFile: async (path) => {
          const text = readFileSync(path, 'utf8');
          if (text.length <= MIB) return text;
          if (how === 'rejects') throw new Error('larger than 1 MiB');
          return text.slice(0, MIB);
        },
      });
      await settle();
      assert.match(shown(), /Checked 4000 items\./);
      assert.doesNotMatch(shown(), /not available yet/);
      assert.ok(calls.some((c) => c.cmd === 'node' && c.on === null), 'read on the run\'s own machine');
      const view = byId(pane.render(), 'view-r1');
      assert.ok(view, 'View result is offered');
      view.onClick(null, cx);
      const full = shown();
      assert.match(full, /Shortened to fit here; swarm result r1 has all of it\./);
      assert.match(full, /Item 0 is fine/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

// Item N: a remote run that starts and ends between two of the bar's looks.
test('swarm bar: a new run that ended before the bar first saw it still gets its pane and a notice', async () => {
  let registry = {};
  let list = [{ runId: 'old1', name: 'old', status: 'completed', startedAt: 1, agents: 1 }];
  const notices = [];
  const actions = [];
  stubHerdr({
    shared: () => registry,
    setShared: (_key, value) => { registry = value; },
    spaces: () => [{ machine: 'zen', name: 'proj', tabs: [{ id: 'zen/tab1', name: 'fix bugs' }] }],
    panes: () => [{ pane: 'zen/p1', tab: 'zen/tab1', terminal: 'zen/t3' }],
    focused: () => ({ tab: 'tab0', pane: 'p0' }),
    notify: (n) => notices.push(n),
    run: (name, args) => actions.push({ name, args }),
    exec: async (_cmd, args, opts) => {
      if (opts?.on !== 'zen') return { code: 1, stdout: '', stderr: 'no swarm here' };
      if (args[0] === 'paths') return { code: 0, stdout: JSON.stringify({ runs: '/runs' }) };
      if (args[0] === 'ls') return { code: 0, stdout: JSON.stringify(list) };
      return { code: 1, stdout: '', stderr: '' };
    },
    readTextFile: async (path) => JSON.stringify({ status: list.find((r) => path.includes(`/${r.runId}/`)).status, lead: 't3', counts: { done: 1 }, agents: [{}], phases: [] }),
  });
  const bar = Object.create(SwarmBar.prototype);
  bar.sources = new Map();
  const cx = { notify() {} };
  const zen = bar.source('zen');
  await bar.refresh(zen, cx);
  assert.deepEqual(Object.keys(registry), [], 'history stays history');
  list = [...list, { runId: 'new1', name: 'quick', status: 'completed', startedAt: 5, agents: 1 }];
  await bar.refresh(zen, cx);
  assert.equal(registry['zen/new1']?.tab, 'zen/tab1');
  assert.equal(registry['zen/old1'], undefined);
  assert.equal(notices.length, 1);
  assert.equal(notices[0].title, 'Workflow finished: quick');
  assert.ok(actions.some((a) => a.name === 'pane.split' && a.args.pane === 'zen/p1'));
  assert.deepEqual(bar.shownRuns().map((r) => r.key), ['zen/new1']);
});
