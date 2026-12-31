// Run folders made by swarm before item 1 moved code out of agents.mjs (Astra council plan, step 1.1), resumed by the
// code of now: a completed run starts no agent, and a run cut off with one agent in flight starts only that one. The
// folders in test/fixtures/replay/ were made once with fake agents; only the machine's paths are filled in here.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { pidNamespace } from '../src/platform/index.mjs';
import { finished, project, startedSinceResume, statesOf } from './harness.mjs';

const TIMEOUT = { timeout: 180000 };
const FIXTURE = join(import.meta.dirname, 'fixtures', 'replay');
const made = JSON.parse(readFileSync(join(FIXTURE, 'made.json'), 'utf8'));

function install(p, name) {
  const runId = made.runs[name];
  const fill = {
    '<PROJECT>': p.dir,
    '<TESTROOT>': process.env.FLEET_TEST_ROOT,
    '<PKG_ROOT>': join(import.meta.dirname, '..'),
    '<HC>': execFileSync('sh', ['-c', 'command -v hc'], { encoding: 'utf8' }).trim(),
    '<PIDNS>': pidNamespace(),
  };
  const from = join(FIXTURE, name);
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) {
        walk(path);
        continue;
      }
      let text = readFileSync(path, 'utf8');
      for (const [word, value] of Object.entries(fill)) text = text.split(word).join(value);
      const to = join(p.runsRoot, runId, relative(from, path));
      mkdirSync(join(to, '..'), { recursive: true });
      writeFileSync(to, text);
    }
  };
  walk(from);
  return { runId, runDir: join(p.runsRoot, runId) };
}

async function resume(p, runId) {
  const out = await p.run(['resume', runId]);
  assert.equal(out.code, 0, out.stderr);
  return JSON.parse(out.stdout);
}

test('replay: a completed run from before the moves resumes with every call cached and no agent started', TIMEOUT, async () => {
  const p = project({ legacyPaths: true });
  const { runId, runDir } = install(p, 'completed');
  const before = JSON.parse(readFileSync(join(runDir, 'result.json'), 'utf8'));
  const again = await resume(p, runId);
  assert.equal(again.runId, runId);
  const second = await finished(again);
  assert.equal(second.result.status, 'completed');
  assert.deepEqual(second.result.value, before.value);
  assert.deepEqual(startedSinceResume(second.journal), []);
  assert.deepEqual(statesOf(second.state), { a: 'cached', b: 'cached', c: 'cached', d: 'cached' });
});

test('replay: a run from before the moves, cut off with one agent in flight, starts only that agent', TIMEOUT, async () => {
  const p = project({ legacyPaths: true });
  const { runId } = install(p, 'cutoff');
  // The cut-off agent waits for this file in its own folder (the run's), then returns.
  writeFileSync(join(p.work, 'gate'), 'go');
  const second = await finished(await resume(p, runId));
  assert.equal(second.result.status, 'completed');
  assert.deepEqual(second.result.value, { first: 'first', cut: 'cut', later: 'later' });
  assert.deepEqual(startedSinceResume(second.journal), ['cut']);
  assert.deepEqual(statesOf(second.state), { first: 'cached', cut: 'done', later: 'cached' });
});
