// The inputs whose outputs test/fixtures/launch-contract/expected.json pins (test/launch-contract.test.mjs). The outputs
// were made once, by the code before item 1 moved anything (Astra council plan, step 1.1), and are never made again by
// changed code: a difference is a change in what fleet launches, keys or tells an agent, not a fixture to update.
const FLEET = '/opt/fleet tools/bin/fleet';
const RUN = '/runs/wf_0123456789ab';
const AGENT = `${RUN}/agents/0`;
const CWD = '/work/my repo';
const PROMPT = 'Do the thing.\nThen say what you did.';
const SESSION = '00000000-0000-4000-8000-000000000001';
const base = { fleet: FLEET, runDir: RUN, agentDir: AGENT, cwd: CWD, prompt: PROMPT };

// config: loadConfig of a missing file (the built-in config) with these runners added.
export const CUSTOM_RUNNERS = {
  cc: { kind: 'custom', command: ['my-claude', '--x'], args: ['--y'], transcript: 'claude' },
  cx: { kind: 'custom', command: ['my-codex'], transcript: 'codex' },
  plain: { kind: 'custom', command: ['tool'], args: ['a b'] },
  codex2: { kind: 'codex', command: ['codex', '--no-daemon'], args: ['--extra'] },
};

const r = (runner, model, effort, more = {}) => ({ runner, model, effort, ...more });
// [name, resolved, opts, context added to base]
export const ARGV_CASES = [
  ['claude fresh', r('claude', 'claude-opus-5-5', 'medium'), {}, { sessionId: SESSION }],
  ['claude resume', r('claude', 'claude-opus-5-5', 'medium'), {}, { resumeId: SESSION }],
  ['claude readOnly', r('claude', 'claude-opus-5-5', 'high'), { readOnly: true }, { sessionId: SESSION }],
  ['claude readOnly helpers resume', r('claude', 'claude-opus-5-5', 'high'), { readOnly: true }, { resumeId: SESSION, helpers: true }],
  ['claude bypass', r('claude', 'claude-opus-5-5', 'medium', { permissions: 'bypass' }), {}, { sessionId: SESSION }],
  ['claude helpers', r('claude', 'claude-sonnet-5-5', 'low'), {}, { sessionId: SESSION, helpers: true }],
  ['claude mcp servers', r('claude', 'opus', undefined), {}, { sessionId: SESSION, mcpServers: [{ name: 'alpha' }, { name: 'b eta' }] }],
  ['claude CLAUDE.md excludes', r('claude', 'claude-opus-5-5', 'max'), {}, { sessionId: SESSION, claudeMdExcludes: ['/top/CLAUDE.md', '/top/.claude/rules/**'] }],
  ['claude mcp and excludes', r('claude', 'claude-opus-5-5', 'xhigh'), {}, { sessionId: SESSION, mcpServers: [{ name: 'alpha' }], claudeMdExcludes: ['/top/CLAUDE.md'] }],
  ['claude no model', r('claude', undefined, undefined), {}, { sessionId: SESSION }],
  ['codex fresh', r('codex', 'gpt-6.1-sol', 'medium'), {}, {}],
  ['codex resume', r('codex', 'gpt-6.1-sol', 'medium'), {}, { resumeId: 'thread-1' }],
  ['codex readOnly', r('codex', 'gpt-6.1-sol', 'high'), { readOnly: true }, { mcpServers: [{ name: 's1', transport: 'stdio' }, { name: 's2', transport: 'http' }] }],
  ['codex readOnly resume', r('codex', 'gpt-6.1-terra', 'low'), { readOnly: true }, { resumeId: 'thread-2' }],
  ['codex bypass', r('codex', 'gpt-6.1-sol', 'medium', { permissions: 'bypass' }), {}, {}],
  ['codex tier', r('codex', 'gpt-6.1-sol', 'medium', { tier: 'ultrafast' }), {}, {}],
  ['codex tier fast', r('codex', 'gpt-6-astra', 'xhigh', { tier: 'fast' }), {}, {}],
  ['codex sandbox', r('codex', 'gpt-6.1-sol', 'medium'), { sandbox: 'danger-full-access' }, {}],
  ['codex git grant', r('codex', 'gpt-6.1-sol', 'medium'), {}, { gitGrant: '/repo/.git/worktrees/wf-1' }],
  ['codex mcp servers', r('codex', 'gpt-6.1-sol', 'minimal'), {}, { mcpServers: [{ name: 'local', transport: 'stdio' }, { name: 'remote', transport: 'streamable_http' }] }],
  ['codex helpers', r('codex', 'gpt-6.1-sol', 'medium'), {}, { helpers: true }],
  ['codex no cwd', r('codex', 'gpt-6.1-sol', 'medium'), {}, { cwd: null }],
  ['codex runner with args', r('codex2', 'gpt-6.1-sol', 'medium'), {}, { resumeId: 'thread-3' }],
  ['agy fresh', r('agy', 'gemini-4-carbon', 'medium'), {}, { logFile: `${AGENT}/agy-1-1.log` }],
  ['agy level in model', r('agy', 'gemini-4-carbon-medium', 'medium'), {}, {}],
  ['agy resume', r('agy', 'gemini-4-argon', 'high'), {}, { resumeId: 'conv-1', logFile: `${AGENT}/agy-2-2.log` }],
  ['agy readOnly', r('agy', 'gemini-4-carbon', 'low'), { readOnly: true }, {}],
  ['agy bypass', r('agy', 'gemini-4-carbon', 'medium', { permissions: 'bypass' }), {}, {}],
  ['agy helpers git grant', r('agy', 'gemini-4-carbon', 'medium'), {}, { helpers: true, gitGrant: '/repo/.git/worktrees/wf-2' }],
  ['muse fresh', r('muse', 'muse-wonder-1.0', 'medium'), {}, {}],
  ['muse resume', r('muse', 'muse-wonder-1.0', 'medium'), {}, { resumeId: 'sess-1' }],
  ['muse bypass', r('muse', 'muse-ember-1.0', 'none', { permissions: 'bypass' }), {}, {}],
  ['muse readOnly', r('muse', 'muse-wonder-full-1.0', 'max'), { readOnly: true }, { helpers: true }],
  ['custom claude transcript', r('cc', 'whatever', undefined), {}, { sessionId: SESSION }],
  ['custom claude transcript resume', r('cc', undefined, undefined), {}, { resumeId: SESSION }],
  ['custom codex transcript', r('cx', undefined, undefined), {}, {}],
  ['custom codex transcript resume', r('cx', undefined, undefined), {}, { resumeId: 'thread-4' }],
  ['custom plain', r('plain', undefined, undefined), {}, { sessionId: SESSION }],
].map(([name, resolved, opts, context]) => ({ name, resolved, opts, context: { ...base, ...context } }));

