// Prompts with no status (D95). Run wf_39b22f7c2699: five Claude builders, each in a worktree nested in a linked worktree,
// sat at Claude Code's "Allow external CLAUDE.md file imports?", which sets no status, so fleet saw nothing and restarted
// each six times over an hour. Now that dialog is answered No; a worktree agent does not load the outer CLAUDE.md files
// that bring it on; and any other prompt sitting on a quiet screen is told to the lead as blocked, not restarted.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { META, finished, git, hc, launch, project, promptFor, readLines, readState, until } from './harness.mjs';

const TIMEOUT = { timeout: 180000 };
const lit = (value) => JSON.stringify(value);
const RULE = '─'.repeat(60);
// As hc read showed it in run wf_39b22f7c2699 (Claude Code 2.1.322), its path made short.
const IMPORTS = [RULE, '  Allow external CLAUDE.md file imports?',
  '  This project\'s CLAUDE.md or .claude/rules imports files outside the current working directory. Never allow this for third-party repositories.',
  '  External imports:', '    /home/x/.herdr/worktrees/swarm/model-guide-v2/AGENTS.md',
  '  Important: Only use Claude Code with files you trust. Accessing untrusted files may pose security risks https://code.claude.com/docs/en/security',
  '  ❯ No, disable external imports', '    Yes, allow external imports', '  Enter to confirm · Esc to cancel'];
// Another dialog fleet does not know, as a real screen showed it (run wf_4a24d3140bc4).
const SWITCH = [RULE, '  Switch model?', '  This conversation will continue on Opus 5.5.', '  ❯ 1. Yes, switch to Opus 5.5', '    2. No, go back', '  Enter to confirm · Esc to cancel'];
// In a repository Claude Code was never opened in (2.1.357, a real screen).
const TRUST = [RULE, ' Trust this folder?', '', ' /tmp/van/work', '', ' Files here can run code without asking. Learn more', '', ' ❯ No, exit', '   Yes, I trust this folder', '', ' enter to confirm · esc to cancel'];
const after = (log, dialogLines) => [{ dialog: { lines: dialogLines, logTo: log } }, { status: 'idle' }, { status: 'working' }, { return: 'went on' }, { status: 'done' }];
const attention = (launched) => (existsSync(join(launched.runDir, 'attention.txt')) ? readFileSync(join(launched.runDir, 'attention.txt'), 'utf8') : '');
const claudeStarts = (p) => readLines(join(p.dir, 'argv.jsonl')).filter((s) => s.as === 'claude');

test('prompts: Claude Code\'s external CLAUDE.md imports dialog is answered No at first sight, flagged, and the agent goes on', TIMEOUT, async () => {
  const p = project({ vendors: true, recovery: { promptLookMs: 300 } });
  const log = p.scratch('keys.jsonl');
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(after(log, IMPORTS)))}, { profile: 'cl', label: 'imports' });`);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'went on');
  assert.deepEqual(readLines(log), [{ keys: '\r' }], 'Enter, on its default No');
  assert.ok(state.logs.some((l) => /^imports: flagged: Claude Code asked "Allow external CLAUDE\.md file imports\?".*answered No/.test(l.message)), JSON.stringify(state.logs));
  assert.equal(claudeStarts(p).length, 1, 'not restarted');
  assert.doesNotMatch(attention(launched), /state="blocked"/);
});

test('prompts: Claude Code\'s "Trust this folder?" is answered Yes before the first turn, and the lead is not told (D28, D168)', TIMEOUT, async () => {
  const p = project({ vendors: true, recovery: { promptLookMs: 300 } });
  const log = p.scratch('keys.jsonl');
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor([{ dialog: { lines: TRUST, accept: ['\x1b[B', '\x1bOB'], logTo: log } }, ...after(log, TRUST).slice(1)]))}, { profile: 'cl', label: 'trust' });`);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'went on');
  assert.match(readLines(log)[0].keys, /^\x1b(\[|O)B$/, 'down to Yes, off the default No');
  assert.ok(state.logs.some((l) => /^Claude Code asked whether to trust .*; answered Yes/.test(l.message)), JSON.stringify(state.logs));
  assert.equal(claudeStarts(p).length, 1, 'not restarted');
  assert.doesNotMatch(attention(launched), /state="blocked"/);
});

