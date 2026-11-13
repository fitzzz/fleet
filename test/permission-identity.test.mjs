// A permission prompt's identity (D117): what swarm checks before pressing anything is the whole command, with a muse
// prompt's stage, never the text shortened for the lead to read. Found by a review (Astra, A9): two muse prompts whose
// commands share their first 2,000 characters read as the same prompt, whatever their ending or stage.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { approveKeys, codexDenyKeys, readPermissionPrompt, samePrompt } from '../src/permissions.mjs';

const LONG = `echo ${'x'.repeat(2100)}`;

const museStage = (command, n, of, argv = '["echo"]') => `Would you like to run the following command?
  $ ${command}
  Stage ${n}/${of}
  Current argv: ${argv}
⟩ 1. Allow this stage once (y)
  2. Abort the entire command (esc)
Change approval defaults in /permissions`;
const museWhole = (command) => `Would you like to run the following command?
  $ ${command}
⟩ 1. Yes, proceed (y)
  2. No, and tell Muse Code what to do differently (esc)
Change approval defaults in /permissions`;
const codex = (command) => `Would you like to run the following command?

  Reason: it writes outside the workspace

  $ ${command}

› 1. Yes, proceed (y)
  2. Yes, and don't ask again for this command (a)
  3. No, and tell Codex what to do differently (esc)

  Press enter to confirm or esc to cancel`;
// Claude Code and agy: the command from their status line, which is not cut on the screen.
const CLAUDE = ` Bash command
 ╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌
   echo x…
 ╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌
 Do you want to proceed?
 ❯ 1. Yes
   2. No

 Esc to cancel`;
const AGY = `────────────────
Requesting permission for:
   echo x…
Run this command?
> 1. Yes, run command
  2. No, cancel
esc to cancel`;
const read = {
  'muse stage': (command, n = 1) => readPermissionPrompt(museStage(command, n, 2), 'muse'),
  muse: (command) => readPermissionPrompt(museWhole(command), 'muse'),
  codex: (command) => readPermissionPrompt(codex(command), 'codex'),
  claude: (command) => readPermissionPrompt(CLAUDE, 'claude', `approve Bash: ${command}`),
  agy: (command) => readPermissionPrompt(AGY, 'agy', `Approve Bash: ${command}`),
};

test('two muse stage prompts sharing their first 2,000 characters, with another ending and stage, are not the same prompt (A9)', () => {
  const a = read['muse stage'](`${LONG}A`, 1);
  const b = read['muse stage'](`${LONG}B`, 2);
  assert.ok(a && b);
  assert.equal(samePrompt(a, b), false);
});

for (const [vendor, look] of Object.entries(read)) {
  test(`${vendor}: a long command with another ending is another prompt; the same screen read again is the same one`, () => {
    const a = look(`${LONG}A`);
    const b = look(`${LONG}B`);
    assert.ok(a && b, vendor);
    assert.equal(samePrompt(a, b), false);
    assert.equal(samePrompt(a, look(`${LONG}A`)), true);
    // What the lead reads is shortened, and is not what identifies the prompt.
    assert.ok(a.command.length <= 2001 + (vendor === 'muse stage' ? 40 : 0), `${vendor}: ${a.command.length}`);
    assert.equal(a.command.startsWith(LONG.slice(0, 2000)), true);
  });
}

test('muse: the same long command at another stage is another prompt, and the stage stays in what the lead reads', () => {
  const one = read['muse stage'](`${LONG}A`, 1);
  const two = read['muse stage'](`${LONG}A`, 2);
  assert.equal(samePrompt(one, two), false);
  assert.match(one.command, /…\n\(stage 1 of 2, which runs \["echo"\]\)$/);
  assert.match(two.command, /…\n\(stage 2 of 2, which runs \["echo"\]\)$/);
  // The same stage with another argv is another prompt too.
  assert.equal(samePrompt(one, readPermissionPrompt(museStage(`${LONG}A`, 1, 2, '["echo","-n"]'), 'muse')), false);
  // Still answered as a stage: y for this stage, Esc to abort.
  assert.deepEqual([approveKeys(one), codexDenyKeys(one)], [['y'], ['esc']]);
});

test('a short command reads as before: the whole command, its stage after it, and the same prompt on a second look', () => {
  const short = read['muse stage']('echo hi', 1);
  assert.equal(short.command, 'echo hi\n(stage 1 of 2, which runs ["echo"])');
  assert.equal(samePrompt(short, read['muse stage']('echo hi', 1)), true);
  assert.equal(read.codex('ls -la').command, 'ls -la');
  assert.equal(samePrompt(read.codex('ls -la'), read.codex('ls -l')), false);
  // Another vendor's prompt, or none, is never the same.
  assert.equal(samePrompt(read.muse('ls'), null), false);
  assert.equal(samePrompt(read.codex('ls'), read.muse('ls')), false);
});