export const HC_CASES = [
  ['plain', { runId: 'wf_0123456789ab', index: 0, attempt: 1, engineTerminal: 't7', cwd: CWD, runDir: RUN, runnerArgv: ['claude', '--model', 'x', PROMPT] }],
  ['kept, named, env', { runId: 'wf_0123456789ab', index: 12, attempt: 3, engineTerminal: 't7', cwd: CWD, runDir: RUN, runnerArgv: ['codex', 'resume', 'th'], keepAgents: true, name: 'review-opus-2', env: ['MUSE_EXPERIMENTAL_MEMORY=0', `TMPDIR=${AGENT}`] }],
];

// [name, opts, leadDefault or null]
export const PROFILE_CASES = [
  ['nothing', {}, null],
  ['profile opus', { profile: 'opus' }, null],
  ['profile sol', { profile: 'sol' }, null],
  ['profile sol, effort and tier', { profile: 'sol', effort: 'high', tier: 'fast' }, null],
  ['model claude', { model: 'claude-sonnet-5-5' }, null],
  ['model alias', { model: 'sonnet' }, null],
  ['model gpt', { model: 'gpt-6.1-terra' }, null],
  ['model gemini', { model: 'gemini-4-carbon' }, null],
  ['model gemini level', { model: 'gemini-4-argon-high' }, null],
  ['model muse', { model: 'muse-ember-1.0', effort: 'none' }, null],
  ['runner codex', { runner: 'codex' }, null],
  ['runner agy', { runner: 'agy', effort: 'max' }, null],
  ['runner muse', { runner: 'muse' }, null],
  ['tier on claude', { tier: 'fast' }, null],
  ['tier on muse', { runner: 'muse', tier: 'ultrafast' }, null],
  ['permissions bypass', { permissions: 'bypass' }, null],
  ['lead codex, nothing', {}, { runner: 'codex', model: 'gpt-6.1-sol' }],
  ['lead codex, runner claude', { runner: 'claude' }, { runner: 'codex', model: 'gpt-6.1-sol' }],
  ['lead muse, runner muse', { runner: 'muse' }, { runner: 'muse', model: 'muse-wonder-1.0' }],
  ['lead claude, model gpt', { model: 'gpt-6-astra' }, { runner: 'claude', model: 'claude-opus-5-5' }],
  ['custom runner', { runner: 'plain' }, null],
  ['custom runner, model and effort', { runner: 'cc', model: 'm', effort: 'anything' }, null],
  ['error: unknown profile', { profile: 'nope' }, null],
  ['error: unknown runner', { runner: 'nope' }, null],
  ['error: unknown permissions', { permissions: 'ask' }, null],
  ['error: agy refuses claude', { runner: 'agy', model: 'claude-opus-5-5' }, null],
  ['error: agy level clash', { model: 'gemini-4-carbon-low', effort: 'high' }, null],
  ['error: ultra on codex', { runner: 'codex', effort: 'ultra' }, null],
  ['error: ultra on muse', { runner: 'muse', effort: 'ultra' }, null],
  ['error: unknown effort', { runner: 'claude', effort: 'minimal' }, null],
  ['error: unknown tier', { runner: 'codex', tier: 'warp' }, null],
  ['error: alias off claude', { runner: 'codex', model: 'opus' }, null],
].map(([name, opts, lead]) => ({ name, opts, lead }));

