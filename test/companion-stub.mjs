// Stands in for the Herdr app's "herdr", "gpui-kit" and "gpui-base" modules when a Companion mod is
// loaded under node (test/companion-hooks.mjs maps them here). Every herdr call goes to
// globalThis.herdrStub, which a test fills in. An element records its children, id and click handler,
// so a test can read the text a mod would draw and press its buttons.

const h = (name) => (...args) => {
  const fn = globalThis.herdrStub?.[name];
  if (!fn) throw new Error(`herdr.${name} is not stubbed`);
  return fn(...args);
};
export const exec = h('exec');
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

function element(tag) {
  const node = { tag, kids: [], elementId: null, onClick: null };
  const proxy = new Proxy(node, {
    get(target, key) {
      if (key in target) return target[key];
      if (typeof key === 'symbol') return undefined;
      if (key === 'child') return (c) => { if (c !== null && c !== undefined) target.kids.push(c); return proxy; };
      if (key === 'children') return (cs) => { target.kids.push(...cs.filter((c) => c !== null && c !== undefined)); return proxy; };
      if (key === 'when') return (cond, f) => (cond ? f(proxy) : proxy);
      if (key === 'id') return (id) => { target.elementId = id; return proxy; };
      if (key === 'on_click') return (f) => { target.onClick = f; return proxy; };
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

// Every string a drawn tree shows, in order.
export const texts = (node) => (typeof node === 'string' || typeof node === 'number' ? [String(node)] : (node?.kids ?? []).flatMap(texts));
// The element with this id, or null.
export const byId = (node, id) => (node?.elementId === id ? node : (node?.kids ?? []).reduce((found, k) => found ?? byId(k, id), null));
