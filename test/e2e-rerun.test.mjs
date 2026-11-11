// swarm rerun: the panel's Re-run sends the run's request to its lead again, as `/swarm <request>` to Claude
// Code and `$swarm <request>` to Codex, and never types into a terminal that may be a shell.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { FAKE, META, endsIn, engineOf, finished, hc, hcJson, launch, launchClosed, project, promptFor, returns, sleep, startLead, startVendorLead, typedSoFar, until } from './harness.mjs';

const TIMEOUT = { timeout: 180000 };
const lit = (value) => JSON.stringify(value);
const F12 = '\x1b[24~';
const REQUEST = 'fix the flaky test\nthen run `npm test` and $(echo this) too\nlast line';

const reported = (lead) => until(async () => (await hcJson(['get', lead])).reported, 'the lead to report');

// A run of this lead that has ended, its end message typed unless the lead takes none, and where the lead's input log stood then.
async function endedRun(p, lead, input, flags = ['--request', REQUEST], { typed = true } = {}) {
  const ends = endsIn(input);
  const launched = await launch(p, `${META('rerun-me')}return await agent(${lit(promptFor(returns('ok')))});`, flags, { env: { HC_TERMINAL_ID: lead } });
  await finished(launched);
  if (typed) await until(() => endsIn(input) > ends, 'the end message');
  await launchClosed(engineOf(launched));
  await typedSoFar(lead, input);
  return { runId: launched.runId, mark: readFileSync(input, 'utf8').length };
}

const typedSince = async (lead, input, mark) => {
  await typedSoFar(lead, input);
  return readFileSync(input, 'utf8').slice(mark);
};

// agy and muse get the skill named in words (D72): agy has a built-in plugin of its own called swarm.
const WORDS = 'Use the swarm skill for this request (run `swarm --skill` for its reference): ';
for (const [as, prefix] of [['claude', '/swarm '], ['codex', '$swarm '], ['agy', WORDS], ['muse', WORDS]]) {
  test(`Re-run types ${prefix.trim()} and the request into a ${as} lead, a request of several lines as one message`, TIMEOUT, async () => {
    const p = project({ vendors: true });
    const input = p.scratch('lead.log');
    const lead = await startVendorLead(p, as, [{ bracketedPaste: true }, { logInput: input }, { status: 'idle' }]);
    await reported(lead);
    const { runId, mark } = await endedRun(p, lead, input);
    // Run from another agent's terminal, hc would wrap the text in its <hc from=...> tag.
    const other = await startLead(p, [{ status: 'idle' }]);
    await reported(other);
    const out = await p.run(['rerun', runId, '--json'], { env: { HC_TERMINAL_ID: other } });
    assert.equal(out.code, 0, out.stderr);
    assert.deepEqual(JSON.parse(out.stdout), { runId, lead, vendor: as, text: `${prefix}${REQUEST}` });
    // One paste, its newlines inside it, then one Enter: one submitted message. Claude Code gets /swarm as keys
    // and only the request pasted: it reads a long paste as plain text, not as a command.
    const typed = as === 'claude' ? `/swarm \x1b[200~${REQUEST}\x1b[201~\r` : `\x1b[200~${prefix}${REQUEST}\x1b[201~\r`;
    assert.equal(await typedSince(lead, input, mark), `${typed}${F12}`);
    await hc(['kill', lead]);
    await hc(['kill', other]);
  });
}

// D18: hc keeps a terminal `reported` after the agent that reported has exited, so the shell is told by its foreground.
test('Re-run types nothing into a lead that has quit back to its shell', TIMEOUT, async () => {
  const p = project();
  const pwned = p.scratch('PWNED');
  const quit = p.scratch('quit');
  const shell = (await hcJson(['run', '--bg', '--no-notify', '--cwd', p.work, '--', 'bash', '--norc', '-i'])).address;
  await sleep(500);
  assert.equal((await hc(['send', shell, `${process.execPath} ${FAKE} '${promptFor([{ status: 'idle' }, { waitFile: quit }, { exit: 0 }])}'`])).code, 0);
  await until(async () => (await hcJson(['get', shell])).status?.state === 'idle', 'the agent in the shell to report');
  await until(async () => (await hcJson(['get', shell])).foreground?.name !== 'bash', 'the agent in the foreground');
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(returns('ok')))});`, ['--request', `fix it\ntouch ${pwned}`], { env: { HC_TERMINAL_ID: shell } });
  await finished(launched);
  await launchClosed(engineOf(launched));
  // The end message went to the agent while it was there; now it quits and bash is back.
  writeFileSync(quit, 'bye');
  await until(async () => (await hcJson(['get', shell])).foreground?.name === 'bash', 'the shell to be back in the foreground');
  const out = await p.run(['rerun', launched.runId]);
  assert.equal(out.code, 1);
  assert.match(out.stderr, new RegExp(`cannot re-run ${launched.runId}: the lead's terminal is back at a shell \\(bash\\), so nothing was typed into it`));
  // A shell runs what is typed in order, so this one running means nothing earlier is left to run.
  const mark = p.scratch('mark');
  assert.equal((await hc(['send', shell, `touch ${mark}`])).code, 0);
  await until(() => existsSync(mark), 'the shell to run a later command');
  assert.equal(existsSync(pwned), false);
  assert.doesNotMatch((await hc(['read', shell])).stdout, /swarm fix it/);
  await hc(['kill', shell]);
});

