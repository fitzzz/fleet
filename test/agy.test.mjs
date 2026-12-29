// agy, Google's Antigravity CLI, as a runner kind (D70): its argv, its model rules, its log, its transcript rows and its
// permission prompts. The rows and screens are agy 1.5.5's own, cut down (day-one run wf_24c61e2bfbea and the probes
// in ~/.local/share/agent-work/swarm-new-vendors/).
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ownUsageReset } from '../src/agents.mjs';
import { EFFORTS, PKG_ROOT, loadConfig, resolveProfile, runnerProvider, fleetCommand } from '../src/config.mjs';
import { buildRunnerArgv } from '../src/runners/index.mjs';
import { AGY_AGENT } from '../src/runners/agy.mjs';
import { approveKeys, codexDenyKeys, readPermissionPrompt } from '../src/permissions.mjs';
import { TranscriptWatch, agyTranscript, readAgyLog } from '../src/progress.mjs';
import { tempDir } from './tmp.mjs';

const config = loadConfig('/nonexistent/config.json');
const scratch = tempDir('agy-');

test('agy runner: built in as kind agy with its own efforts, its own login, and a Gemini model picks it', () => {
  assert.deepEqual(config.runners.agy, { command: ['agy'], args: [] });
  assert.equal(runnerProvider('agy', config.runners.agy), 'agy');
  assert.deepEqual(EFFORTS.agy, ['low', 'medium', 'high', 'xhigh', 'max']);
  assert.deepEqual(resolveProfile({ model: 'gemini-3.8-flash-low' }, config), { runner: 'agy', model: 'gemini-3.8-flash-low', effort: 'low', tier: undefined, permissions: undefined });
  // With no model, the fallback (stated by Fitz, 2026-11-11), whose name carries its effort.
  assert.deepEqual(resolveProfile({ runner: 'agy' }, config), { runner: 'agy', model: 'gemini-4-carbon-medium', effort: 'medium', tier: undefined, permissions: undefined });
  // A bare family takes the effort asked for, which agy turns into the levelled id.
  assert.equal(resolveProfile({ runner: 'agy', model: 'gemini-4-carbon', effort: 'high' }, config).effort, 'high');
  // A custom runner of that name is the person's, as before (the config wins over the built-in).
  const own = loadConfig(join(scratch, 'none.json'));
  own.runners.agy = { kind: 'custom', command: ['sh', '-c', 'agy "$1"', 'sh'] };
  assert.equal(runnerProvider('agy', own.runners.agy), null);
  assert.equal(resolveProfile({ runner: 'agy' }, own).effort, undefined);
});

test('agy runner: its Claude and GPT models are refused, and so is an effort its model id contradicts', () => {
  for (const model of ['claude-opus-5-5-high', 'claude-sonnet-5-5-low', 'gpt-oss-120b-medium']) {
    assert.throws(() => resolveProfile({ runner: 'agy', model }, config), /is not run on agy: fleet runs Claude models on the claude runner and GPT models on the codex runner/);
  }
  assert.throws(() => resolveProfile({ runner: 'agy', model: 'gemini-4-carbon-low', effort: 'high' }, config), /has effort low in its name; effort "high" cannot be asked/);
  assert.throws(() => resolveProfile({ runner: 'agy', model: 'gemini-4-carbon', effort: 'ultra' }, config), /unknown effort "ultra" for agy/);
  const tiered = resolveProfile({ runner: 'agy', tier: 'fast' }, config);
  assert.equal(tiered.tier, undefined);
  assert.equal(tiered.ignoredTier, 'fast');
});

const settingsOf = (argv) => JSON.parse(argv[argv.indexOf('--settings') + 1]);

