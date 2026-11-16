// Phases opened only by their agents' phase option (D92): run wf_e8d0aa698c52's script tagged its check agents
// phase: 'Check' inside phase('Gather') and never called phase('Check'), so Check showed running until the run ended.
// Now a phase the script has moved past is done once all its own agents have settled.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { META, finished, launch, project, promptFor, readState, returns, until } from './harness.mjs';

const TIMEOUT = { timeout: 180000 };
const lit = (value) => JSON.stringify(value);
const states = (launched) => Object.fromEntries((readState(launched.runDir)?.phases ?? []).map((p) => [p.title, p.state]));

test('phases: one opened only by its agents is done once the script moves on and its agents have settled', TIMEOUT, async () => {
  const p = project();
  const gate = p.scratch('merge-gate');
  const launched = await launch(p, `${META()}phase('Gather');
await agent(${lit(promptFor(returns('g')))}, { label: 'gather', phase: 'Gather' });
await parallel([1, 2].map((n) => () => agent(${lit(promptFor(returns('c')))} + ' ' + n, { label: 'check' + n, phase: 'Check' })));
phase('Merge');
return await agent(${lit(promptFor(returns('m', { waitFile: gate })))}, { label: 'merge', phase: 'Merge' });`);
  await until(() => states(launched).Merge === 'running', 'Merge to start');
  const { Gather, Check, Merge } = states(launched);
  assert.deepEqual({ Gather, Check, Merge }, { Gather: 'done', Check: 'done', Merge: 'running' });
  writeFileSync(gate, '');
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'm');
  assert.deepEqual(state.phases.filter((x) => ['Gather', 'Check', 'Merge'].includes(x.title)).map((x) => [x.title, x.state]), [['Gather', 'done'], ['Check', 'done'], ['Merge', 'done']]);
});

test('phases: one whose agents still work when the script moves on stays running until they settle', TIMEOUT, async () => {
  const p = project();
  const checkGate = p.scratch('check-gate');
  const mergeGate = p.scratch('merge-gate');
  const launched = await launch(p, `${META()}phase('Gather');
const checking = agent(${lit(promptFor(returns('c', { waitFile: checkGate })))}, { label: 'check', phase: 'Check' });
phase('Merge');
const merged = agent(${lit(promptFor(returns('m', { waitFile: mergeGate })))}, { label: 'merge', phase: 'Merge' });
return [await checking, await merged];`);
  await until(() => readState(launched.runDir)?.agents?.length === 2 && states(launched).Merge === 'running', 'both agents to start');
  assert.equal(states(launched).Check, 'running', 'its agent is still at work');
  writeFileSync(checkGate, '');
  await until(() => states(launched).Check === 'done', 'Check to close once its agent returned');
  assert.equal(states(launched).Merge, 'running');
  writeFileSync(mergeGate, '');
  const { result } = await finished(launched);
  assert.deepEqual(result.value, ['c', 'm']);
});

test('phases: in a script that never calls phase(), one opened by its agents stays running until the end, without flicker', TIMEOUT, async () => {
  const p = project();
  const gate = p.scratch('gate');
  const launched = await launch(p, `${META()}await agent(${lit(promptFor(returns('a')))}, { label: 'first', phase: 'Check' });
return await agent(${lit(promptFor(returns('b', { waitFile: gate })))}, { label: 'second' });`);
  await until(() => readState(launched.runDir)?.agents?.length === 2, 'the second agent to start');
  assert.equal(states(launched).Check, 'running');
  writeFileSync(gate, '');
  const { state } = await finished(launched);
  assert.equal(state.phases.find((x) => x.title === 'Check').state, 'done');
});

// D126: a declared phase the run never took is skipped when the run ends, in state.json and result.json; while it runs
// it stays pending, as the script may still reach it.
test('phases: a declared phase still pending when the run ends is skipped, in state.json and result.json', TIMEOUT, async () => {
  const p = project();
  const gate = p.scratch('gate');
  const launched = await launch(p, `${META()}phase('Two');
return await agent(${lit(promptFor(returns('t', { waitFile: gate })))}, { label: 'two' });`);
  await until(() => states(launched).Two === 'running', 'Two to start');
  assert.equal(states(launched).One, 'pending', 'pending while the run lives');
  writeFileSync(gate, '');
  const { result, state } = await finished(launched);
  assert.deepEqual(state.phases.map((x) => [x.title, x.state]), [['One', 'skipped'], ['Two', 'done']]);
  assert.deepEqual(result.phases, [{ index: 0, title: 'One', state: 'skipped' }, { index: 1, title: 'Two', state: 'done' }]);
});
