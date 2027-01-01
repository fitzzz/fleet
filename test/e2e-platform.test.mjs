// What differs between Linux and macOS, through a whole run (D170): folder events with no file name, a system that does not
// say what a tool does, and a Mac kept awake.
import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { META, enginePid, finished, hcWrapper, launch, onMacos, project, promptFor, returns, rowWhen, turn, until } from './harness.mjs';
import { processes } from '../src/platform/index.mjs';

const TIMEOUT = { timeout: 120000 };
const lit = (value) => JSON.stringify(value);
// The engine's environment is herdr-core's, so a setting for it goes onto the command line fleet starts it with.
const engineWith = (p, ...settings) => ({ env: { FLEET_HC: hcWrapper(p, `for word; do
  shift
  set -- "$@" "$word"
  if [ "$word" = env ] && [[ " $* " == *' fleet.role=engine '* ]]; then set -- "$@" ${settings.map((setting) => JSON.stringify(setting)).join(' ')}; fi
done`) } });
// macOS's code, over this folder's stand-ins for its programs.
const macosTools = (p) => {
  if (onMacos) return [];
  const root = p.scratch('tools');
  mkdirSync(root, { recursive: true });
  symlinkSync(join(import.meta.dirname, 'macos'), join(root, 'macos'));
  return [`FLEET_TEST_ROOT=${root}`];
};
const logged = (state, pattern) => state.logs.some(({ message }) => pattern.test(message));

for (const [how, query, env] of [['no file names in folder events', '', () => []], ['folder events that never come', '?missed', macosTools]]) test(`with ${how}: a helper is asked, a result taken, a fifth invalid return ended, and a stop heard`, TIMEOUT, async () => {
  const p = project({ vendors: true });
  const invalid = Array.from({ length: 5 }, () => ({ return: { wrong: 1 } }));
  const schema = { type: 'object', required: ['right'], properties: { right: { type: 'number' } } };
  const launched = await launch(p, `${META()}
const [answer, plain, bad] = await parallel([
  () => agent(${lit(promptFor(turn({ askHelpers: [{ steps: returns('from the helper') }], returnAnswers: true })))}, { label: 'asker', helpers: true }),
  () => agent(${lit(promptFor(returns('a plain answer')))}, { label: 'plain' }),
  () => agent(${lit(promptFor([{ status: 'working' }, ...invalid, { sleep: 600000 }]))}, { label: 'bad', schema: ${lit(schema)} }).catch((e) => e.message),
]);
log(JSON.stringify([answer, plain, bad]));
return await agent(${lit(promptFor([{ status: 'working' }, { freeze: true }]))}, { label: 'last' });`, [], engineWith(p, `NODE_OPTIONS=--import=${pathToFileURL(join(import.meta.dirname, 'nameless-watch.mjs')).href}${query}`, ...env(p)));
  await rowWhen(launched, 4, 'working');
  await p.run(['stop', launched.runId]);
  const { result, state } = await finished(launched);
  assert.equal(result.status, 'killed');
  const said = JSON.parse(state.logs.map(({ message }) => message).find((message) => message.startsWith('["')));
  assert.equal(said[0], 'from the helper');
  assert.equal(said[1], 'a plain answer');
  assert.match(said[2], /no valid return after 5 invalid returns/);
});

test('a silent tool is left alone while the system does not say what runs under it', TIMEOUT, async () => {
  const p = project({ vendors: true });
  // macOS's code over a ps that never answers.
  const blind = p.scratch('blind');
  mkdirSync(join(blind, 'macos'), { recursive: true });
  writeFileSync(join(blind, 'macos', 'ps'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  for (const name of ['lsof', 'caffeinate', 'sandbox-exec']) symlinkSync(join(import.meta.dirname, 'macos', name), join(blind, 'macos', name));
  const silent = [{ status: 'idle' }, { status: 'working' }, { toolOpen: 'a' }, { sleep: 5000 }, { toolClose: 'a' }, { return: 'tool finished' }, { status: 'done' }, { status: 'idle' }];
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(silent))}, { stallMs: 60000, toolStallMs: 1000 });`, [], engineWith(p, `FLEET_TEST_ROOT=${blind}`));
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'tool finished');
  assert.equal(state.agents[0].attempt, 1);
});

test('a run keeps a Mac awake until it ends, unless the config says not to', { ...TIMEOUT, skip: !onMacos && 'Linux keeps itself awake' }, async () => {
  const working = `${META()}return await agent(${lit(promptFor([{ status: 'working' }, { sleep: 1500 }, { return: 'x' }, { status: 'done' }]))});`;
  const awake = (launched) => {
    const look = processes();
    return look.childrenOf(enginePid(launched)).filter((pid) => look.argsOf(pid).includes('-w') && look.argsOf(pid).includes(String(enginePid(launched))));
  };
  const p = project();
  const launched = await launch(p, working);
  const [pid] = await until(() => { const found = awake(launched); return found.length && found; }, 'caffeinate to start');
  const { state } = await finished(launched);
  assert.ok(logged(state, /^Keeping this Mac awake until the run ends/));
  await until(() => !processes().argsOf(pid).includes('-w'), 'caffeinate to end with the run');
  const off = await finished(await launch(project({ config: { keepAwake: false } }), working));
  assert.ok(!logged(off.state, /awake/));
});
