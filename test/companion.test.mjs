// The Companion mods (ui/companion/mods), loaded under node with the Herdr app's modules stubbed
// (companion-hooks.mjs, companion-stub.mjs). Each test drives one mod through the calls the app makes.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { register } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { tempDir } from './tmp.mjs';

register('./companion-hooks.mjs', import.meta.url);
const { texts, byId, click, resize, calling, retained, made } = await import('./companion-stub.mjs');
const { default: Companion } = await import('../ui/companion/mods/fleet/main.js');
const { default: FleetBar } = await import('../ui/companion/mods/fleet-bar/main.js');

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

// The app's cx: cx.new makes a retained view (companion-stub.mjs), and cx.notify(entity) has it build its
// description again; cx.notify() alone draws the view whose call is running: a Part while click() or resize() runs one of
// its handlers (calling), else the mod's own, whose next render a test calls itself.
function fakeCx() {
  const cx = {
    ticks: [], timer: { every: (_ms, f) => cx.ticks.push(f) }, spawn: (f) => f(cx), sleep: never, stop_propagation() {},
    new: (Class, props) => retained(Class, props, cx), notify: (entity) => (entity ?? calling.view)?.invalidate(),
  };
  cx.tick = (n) => { for (let i = 0; i < n; i++) for (const f of cx.ticks) f(cx); };
  return cx;
}

// Counts the panel's draws (draws.n): a cx.notify() with no target, from a call of the panel's own.
function countPanelDraws(cx) {
  const draws = { n: 0 };
  cx.notify = (entity) => {
    const view = entity ?? calling.view;
    if (view) view.invalidate();
    else draws.n++;
  };
  return draws;
}

const runStatus = (over) => ({
  runId: 'r1', name: 'review', status: 'completed', startedAt: 100, endedAt: 200, lead: null, notice: null, summary: null, error: null,
  runDir: '/runs/r1', counts: { done: 1 }, phases: [], agents: [], logs: [], ...over,
});

// reg is the registry, which a test changes as fleet-bar would: resumed(startedAt) is a resume seen by `fleet ls`.
function companionFor(stub) {
  const reg = { r1: { tab: 't1', startedAt: 100, launch: 100 } };
  const settle = stubHerdr({ shared: () => reg, props: () => ({ tab: 't1' }), ...stub });
  const cx = fakeCx();
  const pane = new Companion();
  pane.init({}, cx);
  const resumed = (startedAt) => { reg.r1 = { ...reg.r1, startedAt, launch: startedAt }; };
  return { pane, cx, settle, reg, resumed, shown: () => texts(pane.render()).join('\n') };
}

const statusExec = (get) => async (cmd, args) => (cmd === 'fleet' && args[0] === 'status' ? { code: 0, stdout: JSON.stringify(get()) } : { code: 1, stdout: '', stderr: '' });

