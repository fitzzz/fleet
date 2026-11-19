import { createHash } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';

const sha256 = (...parts) => {
  const hash = createHash('sha256');
  parts.forEach((part, i) => {
    if (i) hash.update('\0');
    hash.update(part);
  });
  return hash.digest('hex');
};

export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export function canonicalOpts(opts, resolved) {
  return canonicalJson({
    schema: opts.schema,
    isolation: opts.isolation,
    sandbox: opts.sandbox,
    cwd: opts.cwd,
    runner: resolved.runner,
    model: resolved.model,
    effort: resolved.effort,
    tier: resolved.tier,
    permissions: resolved.permissions === 'bypass' ? 'bypass' : undefined,
    readOnly: opts.readOnly ? true : undefined,
    helper: opts.helper ? true : undefined,
  });
}

export const agentKey = (prev, prompt, canonical) => `h1:${sha256(prev, prompt, canonical)}`;

// A helper's key (D51, D53): chained from its asker's key, in a space of its own (helper: true), so it never equals
// the key of the script call that follows the asker in its lane. Its folder is the asker's own cwd option, not the
// folder it spawned in: the asker's key already holds its cwd and isolation, and a worktree's path holds an index.
export const helperKey = (askerKey, question, askerCwd, resolved) => agentKey(askerKey, question, canonicalOpts({ cwd: askerCwd, readOnly: true, helper: true }, resolved));

const newLane = (prev, parent) => ({ prev, diverged: false, perturbedAt: -1, forks: [], parent });

// A lane is the chain of keys along one line of the script's execution. parallel() and
// pipeline() give each slot its own lane so a key depends on script position, never on
// which sibling finished first.
export class Lanes {
  #als = new AsyncLocalStorage();
  #root = newLane('', null);

  current() {
    return this.#als.getStore() ?? this.#root;
  }

  isDiverged(lane) {
    for (let l = lane; l; l = l.parent) if (l.diverged) return true;
    return false;
  }

  // Journal position of the newest replaced result this lane has built on. A result older than
  // that was computed from what it replaced.
  perturbedAt(lane) {
    let newest = -1;
    for (let l = lane; l; l = l.parent) newest = Math.max(newest, l.perturbedAt);
    return newest;
  }

  fork(kind, count) {
    const parent = this.current();
    const start = parent.prev;
    parent.prev = sha256(start, kind, 'fork');
    const slots = [];
    for (let i = 0; i < count; i++) slots.push(newLane(sha256(start, kind, `slot:${i}`), parent));
    const fork = { kind, parent, slots, settled: false };
    // Each slot knows its fork, so agents started at once in it can be counted (D138's fan-out flag).
    for (const slot of slots) slot.fork = fork;
    parent.forks.push(fork);
    return fork;
  }

  runSlot(fork, i, fn) {
    return this.#als.run(fork.slots[i], fn);
  }

  // Tails enter the parent's chain in fork order, so which fork settled first changes no key.
  // Divergence passes up at once: a call made after this fork may depend on it.
  join(fork) {
    const { parent, slots } = fork;
    if (slots.some((s) => s.diverged)) parent.diverged = true;
    for (const s of slots) parent.perturbedAt = Math.max(parent.perturbedAt, s.perturbedAt);
    fork.settled = true;
    while (parent.forks[0]?.settled) {
      const landing = parent.forks.shift();
      parent.prev = sha256(parent.prev, ...landing.slots.map((s) => s.prev));
    }
  }
}
