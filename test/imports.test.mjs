// What `fleet` loads on every call. Every agent's `fleet return` and every lead's `fleet status` load src/cli.mjs, so a
// half-edited Fleet in the live checkout must not be able to stop them (AGENTS.md, 2026-11-11): nothing cli.mjs imports,
// directly or through another module, is agents.mjs (Astra council plan, step 1.3). Only the run process needs it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { test } from 'node:test';

const ROOT = join(import.meta.dirname, '..');
const STATIC = /^(?:import|export)\s[^;]*?\sfrom\s+'(\.{1,2}\/[^']+)'/gm;

function staticImports(file, seen = new Map()) {
  if (seen.has(file)) return seen;
  seen.set(file, null);
  for (const m of readFileSync(file, 'utf8').matchAll(STATIC)) {
    const target = resolve(dirname(file), m[1]);
    if (!seen.has(target)) seen.set(target, file);
    staticImports(target, seen);
  }
  return seen;
}

test('fleet\'s CLI does not load agents.mjs, directly or through another module', () => {
  const graph = staticImports(join(ROOT, 'src', 'cli.mjs'));
  const agents = join(ROOT, 'src', 'agents.mjs');
  assert.ok(graph.has(join(ROOT, 'src', 'config.mjs')) && graph.has(join(ROOT, 'src', 'brief.mjs')), 'the walk follows imports');
  assert.equal(graph.has(agents), false, `cli.mjs reaches agents.mjs through ${relative(ROOT, graph.get(agents) ?? '')}`);
});

test('the run process still loads it', () => {
  assert.ok(staticImports(join(ROOT, 'src', 'engine.mjs')).has(join(ROOT, 'src', 'agents.mjs')));
});