test('agy argv: auto mode, its own folder, its log, the fleet-worker agent, settings for this session only, prompt last', () => {
  const resolved = resolveProfile({ runner: 'agy', model: 'gemini-3.8-flash-low' }, config);
  const argv = buildRunnerArgv(resolved, {}, config, { runDir: '/r', agentDir: '/r/agents/0', cwd: '/w', prompt: 'p', logFile: '/r/agents/0/agy-1-5.log' });
  assert.deepEqual(argv.slice(0, -2).filter((a, i, all) => all[i - 1] !== '--settings'), [
    'agy', '--model', 'gemini-3.8-flash-low', '--mode', 'auto', '--add-dir', '/r/agents/0', '--log-file', '/r/agents/0/agy-1-5.log',
    '--agent', AGY_AGENT, '--settings',
  ]);
  assert.deepEqual(argv.slice(-2), ['-i', 'p']);
  const settings = settingsOf(argv);
  assert.deepEqual(settings.trustedWorkspaces, ['/w']);
  assert.equal(settings.artifactReviewPolicy, 'always-proceed');
  assert.deepEqual(settings.permissions.allow.slice(0, 2), [`read_file(${PKG_ROOT})`, `read_file(${join(process.execPath, '..', '..')})`]);
  assert.ok(settings.permissions.allow.includes(`command(${fleetCommand('agy')} return)`));
  assert.ok(!settings.permissions.allow.some((a) => a.includes('helper')));
  assert.equal(settings.permissions.deny, undefined);
  // A bare family gets --effort; a resume names its conversation; helpers are allowed when it has them.
  const bare = buildRunnerArgv(resolveProfile({ runner: 'agy', model: 'gemini-4-carbon', effort: 'high' }, config), {}, config, { runDir: '/r', agentDir: '/r/agents/0', cwd: '/w', prompt: 'p', resumeId: 'c0730f50-0000-4000-8000-000000000000', helpers: true });
  assert.deepEqual(bare.slice(1, 5), ['--model', 'gemini-4-carbon', '--effort', 'high']);
  assert.deepEqual(bare.slice(-4), ['--conversation', 'c0730f50-0000-4000-8000-000000000000', '-i', 'p']);
  assert.ok(settingsOf(bare).permissions.allow.includes(`command(${fleetCommand('agy')} helper)`));
  // bypass skips its prompts; a git grant is one more folder.
  const bypass = buildRunnerArgv({ ...resolved, permissions: 'bypass' }, {}, config, { runDir: '/r', agentDir: '/r/agents/0', cwd: '/w', prompt: 'p', gitGrant: '/repo/.git/worktrees/x' });
  assert.ok(bypass.includes('--dangerously-skip-permissions'));
  assert.deepEqual(bypass.slice(bypass.indexOf('--add-dir'), bypass.indexOf('--add-dir') + 4), ['--add-dir', '/r/agents/0', '--add-dir', '/repo/.git/worktrees/x']);
});

test('agy argv: a readOnly agent runs whole in the lock, with its own folder and agy\'s state writable (D168)', () => {
  const argv = buildRunnerArgv(resolveProfile({ runner: 'agy' }, config), { readOnly: true }, config, { runDir: '/r', agentDir: '/r/agents/0', cwd: '/w', prompt: 'p' });
  const { permissions } = settingsOf(argv);
  const start = argv.slice(0, argv.indexOf('--model') < 0 ? argv.indexOf('--mode') : argv.indexOf('--model'));
  assert.deepEqual(start.slice(0, 4), ['env', 'FLEET_READ_ONLY_DIR=/r/agents/0', 'TMPDIR=/r/agents/0', `FLEET_READ_ONLY_STATE=${join(homedir(), '.gemini')}`]);
  assert.match(start[4], /\/bin\/read-only-run$/);
  assert.equal(permissions.deny, undefined);
  assert.ok(permissions.allow.includes('write_file(/r/agents/0)'));
});

