// What fleet launches, keys and tells an agent, pinned before item 1 moved code out of agents.mjs (Astra council plan,
// step 1.1): every vendor's argv in every mode and three custom runners, hc's run argv, resolveProfile's answers and
// errors, h1: keys, the framed prompt, terminal names and shell words. expected.json was made once by the code before
// the moves (test/fixtures/launch-contract/compute.mjs); a difference here is a change in behaviour, never a fixture
// to remake. The Fleet rename changes the command, prompts and runner settings. Launches write fleet.* labels
// and send both FLEET_* and SWARM_* environment settings. expected-macos.json holds the cases that differ on macOS (D170),
// which Linux computes in a process of its own, over the stand-ins.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { pidNamespace } from '../src/platform/index.mjs';
import { compute } from './fixtures/launch-contract/compute.mjs';
import { tempDir } from './tmp.mjs';

const PARTS = ['argv', 'hcRun', 'profiles', 'keys', 'helperKeys', 'frames'];
const fixture = (name) => join(import.meta.dirname, 'fixtures', 'launch-contract', name);
const onLinux = JSON.parse(readFileSync(fixture('expected.json'), 'utf8'));
const macosOnly = JSON.parse(readFileSync(fixture('expected-macos.json'), 'utf8'));
const onMacos = Object.fromEntries(Object.entries(onLinux).map(([part, cases]) => [part, PARTS.includes(part) ? { ...cases, ...macosOnly[part] } : cases]));
const isMacos = pidNamespace() === 'macos';
const expected = isMacos ? onMacos : onLinux;
const actual = compute();

test('launch contract: what macOS changes, and nothing else', { skip: isMacos && 'this is macOS' }, () => {
  const root = tempDir('contract-');
  symlinkSync(join(import.meta.dirname, 'macos'), join(root, 'macos'));
  const there = JSON.parse(execFileSync(process.execPath, [fixture('compute.mjs')], { encoding: 'utf8', env: { ...process.env, FLEET_TEST_ROOT: root } }));
  for (const part of PARTS) for (const name of Object.keys(onMacos[part])) assert.deepEqual(there[part][name], onMacos[part][name], `${part}: ${name}`);
});

for (const part of PARTS) {
  test(`launch contract: ${part}, case by case, as before the moves`, () => {
    assert.deepEqual(Object.keys(actual[part]), Object.keys(expected[part]));
    for (const name of Object.keys(expected[part])) assert.deepEqual(actual[part][name], expected[part][name], `${part}: ${name}`);
  });
}

test('launch contract: terminal names, suffixes, shell words, how an agent calls fleet, and where bin/fleet is', () => {
  for (const part of ['names', 'suffixes', 'words', 'fleetCommands', 'fleetBin']) assert.deepEqual(actual[part], expected[part], part);
});