// Item E: a resume from the CLI is a new launch; the pane must not keep the last launch's outcome.
test('companion: a run resumed elsewhere that ends between two looks shows its new outcome', async () => {
  let status = runStatus();
  let result = { status: 'completed', value: 'one', report: 'First launch report.', failures: [], usage: { agents: 1 } };
  const { cx, settle, shown, resumed } = companionFor({ exec: statusExec(() => status), readTextFile: async () => JSON.stringify(result) });
  await settle();
  assert.match(shown(), /First launch report\./);
  // `fleet resume r1` from a terminal: a new engine, a new startedAt, a new result.json.
  status = runStatus({ startedAt: 300, endedAt: 400 });
  resumed(300);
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
  const { pane, cx, settle, shown, resumed } = companionFor({ exec: statusExec(() => status), readTextFile: async () => JSON.stringify(result) });
  await settle();
  status = runStatus({ status: 'running', startedAt: 300, endedAt: null });
  resumed(300);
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

// Item K: a resume reuses the run folder, so a slow read of the last launch's result.json must not land
// after the resumed launch's own read and replace it. settle() would wait for the hanging call, so these pause.
const pause = () => new Promise((r) => setTimeout(r, 20));
test('companion: a slow read of the last launch\'s result that ends after the resumed launch\'s read is dropped', async () => {
  let status = runStatus();
  const first = { status: 'completed', value: 'one', report: 'First launch report.', failures: [], usage: { agents: 1 } };
  const second = { ...first, value: 'two', report: 'Second launch report.' };
  let release;
  const slow = new Promise((done) => { release = done; });
  let reads = 0;
  const { pane, cx, shown } = companionFor({
    exec: statusExec(() => status),
    // The first read hangs until released, then gives the first launch's file as it read it.
    readTextFile: async () => (reads++ === 0 ? slow : JSON.stringify(second)),
  });
  await pause();
  assert.equal(pane.results.r1, undefined, 'the first read is still going');
  status = runStatus({ startedAt: 300, endedAt: 400 });
  cx.tick(1);
  await pause();
  assert.match(shown(), /Second launch report\./);
  release(JSON.stringify(first));
  for (let i = 0; i < 12; i++) {
    cx.tick(1);
    await pause();
  }
  assert.match(shown(), /Second launch report\./);
  assert.doesNotMatch(shown(), /First launch report\./);
});

// A look that started before the resume and hears back after a newer one does not bring the old launch back.
test('companion: a slow status of the last launch that answers after the resumed launch\'s is dropped', async () => {
  const old = runStatus();
  let status = old;
  let release;
  let looks = 0;
  const result = { status: 'completed', value: 'one', report: 'Launch report.', failures: [], usage: { agents: 1 } };
  const { cx, shown, resumed } = companionFor({
    exec: async (cmd, args) => {
      if (cmd !== 'fleet' || args[0] !== 'status') return { code: 1, stdout: '', stderr: '' };
      // The second look hangs and then answers with what it saw: the first launch.
      if (looks++ === 1) return new Promise((done) => { release = () => done({ code: 0, stdout: JSON.stringify(old) }); });
      return { code: 0, stdout: JSON.stringify(status) };
    },
    readTextFile: async () => JSON.stringify(result),
  });
  await pause();
  // A finished run with no lead is looked at again only for a launch it has not read: two resumes in a row.
  resumed(200);
  for (let i = 0; i < 3; i++) cx.tick(1);
  await pause();
  assert.ok(release, 'the second look is hanging');
  status = runStatus({ startedAt: 300, endedAt: 1400 });
  resumed(300);
  for (let i = 0; i < 3; i++) cx.tick(1);
  await pause();
  assert.match(shown(), /Done in 1s/);
  release();
  await pause();
  assert.match(shown(), /Done in 1s/);
  assert.doesNotMatch(shown(), /Done in 0s/);
});

// Item F: readTextFile stops at 1 MiB; result.json has no bound.
for (const how of ['rejects', 'stops partway']) {
  test(`companion: a result.json over 1 MiB still shows its report and JSON (readTextFile ${how})`, async () => {
    const dir = tempDir('big');
    try {
      const items = Array.from({ length: 4000 }, (_, i) => ({ summary: `Item ${i} is fine. ${'x'.repeat(400)}`, detail: 'y'.repeat(300) }));
      writeFileSync(join(dir, 'result.json'), JSON.stringify({ status: 'completed', value: { items }, error: null, report: 'Checked 4000 items.', failures: [], distinctFailures: [], usage: { agents: 2 } }));
      assert.ok(statSync(join(dir, 'result.json')).size > 2 * MIB);
      const calls = [];
      const { pane, cx, settle, shown } = companionFor({
        exec: async (cmd, args, opts) => {
          calls.push({ cmd, on: opts?.on ?? null });
          if (cmd === 'fleet') return { code: 0, stdout: JSON.stringify(runStatus({ runDir: dir })) };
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
      assert.ok(view, 'JSON is offered');
      view.onClick(null, cx);
      const full = shown();
      assert.match(full, /Shortened to fit here; fleet result r1 has all of it\./);
      assert.match(full, /Item 0 is fine/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

// A run's header row shows or hides what is under it; the Open/Fold button is gone (Fitz, 2026-11-09).
const built = (name, over) => runStatus({
  runId: name, name, runDir: `/runs/${name}`, phases: [{ title: 'Build', state: 'done' }],
  agents: [{ index: 0, label: `${name}-agent`, phase: 'Build', state: 'done', runner: 'claude', model: 'haiku', effort: 'low', resultKind: 'text', resultPreview: 'ok' }],
  ...over,
});
// Two finished runs in tab t1: "old" started first, "new" is the newest.
function twoRuns(over = {}) {
  const status = { old: built('old', { startedAt: 100 }), new: built('new', { startedAt: 300 }), ...over };
  const settle = stubHerdr({
    shared: () => ({ old: { tab: 't1', startedAt: 100 }, new: { tab: 't1', startedAt: 300 } }),
    props: () => ({ tab: 't1' }),
    exec: async (cmd, args) => (cmd === 'fleet' && args[0] === 'status' ? { code: 0, stdout: JSON.stringify(status[args[1]]) } : { code: 0, stdout: '', stderr: '' }),
    readTextFile: async (path) => JSON.stringify({ status: 'completed', value: { ok: true }, report: `${path.split('/')[2]} report.`, failures: [], usage: { agents: 1 } }),
  });
  const cx = fakeCx();
  const pane = new Companion();
  pane.init({}, cx);
  return { pane, cx, settle, shown: () => texts(pane.render()).join('\n') };
}

test('companion: a click on the newest run\'s header row hides its outcome, and a second shows it again', async () => {
  const { pane, cx, settle, shown } = twoRuns();
  await settle();
  assert.match(shown(), /new report\./);
  assert.equal(texts(byId(pane.render(), 'view-new')).join(''), 'JSON ▸');
  click(pane.render(), 'head-new', cx);
  assert.doesNotMatch(shown(), /new report\./);
  assert.equal(byId(pane.render(), 'view-new'), null, 'JSON goes with it');
  assert.match(shown(), /\bnew\b/, 'the header row stays');
  click(pane.render(), 'head-new', cx);
  assert.match(shown(), /new report\./);
});

test('companion: an older run opens from its header row to where it left off, as Open did, and folds again', async () => {
  const { pane, cx, settle, shown } = twoRuns();
  await settle();
  assert.doesNotMatch(shown(), /old report\./, 'older runs start folded');
  assert.doesNotMatch(shown(), /Open ▸|Fold ▾/);
  click(pane.render(), 'head-old', cx);
  assert.match(shown(), /old report\./);
  // Its phases and agents too, as Open showed them; the newest completed run still hides its own.
  const tree = byId(pane.render(), 'phase-old-Build');
  assert.ok(tree, 'the older run shows its phases');
  assert.equal(byId(pane.render(), 'phase-new-Build'), null);
  assert.match(texts(byId(pane.render(), 'agents-old')).join(''), /Agents ▾/);
  click(pane.render(), 'head-old', cx);
  assert.doesNotMatch(shown(), /old report\./);
  assert.equal(byId(pane.render(), 'phase-old-Build'), null);
});

test('companion: header buttons do their own job without folding the row', async () => {
  const { pane, cx, settle, shown } = twoRuns({ new: built('new', { startedAt: 300, notice: 'Launch notice line.' }) });
  await settle();
  click(pane.render(), 'notice-new', cx);
  assert.match(shown(), /Launch notice line\./);
  assert.match(shown(), /new report\./, 'still open after Notice');
  click(pane.render(), 'agents-new', cx);
  assert.ok(byId(pane.render(), 'phase-new-Build'), 'Agents ▸ shows the agents');
  assert.match(shown(), /new report\./, 'still open after Agents');
  click(pane.render(), 'agents-new', cx);
  assert.equal(byId(pane.render(), 'phase-new-Build'), null, 'Agents ▾ hides them');
  assert.match(shown(), /new report\./);
  click(pane.render(), 'view-new', cx);
  assert.match(shown(), /"ok": true/);
  assert.equal(texts(byId(pane.render(), 'view-new')).join(''), 'JSON ▾');
  assert.match(shown(), /new report\./, 'still open after JSON');
  // Agents ▸ on a folded older run opens it with its agents.
  click(pane.render(), 'agents-old', cx);
  assert.ok(byId(pane.render(), 'phase-old-Build'));
  assert.match(shown(), /old report\./);
});

test('companion: opening a finished run from its header row shows every phase and agent; a phase row still folds', async () => {
  const agent = (index, phase) => ({ index, label: `${phase.toLowerCase()}-${index}`, phase, state: 'done', runner: 'claude', model: 'haiku', effort: 'low', resultKind: 'text', resultPreview: 'ok' });
  const phased = (name, startedAt) => built(name, {
    startedAt, counts: { done: 4 },
    phases: [{ title: 'Propose', state: 'done' }, { title: 'Rank', state: 'done' }],
    agents: [agent(0, 'Propose'), agent(1, 'Propose'), agent(2, 'Rank'), agent(3, 'Rank')],
  });
  const { pane, cx, settle } = twoRuns({ old: phased('old', 100), new: phased('new', 300) });
  await settle();
  const rows = (id) => [0, 1, 2, 3].filter((i) => byId(pane.render(), `row-${id}-${i}`)).length;
  assert.equal(rows('new'), 0, 'settled phases fold by themselves until the run is opened');
  click(pane.render(), 'head-old', cx);
  assert.equal(rows('old'), 4, 'an older run opens with every phase and agent showing');
  click(pane.render(), 'phase-old-Propose', cx);
  assert.equal(rows('old'), 2, 'a phase row still folds its phase');
  assert.ok(byId(pane.render(), 'row-old-2'));
  // The newest run, folded and opened again by its row, shows everything as well, its Agents included.
  click(pane.render(), 'head-new', cx);
  click(pane.render(), 'head-new', cx);
  assert.equal(rows('new'), 4);
  assert.match(texts(byId(pane.render(), 'agents-new')).join(''), /Agents ▾/);
});

// Fitz, 2026-11-16, on model-research at depth update (wf_3d0861ee17fa): its council-only phases sat as empty circles
// between done ones, and stayed so after the run ended. A phase the run went past is drawn skipped (D126).
test('companion: a phase the run did not take is drawn skipped, live once a later phase has started and when the run ends; one the script reaches later runs', async () => {
  const phases = (...pairs) => pairs.map(([title, state]) => ({ title, state }));
  let status = runStatus({ status: 'running', endedAt: null, counts: { running: 1 },
    phases: phases(['Gather', 'done'], ['Council', 'pending'], ['Propose', 'running'], ['Review', 'pending']) });
  const { pane, cx, settle } = companionFor({ exec: statusExec(() => status) });
  await settle();
  const mark = (title) => texts(byId(pane.render(), `phase-r1-${title}`)).join(' ');
  assert.match(mark('Council'), /^– Council/, 'passed by Propose: not taken so far');
  assert.match(mark('Review'), /^○ Review/, 'still to come');
  // The script reaches Council after all: drawn as any phase.
  status = { ...status, phases: phases(['Gather', 'done'], ['Council', 'running'], ['Propose', 'done'], ['Review', 'pending']) };
  for (let i = 0; i < 3; i++) {
    cx.tick(1);
    await settle();
  }
  assert.doesNotMatch(mark('Council'), /[–○]/);
  assert.match(mark('Review'), /^○ Review/);
  // The run ends: the engine marks Review skipped; a run that ended before it did says pending, drawn the same.
  for (const review of ['skipped', 'pending']) {
    status = runStatus({ endedAt: 200 + review.length, phases: phases(['Gather', 'done'], ['Council', 'done'], ['Propose', 'done'], ['Review', review]) });
    for (let i = 0; i < 3; i++) {
      cx.tick(1);
      await settle();
    }
    if (!byId(pane.render(), 'phase-r1-Review')) click(pane.render(), 'agents-r1', cx);
    assert.match(mark('Review'), /^– Review/, review);
  }
});

test('companion: the launch notice sits behind Diagnostics', async () => {
  const { pane, cx, settle } = twoRuns({ new: built('new', { startedAt: 300, notice: 'Launch notice line.' }) });
  await settle();
  assert.equal(texts(byId(pane.render(), 'notice-new')).join(''), 'Diagnostics');
  click(pane.render(), 'notice-new', cx);
  assert.equal(texts(byId(pane.render(), 'notice-new')).join(''), 'Hide Diagnostics');
});

test('companion: Resume and Stop act without folding the row', async () => {
  const calls = [];
  const killed = built('new', { startedAt: 300, status: 'killed' });
  const running = built('old', { startedAt: 100, status: 'running', endedAt: null });
  const { pane, cx, settle, shown } = twoRuns({ new: killed, old: running });
  const exec = globalThis.herdrStub.exec;
  globalThis.herdrStub.exec = async (cmd, args, opts) => {
    calls.push(args.join(' '));
    return exec(cmd, args, opts);
  };
  await settle();
  assert.ok(byId(pane.render(), 'phase-old-Build'), 'a live older run is open');
  click(pane.render(), 'resume-new', cx);
  click(pane.render(), 'stop-old', cx);
  await settle();
  assert.ok(calls.includes('resume new') && calls.includes('stop old'));
  assert.match(shown(), /This run was stopped\./, 'the stopped run stays open');
  assert.ok(byId(pane.render(), 'phase-old-Build'), 'the live run stays open');
});

// Item L: a failed run is resumed from its cached agents, as a stopped one is; Re-run would pay for all of them again.
test('companion: a failed run offers Resume and says what it does; a completed or live run does not', async () => {
  const calls = [];
  const failed = built('new', { startedAt: 300, status: 'failed', error: 'review:codex gave up', request: 'fix the bug', lead: 't17' });
  const live = built('old', { startedAt: 100, status: 'running', endedAt: null });
  const { pane, cx, settle, shown } = twoRuns({ new: failed, old: live });
  globalThis.herdrStub.readTextFile = async () => JSON.stringify({ status: 'failed', value: null, error: 'review:codex gave up', failures: [], usage: { agents: 1 } });
  const exec = globalThis.herdrStub.exec;
  globalThis.herdrStub.exec = async (cmd, args, opts) => {
    calls.push(args.join(' '));
    return exec(cmd, args, opts);
  };
  await settle();
  assert.match(shown(), /The run failed: review:codex gave up\. Resume runs it again from here: finished agents are kept and failed ones start again \(fleet resume new\)\./);
  const buttons = byId(pane.render(), 'head-new').kids.map((k) => k.elementId).filter(Boolean);
  assert.deepEqual(buttons.slice(-4), ['resume-new', 'agents-new', 'rerun-new', 'dismiss-new']);
  assert.equal(byId(pane.render(), 'resume-old'), null, 'a live run has Stop, not Resume');
  click(pane.render(), 'resume-new', cx);
  await settle();
  assert.ok(calls.includes('resume new'));
});

test('companion: a completed run has no Resume', async () => {
  const { pane, settle } = twoRuns();
  await settle();
  assert.equal(byId(pane.render(), 'resume-new'), null);
});

// Re-run (Fitz, 2026-11-09): the run's request sent to its lead again, by `fleet rerun` on the run's machine.
test('companion: Re-run sits just before Dismiss on a finished run with a request and a lead, and acts without folding the row', async () => {
  const calls = [];
  const notices = [];
  const asked = built('new', { startedAt: 300, request: 'fix the bug', lead: 't17' });
  const { pane, cx, settle, shown } = twoRuns({ new: asked });
  const exec = globalThis.herdrStub.exec;
  globalThis.herdrStub.exec = async (cmd, args, opts) => {
    calls.push({ args: args.join(' '), on: opts?.on ?? null });
    if (args[0] === 'rerun') return { code: 1, stdout: '', stderr: "fleet: cannot re-run new: the lead's terminal is back at a shell (bash), so nothing was typed into it\n" };
    return exec(cmd, args, opts);
  };
  globalThis.herdrStub.notify = (n) => notices.push(n);
  await settle();
  const head = byId(pane.render(), 'head-new');
  const buttons = head.kids.map((k) => k.elementId).filter(Boolean);
  assert.deepEqual(buttons.slice(-3), ['agents-new', 'rerun-new', 'dismiss-new']);
  assert.equal(texts(byId(pane.render(), 'rerun-new')).join(''), 'Re-run');
  assert.equal(byId(pane.render(), 'rerun-old'), null, 'a run with no request has no Re-run');
  click(pane.render(), 'rerun-new', cx);
  await settle();
  assert.deepEqual(calls.filter((c) => c.args.startsWith('rerun')), [{ args: 'rerun new', on: null }]);
  assert.deepEqual(notices.map((n) => [n.title, n.body, n.level]), [['fleet rerun failed', "fleet: cannot re-run new: the lead's terminal is back at a shell (bash), so nothing was typed into it", 'error']]);
  assert.match(shown(), /new report\./, 'the row stays open');
});

test('companion: Re-run is not offered while a run is live, or without a lead', async () => {
  const live = built('new', { startedAt: 300, status: 'running', endedAt: null, request: 'fix the bug', lead: 't17' });
  const leadless = built('old', { startedAt: 100, request: 'fix the bug', lead: null });
  const { pane, settle } = twoRuns({ new: live, old: leadless });
  await settle();
  assert.equal(byId(pane.render(), 'rerun-new'), null);
  assert.equal(byId(pane.render(), 'rerun-old'), null);
});

test('companion: a run\'s name is drawn in Claude Code\'s auto-mode yellow; its status keeps its own colour', async () => {
  const { pane, settle } = twoRuns();
  await settle();
  const head = byId(pane.render(), 'head-new');
  const find = (node, text) => (node?.kids?.length === 1 && node.kids[0] === text ? node : (node?.kids ?? []).reduce((f, k) => f ?? find(k, text), null));
  assert.equal(find(head, 'new').textColor, '#FFC107');
  assert.equal(find(head, 'completed').textColor, '#000000');
});

test('companion: text is the terminals\' size, settings().font_size, with smaller text in proportion', async () => {
  const sizes = (root) => {
    const out = new Set();
    const walk = (n) => { if (n?.textSize != null) out.add(n.textSize); (n?.kids ?? []).forEach(walk); };
    walk(root);
    return [...out].sort((a, b) => a - b);
  };
  // The one larger size is the ✓, a tad bigger than the text to match the spinner (Fitz, 2026-11-09), in proportion too.
  for (const [setting, expected] of [[15, [15 * 11.5 / 12, 15, 15 * 14 / 12]], [undefined, [11.5, 12, 14]]]) {
    const { pane, cx, settle } = twoRuns();
    globalThis.herdrStub.settings = () => (setting ? { font_size: setting, zoom: 1.25 } : {});
    await settle();
    // A new text size is read on the clock's next tick, which draws the panel and every Part again.
    cx.tick(1);
    const root = pane.render();
    assert.deepEqual(sizes(root), expected);
    assert.equal(root.textSize, setting ?? 12);
    // The run name is the terminals' size too: it inherits the panel's, in regular weight, with no size of its own.
    const label = (n) => (n?.kids?.length === 1 && n.kids[0] === 'new' ? n : (n?.kids ?? []).reduce((f, k) => f ?? label(k), null));
    assert.equal(label(byId(root, 'head-new')).textSize, null);
  }
});

// Item N: a remote run that starts and ends between two of the bar's looks.
// 2026-12-14: the bar listed all 2,161 runs every 5 s and herdr-app's UI thread sat at 44-92% CPU. It now asks only for
// runs written to since it started (or that it still shows), and an older fleet with no --since gets the plain list.
test('fleet bar: a look asks only for runs since the bar started, and falls back for a fleet without --since', async () => {
  const calls = [];
  let knowsSince = true;
  stubHerdr({
    shared: () => undefined, setShared: () => {},
    exec: async (_cmd, args) => {
      calls.push(args.join(' '));
      if (args[0] === 'paths') return { code: 0, stdout: JSON.stringify({ runs: '/runs', activity: '/activity' }) };
      if (args[0] === 'ls' && args.includes('--since') && !knowsSince) return { code: 2, stdout: '', stderr: 'unknown option --since' };
      if (args[0] === 'ls') return { code: 0, stdout: '[]' };
      return { code: 1, stdout: '', stderr: '' };
    },
  });
  const bar = Object.create(FleetBar.prototype);
  bar.sources = new Map();
  const cx = { notify() {}, sleep: never };
  const local = bar.source(null);
  await bar.refresh(local, cx);
  assert.equal(local.activity, '/activity');
  assert.match(calls.at(-1), new RegExp(`^ls --all --json --since ${local.since}$`));
  knowsSince = false;
  const old = bar.source('zen');
  await bar.refresh(old, cx);
  assert.equal(calls.at(-1), 'ls --all --json', 'the plain list from a fleet that has no --since');
  assert.equal(old.noSince, true);
  await bar.refresh(old, cx);
  assert.equal(calls.filter((c) => c.includes('--since')).length, 2, 'that machine is not asked with --since again');
});

test('fleet bar: rows of runs from before it started are kept unlisted until seen or dismissed, and the rest go', () => {
  let registry = {
    unseen: { tab: 'tab1', name: 'u', launch: 1 },
    other: { tab: 'tab2', name: 'o', launch: 1 },
    seen: { tab: 'tab1', name: 's', launch: 1, seen: true },
    dismissed: { tab: 'tab1', name: 'd', launch: 1, dismissed: true },
    gone: { tab: 'tab9', name: 'g', launch: 1 },
  };
  stubHerdr({
    shared: (key) => (key === 'fleet.runs' ? registry : undefined),
    setShared: (key, value) => { if (key === 'fleet.runs') registry = value; },
    spaces: () => [{ name: 'p', tabs: [{ id: 'tab1', name: 'a' }, { id: 'tab2', name: 'b' }] }],
    panes: () => [{ pane: 'pp', tab: 'tab1', mod: 'fleet' }],
    focused: () => ({ tab: 'tab1', pane: 'p1' }),
  });
  const bar = Object.create(FleetBar.prototype);
  bar.sources = new Map();
  const local = bar.source(null);
  local.before = new Set();
  local.list = [];
  bar.reconcile();
  assert.deepEqual(Object.keys(registry).sort(), ['other', 'unseen']);
  assert.equal(registry.unseen.seen, true, 'seen now: its tab is in front, with its panel');
  assert.equal(registry.other.seen, undefined);
});

test('fleet bar: a new run that ended before the bar first saw it still gets its pane and a notice', async () => {
  let registry = {};
  let list = [{ runId: 'old1', name: 'old', status: 'completed', startedAt: 1, agents: 1 }];
  const notices = [];
  const actions = [];
  stubHerdr({
    shared: (key) => (key === 'fleet.runs' ? registry : undefined),
    setShared: (key, value) => { if (key === 'fleet.runs') registry = value; },
    spaces: () => [{ machine: 'zen', name: 'proj', tabs: [{ id: 'zen/tab1', name: 'fix bugs' }] }],
    panes: () => [{ pane: 'zen/p1', tab: 'zen/tab1', terminal: 'zen/t3' }],
    focused: () => ({ tab: 'tab0', pane: 'p0' }),
    notify: (n) => notices.push(n),
    run: (name, args) => actions.push({ name, args }),
    exec: async (_cmd, args, opts) => {
      if (opts?.on !== 'zen') return { code: 1, stdout: '', stderr: 'no fleet here' };
      if (args[0] === 'paths') return { code: 0, stdout: JSON.stringify({ runs: '/runs' }) };
      if (args[0] === 'ls') return { code: 0, stdout: JSON.stringify(list) };
      return { code: 1, stdout: '', stderr: '' };
    },
    readTextFile: async (path) => JSON.stringify({ status: list.find((r) => path.includes(`/${r.runId}/`)).status, lead: 't3', counts: { done: 1 }, agents: [{}], phases: [] }),
  });
  const bar = Object.create(FleetBar.prototype);
  bar.sources = new Map();
  const cx = { notify() {}, sleep: never };
  const zen = bar.source('zen');
  await bar.refresh(zen, cx);
  assert.deepEqual(Object.keys(registry), [], 'history stays history');
  list = [...list, { runId: 'new1', name: 'quick', status: 'completed', startedAt: 5, agents: 1 }];
  await bar.refresh(zen, cx);
  assert.equal(registry['zen/new1']?.tab, 'zen/tab1');
  assert.equal(registry['zen/old1'], undefined);
  assert.equal(notices.length, 0, 'no workflow notices (D159)');
  assert.ok(actions.some((a) => a.name === 'pane.split' && a.args.pane === 'zen/p1' && a.args.mod === 'fleet'));
  assert.deepEqual(bar.shownRuns().map((r) => r.key), ['zen/new1']);
});

// 2026-11-19: from about 18:38 on 2026-11-18 no run got a pane, in any tab, until the mod was loaded again. The app
// never ran `fleet ls` again: one look had not answered, so busy stayed set and every later look returned at once.
test('fleet bar: a look that never answers is given up, and the next one shows the new run', async () => {
  let registry = {};
  let hang = true;
  const list = () => [{ runId: 'old1', name: 'old', status: 'completed', startedAt: 1, agents: 1 }, ...(hang ? [] : [{ runId: 'new1', name: 'review', status: 'running', startedAt: 5, agents: 1 }])];
  let firstLs = true;
  const actions = [];
  stubHerdr({
    shared: (key) => (key === 'fleet.runs' ? registry : registry[`@${key}`]),
    setShared: (key, value) => { if (key === 'fleet.runs') registry = { ...value, ...Object.fromEntries(Object.entries(registry).filter(([k]) => k.startsWith('@'))) }; else registry[`@${key}`] = value; },
    spaces: () => [{ name: 'proj', tabs: [{ id: 'tab1', name: 'fix' }] }],
    panes: () => [{ pane: 'p1', tab: 'tab1', terminal: 't3' }],
    focused: () => ({ tab: 'tab1', pane: 'p1' }),
    run: (name, args) => actions.push({ name, args }),
    exec: async (_cmd, args) => {
      if (args[0] === 'paths') return { code: 0, stdout: JSON.stringify({ runs: '/runs' }) };
      if (args[0] === 'ls' && firstLs) { firstLs = false; return { code: 0, stdout: JSON.stringify(list()) }; }
      if (args[0] === 'ls' && hang) return new Promise(() => {});
      return { code: 0, stdout: JSON.stringify(list()) };
    },
    readTextFile: async () => JSON.stringify({ status: 'running', lead: 't3', counts: {}, agents: [], phases: [] }),
  });
  const bar = Object.create(FleetBar.prototype);
  bar.sources = new Map();
  const local = bar.source(null);
  let wake;
  const cx = { notify() {}, sleep: () => new Promise((r) => { wake = r; }) };
  await bar.refresh(local, cx);
  const stuck = bar.refresh(local, cx);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(local.busy, true, 'the look is waiting on fleet');
  wake();
  await stuck;
  assert.equal(local.busy, false, 'given up, so the next look can run');
  assert.match(registry['@fleet.bar.error']?.message ?? '', /fleet on this computer: no answer in 90 s/);
  assert.match(registry['@fleet.bar.error']?.step ?? '', /^waiting on fleet ls for \d+ s$/, 'the step it was waiting on is kept');
  assert.equal(registry['@fleet.bar.error']?.count, 1);
  hang = false;
  await bar.refresh(local, cx);
  assert.equal(registry.new1?.tab, 'tab1');
  assert.ok(actions.some((a) => a.name === 'pane.split' && a.args.pane === 'p1'));
});

// Fitz, 2026-12-14 (D159): "i dont want to see damn workflow notifications in herdr-app". No run posts a notice; each
// still gets its row and its pane in its tab.
test('fleet bar: no workflow posts a notice, and every run still gets its row and pane', async () => {
  let registry = {};
  const notices = [];
  const splits = [];
  stubHerdr({
    shared: (key) => (key === 'fleet.runs' ? registry : undefined),
    setShared: (key, value) => { if (key === 'fleet.runs') registry = value; },
    spaces: () => [{ name: 'portal-v2', tabs: [{ id: 'tab1', name: 'lead' }, { id: 'tab9', name: 'me' }] }],
    panes: () => [{ pane: 'p1', tab: 'tab1', terminal: 't91v' }],
    focused: () => ({ tab: 'tab9', pane: 'p9' }),
    notify: (n) => notices.push(n),
    run: (name, args) => { if (name === 'pane.split') splits.push(args.pane); },
  });
  const bar = Object.create(FleetBar.prototype);
  bar.sources = new Map();
  const local = bar.source(null);
  local.before = new Set();
  local.list = [1, 2, 3].map((i) => ({ runId: `u${i}`, name: 'r8-unit', status: i === 3 ? 'running' : 'completed', startedAt: i }));
  local.states = Object.fromEntries(local.list.map((r) => [r.runId, { status: r.status, lead: 't91v' }]));
  bar.reconcile();
  assert.deepEqual(notices, []);
  assert.ok(['u1', 'u2', 'u3'].every((id) => registry[id]?.tab === 'tab1'));
  assert.ok(splits.includes('p1'), 'the pane opens in its tab');
});

test('fleet bar: a run that cannot be placed does not stop the others getting their panes', async () => {
  let registry = {};
  const errors = [];
  stubHerdr({
    shared: (key) => (key === 'fleet.runs' ? registry : undefined),
    setShared: (key, value) => { if (key === 'fleet.runs') registry = value; else errors.push(value); },
    spaces: () => [{ name: 'proj', tabs: [{ id: 'tab1', name: 'a' }, { id: 'tab2', name: 'b' }] }],
    panes: () => [{ pane: 'p1', tab: 'tab1', terminal: 't1' }, { pane: 'p2', tab: 'tab2', terminal: 't2' }],
    focused: () => ({ tab: 'tab1', pane: 'p1' }),
    run: (name, args) => { if (name === 'pane.split' && args.pane === 'p1') throw new Error('layout unavailable'); },
  });
  const bar = Object.create(FleetBar.prototype);
  bar.sources = new Map();
  const local = bar.source(null);
  local.before = new Set();
  local.list = [{ runId: 'a', name: 'a', status: 'running', startedAt: 1 }, { runId: 'b', name: 'b', status: 'running', startedAt: 2 }];
  local.states = { a: { status: 'running', lead: 't1' }, b: { status: 'running', lead: 't2' } };
  bar.reconcile();
  assert.equal(registry.b?.tab, 'tab2', 'the run after the failing one is registered');
  assert.equal(registry.b?.mounted, true);
  assert.equal(registry.a, undefined, 'the failing run is tried again on the next look');
  assert.match(errors[0]?.message ?? '', /layout unavailable/);
  assert.equal(errors[0]?.where, 'run a');
});

// Fitz, 2026-11-09: "started by t17" says nothing; he reads the lead's place as "<space> > <tab>".
test('companion: the lead shows as its space, and its tab when the space has more than one', async () => {
  let tabs = [{ id: 'tabA', name: 'some-fix', named: true, index: 1 }, { id: 'tabB', name: '2', named: false, index: 2 }];
  let terminal = 't17';
  const { settle, cx, shown: drawn } = companionFor({
    exec: statusExec(() => runStatus({ lead: 't17' })),
    readTextFile: async () => JSON.stringify({ status: 'completed', value: 'v', report: 'Done.', failures: [], usage: { agents: 1 } }),
    spaces: () => [{ name: 'fleet', tabs }],
    panes: () => [{ pane: 'p1', tab: 'tabA', terminal }],
  });
  await settle();
  // The screen is read on each tick of the clock, which draws the header again when the lead's place moved.
  const shown = () => { cx.tick(1); return drawn(); };
  assert.match(shown(), /started by fleet > some-fix/);
  tabs = [{ id: 'tabA', name: '1', named: false, index: 1 }, { id: 'tabB', name: '2', named: false, index: 2 }];
  assert.match(shown(), /started by fleet > tab 1/);
  tabs = [{ id: 'tabA', name: '1', named: false, index: 1 }];
  assert.match(shown(), /started by fleet(?! >)/);
  terminal = 't99';
  assert.match(shown(), /started by t17/, 'a lead no pane shows keeps its terminal id');
});

// Review round 3, item M: watch() stores what it sees through the same guards as fetch().
// A stop seen by fetch() (its result read), then a resume that ends before watch()'s next look.
test('companion: a resumed launch that the watcher sees end does not keep the last launch\'s result', async () => {
  let status = runStatus({ status: 'running', endedAt: null });
  let result = null;
  let changed;
  const { cx, settle, shown } = companionFor({
    exec: statusExec(() => status),
    readTextFile: async () => JSON.stringify(result),
    watchFolder: () => new Promise((done) => { changed = done; }),
  });
  cx.sleep = async () => {};
  await settle();
  assert.ok(changed, 'the live run is watched');
  status = runStatus({ status: 'killed' });
  result = { status: 'killed', value: null, report: null, failures: [{ label: 'old-agent', reason: 'first launch' }], usage: { agents: 1 } };
  cx.tick(1);
  await settle();
  assert.match(shown(), /old-agent failed: first launch\./);
  status = runStatus({ startedAt: 300, endedAt: 400 });
  result = { status: 'completed', value: 'two', report: 'Second launch report.', failures: [], usage: { agents: 1 } };
  changed([]);
  await settle();
  for (let i = 0; i < 12; i++) {
    cx.tick(1);
    await settle();
  }
  assert.match(shown(), /Second launch report\./);
  assert.doesNotMatch(shown(), /first launch/);
});

test('companion: a slow watcher look at an older launch does not replace a newer one', async () => {
  let status = runStatus({ status: 'running', endedAt: null });
  let changed;
  let release;
  const { pane, cx, settle } = companionFor({
    exec: async (cmd, args) => {
      if (cmd !== 'fleet' || args[0] !== 'status') return { code: 1, stdout: '', stderr: '' };
      // The watcher's look (after a folder change) hangs, then answers with the first launch.
      if (changed === null && !release) return new Promise((done) => { release = () => done({ code: 0, stdout: JSON.stringify(runStatus({ status: 'running', endedAt: null })) }); });
      return { code: 0, stdout: JSON.stringify(status) };
    },
    watchFolder: () => new Promise((done) => { changed = done; }),
  });
  cx.sleep = async () => {};
  await settle();
  const fire = changed;
  changed = null;
  fire([]);
  await pause();
  assert.ok(release, 'the watcher\'s look is hanging');
  status = runStatus({ status: 'running', startedAt: 300, endedAt: null });
  cx.tick(1);
  await pause();
  assert.equal(pane.runs.r1.startedAt, 300);
  release();
  await pause();
  assert.equal(pane.runs.r1.startedAt, 300, 'the older launch stays dropped');
});

// Item O: two Re-run clicks before fleet rerun returns run it once; the button comes back when it returns.
test('companion: Re-run runs fleet rerun once until it returns, and shows it is re-running', async () => {
  const reruns = [];
  const { pane, cx, settle, shown } = twoRuns({ new: built('new', { startedAt: 300, request: 'fix the bug', lead: 't17' }) });
  const exec = globalThis.herdrStub.exec;
  globalThis.herdrStub.exec = async (cmd, args, opts) => {
    if (args[0] === 'rerun') return new Promise((done) => reruns.push(() => done({ code: 0, stdout: 'new: sent to t17 (Claude Code)\n', stderr: '' })));
    return exec(cmd, args, opts);
  };
  await settle();
  const root = pane.render();
  click(root, 'rerun-new', cx);
  click(root, 'rerun-new', cx);
  await pause();
  assert.equal(reruns.length, 1, 'a second click while it runs does nothing');
  assert.equal(byId(pane.render(), 'rerun-new'), null, 'the button is gone while it runs');
  assert.match(shown(), /re-running…/);
  pane.command('rerun', cx);
  await pause();
  assert.equal(reruns.length, 1, 'the key command waits too');
  reruns[0]();
  await settle();
  assert.ok(byId(pane.render(), 'rerun-new'), 'back once fleet rerun returned');
  assert.doesNotMatch(shown(), /re-running…/);
  click(pane.render(), 'rerun-new', cx);
  await pause();
  assert.equal(reruns.length, 2);
});

// Item A: a resume keeps the run's id, the registry's key. A run dismissed (or seen) before is a new launch:
// shown, mounted and announced again.
test('fleet bar: a dismissed or seen run that is resumed gets its pill, its pane and a notice again', async () => {
  let registry = {};
  let list = [];
  const notices = [];
  const splits = [];
  const row = (runId, status, startedAt) => ({ runId, name: runId, status, startedAt, agents: 1 });
  stubHerdr({
    shared: (key) => (key === 'fleet.runs' ? registry : undefined),
    setShared: (key, value) => { if (key === 'fleet.runs') registry = value; },
    spaces: () => [{ machine: null, name: 'proj', tabs: [{ id: 'tab1', name: 'fix bugs' }, { id: 'tab0', name: 'other' }] }],
    panes: () => [{ pane: 'p1', tab: 'tab1', terminal: 't3' }],
    focused: () => ({ tab: 'tab0', pane: 'p0' }),
    notify: (n) => notices.push(n),
    run: (name, args) => { if (name === 'pane.split') splits.push(args.pane); },
    exec: async (_cmd, args) => {
      if (args[0] === 'paths') return { code: 0, stdout: JSON.stringify({ runs: '/runs' }) };
      if (args[0] === 'ls') return { code: 0, stdout: JSON.stringify(list) };
      return { code: 1, stdout: '', stderr: '' };
    },
    readTextFile: async (path) => JSON.stringify({ status: list.find((r) => path.includes(`/${r.runId}/`)).status, lead: 't3', counts: { done: 1 }, agents: [{}], phases: [] }),
  });
  const bar = Object.create(FleetBar.prototype);
  bar.sources = new Map();
  const cx = { notify() {}, sleep: never };
  const local = bar.source(null);
  await bar.refresh(local, cx);
  list = [row('r1', 'running', 100), row('r2', 'running', 110), row('r3', 'running', 990)];
  // r3 was started from the start popup, which writes its own entry, with its own clock's startedAt.
  registry = { r3: { machine: null, tab: 'tab1', pane: 'p1', name: 'r3', startedAt: 999, by: 'you' } };
  await bar.refresh(local, cx);
  assert.deepEqual(notices, [], 'no workflow notices (D159)');
  assert.equal(registry.r3.launch, 990);
  // r1 ends and is dismissed; r2 ends and is seen in its tab.
  list = [row('r1', 'completed', 100), row('r2', 'completed', 110), row('r3', 'running', 990)];
  await bar.refresh(local, cx);
  registry = { ...registry, r1: { ...registry.r1, dismissed: true, closed: true, mounted: false }, r2: { ...registry.r2, seen: true } };
  assert.deepEqual(bar.shownRuns().map((r) => r.key), ['r3']);
  const before = { notices: notices.length, splits: splits.length };
  // Both resumed from a terminal (`fleet resume`): new engines, new startedAt. r2 ends before the next look.
  list = [row('r1', 'running', 500), row('r2', 'completed', 510), row('r3', 'running', 990)];
  await bar.refresh(local, cx);
  assert.deepEqual(notices, []);
  assert.equal(splits.length - before.splits, 1, 'both show in one pane, back in their tab');
  assert.equal(registry.r1.dismissed, false);
  assert.equal(registry.r1.startedAt, 500);
  assert.deepEqual(bar.shownRuns().map((r) => r.key).sort(), ['r1', 'r2', 'r3']);
  // The next look at the same launch announces nothing again.
  await bar.refresh(local, cx);
  assert.equal(notices.length, 0);
});

// D51: helpers fold under the agent that asked for them, behind "+N helpers" and the phases' chevron.
test('companion: an agent\'s helpers are folded under its row until its count is clicked; the row\'s own click still peeks', async () => {
  const row = (over) => ({ phase: 'Build', state: 'working', runner: 'claude', runnerKind: 'claude', model: 'claude-opus-5-5', effort: 'medium', depth: 1, terminal: 't9', ...over });
  const status = runStatus({
    status: 'running', endedAt: null, counts: { running: 4 }, phases: [{ title: 'Build', state: 'running' }],
    agents: [
      row({ index: 0, label: 'builder' }),
      row({ index: 1, label: 'checker', terminal: 't10' }),
      row({ index: 2, label: 'builder/helper-1', parent: 0, depth: 2, model: 'claude-sonnet-5-5', effort: 'high', terminal: 't11' }),
      row({ index: 3, label: 'builder/helper-2', parent: 0, depth: 2, model: 'claude-sonnet-5-5', state: 'done', terminal: null, resultKind: 'text', resultPreview: 'found it' }),
    ],
  });
  const peeked = [];
  const { pane, cx, settle } = companionFor({ exec: statusExec(() => status), run: (what, args) => peeked.push([what, args]) });
  await settle();
  // The agent rows in the order they are drawn.
  const walk = (node) => [...(/^row-r1-\d+$/.test(node?.elementId ?? '') ? [Number(node.elementId.slice(7))] : []), ...(node?.kids ?? []).flatMap(walk)];
  const ids = () => walk(pane.render());
  assert.deepEqual(ids(), [1, 0], 'helpers start folded, and are not listed in their phase; newest first (D94)');
  assert.match(texts(byId(pane.render(), 'phase-r1-Build')).join(' '), /0\/2/, 'the phase counts its agents, not their helpers');
  const toggle = byId(pane.render(), 'helpers-r1-0');
  assert.match(texts(toggle).join(''), /\+2 helpers/);
  assert.equal(byId(pane.render(), 'helpers-r1-1'), null, 'an agent with no helpers has no count');
  click(pane.render(), 'helpers-r1-0', cx);
  assert.deepEqual(peeked, [], 'the count does not peek at the agent');
  assert.deepEqual(ids(), [1, 0, 3, 2], 'shown right under their agent, newest first');
  const helper = texts(byId(pane.render(), 'row-r1-2')).join(' ');
  assert.match(helper, /helper-1/);
  assert.doesNotMatch(helper, /builder\/helper-1/, 'its agent is the row above, so only its own name shows');
  assert.match(helper, /sonnet 5\.5/);
  assert.match(helper, /high/);
  assert.match(texts(byId(pane.render(), 'row-r1-3')).join(' '), /found it/);
  click(pane.render(), 'row-r1-2', cx);
  assert.deepEqual(peeked.map(([, args]) => args.terminal), ['t11'], 'a live helper peeks at its own terminal');
  click(pane.render(), 'helpers-r1-0', cx);
  assert.deepEqual(ids(), [1, 0]);
});

// Tokens and time (D51), in the panel's own short forms: the header has the run's total, each row its own.
test('companion: the header shows the run\'s tokens beside its time; each row its own tokens and time, blank when unknown; millions with two decimals, hours with seconds', async () => {
  const row = (over) => ({ phase: 'Build', state: 'done', runner: 'claude', runnerKind: 'claude', model: 'claude-opus-5-5', effort: 'medium', depth: 1, ...over });
  const status = runStatus({
    tokens: 1234567, startedAt: 0, endedAt: 754000, counts: { done: 3 }, phases: [{ title: 'Build', state: 'done' }],
    agents: [
      row({ index: 0, label: 'big', tokens: 154341, firstStartedAt: 1000, startedAt: 5000, endedAt: 754387 }),
      row({ index: 1, label: 'small', tokens: 8421, startedAt: 2000, endedAt: 47000 }),
      row({ index: 2, label: 'cached', state: 'cached', tokens: null, startedAt: null, endedAt: 3000 }),
      row({ index: 3, label: 'long', tokens: 36000000, startedAt: 1000, endedAt: 61428000 }),
    ],
  });
  const { pane, cx, settle } = companionFor({ exec: statusExec(() => status) });
  await settle();
  click(pane.render(), 'head-r1', cx);
  click(pane.render(), 'head-r1', cx);
  assert.match(texts(byId(pane.render(), 'head-r1')).join(' '), /12m 34s · 1\.23M · /);
  const cells = (i) => texts(byId(pane.render(), `row-r1-${i}`));
  assert.ok(cells(0).includes('154k') && cells(0).includes('12m 33s'), cells(0).join('|'));
  assert.ok(cells(1).includes('8.4k') && cells(1).includes('45s'), cells(1).join('|'));
  assert.ok(!cells(2).some((c) => /\d+[kM]$|\d+s$/.test(c)), cells(2).join('|'));
  assert.ok(cells(3).includes('36.00M') && cells(3).includes('17h 03m 47s'), cells(3).join('|'));
});

// A helper that needs a person (blocked, in error, failed) shows under its agent without a click, and the
// count says so; once someone folds it by hand it stays folded, the count still saying what waits.
test('companion: a blocked or failed helper shows under its working agent without a click, with its Answer button or its error', async () => {
  const row = (over) => ({ phase: 'Build', state: 'working', runner: 'claude', runnerKind: 'claude', model: 'claude-opus-5-5', effort: 'medium', depth: 1, terminal: 't9', ...over });
  const status = runStatus({
    status: 'running', endedAt: null, counts: { running: 3, blocked: 1, failed: 1 }, phases: [{ title: 'Build', state: 'running' }],
    agents: [
      row({ index: 0, label: 'builder' }),
      row({ index: 1, label: 'checker', terminal: 't10' }),
      row({ index: 2, label: 'builder/helper-1', parent: 0, depth: 2, model: 'claude-sonnet-5-5', state: 'blocked', blockedKind: 'permission', statusMsg: 'Allow Bash?', terminal: 't11' }),
      row({ index: 3, label: 'builder/helper-2', parent: 0, depth: 2, model: 'claude-sonnet-5-5', state: 'done', terminal: null }),
      row({ index: 4, label: 'checker/helper-1', parent: 1, depth: 2, model: 'claude-sonnet-5-5', state: 'failed', error: 'helper exited: boom', terminal: null }),
    ],
  });
  const { pane, cx, settle, shown } = companionFor({ exec: statusExec(() => status) });
  await settle();
  const walk = (node) => [...(/^row-r1-\d+$/.test(node?.elementId ?? '') ? [Number(node.elementId.slice(7))] : []), ...(node?.kids ?? []).flatMap(walk)];
  assert.deepEqual(walk(pane.render()), [1, 4, 0, 3, 2], 'helpers that need someone open their agent\'s helpers');
  assert.ok(byId(pane.render(), 'answer-r1-2'), 'the blocked helper\'s Answer button shows');
  assert.ok(byId(pane.render(), 'skip-r1-2'));
  assert.match(shown(), /Allow Bash\?/);
  assert.match(shown(), /helper exited: boom/);
  // Folded by hand: it stays folded, and the count carries what is waiting.
  click(pane.render(), 'helpers-r1-0', cx);
  click(pane.render(), 'helpers-r1-1', cx);
  assert.deepEqual(walk(pane.render()), [1, 0]);
  assert.equal(byId(pane.render(), 'answer-r1-2'), null);
  assert.match(texts(byId(pane.render(), 'helpers-r1-0')).join(' '), /\+2 helpers.*1 needs you/);
  assert.match(texts(byId(pane.render(), 'helpers-r1-1')).join(' '), /\+1 helper.*1 failed/);
  click(pane.render(), 'helpers-r1-0', cx);
  assert.deepEqual(walk(pane.render()), [1, 0, 3, 2]);
});

// A run whose engine died: its rows never get an endedAt, and their time must not keep counting.
test('companion: a killed run\'s rows and header keep the same time as the clock moves', async () => {
  const status = runStatus({
    status: 'killed', error: 'the engine died without writing an outcome', startedAt: 1000, endedAt: 61000, counts: { running: 1 }, phases: [{ title: 'Build', state: 'running' }],
    agents: [{ index: 0, label: 'lost', phase: 'Build', state: 'working', runner: 'claude', runnerKind: 'claude', model: 'claude-opus-5-5', effort: 'medium', depth: 1, terminal: 't9', startedAt: 1000, endedAt: null }],
  });
  const { pane, cx, settle } = companionFor({ exec: statusExec(() => status) });
  await settle();
  click(pane.render(), 'head-r1', cx);
  click(pane.render(), 'head-r1', cx);
  const realNow = Date.now;
  try {
    const look = () => [texts(byId(pane.render(), 'row-r1-0')), texts(byId(pane.render(), 'head-r1')).join(' ')];
    Date.now = () => 100000;
    const [row, head] = look();
    assert.ok(row.includes('1m 00s'), row.join('|'));
    Date.now = () => 9000000;
    assert.deepEqual(look(), [row, head]);
  } finally {
    Date.now = realNow;
  }
});

// The portal-v2 tab (2026-11-10): 107 runs, and herdr-app interrupted the panel's render (its deadline is 50 ms,
// measured with herdr-app check). Every header and body asked ids() again, and each ids() read the whole registry
// and called props() once per entry: a render made 2 x runs + 1 registry reads, so a tab of N runs cost O(N^2). A
// render now reads the registry, props, panes and spaces once and scans the registry once, however many runs the
// tab has, and an older finished run that is folded draws its header, the rule under it and nothing else. Counted, not timed, so a
// loaded test machine cannot fail it; herdr-app's own times for such a tab are in the commit that added this.
test('companion: a tick of the clock reads the registry once and scans it once, for 10 runs as for 300; a render reads nothing', async () => {
  const look = async (n) => {
    const ids = Array.from({ length: n }, (_, i) => `wf_${String(i).padStart(4, '0')}`);
    // Another tab's runs are in the registry too, as in the real one.
    const base = Object.fromEntries([...ids.map((id, i) => [id, { tab: 't1', startedAt: 1e6 - i, by: 'lead' }]),
      ...Array.from({ length: 20 }, (_, i) => [`wf_other${i}`, { tab: 't2', startedAt: 1e6 + i }])]);
    const calls = { shared: 0, props: 0, panes: 0, spaces: 0, tab: 0 };
    // Each call a fresh copy, as the host gives it. Reading an entry's tab is looking at that run in a scan.
    const shared = () => {
      calls.shared++;
      return Object.fromEntries(Object.entries(base).map(([k, e]) => [k, new Proxy({ ...e }, { get: (o, p) => { if (p === 'tab') calls.tab++; return o[p]; } })]));
    };
    const agents = [0, 1, 2].map((index) => ({ index, label: `impl-${index}`, phase: 'Build', state: 'returned', runner: 'claude', runnerKind: 'claude', model: 'claude-opus-5-5', effort: 'high', startedAt: 1, endedAt: 2 }));
    const status = (id) => runStatus({ runId: id, name: id, lead: 't81', request: 'go', startedAt: base[id].startedAt, endedAt: base[id].startedAt + 60000,
      runDir: `/runs/${id}`, counts: { done: 3 }, phases: [{ title: 'Build', state: 'done' }], agents });
    const settle = stubHerdr({
      shared,
      props: () => { calls.props++; return { tab: 't1' }; },
      panes: () => { calls.panes++; return [{ pane: 'p1', tab: 'tab1', terminal: 't81' }]; },
      spaces: () => { calls.spaces++; return [{ name: 'portal-v2', tabs: [{ id: 'tab1', index: 1 }] }]; },
      exec: async (cmd, args) => (cmd === 'fleet' && args[0] === 'status' ? { code: 0, stdout: JSON.stringify(status(args[1])) } : { code: 1, stdout: '', stderr: '' }),
      readTextFile: async () => JSON.stringify({ status: 'completed', value: 'v', report: 'Done.', failures: [], usage: { agents: 3 } }),
    });
    const cx = fakeCx();
    const pane = new Companion();
    pane.init({}, cx);
    await settle();
    assert.equal(Object.keys(pane.runs).length, n);
    // A tick of the clock reads the host once; the render after it draws what the tick planned and reads nothing.
    for (const k of Object.keys(calls)) calls[k] = 0;
    cx.tick(1);
    await settle();
    const ticked = { ...calls };
    for (const k of Object.keys(calls)) calls[k] = 0;
    const root = pane.render();
    assert.deepEqual(calls, { shared: 0, props: 0, panes: 0, spaces: 0, tab: 0 }, `${n} runs: a render reads nothing from the host`);
    // An older run is a Part (D61): the block is what the Part draws.
    const older = byId(root, 'fleet-content').kids.find((block) => byId(block, `head-${ids[1]}`));
    return { calls: ticked, entries: Object.keys(base).length, olderBlock: older.kids[0].kids.length, headers: ids.filter((id) => byId(root, `head-${id}`)).length };
  };
  for (const n of [10, 300]) {
    const { calls, entries, olderBlock, headers } = await look(n);
    assert.equal(headers, n, `${n} runs: every run is drawn`);
    assert.deepEqual({ shared: calls.shared, props: calls.props, panes: calls.panes, spaces: calls.spaces }, { shared: 1, props: 1, panes: 1, spaces: 1 }, `${n} runs: host reads in one tick`);
    assert.equal(calls.tab, entries, `${n} runs: the registry is scanned once`);
    assert.equal(olderBlock, 2, `${n} runs: a folded finished run is its header and the rule under it`);
  }
});

// Fitz, 2026-11-10, on a panel of hundreds of runs: "i dont want it too out of date, and i dont want it to be too short
// that it still lags". Each run is drawn in Parts (D61), whose description herdr-app keeps until the panel
// notifies it, and the panel notifies only a Part whose lines changed. So after the live run moves, what is built (the
// panel's render, and the Parts drawn again) is the same for 300 finished runs as for 10; a click on an older run
// draws that run's Part again and no other. Counted, not timed. On the old panel every render built every run.
test('companion: the work a render does for unchanged finished runs does not grow with them; a run that changes is drawn again', async () => {
  const look = async (n) => {
    const ids = ['wf_live', ...Array.from({ length: n }, (_, i) => `wf_${String(i).padStart(4, '0')}`)];
    const reg = Object.fromEntries(ids.map((id, i) => [id, { tab: 't1', startedAt: 1e6 - i, launch: 1e6 - i, by: 'lead' }]));
    let step = 0;
    const agent = (state) => ({ index: 0, label: 'impl-0', phase: 'Build', state, runner: 'claude', runnerKind: 'claude', model: 'claude-opus-5-5', effort: 'high', startedAt: 1, endedAt: state === 'working' ? null : 2, terminal: 't5', statusMsg: `step ${step}` });
    const status = (id) => (id === 'wf_live'
      ? runStatus({ runId: id, name: id, status: 'running', startedAt: reg[id].startedAt, endedAt: null, runDir: `/runs/${id}`, counts: { running: 1 }, phases: [{ title: 'Build', state: 'running' }], agents: [agent('working')], logs: [{ message: `step ${step}` }] })
      : runStatus({ runId: id, name: id, startedAt: reg[id].startedAt, endedAt: reg[id].startedAt + 60000, runDir: `/runs/${id}`, counts: { done: 1 }, phases: [{ title: 'Build', state: 'done' }], agents: [agent('returned')] }));
    const settle = stubHerdr({
      shared: () => reg, props: () => ({ tab: 't1' }),
      exec: async (cmd, args) => (cmd === 'fleet' && args[0] === 'status' ? { code: 0, stdout: JSON.stringify(status(args[1])) } : { code: 1, stdout: '', stderr: '' }),
      readTextFile: async () => JSON.stringify({ status: 'completed', value: 'v', report: 'Done.', failures: [], usage: { agents: 1 } }),
    });
    const cx = fakeCx();
    const pane = new Companion();
    pane.init({}, cx);
    await settle();
    // The first frame: every Part draws itself.
    pane.redraw({ clock: true }); // the tick that asks each new Part for once more
    texts(pane.render());
    const cardRenders = (live = true) => Object.entries(pane.parts).reduce((sum, [key, c]) => sum + (live || !key.startsWith('wf_live') ? c.renders : 0), 0);
    const from = { elements: made.elements, cards: cardRenders(false) };
    // The live run's 3 s look sees it move, and the tick after it draws the move.
    step = 1;
    cx.tick(3);
    await settle();
    cx.tick(1);
    const root = pane.render();
    const shown = texts(root).join('\n');
    const moved = { elements: made.elements - from.elements, cards: cardRenders(false) - from.cards };
    const headers = ids.filter((id) => byId(root, `head-${id}`)).length;
    // A click on the oldest run's header row opens it: its Part alone draws again.
    texts(pane.render());
    const clickedFrom = Object.fromEntries(Object.entries(pane.parts).map(([key, part]) => [key, part.renders]));
    click(pane.render(), `head-${ids.at(-1)}`, cx);
    const opened = texts(pane.render()).join('\n');
    const clicked = [...new Set(Object.entries(pane.parts).filter(([key, part]) => part.renders !== clickedFrom[key]).map(([key]) => key.split(' ')[0]))];
    return { moved, headers, shown, clicked, opened, last: ids.at(-1) };
  };
  const small = await look(10);
  const big = await look(300);
  assert.deepEqual(big.moved, small.moved, 'what the live run\'s move builds does not grow with finished runs');
  for (const [n, r] of [[10, small], [300, big]]) {
    assert.equal(r.headers, n + 1, `${n} finished runs: every run is drawn`);
    assert.match(r.shown, /step 1/, `${n} finished runs: the live run shows its move`);
    assert.deepEqual(r.clicked, [r.last], `${n} finished runs: a click draws its own run's Parts again, and no other's`);
    assert.match(r.opened, /Done\./, `${n} finished runs: the opened run shows its result`);
  }
  assert.equal(big.moved.cards, 0, 'no finished run\'s Part is drawn again');
});

// Fitz, 2026-11-10: the portal-v2 panel lagged with 145 runs, 7 of them live. Each look at one live run drew every live run
// and the panel again (measured: about 60,000 elements a second). A look at a live run already on screen now waits for the
// clock's tick, which draws each live run's Parts that moved or show a running time, once a second; nothing else is drawn for it.
test('companion: a look at one live run draws nothing at once; the clock draws each live run once a second, and no finished one', async () => {
  const ids = ['wf_live0', 'wf_live1', 'wf_live2', 'wf_done0', 'wf_done1'];
  const reg = Object.fromEntries(ids.map((id, i) => [id, { tab: 't1', startedAt: 1e6 - i, launch: 1e6 - i }]));
  let step = 0;
  const agent = (state) => ({ index: 0, label: 'impl-0', phase: 'Build', state, runner: 'claude', runnerKind: 'claude', model: 'claude-opus-5-5', effort: 'high', startedAt: 1, endedAt: state === 'working' ? null : 2, terminal: 't5', statusMsg: `step ${step}` });
  const status = (id) => (id.startsWith('wf_live')
    ? runStatus({ runId: id, name: id, status: 'running', startedAt: reg[id].startedAt, endedAt: null, runDir: `/runs/${id}`, counts: { running: 1 }, phases: [{ title: 'Build', state: 'running' }], agents: [agent('working')] })
    : runStatus({ runId: id, name: id, startedAt: reg[id].startedAt, endedAt: reg[id].startedAt + 60000, runDir: `/runs/${id}`, counts: { done: 1 }, phases: [{ title: 'Build', state: 'done' }], agents: [agent('returned')] }));
  const settle = stubHerdr({
    shared: () => reg, props: () => ({ tab: 't1' }),
    exec: async (cmd, args) => (cmd === 'fleet' && args[0] === 'status' ? { code: 0, stdout: JSON.stringify(status(args[1])) } : { code: 1, stdout: '', stderr: '' }),
    readTextFile: async () => JSON.stringify({ status: 'completed', value: 'v', report: 'Done.', failures: [], usage: { agents: 1 } }),
  });
  const cx = fakeCx();
  const draws = countPanelDraws(cx);
  const pane = new Companion();
  pane.init({}, cx);
  await settle();
  pane.redraw({ clock: true }); // the tick that asks each new Part for once more
  await settle();
  draws.n = 0;
  const root = pane.render();
  texts(root);
  const renders = () => Object.fromEntries(Object.entries(pane.parts).map(([id, c]) => [id, c.renders]));
  // Drawing the tree the host holds draws each Part that was told to draw again.
  const drawn = (from) => { texts(root); const now = renders(); return Object.keys(now).filter((id) => now[id] !== from[id]).sort(); };

  step = 1;
  let from = renders();
  let panels = draws.n;
  pane.fetch('wf_live1', cx);
  await settle();
  assert.deepEqual(drawn(from), [], 'a look at a live run draws no Part at once');
  assert.equal(draws.n, panels, 'nor the panel');

  from = renders();
  panels = draws.n;
  cx.tick(1);
  await settle();
  assert.deepEqual(drawn(from), ['wf_live0 0', 'wf_live1 0', 'wf_live2 0'], 'the clock draws each live run\'s Part once, and no finished run\'s');
  assert.ok(draws.n > panels, 'and the panel, whose top run is live');
  assert.match(texts(root).join('\n'), /step 1/, 'the live run shows its move');
});

// Fitz, 2026-11-10: "if theyre finished, why does it check them? ... i dont want finished runs removed from the panel but
// it shouldnt check them constantly". The old panel ran `fleet status` for every finished run in the tab every 9 s, to see
// a resume from elsewhere. A resume is a new launch, which fleet-bar puts in the registry (`launch`, from `fleet ls`), so
// a finished run is looked at again for a launch its last look did not begin on, for a result not read yet, or for its
// lead's summary while one is due; otherwise never. A missing result.json (an engine lost before it wrote one) is not
// looked for again; one that could not be read is.
test('companion: a finished run is not looked at again on later ticks, and is when the registry shows a new launch', async () => {
  const reg = {
    done: { tab: 't1', startedAt: 400, launch: 400 },
    lost: { tab: 't1', startedAt: 300, launch: 300 },
    summed: { tab: 't1', startedAt: 200, launch: 200 },
    unread: { tab: 't1', startedAt: 100, launch: 100 },
  };
  const status = {
    done: runStatus({ runId: 'done', name: 'done', startedAt: 400, endedAt: 500, runDir: '/runs/done' }),
    lost: runStatus({ runId: 'lost', name: 'lost', status: 'killed', error: 'the engine died without writing an outcome', startedAt: 300, endedAt: 350, runDir: '/runs/lost' }),
    // A lead's run whose summary came an hour ago.
    summed: runStatus({ runId: 'summed', name: 'summed', lead: 't7', summary: 'All fixed.', startedAt: 200, endedAt: Date.now() - 3600000, runDir: '/runs/summed' }),
    unread: runStatus({ runId: 'unread', name: 'unread', startedAt: 100, endedAt: 150, runDir: '/runs/unread' }),
  };
  const looks = { done: 0, lost: 0, summed: 0, unread: 0 };
  let unreadable = true;
  const settle = stubHerdr({
    shared: () => reg, props: () => ({ tab: 't1' }),
    exec: async (cmd, args) => {
      if (cmd !== 'fleet' || args[0] !== 'status') return { code: 1, stdout: '', stderr: 'no node there' };
      looks[args[1]]++;
      return { code: 0, stdout: JSON.stringify(status[args[1]]) };
    },
    readTextFile: async (path) => {
      if (path === '/runs/lost/result.json') return null;
      if (path === '/runs/unread/result.json' && unreadable) throw new Error('the machine did not answer');
      return JSON.stringify({ status: 'completed', value: 'v', report: `${path.split('/')[2]} report.`, failures: [], usage: { agents: 1 } });
    },
  });
  const cx = fakeCx();
  const pane = new Companion();
  pane.init({}, cx);
  await settle();
  assert.deepEqual(looks, { done: 1, lost: 1, summed: 1, unread: 1 });
  // A result that could not be read is read again on the next 3 s look, until it is read.
  cx.tick(1);
  await settle();
  assert.equal(looks.unread, 2);
  unreadable = false;
  cx.tick(3);
  await settle();
  assert.equal(looks.unread, 3);
  assert.equal(pane.results.unread.report, 'unread report.');
  for (const k of Object.keys(looks)) looks[k] = 0;
  for (let i = 0; i < 30; i++) {
    cx.tick(1);
    await settle();
  }
  assert.deepEqual(looks, { done: 0, lost: 0, summed: 0, unread: 0 }, 'no finished run is looked at again in 30 s');
  // `fleet resume done` from a terminal: fleet-bar sees its new startedAt in `fleet ls` and puts it in the registry.
  status.done = runStatus({ runId: 'done', name: 'done', startedAt: 900, endedAt: 950, runDir: '/runs/done' });
  reg.done = { ...reg.done, startedAt: 900, launch: 900 };
  for (let i = 0; i < 3; i++) {
    cx.tick(1);
    await settle();
  }
  assert.deepEqual(looks, { done: 1, lost: 0, summed: 0, unread: 0 }, 'the resumed run is looked at once, and no other');
  const root = pane.render();
  for (const id of Object.keys(reg)) assert.ok(byId(root, `head-${id}`), `${id} stays in the panel`);
  click(root, 'head-lost', cx);
  assert.match(texts(pane.render()).join('\n'), /This run stopped because its engine was lost/);
});

// The finished run's status line says when it ended, in this computer's time (Fitz, 2026-11-10).
test('companion: a finished run says when it ended: "Done in 1h 40m 33s · Tuesday, Nov 10th at 9:15am · 12 agents"', async () => {
  const year = new Date().getFullYear();
  const endedAt = new Date(year, 10, 10, 9, 15).getTime();
  const day = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date(endedAt).getDay()];
  const agents = Array.from({ length: 12 }, (_, i) => ({ index: i, label: `a${i}`, phase: 'Build', state: 'done', runner: 'claude', runnerKind: 'claude', model: 'claude-opus-5-5', effort: 'medium', depth: 1 }));
  const status = runStatus({ startedAt: endedAt - 6033000, endedAt, counts: { done: 12 }, agents });
  const { pane, settle } = companionFor({ exec: statusExec(() => status) });
  await settle();
  const all = texts(pane.render()).join(' ');
  assert.ok(all.includes(`Done in 1h 40m 33s · ${day}, Nov 10th at 9:15am · 12 agents`), all);
});

// Hover on an agent's "done" says when it finished, as the run's line does (Fitz, 2026-11-10).
test('companion: an agent\'s "done" has a hover with when it finished: "Tuesday, Nov 10th at 3:15pm"', async () => {
  const year = new Date().getFullYear();
  const endedAt = new Date(year, 10, 10, 15, 15).getTime();
  const day = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date(endedAt).getDay()];
  const row = (over) => ({ phase: 'Build', runner: 'claude', runnerKind: 'claude', model: 'claude-opus-5-5', effort: 'medium', depth: 1, ...over });
  const status = runStatus({ status: 'running', endedAt: null, counts: { running: 1, done: 2 }, phases: [{ title: 'Build', state: 'running' }],
    agents: [row({ index: 0, label: 'd', state: 'done', endedAt }), row({ index: 1, label: 'c', state: 'cached', endedAt }), row({ index: 2, label: 'w', state: 'working', terminal: 't9', startedAt: 1000 })] });
  const { pane, cx, settle } = companionFor({ exec: statusExec(() => status) });
  await settle();
  click(pane.render(), 'head-r1', cx);
  click(pane.render(), 'head-r1', cx);
  const tree = pane.render();
  const want = `${day}, Nov 10th at 3:15pm`;
  assert.equal(byId(tree, 'word-r1-0')?.tip, want);
  assert.equal(byId(tree, 'word-r1-1')?.tip, want);
  assert.equal(byId(tree, 'word-r1-2')?.tip, null);
});

// On the pool a tier asked for is not guaranteed, and a matching rollout proves nothing (Fitz, 2026-11-10, D68).
test('companion: on the pool an asked tier reads "not guaranteed" unless the rollout names another; off the pool as before', async () => {
  const row = (over) => ({ phase: 'Build', state: 'done', runner: 'codex', runnerKind: 'codex', model: 'gpt-6.1-sol', effort: 'medium', depth: 1, tier: 'ultrafast', ...over });
  const agents = [row({ index: 0, label: 'a', tierApplied: 'ultrafast' }), row({ index: 1, label: 'b', tierApplied: null }), row({ index: 2, label: 'c', tierApplied: 'standard' })];
  for (const [over, want] of [
    [{ accountSource: 'pool' }, ['⚑ ultrafast, not guaranteed', '⚑ ultrafast, not guaranteed', '⚑ ultrafast → standard']],
    [{}, ['ultrafast', 'ultrafast → ?', '⚑ ultrafast → standard']],
  ]) {
    const status = runStatus({ counts: { done: 3 }, phases: [{ title: 'Build', state: 'done' }], agents, ...over });
    const { pane, cx, settle } = companionFor({ exec: statusExec(() => status) });
    await settle();
    click(pane.render(), 'head-r1', cx);
    click(pane.render(), 'head-r1', cx);
    const all = texts(pane.render());
    for (const w of want) assert.ok(all.includes(w), `${JSON.stringify(over)}: no "${w}" in ${JSON.stringify(all.filter((t) => /ultrafast/.test(t)))}`);
  }
});

// Fitz, 2026-11-20, of a pool run's rows reading "⚑ standard, not guaranteed": "thats supposed to be for ultrafast mode".
test('companion: standard asked reads nothing on the pool or off it; standard asked and ultrafast served is still flagged', async () => {
  const row = (over) => ({ phase: 'Build', state: 'done', runner: 'codex', runnerKind: 'codex', model: 'gpt-6.2-sol', effort: 'high', depth: 1, tier: 'standard', ...over });
  const agents = [row({ index: 0, label: 'a', tierApplied: 'standard' }), row({ index: 1, label: 'b', tierApplied: null }), row({ index: 2, label: 'c', tierApplied: 'ultrafast' })];
  for (const over of [{ accountSource: 'pool' }, {}]) {
    const status = runStatus({ counts: { done: 3 }, phases: [{ title: 'Build', state: 'done' }], agents, ...over });
    const { pane, cx, settle } = companionFor({ exec: statusExec(() => status) });
    await settle();
    click(pane.render(), 'head-r1', cx);
    click(pane.render(), 'head-r1', cx);
    const all = texts(pane.render());
    assert.ok(!all.some((t) => /not guaranteed/.test(t)), `${JSON.stringify(over)}: ${JSON.stringify(all.filter((t) => /standard/.test(t)))}`);
    assert.ok(all.includes('⚑ standard → ultrafast'), `${JSON.stringify(over)}: a tier other than the one asked is still flagged`);
  }
});

// Fitz, 2026-11-11, of a "flagged: asked for tier ultrafast ..." line under a row: "it already says the ultrafast -> stadnard on
// the line above it thats enough". A tier flag gets no ⚑ of its own; any other flag does. agy's and muse's
// models read short, as Claude's and GPT's do.
test('companion: a tier flag gets no ⚑ of its own, other flags do; agy and muse models read short', async () => {
  const row = (over) => ({ phase: 'Build', state: 'done', runner: 'codex', runnerKind: 'codex', model: 'gpt-6.1-sol', effort: 'medium', depth: 1, ...over });
  const status = runStatus({
    counts: { done: 4 }, phases: [{ title: 'Build', state: 'done' }], accountSource: 'pool',
    agents: [row({ index: 0, label: 'mis', tier: 'ultrafast', tierApplied: 'standard' }), row({ index: 1, label: 'pool', tier: 'ultrafast' }),
      row({ index: 2, label: 'g', runner: 'agy', runnerKind: 'agy', model: 'gemini-4-carbon-medium' }), row({ index: 3, label: 'm', runner: 'muse', runnerKind: 'muse', model: 'muse-wonder-full-1.0' })],
    logs: [{ message: 'mis: flagged: Codex asked to review hooks other than Herdr\'s; skipped' },
      { message: 'mis: flagged: asked for tier ultrafast on codex:native; its transcript /x.jsonl reports service_tier=default' },
      { message: 'pool: flagged: tier ultrafast asked, not guaranteed: on the pool the proxy picks the account for each request. Said once per run' }],
  });
  const { pane, cx, settle } = companionFor({ exec: statusExec(() => status) });
  await settle();
  click(pane.render(), 'head-r1', cx);
  click(pane.render(), 'head-r1', cx);
  const root = pane.render();
  const all = texts(root).join('\n');
  assert.match(all, /⚑ ultrafast → standard/, 'the tier column still says it');
  assert.doesNotMatch(all, /flagged:/, 'no flag line');
  assert.deepEqual(byId(root, 'flags-r1-0').kids.map((f) => f.tip), ['flagged: Codex asked to review hooks other than Herdr\'s; skipped'], 'another flag has its ⚑');
  assert.deepEqual(byId(root, 'flags-r1-1').kids, [], 'the pool\'s tier flag has none');
  assert.match(all, /carbon 4/);
  assert.match(all, /wonder full 1\.0/);
});

// The label column is 200 px, and as wide as a run's longest label when that is longer (Fitz, 2026-11-10).
test('companion: an agent label column fits the run\'s longest label, and is never under 200 px', async () => {
  const row = (over) => ({ phase: 'Build', state: 'done', runner: 'claude', runnerKind: 'claude', model: 'claude-opus-5-5', effort: 'medium', depth: 1, ...over });
  const long = 'build:deal-reopen-after-late-funding-and-refund-retry';
  const status = (labels) => runStatus({ counts: { done: labels.length }, phases: [{ title: 'Build', state: 'done' }], agents: labels.map((label, index) => row({ index, label })) });
  for (const [labels, want] of [[['a', 'b'], 200], [['a', long], Math.ceil(long.length * 0.6 * 12) + 2]]) {
    const { pane, cx, settle } = companionFor({ exec: statusExec(() => status(labels)) });
    await settle();
    click(pane.render(), 'head-r1', cx);
    click(pane.render(), 'head-r1', cx);
    const widths = [];
    const walk = (n) => { if (n?.kids?.some((k) => k === long || k === 'a')) widths.push(n.width); (n?.kids ?? []).forEach(walk); };
    walk(pane.render());
    assert.ok(widths.length >= 1 && widths.every((w) => w === want), `${labels.length} labels: ${widths.join(',')} want ${want}`);
  }
});

// "working" is in the label's white, so a working agent is easy to find; "done" stays dim (Fitz, 2026-11-10).
test('companion: an agent\'s "working" is drawn in the foreground colour, its "done" dim', async () => {
  const row = (over) => ({ phase: 'Build', runner: 'claude', runnerKind: 'claude', model: 'claude-opus-5-5', effort: 'medium', depth: 1, terminal: 't9', ...over });
  const status = runStatus({ status: 'running', endedAt: null, counts: { running: 1, done: 1 }, phases: [{ title: 'Build', state: 'running' }],
    agents: [row({ index: 0, label: 'w', state: 'working' }), row({ index: 1, label: 'd', state: 'done', terminal: null })] });
  const colours = { foreground: '#fff', dim: '#777' };
  const { pane, settle } = companionFor({ exec: statusExec(() => status), theme: () => new Proxy(colours, { get: (o, k) => o[k] ?? '#123' }) });
  await settle();
  const found = {};
  const walk = (n) => { for (const k of n?.kids ?? []) { if (k === 'working' || k === 'done') found[k] = n.textColor; walk(k); } };
  walk(pane.render());
  assert.equal(found.working, '#fff');
  assert.equal(found.done, '#777');
});

// Every column is as wide as its widest value in the run, and an account not known yet is blank (Fitz, 2026-11-10).
test('companion: agent columns take the width their widest value needs; an unknown account is blank, not "–"', async () => {
  const row = (over) => ({ phase: 'Build', state: 'done', runner: 'claude', runnerKind: 'claude', model: 'claude-opus-5-5', effort: 'high', depth: 1, ...over });
  const status = runStatus({ counts: { done: 2 }, phases: [{ title: 'Build', state: 'done' }], agents: [
    row({ index: 0, label: 'a', account: 'claude:work@example.com', tokens: 256000, startedAt: 1000, endedAt: 61000 }),
    row({ index: 1, label: 'b', tokens: 99000 }),
  ] });
  const { pane, cx, settle } = companionFor({ exec: statusExec(() => status) });
  await settle();
  click(pane.render(), 'head-r1', cx);
  click(pane.render(), 'head-r1', cx);
  const ch = 0.6 * 12;
  const acct = (i) => byId(pane.render(), `acct-${i}`);
  assert.equal(acct(0).width, Math.ceil('claude:work@example.com'.length * ch) + 2);
  assert.equal(acct(1).width, acct(0).width);
  assert.deepEqual(texts(acct(1)).filter(Boolean), []);
  assert.equal(byId(pane.render(), 'model-0').width, Math.ceil('opus 5.5'.length * ch) + 2 + 13 + 6);
  assert.ok(!texts(byId(pane.render(), 'row-r1-1')).includes('–'), texts(byId(pane.render(), 'row-r1-1')).join('|'));
});

// On the proxy's pool fleet does not know an agent's account, so a started agent's column is blank, not "native" (D66).
test('companion: a started agent with no account says "native", and nothing when the run is on the pool', async () => {
  const row = (over) => ({ phase: 'Build', state: 'done', runner: 'claude', runnerKind: 'claude', model: 'claude-opus-5-5', effort: 'high', depth: 1, startedAt: 1000, endedAt: 2000, ...over });
  for (const [accountSource, want] of [[undefined, ['native']], ['pool', []]]) {
    const status = runStatus({ ...(accountSource ? { accountSource } : {}), counts: { done: 1 }, phases: [{ title: 'Build', state: 'done' }], agents: [row({ index: 0, label: 'a' })] });
    const { pane, cx, settle } = companionFor({ exec: statusExec(() => status) });
    await settle();
    click(pane.render(), 'head-r1', cx);
    click(pane.render(), 'head-r1', cx);
    assert.deepEqual(texts(byId(pane.render(), 'acct-0')).filter(Boolean), want, String(accountSource));
  }
});

// Fitz, 2026-11-11: "the entire herdr-app gets slow when i open the portal-v2 pane thats running the large swarm". herdr-app
// lays out and paints every element in the window on every frame, and a spinner makes frames all the time (measured: a
// full core with portal-v2's 1,644 agents mounted). The rows now go to a lazy list a Part (4 lines) at a time, so the
// app mounts the Parts on screen; a Part is drawn again only when the text of its lines changes or one shows a running time.
const bigRun = (over = {}) => {
  const agents = Array.from({ length: 100 }, (_, index) => ({ index, label: `impl-${index}`, phase: 'Build', state: index === 99 ? 'working' : 'returned', runner: 'claude', runnerKind: 'claude',
    model: 'claude-opus-5-5', effort: 'high', startedAt: 1, endedAt: index === 99 ? null : 2, terminal: index === 99 ? 't5' : null, tokens: 1000, ...over[index] }));
  return runStatus({ status: 'running', endedAt: null, counts: { running: 1, done: 99 }, phases: [{ title: 'Build', state: 'running' }], agents });
};
test('companion: a big live run is drawn in Parts of 4 lines; the clock draws only the Part with a running time, and a move only its own Part', async () => {
  let s = bigRun();
  const { pane, cx, settle } = companionFor({ exec: statusExec(() => s) });
  await settle();
  pane.redraw({ clock: true }); // the tick that asks each new Part for once more
  const root = pane.render();
  const list = byId(root, 'fleet-content');
  // The top run's header is the panel's own; under it: a pad, the phase row, 100 agents, a pad and the rule.
  assert.equal(list.kids.length, 26, '104 lines in 26 Parts');
  assert.ok(list.kids.every((part) => part.retained && part.kids[0].kids.length === 4), 'each Part is a retained view of 4 lines');
  assert.equal(texts(root).filter((text) => /^impl-\d+$/.test(text)).length, 100, 'every agent is drawn');
  const renders = () => Object.fromEntries(Object.entries(pane.parts).map(([key, part]) => [key, part.renders]));
  const drawn = (from) => { texts(root); const now = renders(); return Object.keys(now).filter((key) => now[key] !== from[key]).sort(); };

  // Newest first (D94): impl-99 is line 2 (a pad, the phase row, then the agents from the newest), in Part 0.
  let from = renders();
  cx.tick(1);
  await settle();
  assert.deepEqual(drawn(from), ['r1 0'], 'the clock draws the one Part whose agent\'s time is running');

  // The same status again is the same object: nothing is planned or drawn for it.
  const before = pane.runs.r1;
  from = renders();
  pane.fetch('r1', cx);
  await settle();
  assert.equal(pane.runs.r1, before, 'a look that prints the same text keeps the run as it was');
  assert.deepEqual(drawn(from), [], 'and draws nothing');

  // impl-10 (line 91, in Part 22) gets more tokens, in the same width; the next look sees it and the tick after draws
  // it: its Part and the clock's.
  s = bigRun({ 10: { tokens: 2000 } });
  from = renders();
  cx.tick(3);
  await settle();
  cx.tick(1);
  await settle();
  assert.deepEqual(drawn(from), ['r1 0', 'r1 22'], 'a move draws its own Part, and the clock the running one');
  assert.match(texts(root).join('\n'), /impl-10\n[^]*?2k/, 'the move shows');

  // A click on a row in a Part still acts: the working agent's row peeks at its terminal.
  const ran = [];
  globalThis.herdrStub.run = (name, args) => ran.push([name, args]);
  click(root, 'row-r1-99', cx);
  assert.deepEqual(ran, [['terminal.peek', { terminal: 't5' }]]);
  // Folding the phase leaves its row: the pad, the phase row, the pad and the rule, in one Part.
  click(root, 'phase-r1-Build', cx);
  assert.equal(byId(pane.render(), 'fleet-content').kids.length, 1, 'a folded phase is one Part');
});

// The list is told each Part's height (it lays out only those on screen), and the pane is sized by their sum plus the top
// run's header. A result's text wraps, so its height is a guess until it is laid out and reports its own.
test('companion: the list is told each Part\'s height; a result\'s is the height it was laid out at', async () => {
  const agents = [0, 1, 2].map((index) => ({ index, label: `impl-${index}`, phase: 'Build', state: 'returned', runner: 'claude', runnerKind: 'claude', model: 'claude-opus-5-5', effort: 'high', startedAt: 1, endedAt: 2 }));
  const { pane, cx, settle } = companionFor({
    exec: statusExec(() => runStatus({ status: 'failed', phases: [{ title: 'Build', state: 'done' }], agents })),
    readTextFile: async () => JSON.stringify({ status: 'failed', value: null, error: 'boom', failures: [], usage: { agents: 3 } }),
  });
  await settle();
  // A failed run shows its agents, and a settled phase folds to its row: a pad, the phase row, a pad (4 + 21 + 4 px),
  // then the result, in one Part; the rule under the run in the next.
  const sizes = () => byId(pane.render(), 'fleet-content').sizes;
  assert.equal(sizes().length, 2);
  assert.ok(sizes()[0] > 29, 'the result\'s height is a guess before it is laid out');
  assert.equal(sizes()[1], 1, 'the rule');
  // The result and the phase row are drawn in Parts, so these handlers run in a Part's call.
  const draws = countPanelDraws(cx);
  resize(pane.render(), 'result-r1', { width: 600, height: 77 }, cx);
  await settle();
  assert.equal(draws.n, 1, 'a new height draws the panel again');
  assert.deepEqual(sizes(), [4 + 21 + 4 + 77, 1], 'the result as laid out');
  // Opened by hand, the phase's 3 agents are 21 px each. The list keeps its two Parts, under the same keys, at new
  // heights: the panel is drawn again for them, though the run is finished and its clock does not tick.
  draws.n = 0;
  click(pane.render(), 'phase-r1-Build', cx);
  await settle();
  assert.equal(draws.n, 1, 'new heights under the same keys draw the panel again');
  assert.deepEqual(sizes(), [4 + 21 + 2 * 21, 21 + 4 + 77 + 1], 'Parts of 4 lines');
  assert.equal(pane.height(), 32 + 1 + 4 + 4 * 21 + 4 + 77 + 1, 'the pane is sized by the top run\'s header and every line');
  draws.n = 0;
  resize(pane.render(), 'result-r1', { width: 600, height: 77 }, cx);
  await settle();
  assert.equal(draws.n, 0, 'the same height again draws nothing');
});

// Fitz, 2026-11-11, on feat-instant-funding's live run: opening its Implement phase (11 agents working) drew the agents over
// the runs below it, and closing it again left a gap, two agent rows and a second Check, Finish and Close under the phases,
// until the clock's next tick (his screenshots, and the same in a scratch herdr-app: the agent-work folder
// fleet-panel-big/fold-bug). The phase row is drawn in a Part, and redraw() notified the panel through the cx kept from
// init, which in a Part's handler draws that Part: the list kept the items and heights the panel last gave it while the
// Parts drew their new lines. Here the host holds the panel's last tree until the panel is notified, as herdr-app does.
test('companion: a phase opened or closed in a Part has the list follow at once, its items and heights with the lines', async () => {
  const agent = (index, phase, state) => ({ index, label: `${phase.toLowerCase()}:pkg-${index}`, phase, state, runner: 'claude', runnerKind: 'claude',
    model: 'claude-opus-5-5', effort: 'high', startedAt: 1, endedAt: state === 'working' ? null : 2, terminal: `t${index}`, statusMsg: 'Running tests' });
  const status = {
    top: runStatus({ runId: 'top', name: 'designed-fix', status: 'running', startedAt: 300, endedAt: null, runDir: '/runs/top', counts: { running: 11, done: 1 },
      phases: ['Design', 'Implement', 'Check', 'Finish', 'Close'].map((title, i) => ({ title, state: ['done', 'running'][i] ?? 'pending' })),
      agents: [agent(0, 'Design', 'returned'), ...Array.from({ length: 11 }, (_, i) => agent(i + 1, 'Implement', 'working'))],
      logs: [{ message: 'implement wave 1 of 5: 11 packages' }] }),
    below: runStatus({ runId: 'below', name: 'helpers-smoke', startedAt: 100, endedAt: 200, runDir: '/runs/below' }),
  };
  const reg = { top: { tab: 't1', startedAt: 300, launch: 300 }, below: { tab: 't1', startedAt: 100, launch: 100 } };
  const settle = stubHerdr({
    shared: () => reg, props: () => ({ tab: 't1' }),
    exec: async (cmd, args) => (cmd === 'fleet' && args[0] === 'status' ? { code: 0, stdout: JSON.stringify(status[args[1]]) } : { code: 1, stdout: '', stderr: '' }),
    readTextFile: async () => JSON.stringify({ status: 'completed', value: 'v', report: 'Done.', failures: [], usage: { agents: 1 } }),
  });
  const cx = fakeCx();
  const draws = countPanelDraws(cx);
  const pane = new Companion();
  pane.init({}, cx);
  await settle();
  let root = pane.render();
  let drawn = draws.n;
  const held = () => {
    if (draws.n > drawn) {
      root = pane.render();
      drawn = draws.n;
    }
    return root;
  };
  const shows = (what, agents) => {
    const list = byId(held(), 'fleet-content');
    assert.deepEqual(list.sizes, pane.items.map((key) => pane.sizes[key]), `${what}: the list's heights are its Parts' lines'`);
    assert.equal(list.kids.length, pane.items.length, `${what}: an item for each Part, and none left over`);
    const text = texts(root).join('\n');
    assert.equal(text.match(/implement:pkg-/g)?.length ?? 0, agents, `${what}: ${agents} agent rows`);
    assert.equal(text.match(/^Check$/gm).length, 1, `${what}: one Check row`);
    assert.match(text, /^Implement$[^]*^Check$[^]*^Close$[^]*implement wave[^]*helpers-smoke/m, `${what}: the phases, the log line, then the run below`);
  };
  shows('open, as the run left it', 11);
  click(held(), 'phase-top-Implement', cx);
  await settle();
  shows('closed by a click, before the clock ticks', 0);
  click(held(), 'phase-top-Implement', cx);
  await settle();
  shows('opened again by a click, before the clock ticks', 11);
});

// The list mounts only the Parts on screen (herdrStub.listRange here): one off screen is not drawn, a move in it is drawn
// when it is scrolled to, and its rows still act.
test('companion: a Part off screen is not drawn; scrolled to, it shows the run as it is now and its rows act', async () => {
  let s = bigRun();
  const { pane, cx, settle } = companionFor({ exec: statusExec(() => s) });
  // Scrolled down to the oldest agents; newest first (D94), the working impl-99 is line 2, in Part 0, off screen.
  globalThis.herdrStub.listRange = { start: 21, end: 24 };
  await settle();
  texts(pane.render());
  const drawn = () => Object.keys(pane.parts).filter((key) => pane.parts[key].renders > 0).sort();
  assert.deepEqual(drawn(), ['r1 21', 'r1 22', 'r1 23'], 'only the Parts on screen are drawn');
  // impl-99 gets more tokens while it is off screen.
  s = bigRun({ 99: { tokens: 2000 } });
  cx.tick(3);
  await settle();
  cx.tick(1);
  texts(pane.render());
  assert.deepEqual(drawn(), ['r1 21', 'r1 22', 'r1 23'], 'a move off screen draws nothing');
  globalThis.herdrStub.listRange = { start: 0, end: 3 };
  const root = pane.render();
  assert.match(texts(root).join('\n'), /impl-99\n[^]*?2k/, 'scrolled to, the Part shows the move');
  assert.ok(pane.parts['r1 0'].renders > 0);
  const ran = [];
  globalThis.herdrStub.run = (name, args) => ran.push([name, args]);
  click(root, 'row-r1-99', cx);
  assert.deepEqual(ran, [['terminal.peek', { terminal: 't5' }]], 'a row scrolled to still peeks');
});

// tree() and agentLines() read a run through one index, made once per run as read: each phase's rows (a phase only its
// agents name included), each agent's helpers, and each agent's distinct "flagged:" lines, by its label exactly.
test('companion: phases, helpers and each agent\'s flags come out of one index of the run', async () => {
  const agent = (index, label, over = {}) => ({ index, label, phase: 'Build', state: 'working', runner: 'claude', runnerKind: 'claude', model: 'claude-opus-5-5', effort: 'high', startedAt: 1, terminal: `t${index}`, ...over });
  const status = runStatus({
    status: 'running', endedAt: null, counts: { running: 4 }, phases: [{ title: 'Build', state: 'running' }],
    agents: [agent(0, 'impl'), agent(1, 'impl/find', { parent: 0, state: 'blocked', statusMsg: 'which file?' }), agent(2, 'impl-2'), agent(3, 'check', { phase: 'Check' }), agent(4, 'a: flagged: b')],
    logs: [{ message: 'impl: flagged: first' }, { message: 'impl-2: flagged: other' }, { message: 'impl: flagged: second' },
      { message: 'a: flagged: b: flagged: odd' }, { message: 'nobody: flagged: x' }, { message: 'impl: done' }],
  });
  const { pane, cx, settle, shown } = companionFor({ exec: statusExec(() => status) });
  await settle();
  cx.tick(1);
  const text = shown();
  const root = pane.render();
  const tips = (index) => byId(root, `flags-r1-${index}`).kids.map((f) => f.tip);
  assert.match(text, /Build[^]*Check/, 'a phase only its agents name comes after the run\'s own');
  assert.deepEqual(tips(0), ['flagged: first', 'flagged: second'], 'every flag of an agent, in log order');
  assert.deepEqual(tips(2), ['flagged: other'], 'by its own label, not one it starts with');
  assert.deepEqual(tips(4), ['flagged: odd'], 'a label that holds ": flagged:" itself');
  assert.ok([0, 1, 2, 3, 4].every((i) => !tips(i).includes('flagged: x')), 'no flag for a label no agent has');
  assert.match(text, /\+1 helper\b[^]*find[^]*which file\?/, 'a helper that needs you shows under its agent');
});

// Fitz, 2026-11-11, of a "⚑ flagged: Codex asked to review hooks ..." line under nearly every row: "i dont like those complete
// mess lines... it should just be a flag on a right-most column with a tooltip of the mesage. If there's more than one, there
// can be 2 flags". A ⚑ per distinct flag, last in the row, its message on hover, in a column as wide on every row of the run;
// no flag lines, so no height for them; a tier flag gets none; a run with no flags has no column.
test('companion: an agent\'s flags are a ⚑ each in a right-most column, the message on hover, not lines under its row', async () => {
  const WORKING = '#f2a93b';
  const theme = () => new Proxy({ working: WORKING }, { get: (t, k) => (k in t ? t[k] : typeof k === 'symbol' ? undefined : '#000000') });
  const agent = (index, label, over = {}) => ({ index, label, phase: 'Build', state: 'done', runner: 'codex', runnerKind: 'codex', model: 'gpt-6.1-sol', effort: 'high', startedAt: 1, endedAt: 2, ...over });
  const hooks = 'flagged: Codex asked to review hooks other than Herdr\'s; skipped, so they do not run for this agent';
  const rollout = 'flagged: no Codex rollout of its own found 30s after its start. Its tokens, model and tier are not read until one is';
  const run = (logs) => runStatus({
    status: 'running', endedAt: null, counts: { running: 1, blocked: 1, done: 3 }, phases: [{ title: 'Build', state: 'running' }],
    agents: [agent(0, 'fix3'), agent(1, 'fix5', { state: 'working', terminal: 't5', endedAt: null }),
      agent(2, 'fix5/ask', { parent: 1, state: 'blocked', statusMsg: 'which file?', terminal: 't6', endedAt: null }),
      agent(3, 'plain'), agent(4, 'tiered', { tier: 'ultrafast', tierApplied: 'standard' })],
    logs,
  });
  const flagged = run([{ message: `fix3: ${hooks}` }, { message: `fix5: ${hooks}` }, { message: `fix3: ${hooks}` }, { message: `fix5: ${rollout}` },
    { message: `fix5/ask: ${hooks}` }, { message: 'tiered: flagged: asked for tier ultrafast on codex:native; its transcript /x.jsonl reports service_tier=default' },
    { message: 'fix5: started' }]);
  // The pane, not its drawn tree: an element answers every name, then included, so awaiting one never ends.
  const panel = async (status) => {
    const { pane, cx, settle } = companionFor({ exec: statusExec(() => status), theme });
    await settle();
    cx.tick(1);
    return pane;
  };
  const root = (await panel(flagged)).render();
  const tips = (index) => byId(root, `flags-r1-${index}`).kids.map((f) => f.tip);
  assert.deepEqual(tips(0), [hooks], 'the same message logged twice is one ⚑');
  assert.deepEqual(tips(1), [hooks, rollout], 'two flags, two ⚑, in log order');
  assert.deepEqual(tips(2), [hooks], 'a helper\'s row has the column too');
  assert.deepEqual(tips(3), [], 'an agent with no flag has an empty column');
  assert.deepEqual(tips(4), [], 'a tier flag gets no ⚑');
  assert.ok(texts(root).includes('⚑ ultrafast → standard'), 'the tier column says it');
  for (const f of [0, 1, 2].flatMap((i) => byId(root, `flags-r1-${i}`).kids)) {
    assert.deepEqual(texts(f), ['⚑']);
    assert.equal(f.textColor, WORKING, 'in the flag colour');
    assert.ok(f.elementId, 'an id, which a tooltip needs');
  }
  // Two flags at most on one agent: two ⚑ boxes, each two characters of 12 px text, on every row, a helper's included.
  for (const i of [0, 1, 2, 3, 4]) {
    assert.equal(byId(root, `flags-r1-${i}`).width, Math.ceil(2 * 2 * 0.6 * 12), `row ${i}'s column`);
    assert.equal(byId(root, `row-r1-${i}`).kids.at(-1), byId(root, `flags-r1-${i}`), `row ${i}'s right-most column`);
  }
  assert.deepEqual(texts(byId(root, 'row-r1-1').kids.at(-2)), ['t5 ▸'], 'after the terminal a live row peeks');
  const all = texts(root).join('\n');
  assert.doesNotMatch(all, /flagged:/, 'no flag lines');
  assert.match(all, /waiting: which file\?[^]*Answer in t6 ▸\nSkip/, 'the blocked line stays, with its buttons');
  // With no flags: no column, and the list's heights are the same, since flags take no line.
  const plain = (await panel(run([{ message: 'fix5: started' }]))).render();
  for (const i of [0, 1, 2, 3, 4]) assert.equal(byId(plain, `flags-r1-${i}`), null, `row ${i} has no column`);
  assert.deepEqual(byId(root, 'fleet-content').sizes, byId(plain, 'fleet-content').sizes, 'the same heights as with no flags');
});

// A prompt fleet has read names its command and the time left before fleet refuses it (finding (e) of muse-asks): the
// line said "see its terminal ... nothing times it out" for every muse prompt, whose status carries no message.
test('companion: a blocked agent at a prompt fleet read shows the command and the time left; any other block keeps its line', async () => {
  const now = Date.now();
  const agent = (index, label, over = {}) => ({ index, label, phase: 'Review', state: 'blocked', blockedKind: 'permission', statusMsg: null, runner: 'muse', runnerKind: 'muse', model: 'muse-ember-1.0', startedAt: 1, endedAt: null, terminal: `t${index + 5}`, ...over });
  const status = runStatus({
    status: 'running', endedAt: null, counts: { blocked: 3 }, phases: [{ title: 'Review', state: 'running' }],
    agents: [
      agent(0, 'muse', { permission: { id: 'a1', vendor: 'muse', tool: 'shell', command: '/x/dbq "SELECT 1"\nFLEET_EOF', reason: null, since: now, waitUntil: now + 250000, blocksAt: null } }),
      agent(1, 'claude', { runner: 'claude', runnerKind: 'claude', permission: { id: 'a2', vendor: 'claude', tool: 'Bash', command: 'rm -f "$OUT"/*', reason: null, since: now, waitUntil: now + 300000, blocksAt: now + 95000 } }),
      agent(2, 'unread'),
    ],
  });
  const { pane, cx, settle } = companionFor({ exec: statusExec(() => status) });
  await settle();
  cx.tick(1);
  const lines = () => texts(pane.render()).join('\n');
  const first = lines();
  assert.match(first, /permission: fleet refuses it in 4m 1\ds unless you answer \(fleet approve or deny\): \/x\/dbq "SELECT 1"\n/, first);
  assert.doesNotMatch(first, /FLEET_EOF/, 'the command\'s first line only');
  assert.match(first, /permission: Claude Code refuses it in 1m 3\ds unless you answer/, 'Claude Code\'s own sooner refusal');
  assert.match(first, /permission: see its terminal\. It waits for you; nothing times it out\./, 'a prompt fleet could not read keeps its line');
  assert.equal(first.match(/nothing times it out/g).length, 1, 'only that one');
  // The time left moves with the clock, and past the wait it says fleet is refusing it.
  const realNow = Date.now;
  try {
    // The panel's 1-second clock draws again the Part a prompt's line is in (it is moving).
    Date.now = () => now + 60000;
    cx.tick(1);
    assert.match(lines(), /fleet refuses it in 3m 1\ds/);
    Date.now = () => now + 400000;
    cx.tick(1);
    assert.match(lines(), /fleet refuses it now/);
  } finally {
    Date.now = realNow;
  }
});

// A dismissed run leaves the panel at once, not at the clock's next tick.
test('companion: Dismiss takes a finished run off the panel at once', async () => {
  let reg = { old: { tab: 't1', startedAt: 100 }, new: { tab: 't1', startedAt: 300 } };
  const status = { old: built('old', { startedAt: 100 }), new: built('new', { startedAt: 300 }) };
  const settle = stubHerdr({
    shared: () => reg, setShared: (_key, value) => { reg = value; }, props: () => ({ tab: 't1' }),
    exec: statusExec(() => null),
    readTextFile: async (path) => JSON.stringify({ status: 'completed', value: { ok: true }, report: `${path.split('/')[2]} report.`, failures: [], usage: { agents: 1 } }),
  });
  const calls = [];
  globalThis.herdrStub.exec = async (cmd, args) => {
    calls.push([cmd, ...args]);
    return cmd === 'fleet' && args[0] === 'status' ? { code: 0, stdout: JSON.stringify(status[args[1]]) } : { code: 1, stdout: '', stderr: '' };
  };
  const cx = fakeCx();
  const pane = new Companion();
  pane.init({}, cx);
  await settle();
  assert.ok(byId(pane.render(), 'head-old'));
  // The older run's header, and its Dismiss, are drawn in a Part.
  const draws = countPanelDraws(cx);
  click(pane.render(), 'dismiss-old', cx);
  await settle();
  assert.equal(reg.old.dismissed, true);
  assert.equal(draws.n, 1, 'the panel is drawn again at once');
  assert.equal(byId(pane.render(), 'head-old'), null, 'gone without a tick');
  assert.ok(byId(pane.render(), 'dismiss-new'), 'the other run stays');
  // Its worktrees whose work is on main go with it (D137).
  assert.deepEqual(calls.filter((c) => c[1] === 'clean'), [['fleet', 'clean', 'old', '--json']]);
});

// Fitz, 2026-11-12, of portal-v2's r5-wire run, whose Ruling phase listed 50 agents with the working one at the bottom: "i dont
// like that new agents go to the bottom, it should be newest on top... cause i have to constantly scroll down" (D94). In each
// phase the newest agent is first; a helper stays right under its asker, its helpers newest first too.
test('companion: in each phase the newest agent is on top, a new one comes in above the rest, and helpers stay under their asker', async () => {
  const row = (over) => ({ phase: 'Ruling', state: 'done', runner: 'claude', runnerKind: 'claude', model: 'claude-sonnet-5-5', effort: 'low', depth: 1, terminal: null, ...over });
  const agents = [
    row({ index: 0, label: 'request1' }),
    row({ index: 1, label: 'ruling1', state: 'working', terminal: 't1' }),
    row({ index: 2, label: 'other', phase: 'Submit' }),
    row({ index: 3, label: 'ruling1/h1', parent: 1, depth: 2 }),
    row({ index: 4, label: 'ruling1/h2', parent: 1, depth: 2 }),
  ];
  let s = runStatus({ status: 'running', endedAt: null, counts: { running: 1 }, phases: [{ title: 'Ruling', state: 'running' }, { title: 'Submit', state: 'done' }], agents });
  const { pane, cx, settle } = companionFor({ exec: statusExec(() => s) });
  await settle();
  const walk = (node) => [...(/^row-r1-\d+$/.test(node?.elementId ?? '') ? [Number(node.elementId.slice(7))] : []), ...(node?.kids ?? []).flatMap(walk)];
  assert.deepEqual(walk(pane.render()), [1, 0], 'Ruling, newest first; Submit is folded, as all its agents are done');
  click(pane.render(), 'helpers-r1-1', cx);
  assert.deepEqual(walk(pane.render()), [1, 4, 3, 0], 'its helpers right under it, newest first');
  // A new agent in the phase comes in at the top, not at the bottom.
  s = runStatus({ ...s, agents: [...agents, row({ index: 5, label: 'request2', state: 'working', terminal: 't5' })], counts: { running: 2 } });
  cx.tick(3);
  await settle();
  cx.tick(1);
  assert.deepEqual(walk(pane.render()), [5, 1, 4, 3, 0]);
  click(pane.render(), 'phase-r1-Submit', cx);
  assert.deepEqual(walk(pane.render()), [5, 1, 4, 3, 0, 2], 'each phase keeps its own agents, in the phases\' order');
});


test('Fleet migrates the registry once and recognizes saved panels under either mod name', () => {
  const remote = { machine: 'zen', tab: 'zen/tab2', name: 'remote review', launch: 1, seen: true };
  const legacy = { r1: { tab: 'tab1', pane: 'p1', name: 'review', launch: 1, dismissed: true }, 'zen/r2': remote };
  const sharedState = { 'swarm.runs': legacy };
  const reads = [];
  const actions = [];
  let panelMod = 'swarm';
  stubHerdr({
    shared: (key) => { reads.push(key); return sharedState[key]; },
    setShared: (key, value) => { sharedState[key] = value; },
    spaces: () => [{ tabs: [{ id: 'tab1' }] }, { machine: 'zen', tabs: [{ id: 'zen/tab2' }] }],
    panes: () => [{ pane: 'p1', tab: 'tab1', terminal: 't1' }, { pane: 'p2', tab: 'tab1', mod: panelMod }],
    run: (name, args) => actions.push({ name, args }),
  });

  const bar = Object.create(FleetBar.prototype);
  bar.sources = new Map();
  const local = bar.source(null);
  local.before = new Set();
  local.list = [{ runId: 'r1', name: 'review', status: 'completed', startedAt: 1 }];
  bar.reconcile();
  assert.equal(sharedState['fleet.runs'].r1.dismissed, true);
  assert.equal(sharedState['fleet.runs'].r1.mounted, true);
  assert.equal(legacy.r1.mounted, undefined);
  assert.deepEqual(sharedState['fleet.runs']['zen/r2'], remote, 'the remote list has yet to arrive');
  assert.deepEqual(actions.splice(0), [{ name: 'pane.close', args: { pane: 'p2' } }], 'its tab has only a dismissed run');

  // A second launch in the same tab must reuse either saved panel.
  panelMod = 'fleet';
  local.list[0].startedAt = 2;
  bar.reconcile();
  assert.equal(sharedState['fleet.runs'].r1.dismissed, false);
  assert.equal(sharedState['fleet.runs'].r1.mounted, true);
  assert.deepEqual(actions, []);

  sharedState['fleet.runs'] = {};
  local.before.add('r1');
  bar.reconcile();
  assert.deepEqual(sharedState['fleet.runs'], {});
  assert.equal(reads.filter((key) => key === 'swarm.runs').length, 1);
});

// 2026-12-31: 15 Fleet panes in one tab, 14 of them made in one pass, all empty, and about 30 other tabs with an empty one.
// One `fleet ls --since` had failed, which was taken for a fleet that has no --since: the whole list came back, and every
// finished run in it counted as new.
function barAtWork({ list, panes: at, registry = {}, spaces = [{ name: 'aos', tabs: [{ id: 'tab1', name: 'lead' }, { id: 'tab2', name: 'b' }] }] }) {
  const world = { registry, list, panes: at, stale: false, fails: false, calls: [], next: 0 };
  let listed = null;
  stubHerdr({
    shared: (key) => (key === 'fleet.runs' ? world.registry : undefined),
    setShared: (key, value) => { if (key === 'fleet.runs') world.registry = value; },
    spaces: () => spaces,
    // The app may answer with the panes it had when the pass began.
    panes: () => (world.stale ? (listed ??= [...world.panes]) : world.panes),
    focused: () => ({ tab: 'tab2', pane: 'p2' }),
    run: (name, args) => {
      if (name === 'pane.split') world.panes = [...world.panes, { pane: `new${++world.next}`, tab: args.props.tab, mod: 'fleet' }];
      if (name === 'pane.close') world.panes = world.panes.filter((p) => p.pane !== args.pane);
    },
    exec: async (_cmd, args) => {
      world.calls.push(args.join(' '));
      if (args[0] === 'paths') return { code: 0, stdout: JSON.stringify({ runs: '/runs' }) };
      if (world.fails && args.includes('--since')) return { code: 1, stdout: '', stderr: 'fork: Resource temporarily unavailable' };
      return { code: 0, stdout: JSON.stringify(args.includes('--since') ? world.list : world.whole ?? world.list) };
    },
    readTextFile: async (path) => JSON.stringify({ lead: 't1', counts: {}, agents: [], phases: [], ...[...world.list, ...(world.whole ?? [])].find((r) => path.includes(`/${r.runId}/`)) }),
  });
  const bar = Object.create(FleetBar.prototype);
  bar.sources = new Map();
  const local = bar.source(null);
  const look = () => { listed = null; return bar.refresh(local, { notify() {}, sleep: never }); };
  const fleetPanes = (tab = 'tab1') => world.panes.filter((p) => p.mod === 'fleet' && p.tab === tab).length;
  return { world, bar, local, look, fleetPanes };
}
const done = (n, over = {}) => ({ runId: `wf_${n}`, name: `r${n}`, status: 'completed', startedAt: n, agents: 1, ...over });
const LEAD = { pane: 'p1', tab: 'tab1', terminal: 't1' };

test('fleet bar: one failed look does not bring back every finished run', async () => {
  const { world, local, look, fleetPanes } = barAtWork({ list: [], panes: [LEAD] });
  world.whole = Array.from({ length: 14 }, (_, i) => done(i));
  await look();
  world.fails = true;
  await look();
  assert.equal(local.noSince, false, 'that fleet is not taken for one without --since');
  assert.ok(!world.calls.includes('ls --all --json'));
  assert.equal(fleetPanes(), 0);
  world.fails = false;
  world.list = [done(20, { status: 'running' })];
  await look();
  assert.equal(fleetPanes(), 1, 'the next look works as ever');
});

test('fleet bar: a run that ended before the bar started stays history when something writes to it later', async () => {
  const { world, look, fleetPanes } = barAtWork({ list: [], panes: [LEAD] });
  await look();
  world.list = [done(1, { endedAt: Date.now() - 86_400_000 })];
  await look();
  assert.deepEqual(world.registry, {});
  assert.equal(fleetPanes(), 0);
});

test('fleet bar: several new runs in one tab share one pane, also while the app does not list it yet', async () => {
  const { world, look, fleetPanes } = barAtWork({ list: [], panes: [LEAD] });
  await look();
  world.stale = true;
  world.list = [1, 2, 3].map((n) => done(n, { endedAt: Date.now() + 1000 }));
  await look();
  assert.equal(fleetPanes(), 1);
  assert.equal(Object.keys(world.registry).length, 3);
});

test('fleet bar: extra panes and a pane with nothing left to show are closed, in this computer\'s tabs only', async () => {
  const mod = (pane, tab) => ({ pane, tab, mod: 'fleet' });
  const registry = { wf_9: { machine: null, tab: 'tab1', name: 'kept', launch: 9, mounted: true, mountedAt: 1 }, wf_8: { machine: null, tab: 'tab2', name: 'gone', launch: 8, dismissed: true } };
  const { world, look } = barAtWork({ list: [], registry, panes: [LEAD, mod('a', 'tab1'), mod('b', 'tab1'), mod('c', 'tab1'), mod('d', 'tab2'), mod('e', 'zen/tab7')] });
  await look();
  assert.deepEqual(world.panes.map((p) => p.pane), ['p1', 'a', 'e']);
});

// D170, measured: an app opened from macOS's Dock has PATH=/usr/bin:/bin:/usr/sbin:/sbin, with no fleet and no node in it.
test('panel: where the app cannot find fleet, it runs it on the PATH of the person\'s own shell, asked for once', async () => {
  const calls = [];
  let asks = 0;
  const settle = stubHerdr({
    shared: () => undefined,
    exec: async (cmd, args, opts) => {
      if (cmd === 'sh') return (asks += 1, { code: 0, stdout: 'PATH=/opt/homebrew/bin:/Users/x/.local/bin' });
      calls.push([cmd, ...args, opts.on].join(' '));
      if (args.includes('paths')) return { code: 0, stdout: JSON.stringify({ runs: '/runs' }) };
      return { code: 0, stdout: '[]' };
    },
  });
  const bar = Object.create(FleetBar.prototype);
  bar.sources = new Map();
  const dock = bar.source('a mac');
  await bar.refresh(dock, { notify() {}, sleep: never });
  await bar.refresh(dock, { notify() {}, sleep: never });
  await settle();
  assert.equal(asks, 1);
  assert.equal(calls[0], 'env PATH=/opt/homebrew/bin:/Users/x/.local/bin fleet paths --json a mac');
  assert.match(calls.at(-1), /^env PATH=\S+ fleet ls --all --json --since \d+ a mac$/);
});

// Fitz, 2027-01-01 (D172): no Workflows button. The mod still places the runs' panes, so its slot stays, 1 px wide.
test('fleet bar: it draws nothing, and its slot takes no room', () => {
  const sized = [];
  let px = 120;
  stubHerdr({ layout: () => ({ id: 'root', children: [{ id: 'fleet-bar', size: { px }, content: { mod: 'fleet-bar' } }] }), run: (name, args) => { sized.push([name, args]); px = args.px; } });
  const bar = Object.create(FleetBar.prototype);
  assert.deepEqual(texts(bar.render()), []);
  bar.fit();
  bar.fit();
  assert.deepEqual(sized, [['layout.resize', { id: 'fleet-bar', px: 1 }]]);
});

// 2027-01-01, in herdr-app 0.1.21: now and then the app releases Parts it was just asked for, and throws for each later use.
// The panel kept them, so a live run stood still under its header until the pane was made again.
test('companion: a Part the app has released is made again at the next tick, for a live run and a finished one', async () => {
  for (const s of [bigRun(), runStatus()]) {
    const { pane, cx, settle } = companionFor({ exec: statusExec(() => s), readTextFile: async () => JSON.stringify({ status: 'completed', value: 'v', report: 'Done.', failures: [], usage: { agents: 1 } }) });
    await settle();
    const { notify } = cx;
    const released = new Set(Object.values(pane.parts));
    assert.ok(released.size > 0);
    cx.notify = (entity) => {
      if (released.has(entity)) throw new Error('cx.notify(entity) expects a live Entity from the current application');
      notify(entity);
    };
    cx.tick(1);
    await settle();
    assert.ok(Object.values(pane.parts).every((part) => !released.has(part)), 'each was made again');
    assert.ok(texts(pane.render()).length > 5);
    const made = { ...pane.parts };
    cx.tick(2);
    assert.deepEqual(Object.keys(pane.parts).filter((key) => pane.parts[key] !== made[key]), [], 'a live one is kept');
  }
});