// agy.log of a new conversation, as day-one run wf_24c61e2bfbea wrote it: the model resolved before the login came
// through fails, the one after is sent to the backend.
const NEW_LOG = `I1110 17:56:40.111662       1 resolver.go:85] Model ID gemini-3.8-flash-low not in local config, defaulting to CCPA
I1110 17:56:40.154276       1 model_resolver.go:107] Resolving model gemini-3.8-flash-low
E1110 17:56:40.154461       1 common.go:381] failed to apply model override: failed to resolve model: model gemini-3.8-flash-low is not recognized as a known model or custom model in settings
I1110 17:56:40.813735     326 model_resolver.go:107] Resolving model gemini-3.8-flash-low
I1110 17:56:40.813770     326 model_config_manager.go:375] Propagating selected model override to backend: label="Gemini 3.8 Flash (Low)"
I1110 17:56:40.972277     224 server.go:1233] Created conversation 3a123ed3-d5e7-4a05-81f5-b929226ce132 (backend=BACKEND_TYPE_UNSPECIFIED)
`;
// A resume's (probe of 2026-11-11): it creates nothing.
const RESUME_LOG = `I1111 08:25:16.828972       1 model_resolver.go:107] Resolving model gemini-3.8-flash-low
I1111 08:25:16.833189       1 common.go:477] Resuming conversation f10df07c-8878-4164-91f8-b18865859f18
I1111 08:25:17.595606     311 model_resolver.go:107] Resolving model gemini-3.8-flash-low
I1111 08:25:17.595630     311 model_config_manager.go:375] Propagating selected model override to backend: label="Gemini 3.8 Flash (Low)"
`;

// An agent asked for a model agy does not know (live run wf_5fdb74f795e9): resolved, failed, and its default sent.
const UNKNOWN_LOG = `I1111 10:02:05.722181       1 model_resolver.go:107] Resolving model gemini-0-bogus-medium
E1111 10:02:05.722376       1 common.go:381] failed to apply model override: failed to resolve model: model gemini-0-bogus-medium is not recognized as a known model or custom model in settings
I1111 10:02:07.109337     851 model_resolver.go:107] Resolving model gemini-0-bogus-medium
W1111 10:02:07.109592     851 model_config_manager.go:97] Failed to resolve model flag gemini-0-bogus-medium: model gemini-0-bogus-medium is not recognized as a known model or custom model in settings
I1111 10:02:07.109619     851 model_config_manager.go:375] Propagating selected model override to backend: label="Gemini 4 Carbon (Medium)"
`;

test('agy log: the conversation it created and the model that took the session; a resume names no new one', () => {
  const created = join(scratch, 'new.log');
  writeFileSync(created, NEW_LOG);
  assert.deepEqual(readAgyLog(created), { conversation: '3a123ed3-d5e7-4a05-81f5-b929226ce132', model: 'gemini-3.8-flash-low', unknown: null });
  const resumed = join(scratch, 'resume.log');
  writeFileSync(resumed, RESUME_LOG);
  assert.deepEqual(readAgyLog(resumed), { conversation: null, model: 'gemini-3.8-flash-low', unknown: null });
  // Before the login comes through: no model yet.
  writeFileSync(created, NEW_LOG.split('\n').slice(0, 3).join('\n'));
  assert.deepEqual(readAgyLog(created), { conversation: null, model: null, unknown: null });
  assert.deepEqual(readAgyLog(join(scratch, 'missing.log')), { conversation: null, model: null, unknown: null });
  // A model agy does not know: it sends its own default, which is what ran (run wf_5fdb74f795e9, 2026-11-11).
  const unknown = join(scratch, 'unknown.log');
  writeFileSync(unknown, UNKNOWN_LOG);
  assert.deepEqual(readAgyLog(unknown), { conversation: null, model: 'gemini-4-carbon-medium', unknown: 'gemini-0-bogus-medium' });
  assert.equal(agyTranscript('/h', 'abc'), '/h/brain/abc/.system_generated/logs/transcript.jsonl');
});

const row = (step, type, fields = {}) => JSON.stringify({ step_index: step, source: type === 'USER_INPUT' ? 'USER_EXPLICIT' : 'MODEL', type, status: 'DONE', created_at: '2026-11-10T22:34:16Z', ...fields });
const planner = (step, input, read, output, calls = []) => row(step, 'PLANNER_RESPONSE', { input_tokens: input, cache_read_tokens: read, output_tokens: output, ...(calls.length ? { tool_calls: calls.map((name) => ({ name, args: {} })) } : { content: 'ok' }) });
const generic = (step, content = 'Created At: 2026-11-10T17:34:18-05:00\nCommand exited with code 0.', status = 'DONE') => row(step, 'GENERIC', { content, status });
const TASK = 'd859e12d-da5d-4f36-b51a-73e2137aea32/task-26';