// Keys (src/keys.mjs) of calls resolved through resolveProfile: [name, prev, prompt, opts].
export const KEY_CASES = [
  ['first call', '', 'Review the diff.', {}],
  ['chained', 'h1:3334dcbb133a37d7c12ac592597731a490f9d22398840bbb208638dd55af2844', 'Next.', { label: 'not in the key', phase: 'nor this' }],
  ['schema, worktree, cwd', '', 'Build it.', { schema: { type: 'object', properties: { ok: { type: 'boolean' } } }, isolation: 'worktree', cwd: '/w' }],
  ['codex profile with tier', '', 'Fix it.', { profile: 'sol' }],
  ['readOnly bypass sandbox', '', 'Look.', { runner: 'codex', readOnly: true, permissions: 'bypass', sandbox: 'read-only' }],
  ['tier ignored on claude', '', 'Look.', { tier: 'fast' }],
  ['muse effort', '', 'Look.', { model: 'muse-wonder-1.0', effort: 'high' }],
].map(([name, prev, prompt, opts]) => ({ name, prev, prompt, opts }));

// Helper keys: [name, askerKey, question, askerCwd, effort].
export const HELPER_KEY_CASES = [
  ['default effort', 'h1:3334dcbb133a37d7c12ac592597731a490f9d22398840bbb208638dd55af2844', 'Where is X defined?', undefined, undefined],
  ['asker cwd, high', 'h1:3334dcbb133a37d7c12ac592597731a490f9d22398840bbb208638dd55af2844', 'Where is X defined?', '/w', 'high'],
].map(([name, askerKey, question, askerCwd, effort]) => ({ name, askerKey, question, askerCwd, effort }));

// framePrompt: [name, options], with PROMPT.
export const FRAME_CASES = [
  ['plain', {}],
  ['schema', { schema: { type: 'object', required: ['ok'] } }],
  ['readOnly', { readOnly: true }],
  ['readOnly by instruction, helpers', { readOnly: true, byInstruction: true, helpers: { max: 4, effort: 'medium' } }],
  ['helpers', { helpers: { max: 2, effort: 'low' }, fleet: "'/opt/fleet tools/bin/fleet'" }],
  ['a helper', { helper: true, readOnly: true }],
].map(([name, options]) => ({ name, options, prompt: PROMPT }));

export const NAME_CASES = ['propose:Opus', '--Review  the PR--', 'ÄÖÜ', 'a'.repeat(40), ''];
export const SUFFIX_CASES = [['review', 1], ['review', 2], ['a'.repeat(32), 10], ['abc-', 3]];
export const WORDS = ['/plain/path', '/with space/x', "it's", '/a/b:c@d%e+f=g,h'];
