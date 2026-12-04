// Stands in for the Herdr app's "herdr", "gpui-kit" and "gpui-base" modules when a Companion mod is
// loaded under node (test/companion-hooks.mjs maps them here). Every herdr call goes to
// globalThis.herdrStub, which a test fills in. An element records its children, id and click handler,
// so a test can read the text a mod would draw and press its buttons, and its text size and colour, and its
// on_size_change handler (onSize), which a test calls as the app does after a layout.

const h = (name) => (...args) => {
  const fn = globalThis.herdrStub?.[name];
  if (!fn) throw new Error(`herdr.${name} is not stubbed`);
  return fn(...args);
};
export const exec = h('exec');
export const home = h('home');
export const hc = h('hc');
export const readTextFile = h('readTextFile');
export const watchFolder = h('watchFolder');
export const panes = h('panes');
export const terminals = h('terminals');
export const spaces = h('spaces');
export const focused = h('focused');
export const props = h('props');
export const run = h('run');
export const theme = h('theme');
export const settings = h('settings');
export const shared = h('shared');
export const setShared = h('setShared');
export const nextCommand = h('nextCommand');
export const notify = h('notify');
export const layout = h('layout');
export const closeOverlay = h('closeOverlay');

export class View {}

// How many elements have been built, for tests that count a render's work.
export const made = { elements: 0 };

// A retained nested view, as gpui-kit's cx.new makes one: init runs once, and render runs again only after
// cx.notify(entity) or set_props(). Every draw in between shows the description it last built. It is a node
// whose one child is that description, so texts(), byId() and click() reach inside it; renders counts its renders.
export function retained(Class, props, cx) {
  const view = new Class(props);
  view.init?.(props, cx);
  let drawn = null;
  let stale = true;
  return {
    retained: true,
    renders: 0,
    get kids() {
      if (stale) {
        drawn = view.render(cx);
        stale = false;
        this.renders++;
      }
      return [drawn];
    },
    invalidate() {
      stale = true;
    },
    set_props(p) {
      view.update?.(p);
      stale = true;
    },
    release: () => true,
  };
}

function element(tag) {
  made.elements++;
  const node = { tag, kids: [], elementId: null, onClick: null, onSize: null, textSize: null, textColor: null, width: null, tip: null };
  const proxy = new Proxy(node, {
    get(target, key) {
      if (key in target) return target[key];
      if (typeof key === 'symbol') return undefined;
      if (key === 'child') return (c) => { if (c !== null && c !== undefined) target.kids.push(c); return proxy; };
      if (key === 'children') return (cs) => { target.kids.push(...cs.filter((c) => c !== null && c !== undefined)); return proxy; };
      if (key === 'when') return (cond, f) => (cond ? f(proxy) : proxy);
      if (key === 'id') return (id) => { target.elementId = id; return proxy; };
      if (key === 'on_click') return (f) => { target.onClick = f; return proxy; };
      if (key === 'on_size_change') return (f) => { target.onSize = f; return proxy; };
      if (key === 'text_size') return (px) => { target.textSize = px; return proxy; };
      if (key === 'text_color') return (color) => { target.textColor = color; return proxy; };
      if (key === 'w') return (px) => { target.width = px; return proxy; };
      if (key === 'tooltip') return (text) => { target.tip = text; return proxy; };
      return () => proxy;
    },
  });
  return proxy;
}
export const div = () => element('div');
export const image = () => element('image');
export const svg = () => element('svg');
export const v_flex = () => element('v_flex');
export const h_flex = () => element('h_flex');
// gpui-base's lazy list. The app asks for the items on screen; here the items in herdrStub.listRange ({ start, end }, as a
// test scrolls it) are asked for each time the tree is read, and every item without one, so texts(), byId() and click()
// reach all of them. sizes are the heights the list was told.
export function v_virtual_list(id, count, sizes, _key, render) {
  const node = { tag: 'list', elementId: id, onClick: null, onSize: null, textSize: null, textColor: null, width: null, tip: null, sizes,
    get kids() {
      const { start = 0, end = count } = globalThis.herdrStub?.listRange ?? {};
      return render({ start: Math.min(start, count), end: Math.min(end, count) });
    } };
  const proxy = new Proxy(node, { get: (target, key) => (key in target ? target[key] : typeof key === 'symbol' ? undefined : () => proxy) });
  return proxy;
}
export const InputState = { new: () => ({ on() {}, focus() {} }) };
export const Input = { new: () => element('input') };
export const Scrollbar = { vertical: () => element('scrollbar') };

// The retained view whose handler is running, while click() or resize() runs one; null is the mod's own view. In herdr-app
// cx.notify() with no target draws the view whose call is running, even through the cx a mod kept from init (measured,
// 2026-11-11: the fleet panel's kept cx, used in an on_size_change handler inside one of its Parts, drew that Part and not
// the panel; a click handler is inferred to be the same), so a test's cx.notify() reads this.
export const calling = { view: null };
// The innermost retained view on a path from the root.
const viewOf = (path) => path.findLast((node) => node.retained) ?? null;

// Every string a drawn tree shows, in order.
export const texts = (node) => (typeof node === 'string' || typeof node === 'number' ? [String(node)] : (node?.kids ?? []).flatMap(texts));
// The element with this id, or null.
export const byId = (node, id) => (node?.elementId === id ? node : (node?.kids ?? []).reduce((found, k) => found ?? byId(k, id), null));
// The elements from the root down to the one with this id, or null.
const pathTo = (node, id) => {
  if (node?.elementId === id) return [node];
  for (const k of node?.kids ?? []) {
    const below = pathTo(k, id);
    if (below) return [node, ...below];
  }
  return null;
};
// A click on the element with this id, bubbling up as GPUI's does: its own on_click first, then each
// enclosing one's, until a handler calls cx.stop_propagation().
export function click(root, id, cx) {
  const path = pathTo(root, id);
  if (!path) throw new Error(`no element ${id}`);
  let stopped = false;
  const event = { ...cx, stop_propagation: () => { stopped = true; } };
  calling.view = viewOf(path);
  try {
    for (const node of path.reverse()) {
      if (node.onClick) node.onClick(null, event);
      if (stopped) break;
    }
  } finally {
    calling.view = null;
  }
}

// The element with this id laid out at a new size: its on_size_change handler, as the app calls it after a layout.
export function resize(root, id, size, cx) {
  const path = pathTo(root, id);
  if (!path) throw new Error(`no element ${id}`);
  calling.view = viewOf(path);
  try {
    path.at(-1).onSize(size, cx);
  } finally {
    calling.view = null;
  }
}
