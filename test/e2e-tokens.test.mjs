// Tokens and time on each row and for the run (D51), as Claude Code's workflow view has them, read from the
// fake agent's real-format transcripts.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { META, finished, launch, project, promptFor, returns, turn } from './harness.mjs';

const TIMEOUT = { timeout: 180000 };
const lit = (value) => JSON.stringify(value);

test('each row has its own tokens, an asker\'s without its helper\'s; the run adds them all up, in state, result and end message', TIMEOUT, async () => {
  const p = project({ vendors: true });
  // The fake Claude's replies have 3 input tokens; the fake Codex's count has 9 and adds up its output.
  const helper = { steps: returns('found', { say: 'reading', tokens: 40 }) };
  const launched = await launch(p, `${META()}
return await parallel([
  () => agent(${lit(promptFor(turn({ say: 'asking', tokens: 100 }, { askHelpers: [helper], returnAnswers: true })))}, { profile: 'cl', label: 'asker', helpers: true }),
  // Codex's rollout is found by its process, at the first look a second in, so this one stays that long.
  () => agent(${lit(promptFor(returns('x', { say: 'done', tokens: 500 }, { sleep: 1500 })))}, { profile: 'cx', label: 'cx' }),
]);`);
  const { result, state } = await finished(launched);
  assert.deepEqual(result.value, ['found', 'x']);
  const tokens = Object.fromEntries(state.agents.map((a) => [a.label, a.tokens]));
  assert.deepEqual(tokens, { asker: 103, cx: 509, 'asker/helper-1': 43 });
  assert.equal(state.tokens, 655);
  assert.equal(result.usage.tokens, 655);
  assert.match(readFileSync(join(launched.runDir, 'end.txt'), 'utf8'), /<usage agents="3" done="3" tokens="655" duration_ms="\d+"\/>/);
  for (const a of state.agents) assert.ok(a.firstStartedAt && a.firstStartedAt <= a.startedAt && a.endedAt >= a.startedAt, a.label);
});

test('tokens of an agent that started over add up across its conversations; its time counts from its first start', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const stuck = [{ status: 'idle' }, { status: 'working' }, { say: 'working on it', tokens: 60 }, { freeze: true }];
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor({ attempts: { 1: stuck, 2: returns('second', { say: 'again', tokens: 10 }) } }))}, { profile: 'cl', stallMs: 400 });`);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'second');
  const [row] = state.agents;
  assert.equal(row.attempt, 2);
  assert.equal(row.tokens, 63 + 13);
  assert.ok(row.firstStartedAt < row.startedAt, 'the second attempt started later than the first');
});

test('a row with no transcript has no tokens, and the run none either: blank, never a false zero', TIMEOUT, async () => {
  const p = project();
  const { result, state } = await finished(await launch(p, `${META()}return await agent(${lit(promptFor(returns('plain')))});`));
  assert.equal(state.agents[0].tokens, null);
  assert.equal(state.tokens, null);
  assert.equal(result.usage.tokens, null);
  assert.doesNotMatch(readFileSync(join(p.runsRoot, state.runId, 'end.txt'), 'utf8'), /tokens=/);
});