test('Re-run refuses a run with no request, a lead that is not Claude Code or Codex, and a lead that is gone', TIMEOUT, async () => {
  const p = project();
  const input = p.scratch('lead.log');
  // The plain fake agent reports status but is neither CLI: no vendor record, and its program is node.
  const lead = await startLead(p, [{ bracketedPaste: true }, { logInput: input }, { status: 'idle' }], { plain: true });
  await reported(lead);
  // Nothing is typed into it at the end either (D18).
  const bare = await endedRun(p, lead, input, [], { typed: false });
  let out = await p.run(['rerun', bare.runId]);
  assert.equal(out.code, 1);
  assert.match(out.stderr, /cannot re-run wf_\w+: it has no recorded request/);
  const asked = await endedRun(p, lead, input, undefined, { typed: false });
  assert.equal(endsIn(input), 0);
  out = await p.run(['rerun', asked.runId]);
  assert.equal(out.code, 1);
  assert.match(out.stderr, new RegExp(`cannot re-run ${asked.runId}: the lead's terminal runs \\S+, not Claude Code, Codex, agy or muse, so nothing was typed into it`));
  assert.equal(await typedSince(lead, input, asked.mark), F12);
  await hc(['kill', lead]);
  await until(async () => (await hcJson(['get', lead])).state === 'finished', 'the lead to finish');
  out = await p.run(['rerun', asked.runId]);
  assert.match(out.stderr, new RegExp(`its lead terminal ${lead} has finished`));
  await hc(['rm', lead]);
  out = await p.run(['rerun', asked.runId]);
  assert.match(out.stderr, new RegExp(`its lead terminal ${lead} is gone`));
});

test('a lead whose vendor keeps no record here is told by its program name', async () => {
  const p = project();
  const { terminalVendor } = await import('../src/lead.mjs');
  const config = { transcripts: { claudeProjects: p.scratch('projects'), codexHome: p.scratch('codex') } };
  const started = [];
  const program = async (name) => {
    const child = spawn('bash', ['-c', `exec -a ${name} sleep 30`], { stdio: 'ignore' });
    started.push(child);
    await until(() => readFileSync(`/proc/${child.pid}/cmdline`, 'utf8').startsWith(`${name}\0`), `${name} to start`);
    return { reported: true, pid: process.pid, foreground: { name: 'sleep', argv: [name], pid: child.pid } };
  };
  try {
    assert.equal(terminalVendor(await program('claude'), config), 'claude');
    assert.equal(terminalVendor(await program('codex'), config), 'codex');
    assert.equal(terminalVendor(await program('vim'), config), null);
  } finally {
    for (const child of started) child.kill();
  }
});

test('Re-run refuses a lead waiting for an answer before any key; once /swarm is typed, its request always follows', async () => {
  const p = project();
  const stub = p.scratch('stub');
  mkdirSync(stub);
  const claude = spawn('bash', ['-c', 'exec -a claude sleep 60'], { stdio: 'ignore' });
  try {
    await until(() => readFileSync(`/proc/${claude.pid}/cmdline`, 'utf8').startsWith('claude\0'), 'claude to start');
    const lead = { address: 't9', state: 'live', reported: true, pid: process.pid, foreground: { name: 'claude', argv: ['claude'], pid: claude.pid } };
    const runId = 'wf_blocked1';
    mkdirSync(join(p.runsRoot, runId), { recursive: true });
    writeFileSync(join(p.runsRoot, runId, 'run.json'), JSON.stringify({ id: runId, request: 'fix it', lead: 't9' }));
    const rerun = async (rules) => {
      writeFileSync(join(stub, 'rules.json'), JSON.stringify(rules));
      writeFileSync(join(stub, 'calls.log'), '');
      const out = await p.run(['rerun', runId], { env: { SWARM_HC: join(import.meta.dirname, 'stub-hc.mjs'), SWARM_STUB: stub } });
      return { out, typed: readFileSync(join(stub, 'calls.log'), 'utf8').split('\n').filter((l) => /^(keys|send|wait) /.test(l)) };
    };
    // Seen blocked: no key at all, since a key could answer its dialog.
    let { out, typed } = await rerun({ get: [{ out: { ...lead, status: { app: 'claude-code', state: 'blocked' } } }] });
    assert.equal(out.code, 1);
    assert.match(out.stderr, /cannot re-run wf_blocked1: its lead t9 is waiting for an answer\. Answer it, then re-run/);
    assert.deepEqual(typed, []);
    // Blocked by the time the text goes, with /swarm already typed: it waits for the dialog to be answered
    // and then sends the request, rather than leave /swarm to start the skill with the person's next message.
    ({ out, typed } = await rerun({ get: [{ out: lead }], send: [{ kind: 'blocked', code: 9 }, { out: {} }] }));
    assert.equal(out.code, 0, out.stderr);
    assert.deepEqual(typed, [
      'keys ["t9","/","s","w","a","r","m","space"]',
      'send ["t9","fix it"]',
      'wait ["t9"]',
      'send ["t9","fix it"]',
    ]);
    // A lead that is gone by then: it says /swarm is left in the input box.
    ({ out, typed } = await rerun({ get: [{ out: lead }, { out: lead }, { kind: 'not_found' }], send: [{ kind: 'blocked', code: 9 }] }));
    assert.equal(out.code, 1);
    assert.match(out.stderr, /cannot re-run wf_blocked1: the request was not sent \(stub: not_found\), but "\/swarm " was typed into t9 and is still in its input box: clear it before typing there/);
    assert.deepEqual(typed, ['keys ["t9","/","s","w","a","r","m","space"]', 'send ["t9","fix it"]', 'wait ["t9"]']);
  } finally {
    claude.kill();
  }
});