function watchOf(lines) {
  const path = join(scratch, `t-${Math.random().toString(36).slice(2)}.jsonl`);
  writeFileSync(path, '');
  const watch = new TranscriptWatch('agy', path);
  const add = (...more) => {
    writeFileSync(path, more.map((l) => `${l}\n`).join(''), { flag: 'a' });
    watch.read();
  };
  add(...lines);
  return { watch, add };
}

test('agy transcript: tokens as D51 counts them, tools in flight between a call and its result row', () => {
  const { watch, add } = watchOf([row(0, 'USER_INPUT', { content: 'task' }), planner(1, 9808, 0, 42, ['read_file'])]);
  assert.equal(watch.firstRowAt, Date.parse('2026-11-10T22:34:16Z'));
  assert.equal(watch.outputTokens, 42);
  assert.equal(watch.contextTokens, 9808 + 42);
  assert.equal(watch.tools.size, 1);
  add(generic(2));
  assert.equal(watch.tools.size, 0);
  // Two calls in one response: each result row ends the oldest still open. The cache counts toward the context.
  add(planner(3, 2938, 8098, 50, ['run_command', 'read_file']));
  assert.equal(watch.tools.size, 2);
  add(generic(4));
  assert.equal(watch.tools.size, 1);
  add(generic(5));
  assert.equal(watch.tools.size, 0);
  assert.equal(watch.outputTokens, 92);
  assert.equal(watch.contextTokens, 2938 + 8098 + 50);
  assert.equal(watch.work, 6);
  // A denied call gets no result row, and the next message leaves nothing in flight.
  add(planner(6, 100, 0, 10, ['read_file']));
  assert.equal(watch.tools.size, 1);
  add(row(7, 'USER_INPUT', { content: 'carry on' }));
  assert.equal(watch.tools.size, 0);
});

test('agy transcript: a background task runs from its RUNNING row until its message says it finished, or its status check does', () => {
  const started = `Created At: 2026-11-10T17:34:45-05:00\nTool is running as a background task with task id: ${TASK}\nTask Description: find / -name swarm 2>/dev/null`;
  const { watch, add } = watchOf([planner(25, 5403, 12144, 46, ['run_command']), generic(26, started, 'RUNNING')]);
  assert.equal(watch.tools.size, 0);
  assert.deepEqual([...watch.background], [TASK]);
  add(row(29, 'SYSTEM_MESSAGE', { content: `<SYSTEM_MESSAGE>\n[Message] timestamp=2026-11-10T22:34:51Z sender=${TASK} priority=MESSAGE_PRIORITY_HIGH content=Task id "${TASK}" finished with result:\nCommand exited with code 1.` }));
  assert.equal(watch.background.size, 0);
  // Ended by the agent's own check: manage_task status says DONE.
  const other = 'aa/task-9';
  add(planner(30, 1, 0, 1, ['run_command']), generic(31, started.replace(TASK, other), 'RUNNING'));
  assert.deepEqual([...watch.background], [other]);
  add(planner(32, 1, 0, 1, ['manage_task']), generic(33, `Created At: x\nTask: ${other}\nStatus: DONE\nLog: file:///t.log`));
  assert.equal(watch.background.size, 0);
  // A status check that says it still runs ends nothing.
  add(planner(34, 1, 0, 1, ['run_command']), generic(35, started.replace(TASK, 'bb/task-1'), 'RUNNING'), planner(36, 1, 0, 1, ['manage_task']), generic(37, 'Task: bb/task-1\nStatus: RUNNING'));
  assert.deepEqual([...watch.background], ['bb/task-1']);
});

