// What swarm launches, keys and tells an agent, pinned before item 1 moved code out of agents.mjs (Astra council plan,
// step 1.1): every vendor's argv in every mode and three custom runners, hc's run argv, resolveProfile's answers and
// errors, h1: keys, the framed prompt, terminal names and shell words. expected.json was made once by the code before
// the moves (test/fixtures/launch-contract/compute.mjs); a difference here is a change in behaviour, never a fixture
// to remake. One change was made on purpose since (D146): hc's run argv also carries the fleet.* labels and FLEET_*
// settings beside the swarm.* and SWARM_* ones, every other word in its place.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { compute } from './fixtures/launch-contract/compute.mjs';

const expected = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'launch-contract', 'expected.json'), 'utf8'));
const actual = compute();

for (const part of ['argv', 'hcRun', 'profiles', 'keys', 'helperKeys', 'frames']) {
  test(`launch contract: ${part}, case by case, as before the moves`, () => {
    assert.deepEqual(Object.keys(actual[part]), Object.keys(expected[part]));
    for (const name of Object.keys(expected[part])) assert.deepEqual(actual[part][name], expected[part][name], `${part}: ${name}`);
  });
}

test('launch contract: terminal names, suffixes, shell words, how an agent calls swarm, and where bin/swarm is', () => {
  for (const part of ['names', 'suffixes', 'words', 'swarmCommands', 'swarmBin']) assert.deepEqual(actual[part], expected[part], part);
});