test('prompts: another prompt on a quiet screen makes the agent blocked and tells the lead at once; it is not restarted, and goes on once answered', TIMEOUT, async () => {
  const p = project({ vendors: true, recovery: { promptLookMs: 300 } });
  const log = p.scratch('keys.jsonl');
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(after(log, SWITCH)))}, { profile: 'cl', label: 'switch', stallMs: 600000 });`);
  const row = await until(() => readState(launched.runDir)?.agents[0]?.state === 'blocked' && readState(launched.runDir).agents[0], 'the agent to be blocked');
  assert.equal(row.blockedKind, 'prompt');
  assert.equal(row.statusMsg, 'Switch model?');
  await until(() => attention(launched).includes('state="blocked"'), 'the lead to be told');
  assert.match(attention(launched), /is blocked in terminal \S+ \(prompt: Switch model\?\)/);
  assert.equal(claudeStarts(p).length, 1);
  // The lead answers in its terminal; the screen moves, and so does the agent.
  await hc(['keys', row.terminal, 'enter']);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'went on');
  assert.equal(claudeStarts(p).length, 1, 'never restarted');
  assert.ok(state.logs.some((l) => /^switch: flagged: its screen sits on a prompt fleet does not know \("Switch model\?": 1\. Yes, switch to Opus 5\.5 \/ 2\. No, go back\)/.test(l.message)), JSON.stringify(state.logs));
});

test('prompts: a Claude worktree agent does not load the CLAUDE.md files of the folders its worktree sits in', TIMEOUT, async () => {
  const p = project({ vendors: true });
  git(p.work, 'init', '-q', '-b', 'main');
  writeFileSync(join(p.work, 'CLAUDE.md'), '@AGENTS.md\n');
  writeFileSync(join(p.work, 'AGENTS.md'), 'rules\n');
  git(p.work, 'add', '.');
  git(p.work, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'first');
  const launched = await launch(p, `${META()}return await parallel([
  () => agent(${lit(promptFor([{ status: 'idle' }, { status: 'working' }, { return: 'w' }, { status: 'done' }]))}, { profile: 'cl', label: 'wt', isolation: 'worktree' }),
  () => agent(${lit(promptFor([{ status: 'idle' }, { status: 'working' }, { return: 'h' }, { status: 'done' }]))}, { profile: 'cl', label: 'here' }),
]);`);
  const { result } = await finished(launched);
  assert.deepEqual(result.value, ['w', 'h']);
  const settingsOf = (start) => {
    const at = start.argv.indexOf('--settings');
    return at < 0 ? {} : JSON.parse(start.argv[at + 1]);
  };
  const [wt, here] = ['wt', 'here'].map((label) => claudeStarts(p).find((s) => (label === 'wt') === s.cwd.includes('.herdr/worktrees')));
  const top = git(p.work, 'rev-parse', '--show-toplevel');
  const excluded = settingsOf(wt).claudeMdExcludes;
  for (const dir of [top, join(top, '.herdr'), join(top, '.herdr', 'worktrees')]) assert.ok(excluded.includes(join(dir, 'CLAUDE.md')), `${dir}: ${excluded}`);
  assert.ok(excluded.includes(`${join(top, '.claude', 'rules')}/**`));
  assert.ok(!excluded.some((e) => e.startsWith(`${wt.cwd}/`)), 'its own CLAUDE.md is loaded');
  // Every Claude worker leaves out the person's own CLAUDE.md (D145), and an agent in the folder itself loads the folder's.
  const personal = settingsOf(here).claudeMdExcludes;
  assert.equal(personal.length, 1, String(personal));
  assert.match(personal[0], /\.claude\/CLAUDE\.md$|\/CLAUDE\.md$/);
  assert.ok(!personal[0].startsWith(p.work), 'not the folder\'s own');
  assert.ok(excluded.includes(personal[0]), 'a worktree agent leaves it out too');
});
