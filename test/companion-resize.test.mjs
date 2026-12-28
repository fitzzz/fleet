// The fleet pane's height (D163): it keeps a weight, asks for differences, and leaves a height the person set alone.
// A column of three panes stands in for herdr-app: pane.resize "up" trades height with the pane above.
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';

register('./companion-hooks.mjs', import.meta.url);
const { default: Companion } = await import('../ui/companion/mods/fleet/main.js');

function column({ px = false, height = 400, fleet = {}, first = false } = {}) {
  const calls = [];
  const store = { 'fleet.panes': { gone: { manual: true }, ...fleet } };
  const world = { height, width: 900, panes: ['home', 'fp', 'below'], now: 0 };
  let timers = [];
  const copies = [];
  // The mod's own box is the pane less its 34 px header.
  const report = () => copies.forEach((c) => c.report());
  globalThis.herdrStub = {
    settings: () => ({}), theme: () => ({}), spaces: () => [], props: () => ({ tab: 't1' }),
    shared: (key) => store[key], setShared: (key, value) => { store[key] = value; },
    panes: () => world.panes.map((pane) => ({ pane, tab: 't1', mod: pane === 'fp' ? 'fleet' : undefined })),
    run: (name, args) => {
      calls.push([name, args]);
      if (name === 'layout.resize' && args.weight) world.height = 300;
      if (name === 'pane.resize' && (args.direction === 'down') === first) world.height += args.px;
    },
  };
  const realNow = Date.now;
  Date.now = () => 1e12 + world.now;
  const copy = () => {
    const pane = Object.create(Companion.prototype);
    const cx = { timer: { after: (ms, f) => timers.push([world.now + ms, f]) } };
    Object.assign(pane, { cx, all: ['r1'], runs: { r1: { status: 'running' } }, wanted: null, pending: null, resizedAt: 0, resizeTimer: false, asked: null, shrunk: false, paneHeight: null, copy: copies.length + 1 });
    pane.report = () => {
      if (pane.paneHeight === world.height) return;
      pane.paneHeight = world.height;
      pane.sized(cx, world.width);
    };
    pane.show = (content) => pane.fit(content - 34, cx);
    copies.push(pane);
    return pane;
  };
  const pass = (ms) => {
    for (const end = world.now + ms; world.now < end;) {
      world.now += 50;
      report();
      const due = timers.filter(([at]) => at <= world.now);
      timers = timers.filter(([at]) => at > world.now);
      for (const [, f] of due) f();
    }
  };
  if (!px) store['fleet.panes'].fp = { weighted: true, ...store['fleet.panes'].fp };
  return { calls, store, world, copy, pass, done: () => { Date.now = realNow; } };
}
const resizes = (c) => c.calls.filter(([name]) => name === 'pane.resize').map(([, a]) => [a.direction, a.px]);

test('fleet pane: it grows by the difference and never sizes itself in px', () => {
  const c = column();
  const pane = c.copy();
  pane.show(200);
  c.pass(3000);
  assert.equal(c.world.height, 200);
  pane.show(260);
  c.pass(3000);
  assert.equal(c.world.height, 260);
  assert.deepEqual(resizes(c), [['up', -200], ['up', 60]]);
  assert.equal(c.calls.some(([, a]) => a.id === 'fp' && a.px !== undefined), false);
  assert.equal('gone' in c.store['fleet.panes'], false, 'a closed pane is forgotten');
  c.done();
});

test('fleet pane: one left in px by an older version gets a weight once, even when its height is already right', () => {
  const c = column({ px: true, height: 220 });
  const pane = c.copy();
  pane.show(220);
  c.pass(4000);
  assert.deepEqual(c.calls[0], ['layout.resize', { id: 'fp', weight: 1 }]);
  assert.equal(c.world.height, 220);
  c.pass(4000);
  assert.equal(c.calls.filter(([name]) => name === 'layout.resize').length, 1);
  c.done();
});

test('fleet pane: a height the person sets stays, through more content and a reload', () => {
  const c = column();
  const pane = c.copy();
  pane.show(200);
  c.pass(4000);
  c.world.height = 330;
  c.pass(500);
  const asked = c.calls.length;
  pane.show(450);
  c.pass(4000);
  const reloaded = c.copy();
  reloaded.show(450);
  c.pass(4000);
  assert.equal(c.world.height, 330);
  assert.equal(c.calls.length, asked);
  c.done();
});

test('fleet pane: a window resize or a new pane in the tab is not the person setting its height', () => {
  for (const change of [(w) => { w.width = 1200; }, (w) => w.panes.push('new')]) {
    const c = column();
    const pane = c.copy();
    pane.show(200);
    c.pass(4000);
    change(c.world);
    c.world.height = 180;
    c.pass(500);
    assert.equal(c.store['fleet.panes'].fp.manual, undefined);
    pane.show(300);
    c.pass(4000);
    assert.equal(c.world.height, 300);
    c.done();
  }
});

test('fleet pane: shown in two windows, it is resized once', () => {
  const c = column();
  const [a, b] = [c.copy(), c.copy()];
  a.show(200);
  b.show(200);
  c.pass(5000);
  assert.equal(c.world.height, 200);
  assert.equal(resizes(c).length, 1);
  assert.equal(c.store['fleet.panes'].fp.manual, undefined);
  c.done();
});

test('fleet pane: with nothing above it, it moves its lower border', () => {
  const c = column({ first: true });
  const pane = c.copy();
  pane.show(200);
  c.pass(5000);
  assert.equal(c.world.height, 200);
  assert.deepEqual(resizes(c), [['up', -200], ['down', -200]]);
  c.done();
});