test('agy transcript: an error row is an API error, a quota one a limit, a sign-in one a login; a reply clears the error', () => {
  const { watch, add } = watchOf([row(1, 'ERROR_MESSAGE', { content: 'The model returned an error: INTERNAL' })]);
  assert.equal(watch.apiError, 'The model returned an error: INTERNAL');
  assert.equal(watch.signal, null);
  add(planner(2, 1, 0, 5));
  assert.equal(watch.apiError, null);
  add(row(3, 'ERROR_MESSAGE', { content: 'You have exhausted your quota on this model.' }));
  assert.deepEqual(watch.signal, { kind: 'limit', reason: 'You have exhausted your quota on this model.', resetAt: null });
  const login = watchOf([row(1, 'ERROR_MESSAGE', { content: 'You are not logged into Antigravity.' })]).watch;
  assert.equal(login.signal.kind, 'login');
});

// The two prompts as hc read showed them (agy/prompt-02-run-command-hc.txt, the probe's file read of 2026-11-11).
const AGY_COMMAND_PROMPT = `● Running (python3 /tmp/x.py) (ctrl+o to expand)
Command
${'─'.repeat(60)}
Reason: The command messages a pre-existing local agent (t2c2) that was not created or started in this session.
Requesting permission for:
   hc send t2c2 "Part A complete:
   A.1 Step types
   ⋯ (27 lines hidden)
Run this command?
> 1. Yes, run command
  2. Yes, and always allow in this conversation for commands that start with 'hc'
  3. Yes, and always allow for commands that start with 'hc' (Persist to settings.json)
  4. No, cancel
  ↑/↓ Navigate · tab Amend · ctrl+g edit/expand command
esc to cancel                                                     auto · Gemini 4 Carbon · high`;
const AGY_FILE_PROMPT = `● Used ReadFile (ctrl+o to expand)
File access
${'─'.repeat(60)}
Read: /etc/hostname
Reason: outside workspace
Allow access to this file?
> 1. Yes, allow access
  2. Yes, and always allow non-workspace access
  3. No, deny access
  ↑/↓ Navigate
esc to cancel`;

test('agy permission prompts are read for what they ask and why, approved by 1 and refused by their No, never an always', () => {
  const command = readPermissionPrompt(AGY_COMMAND_PROMPT, 'agy', '');
  assert.equal(command.vendor, 'agy');
  assert.equal(command.tool, 'command');
  assert.equal(command.command, 'hc send t2c2 "Part A complete:\nA.1 Step types');
  assert.equal(command.reason, 'The command messages a pre-existing local agent (t2c2) that was not created or started in this session.');
  assert.equal(command.question, 'Run this command?');
  assert.deepEqual(approveKeys(command), ['1']);
  assert.deepEqual(codexDenyKeys(command), ['4']);
  // The status line has the whole of it.
  const file = readPermissionPrompt(AGY_FILE_PROMPT, 'agy', 'Approve ReadFile: Read: /etc/hostname');
  assert.deepEqual([file.tool, file.command, file.reason], ['ReadFile', 'Read: /etc/hostname', 'outside workspace']);
  assert.deepEqual(approveKeys(file), ['1']);
  assert.deepEqual(codexDenyKeys(file), ['3']);
  assert.equal(readPermissionPrompt(AGY_FILE_PROMPT, 'agy').command, 'Read: /etc/hostname');
  // Not one fleet knows: anything else in the Yes or No place.
  assert.equal(readPermissionPrompt(AGY_FILE_PROMPT.replace('3. No, deny access', '3. Maybe'), 'agy'), null);
  assert.equal(readPermissionPrompt(AGY_FILE_PROMPT.replace('esc to cancel', ''), 'agy'), null);
  assert.equal(readPermissionPrompt(AGY_FILE_PROMPT, 'codex'), null);
});

