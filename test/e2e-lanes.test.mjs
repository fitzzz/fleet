// Lanes and keys (D79): each start journals the key its key was chained from, shown on its row too; and two async
// functions calling agent() on one lane, whose keys then depend on timing, are flagged once, never stopped.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { META, finished, launch, project, promptFor, readJournal, returns, turn } from './harness.mjs';

const TIMEOUT = { timeout: 180000 };
const lit = (value) => JSON.stringify(value);
const FLAG = /^flagged: calls from concurrent async functions share one lane, so their keys depend on timing and a resume re-runs them; run each through parallel\(\)\/pipeline\(\)/;
// Two units of work, each two calls in a row; the second unit's first call is slow, so the first unit's second call
// comes while it is still running.
const UNITS = `const unit = async (n, slow) => {
  await agent(slow ? ${lit(promptFor(turn({ sleep: 2500 }, { return: 'slow' })))} : ${lit(promptFor(returns('quick')))}, { label: 'first' + n });
  return agent(${lit(promptFor(returns('done')))} + ' ' + n, { label: 'second' + n });
};`;

test('lanes: two async functions calling agent() on the top-level lane are flagged once, naming the two calls', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const launched = await launch(p, `${META()}${UNITS}
return await Promise.all([unit(1, false), unit(2, true)]);`);
  const { result, state } = await finished(launched);
  assert.deepEqual(result.value, ['done', 'done']);
  const flags = state.logs.filter((l) => FLAG.test(l.message));
  assert.equal(flags.length, 1, JSON.stringify(state.logs));
  assert.match(flags[0].message, /\("first2" was not settled when "second1" was called\)$/);
});

test('lanes: the same units through parallel(), or calls made in one stretch, are not flagged', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const launched = await launch(p, `${META()}${UNITS}
const both = await parallel([() => unit(1, false), () => unit(2, true)]);
const many = await Promise.all([1, 2, 3].map((n) => agent(${lit(promptFor(returns('m')))} + ' ' + n, { label: 'many' + n })));
return [both, many];`);
  const { result, state } = await finished(launched);
  assert.deepEqual(result.value, [['done', 'done'], ['m', 'm', 'm']]);
  assert.ok(!state.logs.some((l) => FLAG.test(l.message)), JSON.stringify(state.logs));
});

test('lanes: each start journals the key its own was chained from, and swarm status --json shows it per row', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const launched = await launch(p, `${META()}await agent(${lit(promptFor(returns('a')))}, { label: 'a' });
return await agent(${lit(promptFor(returns('b')))}, { label: 'b' });`);
  await finished(launched);
  const starting = readJournal(launched.runDir).filter((r) => r.type === 'starting');
  const [a, b] = starting;
  assert.equal(a.lanePrev, '', 'the first call on the top-level lane chains from nothing');
  assert.equal(b.lanePrev, a.key);
  const view = JSON.parse((await p.run(['status', launched.runId, '--json'])).stdout);
  assert.deepEqual(view.agents.map((row) => row.lanePrev), ['', a.key]);
});
