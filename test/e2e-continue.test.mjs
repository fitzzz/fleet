// An API error that does not clear is continued, not failed (D77, decided by Fitz): the agent's terminal ends, it waits,
// and a new one carries on its conversation with a prompt saying why. Five continues in a row are waited out; a reply
// from the model between them starts the count again; the sixth in a row fails the agent with the vendor's words.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { META, claudeTranscript, finished, launch, project, promptFor, readLines, returns } from './harness.mjs';

const TIMEOUT = { timeout: 180000 };
const lit = (value) => JSON.stringify(value);
const start = [{ status: 'idle' }, { status: 'working' }];
const PROMPT = 'Your session stopped because of an API error, and waited for it to clear. Continue where you left off, and deliver your result with the same command.';
const LOST = 'API Error: Connection lost mid-response.';
const claudeStarts = (p) => readLines(join(p.dir, 'argv.jsonl')).filter((s) => s.as === 'claude');

test('continue: a Claude turn ended by an API error carries on the same conversation, and the agent returns', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const steps = { fresh: [...start, { say: 'half way', tokens: 40 }, { apiError: 'server_error', text: LOST }, { status: 'done' }], resume: returns('continued') };
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(steps))}, { label: 'c', stallMs: 10000 });`);
  const { result, state, journal } = await finished(launched);
  assert.equal(result.value, 'continued');
  assert.equal(state.agents[0].state, 'done');
  assert.equal(state.agents[0].attempt, 1, 'a continue is not a restart');
  assert.ok(state.logs.some((l) => l.message === `[c] API error: ${LOST} Waiting 0s, then continuing (continue 1 of 5 in a row)`), JSON.stringify(state.logs));
  assert.ok(!state.logs.some((l) => /flagged|failed/.test(l.message) && l.message.startsWith('c')), JSON.stringify(state.logs));
  assert.equal(journal.filter((r) => r.type === 'failed').length, 0);
  const [first, second] = claudeStarts(p);
  const session = first.argv[first.argv.indexOf('--session-id') + 1];
  assert.equal(second.argv[second.argv.indexOf('--resume') + 1], session);
  assert.equal(second.argv.at(-1), PROMPT);
  assert.ok(claudeTranscript(p, session).includes(PROMPT));
});

test('continue: a status error that outlasts the grace carries the agent on, in the status message\'s words', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const steps = { fresh: [...start, { say: 'going', tokens: 30 }, { status: 'error', msg: 'it broke' }], resume: returns('back') };
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(steps))}, { label: 's', stallMs: 10000 });`);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'back');
  assert.ok(state.logs.some((l) => l.message === '[s] API error: it broke. Waiting 0s, then continuing (continue 1 of 5 in a row)'), JSON.stringify(state.logs));
  assert.equal(claudeStarts(p)[1].argv.at(-1), PROMPT);
});

test('continue: six in a row with no reply between fail the agent with its words, flagged; the five before are continued', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const broken = [...start, { apiError: 'server_error', text: LOST }, { status: 'done' }];
  const launched = await launch(p, `${META()}return { v: await agent(${lit(promptFor({ fresh: broken, resume: broken }))}, { label: 'x', stallMs: 10000 }) };`);
  const { result, state } = await finished(launched);
  assert.deepEqual(result.value, { v: null });
  assert.equal(state.agents[0].state, 'failed');
  assert.equal(state.agents[0].error, `${LOST} (still failing after 5 continues in a row)`);
  assert.equal(state.logs.filter((l) => l.message.startsWith('[x] API error:')).length, 5);
  assert.ok(state.logs.some((l) => l.message === `x: flagged: gave up: ${LOST} (still failing after 5 continues in a row)`), JSON.stringify(state.logs));
  assert.equal(claudeStarts(p).length, 6);
});

// Fitz, 2026-12-07 (D148): an OpenAI content flag fails the agent at once. Continuing resends the same content, and one
// Astra agent was flagged 18 times in 30 minutes.
test('continue: a cybersecurity content flag fails the agent at the first one, with the vendor\'s words', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const FLAG = 'This content was flagged for possible cybersecurity risk. If this seems wrong, try rephrasing your request.';
  const flagged = [...start, { apiError: 'invalid_request', text: FLAG }, { status: 'done' }];
  const launched = await launch(p, `${META()}return { v: await agent(${lit(promptFor({ fresh: flagged, resume: returns('never') }))}, { label: 'f', stallMs: 10000 }) };`);
  const { result, state } = await finished(launched);
  assert.deepEqual(result.value, { v: null });
  assert.equal(state.agents[0].state, 'failed');
  assert.equal(state.agents[0].error, `${FLAG} (a content flag: the agent is not continued, D148)`);
  assert.equal(state.logs.filter((l) => l.message.startsWith('[f] API error:')).length, 0, 'never continued');
  assert.equal(claudeStarts(p).length, 1);
});