// `agy -p /usage --output-format json` as it printed on 2026-11-11 (build/usage), nothing used up; then its Gemini 5-hour
// window used up, as a limit would leave it (that form is not seen).
const AGY_USAGE = {"conversation_id":"","status":"SUCCESS","response":"Gemini Models\tWeekly Limit Remaining\t88%\t2026-11-17T21:09:18Z\nGemini Models\tFive Hour Limit Remaining\t72%\t2026-11-11T17:43:14Z\nClaude and GPT models\tWeekly Limit Remaining\t100%\t2026-11-18T15:22:31Z\nClaude and GPT models\tFive Hour Limit Remaining\t100%\t2026-11-11T20:22:31Z\n","duration_seconds":0,"num_turns":0,"usage":{"input_tokens":0,"output_tokens":0,"thinking_tokens":0,"cache_read_tokens":0,"total_tokens":0},"command":{"name":"usage","data":{"description":"Within each group, models share a weekly limit and a 5-hour limit. Quota is consumed proportionally to the cost of the tokens. Thus, limits will last longer with shorter tasks or using more cost-effective models. The 5-hour limit smooths out aggregate demand to fairly distribute global capacity across all users, while your weekly limit is tied directly to your individual tier.","groups":[{"name":"Gemini Models","description":"Models within this group: Gemini Flash, Gemini Pro","buckets":[{"id":"gemini-weekly","name":"Weekly Limit Remaining","description":"You have used some of your weekly limit, it will fully refresh in 6 days, 5 hours.","window":"weekly","remaining_fraction":0.8820449709892273,"reset_time":"2026-11-17T21:09:18Z"},{"id":"gemini-5h","name":"Five Hour Limit Remaining","description":"You have used some of your 5-hour limit, it will fully refresh in 2 hours, 20 minutes.","window":"5h","remaining_fraction":0.7217594385147095,"reset_time":"2026-11-11T17:43:14Z"}]},{"name":"Claude and GPT models","description":"Models within this group: Claude Opus, Claude Sonnet, GPT-OSS","buckets":[{"id":"3p-weekly","name":"Weekly Limit Remaining","window":"weekly","remaining_fraction":1,"reset_time":"2026-11-18T15:22:31Z"},{"id":"3p-5h","name":"Five Hour Limit Remaining","window":"5h","remaining_fraction":1,"reset_time":"2026-11-11T20:22:31Z"}]}]}}};

test('agy usage: the real output parses; only a used-up window of the model\'s own group gives a reset', () => {
  assert.equal(ownUsageReset('agy', AGY_USAGE, 'gemini-3.8-flash-low'), null);
  const used = structuredClone(AGY_USAGE);
  used.command.data.groups[0].buckets[1].remaining_fraction = 0;
  assert.equal(ownUsageReset('agy', used, 'gemini-3.8-flash-low'), Date.parse('2026-11-11T17:43:14Z'));
  assert.equal(ownUsageReset('agy', used, 'claude-opus-5.5-medium'), null);
  assert.equal(ownUsageReset('agy', { status: 'ERROR' }, 'gemini-3.8-flash-low'), null);
});

test('agy limit words: each of its binary\'s is a limit, its busy servers a wait, its login one a login', () => {
  // agy 1.5.5's strings; the rows around them are its transcript's ERROR_MESSAGE, whose form at a limit is not seen live.
  for (const words of ['You have exhausted your quota on this model.', 'Usage limit reached']) {
    assert.equal(watchOf([row(1, 'ERROR_MESSAGE', { content: words })]).watch.signal.kind, 'limit', words);
  }
  // Busy servers are a wait and then carry on (D76), not an API error; a reply after them means agy got through.
  const words = 'Our servers are experiencing high traffic right now, please try again in a minute.';
  const { watch: busy, add } = watchOf([row(1, 'ERROR_MESSAGE', { content: words })]);
  assert.deepEqual(busy.signal, { kind: 'busy', reason: words, resetAt: null });
  assert.equal(busy.apiError, null);
  add(row(2, 'PLANNER_RESPONSE', { input_tokens: 10, output_tokens: 5, content: 'ok' }));
  assert.equal(busy.signal, null);
  assert.equal(watchOf([row(1, 'ERROR_MESSAGE', { content: 'You are not logged into Antigravity.' })]).watch.signal.kind, 'login');
});
