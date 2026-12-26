// Claude Code 2.1.357's permission prompt (measured 2026-12-26): "│ " before the command and reason lines, and a
// lower-case "esc to cancel" at the end. fleet approve read it as no prompt at all.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { approveKeys, readPermissionPrompt } from '../src/permissions.mjs';

const SCREEN = [
  '─'.repeat(40),
  ' Bash command',
  ' Run the checks',
  '╌'.repeat(40),
  ' │ for f in a b; do node --check $f.js; done',
  ' │ cd .scratch && montage a.png b.png m.png',
  '╌'.repeat(40),
  '',
  " │ Claude Code can't be sure it read this command the way the shell will, so it can't rule out a dangerous removal.",
  ' ⚠ Claude Code will automatically block this request in 1:56, to avoid holding up an unattended session',
  '',
  ' Do you want to proceed?',
  ' ❯ 1. Yes',
  '   2. No',
  '',
  ' tab to amend · ctrl+x r to report unwanted prompt · esc to cancel',
].join('\n');

test('Claude Code 2.1.357: the prompt with "│ " lines and a lower-case "esc to cancel" is read, command and reason clean', () => {
  const p = readPermissionPrompt(SCREEN, 'claude');
  assert.ok(p);
  assert.equal(p.tool, 'Bash');
  assert.equal(p.command, 'for f in a b; do node --check $f.js; done\ncd .scratch && montage a.png b.png m.png');
  assert.match(p.reason, /^Claude Code can't be sure/);
  assert.equal(p.blocksInMs, 116000);
  assert.ok(approveKeys(p));
});

test('Claude Code 2.1.357: the status line still gives the whole command', () => {
  const p = readPermissionPrompt(SCREEN, 'claude', 'approve Bash: echo whole');
  assert.equal(p.command, 'echo whole');
});
