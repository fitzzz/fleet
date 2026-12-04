import vm from 'node:vm';
import { parseScript } from './meta.mjs';

// Runs inside the script's context. `host` stays in this closure: the script only ever sees
// functions and values of its own realm, so it has no route to host Function or process.
const BOOTSTRAP = `(function (host, argsJson) {
  'use strict';
  const { parse, stringify } = JSON;
  const { then } = Promise.prototype;
  const MAX_ITEMS = 4096;

  for (const name of ['ShadowRealm', 'WebAssembly', 'FinalizationRegistry', 'WeakRef', 'Atomics',
    'SharedArrayBuffer', 'queueMicrotask', 'Temporal', 'eval', 'Function']) {
    delete globalThis[name];
  }

  const unavailable = (what) => () => {
    throw new Error(what + ' unavailable in workflow scripts (breaks resume)');
  };
  const RealDate = Date;
  function SafeDate(...values) {
    if (!new.target) unavailable('Date()')();
    if (values.length === 0) unavailable('new Date()')();
    return Reflect.construct(RealDate, values, new.target);
  }
  SafeDate.prototype = RealDate.prototype;
  RealDate.prototype.constructor = SafeDate;
  SafeDate.UTC = RealDate.UTC;
  SafeDate.parse = RealDate.parse;
  SafeDate.now = unavailable('Date.now()');
  Math.random = unavailable('Math.random()');

  // With no date these read the clock. Getting format gives a bound function, as the real one does.
  const dateFormat = Intl.DateTimeFormat.prototype;
  const realFormat = Object.getOwnPropertyDescriptor(dateFormat, 'format').get;
  const realParts = dateFormat.formatToParts;
  Object.defineProperty(dateFormat, 'format', {
    configurable: true,
    get() {
      const bound = realFormat.call(this);
      return (date) => (date === undefined ? unavailable('Intl.DateTimeFormat().format() with no date')() : bound(date));
    },
  });
  dateFormat.formatToParts = function formatToParts(date) {
    if (date === undefined) unavailable('Intl.DateTimeFormat().formatToParts() with no date')();
    return realParts.call(this, date);
  };

  const show = (value) => {
    try {
      if (typeof value === 'string') return value;
      if (value instanceof Error) return value.message;
      const text = stringify(value);
      return text === undefined ? String(value) : text;
    } catch {
      return '[unprintable]';
    }
  };
  const failText = (e) => {
    try {
      return (e && e.stack) || String(e);
    } catch {
      return 'unprintable error';
    }
  };

  // Which errors came from an agent that failed, rather than from the script's own code.
  const agentErrors = new WeakSet();
  const agentError = (message) => {
    const e = new Error(message);
    agentErrors.add(e);
    return e;
  };

  // FNV-1a over the seed's text, then mulberry32 and Fisher-Yates: the same order for the same seed,
  // on every machine and every launch.
  const { imul, floor } = Math;
  const shuffle = (items, seed) => {
    if (!Array.isArray(items)) throw new TypeError('shuffle() takes an array, then a seed');
    if (typeof seed !== 'number' && typeof seed !== 'string') throw new TypeError('shuffle(): seed must be a number or a string');
    const text = String(seed);
    let state = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) state = imul(state ^ text.charCodeAt(i), 16777619);
    const next = () => {
      state = (state + 0x6d2b79f5) | 0;
      let t = imul(state ^ (state >>> 15), 1 | state);
      t = (t + imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const out = items.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = floor(next() * (i + 1));
      const held = out[i];
      out[i] = out[j];
      out[j] = held;
    }
    return out;
  };

  const call = (prompt, opts, detail) => new Promise((resolve, reject) => {
    if (typeof prompt !== 'string') throw new TypeError('agent() prompt must be a string');
    let json;
    try {
      json = stringify(opts === undefined ? {} : opts);
    } catch (e) {
      throw new TypeError('agent() opts must be JSON: ' + e.message);
    }
    host.agent(prompt, json, detail,
      (text) => resolve(parse(text)),
      (message, failed) => reject(failed ? agentError(message) : new Error(message)));
  });

  const fanOut = (kind, count, work) => {
    const fork = host.fork(kind, count);
    const runs = [];
    for (let i = 0; i < count; i++) runs.push(host.inSlot(fork, i, () => work(i)));
    return Promise.all(runs).then((results) => {
      host.join(fork);
      return results;
    });
  };

  const parallel = async (thunks) => {
    if (!Array.isArray(thunks)) throw new TypeError('parallel() takes an array of functions');
    if (thunks.length > MAX_ITEMS) throw new RangeError('parallel(): more than ' + MAX_ITEMS + ' items');
    thunks.forEach((thunk, i) => {
      if (typeof thunk !== 'function') throw new TypeError('parallel(): element ' + i + ' is not a function; pass () => agent(...)');
    });
    return fanOut('parallel', thunks.length, async (i) => {
      try {
        return await thunks[i]();
      } catch (e) {
        host.failure('parallel[' + i + ']', show(e), agentErrors.has(e));
        return null;
      }
    });
  };

  const pipeline = async (items, ...stages) => {
    if (!Array.isArray(items)) throw new TypeError('pipeline() takes an array of items, then stage functions');
    if (items.length > MAX_ITEMS) throw new RangeError('pipeline(): more than ' + MAX_ITEMS + ' items');
    stages.forEach((stage, i) => {
      if (typeof stage !== 'function') throw new TypeError('pipeline(): stage ' + i + ' is not a function');
    });
    return fanOut('pipeline', items.length, async (i) => {
      let value = items[i];
      for (const stage of stages) {
        try {
          value = await stage(value, items[i], i);
        } catch (e) {
          host.failure('pipeline[' + i + ']', show(e), agentErrors.has(e));
          return null;
        }
        if (value === null) return null;
      }
      return value;
    });
  };

  const log = (...values) => host.log(values.map(show).join(' '));
  const api = {
    agent: (prompt, opts) => call(prompt, opts, false),
    agentDetail: (prompt, opts) => call(prompt, opts, true),
    parallel,
    pipeline,
    shuffle,
    failures: () => parse(host.failures()),
    report: (text) => host.report(String(text)),
    phase: (title) => host.phase(String(title)),
    log,
    args: parse(argsJson),
    budget: { total: null, spent() { return 0; }, remaining() { return Infinity; } },
    workflow() {
      throw new Error('workflow() is not available in fleet v1');
    },
    setTimeout(fn, ms, ...rest) {
      if (typeof fn !== 'function') throw new TypeError('setTimeout() takes a function');
      return host.setTimeout(() => {
        try {
          fn(...rest);
        } catch (e) {
          host.log('timer callback threw: ' + show(e));
        }
      }, Number(ms) || 0);
    },
    clearTimeout: (id) => host.clearTimeout(Number(id)),
    console: { log, info: log, warn: log, error: log, debug: log },
    Date: SafeDate,
  };
  for (const name of Object.keys(api)) {
    Object.defineProperty(globalThis, name, { value: api[name], writable: true, configurable: true, enumerable: false });
  }

  return (promise) => {
    then.call(promise, (value) => {
      let text;
      try {
        text = stringify(value);
      } catch (e) {
        host.done(null, 'the script returned a value that is not JSON: ' + e.message);
        return;
      }
      host.done(text === undefined ? 'null' : text, null);
    }, (e) => host.done(null, failText(e)));
  };
})`;

export function compileScript(source, filename) {
  const { exportStart } = parseScript(source);
  const code = source.slice(0, exportStart) + '      ' + source.slice(exportStart + 'export'.length);
  const body = code.startsWith('#!') ? `//${code}` : code;
  // Same first line as the source, so stack traces carry the author's line numbers.
  return new vm.Script(`(async () => {"use strict";${body}\n})()`, { filename });
}

// host: agent(prompt, optsJson, detail, resolve, reject), fork, inSlot, join, failure, phase,
// log, setTimeout, clearTimeout, done(json, error). None of them may throw into the script.
export function runInSandbox(source, host, { args = null, filename = 'workflow.js' } = {}) {
  const script = compileScript(source, filename);
  // A null-prototype sandbox: with a plain object, this.constructor would be host Object.
  const context = vm.createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false } });
  const settle = vm.runInContext(BOOTSTRAP, context)(host, JSON.stringify(args ?? null));
  settle(script.runInContext(context));
}