test('continue: a reply between errors starts the count again, so an agent that gets on between them is never failed', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const broken = [...start, { apiError: 'server_error', text: LOST }, { status: 'done' }];
  const replyThenBroken = [...start, { say: 'got on a bit', tokens: 20 }, { apiError: 'server_error', text: LOST }, { status: 'done' }];
  // Four in a row, a reply, four more in a row, then it gets through: nine errors, never six in a row.
  const resumes = [broken, broken, broken, replyThenBroken, broken, broken, broken, returns('through')];
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor({ fresh: broken, resumes }))}, { label: 'r', stallMs: 10000 });`);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'through');
  const counts = state.logs.filter((l) => l.message.startsWith('[r] API error:')).map((l) => /continue (\d) of 5/.exec(l.message)[1]);
  assert.deepEqual(counts, ['1', '2', '3', '4', '1', '2', '3', '4']);
});

// D88 (decided by Fitz): off the pool, an error the vendor says is a model that does not exist fails the agent at
// once; an error that says anything else is still continued. Claude Code's words are its binary's (2.1.322), muse's
// were seen live (run wf_3239f9887ec3), and Codex's kind is the one seen through the pool (wf_c27ca1d429f4); the
// Codex message here is made up.
const CLAUDE_TYPO = 'There\'s an issue with the selected model (claude-opux-5-5). It may not exist or you may not have access to it. Run /model to pick a different model.';
const CODEX_TYPO = 'The model `gpt-6.1-terrra` does not exist or you do not have access to it.';
const MUSE_TYPO = 'model `muse-bogus-1.0` does not exist or you lack access [request_id=871645b2]';
const MUSE_NETWORK = 'network connection could not be opened within 15 seconds (after 4 provider attempts)';
const NOT_CONTINUED = '(the model does not exist, so the agent is not continued)';

test('continue: off the pool, a model the vendor says does not exist fails at once, Claude, Codex and muse alike, flagged (D88)', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const after = returns('should not run');
  const claude = { fresh: [...start, { apiError: 'model_not_found', text: CLAUDE_TYPO }, { status: 'done' }], resume: after };
  const codex = { fresh: [...start, { turnError: CODEX_TYPO, info: 'model_not_found' }, { status: 'error', msg: CODEX_TYPO }], resume: after };
  const muse = { fresh: [...start, { apiError: 'failed', text: MUSE_TYPO }, { status: 'done' }], resume: after };
  const launched = await launch(p, `${META()}return await parallel([
  () => agent(${lit(promptFor(claude))}, { profile: 'cl', label: 'cl', stallMs: 10000 }),
  () => agent(${lit(promptFor(codex))}, { profile: 'cx', label: 'cx', stallMs: 10000 }),
  () => agent(${lit(promptFor(muse))}, { profile: 'mu', label: 'mu', stallMs: 10000 }),
]);`);
  const { result, state } = await finished(launched);
  assert.deepEqual(result.value, [null, null, null]);
  for (const [label, text] of [['cl', CLAUDE_TYPO], ['cx', CODEX_TYPO], ['mu', MUSE_TYPO]]) {
    const row = state.agents.find((a) => a.label === label);
    assert.equal(row.state, 'failed', label);
    assert.equal(row.error, `${text} ${NOT_CONTINUED}`, label);
    assert.ok(state.logs.some((l) => l.message === `${label}: flagged: gave up: ${text} ${NOT_CONTINUED}`), JSON.stringify(state.logs));
    assert.ok(!state.logs.some((l) => l.message.startsWith(`[${label}] API error:`)), JSON.stringify(state.logs));
  }
  const starts = readLines(join(p.dir, 'argv.jsonl')).filter((s) => !s.argv.includes('mcp') && !s.argv.includes('-p'));
  for (const as of ['claude', 'codex', 'muse']) assert.equal(starts.filter((s) => s.as === as).length, 1, as);
});

test('continue: off the pool, an error that does not say the model does not exist is still continued (D88)', TIMEOUT, async () => {
  const p = project({ vendors: true });
  const muse = { fresh: [...start, { apiError: 'failed', text: MUSE_NETWORK }, { status: 'done' }], resume: returns('carried on') };
  const launched = await launch(p, `${META()}return await agent(${lit(promptFor(muse))}, { profile: 'mu', label: 'net', stallMs: 10000 });`);
  const { result, state } = await finished(launched);
  assert.equal(result.value, 'carried on');
  assert.ok(state.logs.some((l) => l.message === `[net] API error: ${MUSE_NETWORK}. Waiting 0s, then continuing (continue 1 of 5 in a row)`), JSON.stringify(state.logs));
});
