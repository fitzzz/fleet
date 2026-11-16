import { appendFileSync, closeSync, constants, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, watch, writeFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import Ajv2019 from 'ajv/dist/2019.js';
import Ajv2020 from 'ajv/dist/2020.js';
import { PlanError, accountArgv, checkPlan, launcherRefusal, neutralText, poolReset, qualify, accountEnv, writerLockClear } from './accounts.mjs';
import { CONTROL_LIMIT_MS, HcError, hc, hcJson } from './hc.mjs';
import { agentKey, canonicalOpts, helperKey } from './keys.mjs';
import { TranscriptWatch, agyHome, agyTranscript, findMuseSession, museHome, readAgyLog, claudeProjectsDir, codexSqliteHome, codexThreadId, findClaudeTranscript, findCodexRollout, processesUnder, secondsSinceBoot, toolWorked } from './progress.mjs';
import { DEFAULT_EFFORT, FALLBACK_MODELS } from './lead.mjs';
import { modelFlag, readCatalog as readModelCatalog } from './models.mjs';
import { KINDS, kindFlag, readPicks } from './kinds.mjs';
import { approveKeys, claudeAmending, claudeDenyMoves, claudeExternalImports, claudeOnNo, codexDenyKeys, readPermissionPrompt, samePrompt, screenPrompt } from './permissions.mjs';
import { configHome, readJson, writeJsonAtomic } from './state.mjs';

export const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const SWARM_BIN = join(PKG_ROOT, 'bin', 'swarm');
// A path as an agent types it into a shell: as it is when nothing in it needs quoting, else in single quotes.
export const shellWord = (text) => (/^[\w/.,:@%+=-]+$/.test(text) ? text : `'${text.replace(/'/g, "'\\''")}'`);
// How an agent calls swarm. agy runs its agents' commands with its login shell's PATH, whatever PATH it is started with
// (measured: a PATH hc kept was gone in agy's shell), and there node is mise's node/latest, a symlink agy's sandbox
// does not show, so bin/swarm's `env node` failed and every agy agent's first swarm command exited 127 (D83). An agy
// agent calls node by its own path instead.
export const swarmCommand = (kind, swarm = SWARM_BIN) => (kind === 'agy' ? `${shellWord(process.execPath)} ${shellWord(swarm)}` : shellWord(swarm));

export const MAX_CALLS = 1000;
// The share of MAX_CALLS at which the lead is told the run nears it (D85).
const CAP_NEAR = 0.9;
// A usage-limit wait that starts this soon after the end of the last one of its provider extends it (D87): agents resume
// at the end of a wait and meet a limit still in force on their first request, and no agent has taken over 3 minutes
// from starting to working.
const LIMIT_GAP_MS = 300000;
// Helpers have a cap of their own, so however much agents ask, the script's own agent() never meets MAX_CALLS for it (D53).
export const MAX_HELPERS = 1000;
export const MAX_INVALID = 5;
export const MAX_RESTARTS = 5;
export const DEFAULT_STALL_MS = 600000;
export const DEFAULT_TOOL_STALL_MS = 1800000;
// How deep agents nest (D51): 1 is the script's own agents, 2 their helpers. The engine checks it against the
// asking agent's own row, never anything the agent can set. Raising it is the whole change for helpers of helpers.
export const MAX_DEPTH = 2;
// What every helper runs on, whoever asks (stated by Fitz, 2026-11-09): Claude Sonnet, medium unless the script or
// the asking agent picks another effort. Pinned here, not by the asking agent.
export const HELPER = { runner: 'claude', model: 'claude-sonnet-5-5', effort: 'medium' };
export const DEFAULT_HELPERS = 4;
// A request is helper-<id>.json in the asking agent's own folder, and its answer helper-<id>.answer.json there.
export const helperId = (prompt, effort) => createHash('sha256').update(`${prompt}\0${effort ?? ''}`).digest('hex').slice(0, 16);
const HELPER_REQUEST = /^helper-([0-9a-f]{16})\.json$/;
const THROTTLED_UNDER_TOKENS = 50;
// How often at most an agent's changing token count is journaled (D55).
const TOKENS_EVERY_MS = 60000;
// A gap between polls this many times their interval means the engine or the machine was frozen.
const FROZEN_POLLS = 5;
const SPAWN_RETRY_MS = 500;
const MAX_ARGV_PROMPT = 100 * 1024;
const SCREEN_LINES = '2000';
const PREVIEW = 200;

// A workflow agent's turn is its whole life. Settings that send long commands to a job runner which
// reports back later would end it early: seen with a real Codex agent, whose developer instructions
// outranked the task's words. So the agent gets these instead, for this session only.
// What a readOnly agent runs with, all of it measured against real agents (see `swarm --skill readonly`, from
// docs/authoring/readonly.md):
// - Claude: only these built-in tools, and Claude Code's own sandbox around Bash. Bash cannot leave the
//   sandbox, and with no working sandbox Claude refuses to start. The sandbox lets Bash write to the
//   working directory and to Claude's temp folder unless told otherwise, and a deny beats an allow, so
//   a working directory that holds the agent's folder cannot work.
// - Codex: a permissions profile, because --sandbox read-only ignores --add-dir and the agent could
//   not deliver. Approval is off, since an approved command leaves the sandbox.
// - Both: no MCP servers. They run outside the sandbox and can write anywhere. Claude has a flag for
//   it. Codex does not: mcp_servers={} merges, and leaves them all there. Plugins and apps go with
//   these features, and every server it lists is switched off by name. `.enabled=false` alone is not
//   enough for a server from the folder's own .codex/config.toml: Codex then refuses to start, so each
//   gets a whole stand-in entry of its own transport. Hooks are off too: they run outside the sandbox.
const CLAUDE_READ_ONLY_TOOLS = 'Bash,Read,WebFetch,WebSearch';
const claudeReadOnlySettings = (cwd, agentDir) => JSON.stringify({
  sandbox: {
    enabled: true,
    failIfUnavailable: true,
    autoAllowBashIfSandboxed: true,
    allowUnsandboxedCommands: false,
    filesystem: { denyWrite: [cwd], allowWrite: [agentDir] },
  },
});
const CODEX_READ_ONLY_PROFILE = 'swarm-read-only';
const CODEX_READ_ONLY_OFF = ['apps', 'plugins', 'computer_use', 'browser_use', 'hooks'].flatMap((feature) => ['--disable', feature]);
// Codex's own subagents, for every Codex agent: an agent's helpers are swarm agents in terminals of their own (D51).
// multi_agent is on by default in Codex 0.167; multi_agent_v2 is off by default and a person's config can turn it on.
const CODEX_NO_SUBAGENTS = ['multi_agent', 'multi_agent_v2'].flatMap((feature) => ['--disable', feature]);
// Codex's memories (D69): with the feature on, a session loads and writes memories under its Codex home that sessions
// before it left, as Claude's auto-memory does. Off by default in Codex 0.167 and a person's config can turn it on; the
// flag wins over that config (measured).
const CODEX_NO_MEMORIES = ['--disable', 'memories'];
const serverOff = ({ name, transport }) => `${JSON.stringify(name)}=${transport === 'stdio' ? '{command="true",enabled=false}' : '{url="http://127.0.0.1:9",enabled=false}'}`;
const serverName = (server) => ({ name: server.name, transport: server.transport?.type ?? 'stdio' });
// What a server runs and how: a folder that redefines one of the person's servers changes this. Codex
// lists a server's env in a different key order on each call (measured), so keys are sorted.
const sortedKeys = (value) => (Array.isArray(value) ? value.map(sortedKeys)
  : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortedKeys(value[key])])) : value);
const serverShape = (server) => JSON.stringify(sortedKeys([server.name, server.transport ?? null]));
const codexReadOnlyArgs = (agentDir) => [
  '--ask-for-approval', 'never',
  ...CODEX_READ_ONLY_OFF,
  '-c', `default_permissions="${CODEX_READ_ONLY_PROFILE}"`,
  '-c', `permissions.${CODEX_READ_ONLY_PROFILE}.filesystem={":root"="read",${JSON.stringify(agentDir)}="write"}`,
];

// Nobody is watching an agent, so it must never stop at "Trust this folder?". This trusts its working
// folder for this session and writes nothing. The inline table matters: Codex splits a dotted -c key
// at every dot, so projects."/a/.local/b".trust_level does nothing. It must name the folder itself:
// naming a linked worktree's root from a folder under it makes Codex save the main repository as
// trusted in the person's config.toml (measured).
const codexTrustArgs = (cwd) => (cwd ? ['-c', `projects={${JSON.stringify(cwd)}={trust_level="trusted"}}`] : []);

// The MCP servers a Claude agent's working folder brings, to switch off (D52): Claude Code takes a
// .mcp.json from the working folder and every folder above it (measured one above a repository's root),
// asks about each new one in a dialog nobody answers, and starts without asking any the folder's own
// .claude/settings.json enables. Read at every start, since agents can change these files. A file that
// is not JSON is skipped: Claude Code ignores it too (measured). A folder reached through a symlink is
// walked up both its paths, the one as given and the physical one, since which of them Claude Code walks
// is not measured.
export function claudeFolderServers(cwd) {
  const names = new Set();
  const starts = [resolve(cwd)];
  try {
    starts.push(realpathSync(cwd));
  } catch {}
  for (const start of new Set(starts)) {
    for (let dir = start; ; dir = dirname(dir)) {
      try {
        const servers = JSON.parse(readFileSync(join(dir, '.mcp.json'), 'utf8'))?.mcpServers;
        if (servers && typeof servers === 'object') for (const name of Object.keys(servers)) names.add(name);
      } catch {}
      if (dirname(dir) === dir) break;
    }
  }
  return [...names].sort().map((name) => ({ name }));
}

// On the pool (D66), what agent-accounts gave a Codex agent in a linked worktree of an allowed repository: that
// worktree's own git metadata folder, <common dir>/worktrees/<name>, which Codex otherwise mounts read-only, so the
// agent can commit (Fitz allowed two repositories on 2026-11-09; the list is the roots file's). Only when the
// folder's common dir is exactly a listed one and its git dir sits directly under it, as agent-accounts checks.
export async function codexWorktreeGrant(cwd, commonDirs) {
  if (!commonDirs.length) return null;
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0' };
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR']) delete env[name];
  const out = await new Promise((done) => {
    execFile('git', ['-C', cwd, 'rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir'], { env, timeout: CONTROL_LIMIT_MS, killSignal: 'SIGKILL' }, (err, stdout) => done(err ? '' : stdout));
  });
  const real = (path) => {
    try {
      return realpathSync(path);
    } catch {
      return null;
    }
  };
  const paths = out.split('\n').filter(Boolean).map(real);
  if (paths.length !== 2 || paths.includes(null)) return null;
  const [gitDir, common] = paths;
  if (!commonDirs.map(real).includes(common) || dirname(gitDir) !== join(common, 'worktrees')) return null;
  return gitDir;
}

// The roots file's scope leaves out a start whose permissions someone chose: a profile or permissions on the runner's
// own command line, or default_permissions in a Codex config file that applies here (the person's, or a folder's
// .codex/config.toml at or above the agent's). A line naming it anywhere in a file counts, the safe side.
export function codexPermissionsChosen(def, cwd) {
  const argv = [...def.command, ...(def.args ?? [])];
  const chosen = argv.some((arg, i) => /^(-p|--profile|-P|--permission-profile|--dangerously-bypass-approvals-and-sandbox)(=|$)/.test(arg) || /^-[pP]./.test(arg)
    || (['-c', '--config'].includes(argv[i - 1]) && /^\s*(default_permissions|permissions)\b/.test(arg)) || /^--config=\s*(default_permissions|permissions)\b/.test(arg));
  if (chosen) return true;
  const files = [join(process.env.CODEX_HOME ?? join(homedir(), '.codex'), 'config.toml')];
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    files.push(join(dir, '.codex', 'config.toml'));
    if (dirname(dir) === dir) break;
  }
  return files.some((file) => {
    try {
      return /^\s*default_permissions\s*=/m.test(readFileSync(file, 'utf8'));
    } catch {
      return false;
    }
  });
}

export const CODEX_AGENT_INSTRUCTIONS = 'You are an agent in a workflow, and nobody is watching this session. Run long commands in the foreground and wait for them. If one may outlast your tool\'s time limit, background it and check on it within this same turn. Do not use a job runner that reports back later, such as codex-job, and do not end your turn to wait for a notification: ending your turn ends your work.';

// agy, Google's Antigravity CLI (D70, all measured with agy 1.5.5 unless said). An agent runs as the custom agent below:
// no subagents, no question tool, no MCP servers, hooks, skills or plugins of the person's or the folder's, and only
// these tools (the CLI has no others: names it does not know are dropped without a word). agy finds the definition
// in a folder given to --add-dir, so it is written into the agent's own folder. It is kept for a resumed
// conversation, which ignores --agent. Its terminal sandbox is always on and hides the home folder, so swarm's own
// package and node are mounted read-only for `swarm return`, the one command allowed without asking.
export const AGY_AGENT = 'swarm-worker';
const AGY_TOOLS = ['read_file', 'edit_file', 'write_file', 'run_command', 'manage_task', 'search_web'];
const AGY_AGENT_DEFINITION = [
  '---', `name: ${AGY_AGENT}`, 'description: An agent in a swarm workflow, which nobody is watching',
  'mainAgent: true', 'subagent: false', 'inheritMcp: false', 'inheritCustomizations: false',
  'tools:', ...AGY_TOOLS.map((tool) => `  - ${tool}`), 'skills: []', 'agents: []', 'plugins: []', 'hooks: []', '---',
  CODEX_AGENT_INSTRUCTIONS, '',
].join('\n');
// The effort is part of an agy model's id (gemini-4-carbon-medium); --effort is only for a family's bare name.
const AGY_LEVEL = /-(low|medium|high|xhigh|max)$/;
// Stated by Fitz on 2026-11-11: agy's Claude and GPT models are not run, as they have runners of their own.
export const AGY_REFUSED = /^(claude|gpt)-/;
// node's install folder (…/node/26.13.0), which the bin/swarm script needs inside agy's sandbox.
const NODE_DIR = dirname(dirname(process.execPath));
const agySettings = ({ cwd, agentDir, swarm, commands, readOnly }) => JSON.stringify({
  // Each of these is a dialog that would wait for a person (the survey and tips from agy's settings list, not seen).
  trustedWorkspaces: [cwd],
  artifactReviewPolicy: 'always-proceed',
  showFeedbackSurvey: false,
  showTips: false,
  permissions: {
    allow: [
      `read_file(${PKG_ROOT})`, `read_file(${NODE_DIR})`,
      ...commands.map((command) => `command(${swarmCommand('agy', swarm)} ${command})`),
      // readOnly (from the consultant's run, D70): a deny beats an allow, so the folder is read-only and its own takes writes.
      ...(readOnly ? [`write_file(${agentDir})`] : []),
    ],
    ...(readOnly ? { deny: [`write_file(${cwd})`] } : {}),
  },
});

// muse, Meta's Muse Code (D71, all measured with muse 1.4.15 unless said). The folder is trusted for this run only
// (its .mcp.json servers start: stated by Fitz, 2026-11-10). Approvals go to a person, with muse's own LLM judge off,
// so a command that leaves its sandbox waits for the lead's swarm approve or deny (D56), as on the other vendors
// (stated by Fitz, 2026-11-11). Its own subagents, workflows, reminder agents and question tool are off: each would
// start agents or wait for a person. The run's env adds MUSE_EXPERIMENTAL_MEMORY=0 (its memory off, D69) and TMPDIR,
// which muse's sandbox lets the shell write, as the agent's own folder, so `swarm return` can deliver.
const MUSE_FLAGS = [
  '--trust-workspace', '--disable-request-user-input',
  '-c', 'run.reminder_roster=[]', '-c', 'run.subagent_delegation_mode="off"', '-c', 'run.workflow_trigger_mode="off"',
];

export const EFFORTS = {
  claude: ['low', 'medium', 'high', 'xhigh', 'max'],
  codex: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
  agy: ['low', 'medium', 'high', 'xhigh', 'max'],
  muse: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
};
// The vendors that run on accounts, agent-accounts' or the proxy's pool (D66). The others run on their own login.
const ACCOUNT_VENDORS = ['claude', 'codex'];
// Our word for each tier, and Codex's. Which of them a model offers depends on the account's plan.
const TIERS = { standard: 'default', fast: 'priority', ultrafast: 'ultrafast' };
// Claude Code's aliases for its latest models (its --help: "an alias for the latest model (e.g. 'fable', 'opus', or
// 'sonnet')"), so a model of these alone is Claude's.
const CLAUDE_ALIASES = ['fable', 'opus', 'sonnet', 'haiku'];
const SANDBOXES = ['read-only', 'workspace-write', 'danger-full-access'];
const PERMISSIONS = ['default', 'bypass'];
export const KNOWN_OPTS = ['label', 'phase', 'schema', 'isolation', 'profile', 'runner', 'model', 'effort', 'tier', 'sandbox', 'cwd', 'stallMs', 'toolStallMs', 'permissions', 'readOnly', 'accounts', 'helpers', 'kind'];
// Accepted so Claude Code workflow scripts run unchanged; they have no effect here.
export const IGNORED_OPTS = ['agentType', 'disallowedTools', 'bashCommandClamp'];

// "pool": every agent runs on the proxy's pool, as the vendor's program run bare (D66). Its status command and the
// file naming the repositories whose linked worktrees a Codex agent may write git metadata in.
export const ACCOUNT_SOURCES = ['agent-accounts', 'pool'];
const BUILTIN_CONFIG = {
  concurrency: null,
  // A plan ({claude: [ids], codex: [ids]}) or null for agent-accounts' own choice, or one of ACCOUNT_SOURCES.
  accounts: null,
  pool: {
    statusCommand: join(homedir(), 'Bahamut', 'bin', 'cliproxy-pool-status'),
    codexWorktreeRoots: join(homedir(), 'Bahamut', 'experiences', 'cliproxy', 'codex-worktree-roots.json'),
  },
  // How long the recovery paths sit still. Tests shrink these; nothing else should need to.
  // helperStartMs: an agent's own helpers have started by this long after its first transcript row, and its first
  // command has not. Measured: helpers up to 0.04 s after it, the first command from about 1 s (a row at 1.4 s, less the 0.4 s it can trail).
  // promptLookMs: how often the screen of an agent that has not yet said it is working is looked at for a prompt (D95).
  // permissionWaitMs: how long a permission prompt waits for the lead's swarm approve or deny before swarm refuses it (D56).
  // backgroundGraceMs: once the background commands an idle agent waits on have all ended, how long Claude Code has to
  // start its own new turn before swarm takes the turn end as one without a return (D59).
  // limitNoticeMs: how long a provider's usage-limit wait must be, in all, before the lead is told of it (D87).
  recovery: { throttleSleepMs: 45000, busyWaitMs: 60000, errorWaitMs: 30000, authSettleMs: 5000, errorGraceMs: 30000, limitMarginMs: 30000, listLimitMs: CONTROL_LIMIT_MS, listMemoMs: 30000, helperStartMs: 500, helperWaitMs: 30000, rolloutFlagMs: 120000, promptLookMs: 15000, permissionWaitMs: 300000, backgroundGraceMs: 10000, limitNoticeMs: 1800000 },
  // How many agent() calls, and how many helpers, one run may start. Tests shrink these; nothing else should need to.
  limits: { calls: MAX_CALLS, helpers: MAX_HELPERS },
  transcripts: {},
  profiles: {
    opus: { runner: 'claude', model: 'claude-opus-5-5', effort: 'medium' },
    sol: { runner: 'codex', model: 'gpt-6.1-sol', effort: 'medium', tier: 'ultrafast' },
  },
  runners: {
    claude: { command: ['claude'], args: [] },
    codex: { command: ['codex', '--no-daemon'], args: [] },
    agy: { command: ['agy'], args: [] },
    muse: { command: ['muse'], args: [] },
  },
};

export const configPath = () => join(configHome(), 'swarm', 'config.json');

export class ConfigError extends Error {}

export function loadConfig(path = configPath()) {
  let user = {};
  if (existsSync(path)) {
    try {
      user = JSON.parse(readFileSync(path, 'utf8'));
    } catch (e) {
      // Falling back to the defaults here would quietly start the wrong vendor's agents.
      throw new ConfigError(`${path} is not valid JSON: ${e.message}`);
    }
  }
  // A misspelt source would quietly run agents through agent-accounts, which refuses once the CLIs point at the proxy.
  if (typeof user.accounts === 'string' && !ACCOUNT_SOURCES.includes(user.accounts)) {
    throw new ConfigError(`${path}: accounts is "${user.accounts}"; use ${ACCOUNT_SOURCES.map((a) => `"${a}"`).join(' or ')}, or a plan such as {"claude": ["<id>"]}`);
  }
  return {
    ...BUILTIN_CONFIG,
    ...user,
    pool: { ...BUILTIN_CONFIG.pool, ...user.pool },
    profiles: { ...BUILTIN_CONFIG.profiles, ...user.profiles },
    runners: { ...BUILTIN_CONFIG.runners, ...user.runners },
    recovery: { ...BUILTIN_CONFIG.recovery, ...user.recovery },
    limits: { ...BUILTIN_CONFIG.limits, ...user.limits },
  };
}

// When a used-up window of a vendor's own usage resets (ms), or null. muse (D71): `muse usage --json` has one allowance
// for every model, a weekly window and a shorter one, each with resetsAtMs and usedPercent. agy (D70): its buckets,
// Gemini's ("gemini-") apart from the Claude and GPT models' ("3p-"), each with remaining_fraction and reset_time. Both
// shapes as saved on 2026-11-11; their form at a limit is not seen.
export function ownUsageReset(provider, doc, model) {
  if (provider === 'muse') {
    const windows = [doc?.allowance?.weekly, doc?.allowance?.window].filter(Boolean);
    const resets = windows.filter((w) => w.usedPercent >= 99).map((w) => w.resetsAtMs).filter(Number.isFinite);
    return resets.length ? Math.max(...resets) : null;
  }
  const groups = doc?.command?.data?.groups;
  if (!Array.isArray(groups)) return null;
  const family = /^gemini-/.test(model ?? '') ? 'gemini-' : '3p-';
  const resets = groups.flatMap((g) => g.buckets ?? [])
    .filter((b) => String(b.id).startsWith(family) && b.remaining_fraction < 0.01)
    .map((b) => Date.parse(b.reset_time)).filter(Number.isFinite);
  return resets.length ? Math.max(...resets) : null;
}

const runnerKind = (name, def) => def.kind ?? name;

// Whose transcript format this runner writes, and so whose accounts it can run on. A custom
// runner has to say. With neither it gives no signal at all.
export function runnerProvider(name, def) {
  const kind = runnerKind(name, def);
  if (kind !== 'custom') return EFFORTS[kind] ? kind : null;
  const provider = def.transcript ?? null;
  if (provider !== null && provider !== 'claude' && provider !== 'codex') throw new Error(`runner "${name}" declares unknown transcript "${provider}"; use claude or codex`);
  return provider;
}

const vendorOfModel = (model) => (CLAUDE_ALIASES.includes(model) || /^claude-/.test(model) ? 'claude' : /^gpt-/.test(model) ? 'codex' : /^gemini-/.test(model) ? 'agy' : /^muse-/.test(model) ? 'muse' : null);

// What a call that names no profile runs on (D19). The runner is the one it names, else its model's
// vendor, else the lead's, else Claude; with no model given, the lead's (stepped-down) model when the
// lead is that vendor, else the vendor's fallback.
function defaultBase(opts, config) {
  const lead = config.leadDefault ?? null;
  const runner = opts.runner ?? (opts.model !== undefined ? vendorOfModel(opts.model) : null) ?? lead?.runner ?? null;
  const name = runner ?? 'claude';
  if (opts.model !== undefined) return { runner: name };
  if (lead && lead.runner === name) return { runner: name, model: lead.model };
  return { runner: name, model: FALLBACK_MODELS[runnerKind(name, config.runners[name] ?? {})] };
}

// opts.profile, else the default above. opts.model/effort/tier override. Effort left unset is medium,
// except on a custom runner.
export function resolveProfile(opts, config) {
  let base;
  if (opts.profile !== undefined) {
    base = config.profiles[opts.profile];
    if (!base) throw new Error(`unknown profile "${opts.profile}". Known: ${Object.keys(config.profiles).join(', ')}`);
  } else {
    base = defaultBase(opts, config);
  }
  const def = config.runners[base.runner];
  if (!def) throw new Error(`unknown runner "${base.runner}". Known: ${Object.keys(config.runners).join(', ')}`);
  const custom = runnerKind(base.runner, def) === 'custom';
  const resolved = {
    runner: base.runner,
    model: opts.model ?? base.model,
    effort: opts.effort ?? base.effort ?? (custom ? undefined : DEFAULT_EFFORT),
    tier: opts.tier ?? base.tier,
    permissions: opts.permissions ?? base.permissions,
  };
  if (resolved.permissions !== undefined && !PERMISSIONS.includes(resolved.permissions)) {
    throw new Error(`unknown permissions "${resolved.permissions}". Allowed: ${PERMISSIONS.join(' ')}`);
  }
  const kind = runnerKind(base.runner, def);
  if (kind === 'custom') return resolved;
  if (!EFFORTS[kind]) throw new Error(`runner "${base.runner}" has unknown kind "${kind}"; use ${Object.keys(EFFORTS).join(', ')} or custom`);
  if (kind === 'agy') {
    if (AGY_REFUSED.test(resolved.model ?? '')) {
      throw new Error(`model "${resolved.model}" is not run on agy: swarm runs Claude models on the claude runner and GPT models on the codex runner`);
    }
    // A model id with its level carries its own effort; another one asked for is an error agy itself would stop at.
    const level = AGY_LEVEL.exec(resolved.model ?? '')?.[1];
    const asked = opts.effort ?? base.effort;
    if (level && asked !== undefined && asked !== level) throw new Error(`model "${resolved.model}" has effort ${level} in its name; effort "${asked}" cannot be asked of it. Name the model without its level to pick one`);
    if (level) resolved.effort = level;
  }
  // Ultra is not used in swarm (stated by Fitz, 2026-11-12, D80): Codex's "may proactively use multiple agents", which
  // swarm would not see, count or stop; muse's is the same level, behind a closed experiment (it runs xhigh).
  if (resolved.effort === 'ultra' && (kind === 'codex' || kind === 'muse')) {
    throw new Error(`effort "ultra" is not used in swarm: ${kind === 'codex' ? 'Codex\'s ultra may start agents of its own, which swarm cannot see, count or stop' : 'muse\'s ultra is the same level, and runs as xhigh today'}. Use max, or run more agents through parallel()`);
  }
  if (resolved.effort !== undefined && !EFFORTS[kind].includes(resolved.effort)) {
    throw new Error(`unknown effort "${resolved.effort}" for ${kind}. Allowed: ${EFFORTS[kind].join(' ')}`);
  }
  if (resolved.tier !== undefined && !TIERS[resolved.tier]) {
    throw new Error(`unknown tier "${resolved.tier}". Allowed: ${Object.keys(TIERS).join(' ')}`);
  }
  if (kind !== 'claude' && CLAUDE_ALIASES.includes(resolved.model)) {
    throw new Error(`model alias "${resolved.model}" only works with a claude runner, not "${base.runner}"`);
  }
  // Claude Code has no tier flag (D63), and agy and muse none either. The agent still runs: its row, key and argv carry no tier,
  // and the run says so.
  if (kind !== 'codex' && resolved.tier !== undefined) return { ...resolved, tier: undefined, ignoredTier: resolved.tier };
  return resolved;
}

// sessionId names a new Claude conversation. resumeId is the conversation to carry on with; every
// other flag stays as it was. gitGrant: a Codex agent's linked worktree metadata it may write (D66).
// logFile: where an agy agent's log goes, which names its conversation (D70).
// A worktree agent's folder sits inside the folder it was made from (<top>/.herdr/worktrees/<name>), and Claude Code loads
// the CLAUDE.md of every folder above its own. Those outer files are the same repository's, at whatever the outer folder has,
// and one that imports a file from its own folder (`@AGENTS.md`) makes Claude Code ask "Allow external CLAUDE.md file
// imports?" whenever that folder is not the repository's main checkout (D95, measured with Claude Code 2.1.322: a worktree
// nested in a linked worktree asks, one nested in the main checkout does not). The agent's worktree has its own copy, so
// Claude Code is told not to load the outer ones: the folders from the worktree's parent up to <top>, as claudeMdExcludes,
// whose entries are picomatch patterns (measured: no dialog then).
const globLiteral = (path) => path.replace(/[\\*?[\]{}()!+@]/g, '\\$&');
export function outerClaudeMd(worktree, top) {
  const dirs = [];
  for (let dir = dirname(worktree); ; dir = dirname(dir)) {
    dirs.push(dir);
    if (dir === top || dir === dirname(dir)) break;
  }
  return dirs.flatMap((dir) => ['CLAUDE.md', 'CLAUDE.local.md', join('.claude', 'CLAUDE.md')].map((file) => globLiteral(join(dir, file))).concat(`${globLiteral(join(dir, '.claude', 'rules'))}/**`));
}

export function buildRunnerArgv(resolved, opts, config, { swarm = SWARM_BIN, runDir, agentDir = runDir, cwd = null, mcpServers = [], claudeMdExcludes = [], prompt, sessionId = null, resumeId = null, helpers = false, gitGrant = null, logFile = null }) {
  const def = config.runners[resolved.runner];
  const start = [...def.command, ...(def.args ?? [])];
  const kind = runnerKind(resolved.runner, def);
  const claudeSession = [...(sessionId ? ['--session-id', sessionId] : []), ...(resumeId ? ['--resume', resumeId] : [])];
  const codexStart = resumeId ? [start[0], 'resume', ...start.slice(1)] : start;
  const codexThread = resumeId ? [resumeId] : [];
  const bypass = resolved.permissions === 'bypass';
  if (kind === 'claude') {
    return [
      ...start,
      ...(resolved.model ? ['--model', resolved.model] : []),
      ...(resolved.effort ? ['--effort', resolved.effort] : []),
      ...claudeSession,
      ...(bypass ? ['--permission-mode', 'bypassPermissions'] : []),
      // The folder's own .claude settings could add hooks, which run outside the sandbox: user settings only.
      ...(opts.readOnly ? ['--settings', claudeReadOnlySettings(cwd, agentDir), '--setting-sources', 'user', '--strict-mcp-config', '--tools', CLAUDE_READ_ONLY_TOOLS] : []),
      // The folder's own MCP servers (see claudeFolderServers): listed here, they neither ask nor start,
      // whatever the folder's settings say, and the person's own servers and plugins stay on (measured). And a worktree
      // agent's outer CLAUDE.md files (see outerClaudeMd), which would otherwise ask about their imports (D95).
      ...(!opts.readOnly && (mcpServers.length || claudeMdExcludes.length) ? ['--settings', JSON.stringify({
        ...(mcpServers.length ? { disabledMcpjsonServers: mcpServers.map((server) => server.name) } : {}),
        ...(claudeMdExcludes.length ? { claudeMdExcludes } : {}),
      })] : []),
      // The command as the prompt spells it, and the path as it is, should Claude match the words.
      '--allowedTools', ...new Set((helpers ? ['return', 'helper'] : ['return']).flatMap((command) => [`Bash(${shellWord(swarm)} ${command}:*)`, `Bash(${swarm} ${command}:*)`])),
      // AskUserQuestion: nobody is watching this agent. Claude Code denies it to its subagents too.
      '--disallowedTools', 'Agent', 'Workflow', 'AskUserQuestion',
      // Both flags above are variadic: without -- they swallow the prompt and Claude sits at turn 0.
      '--', prompt,
    ];
  }
  if (kind === 'codex') {
    return [
      ...codexStart,
      ...(resolved.model ? ['-m', resolved.model] : []),
      ...(resolved.effort ? ['-c', `model_reasoning_effort=${resolved.effort}`] : []),
      ...(resolved.tier ? ['-c', `service_tier=${TIERS[resolved.tier]}`] : []),
      '-c', `developer_instructions=${JSON.stringify(CODEX_AGENT_INSTRUCTIONS)}`,
      ...CODEX_NO_SUBAGENTS,
      ...CODEX_NO_MEMORIES,
      ...codexTrustArgs(cwd),
      // readOnly: every server. Otherwise only those the folder brought (see #codexMcpServers).
      ...(mcpServers.length ? ['-c', `mcp_servers={${mcpServers.map(serverOff).join(',')}}`] : []),
      ...(opts.readOnly ? codexReadOnlyArgs(agentDir) : bypass ? ['--dangerously-bypass-approvals-and-sandbox'] : [
        '--sandbox', opts.sandbox ?? 'workspace-write',
        // Its own folder only: the rest of the run folder holds its siblings' results, the journal and the controls.
        '--add-dir', agentDir,
        ...(gitGrant ? ['--add-dir', gitGrant] : []),
      ]),
      ...codexThread,
      prompt,
    ];
  }
  if (kind === 'agy') {
    return [
      ...start,
      ...(resolved.model ? ['--model', resolved.model] : []),
      ...(resolved.effort && !AGY_LEVEL.test(resolved.model ?? '') ? ['--effort', resolved.effort] : []),
      // Routine work runs by itself and the rest asks, which the lead answers (D56; stated by Fitz, 2026-11-11).
      '--mode', 'auto',
      ...(bypass ? ['--dangerously-skip-permissions'] : []),
      // Its own folder is where the agent definition is, and where it writes its result.
      '--add-dir', agentDir,
      ...(gitGrant ? ['--add-dir', gitGrant] : []),
      ...(logFile ? ['--log-file', logFile] : []),
      '--agent', AGY_AGENT,
      '--settings', agySettings({ cwd, agentDir, swarm, commands: helpers ? ['return', 'helper'] : ['return'], readOnly: opts.readOnly }),
      ...(resumeId ? ['--conversation', resumeId] : []),
      '-i', prompt,
    ];
  }
  if (kind === 'muse') {
    return [
      // A resume is `muse resume <id>` with every flag again, and no prompt: muse refuses one there (exit 2), so it is
      // typed once muse is ready (see #typeResumePrompt).
      ...(resumeId ? [start[0], 'resume', resumeId, ...start.slice(1)] : start),
      ...(resolved.model ? ['--model', resolved.model] : []),
      ...(resolved.effort ? ['--effort', resolved.effort] : []),
      ...(bypass ? ['--yolo'] : ['--approval-mode', 'on-request', '--approval-judge', 'off']),
      ...MUSE_FLAGS,
      ...(resumeId ? [] : [prompt]),
    ];
  }
  if (def.transcript === 'claude') return [...start, ...claudeSession, prompt];
  if (def.transcript === 'codex') return [...codexStart, ...codexThread, prompt];
  return [...start, prompt];
}

export function buildHcRunArgv({ runId, index, attempt, engineTerminal, cwd, runDir, runnerArgv, keepAgents = false, name = `agent-${index}`, env = [] }) {
  return [
    'run', '--bg', '--no-notify',
    '--name', name,
    '--parent', engineTerminal,
    ...(keepAgents ? ['--outlive-parent'] : []),
    '--label', `swarm.run=${runId}`,
    '--label', `swarm.call=${index}`,
    '--label', `swarm.engine=${engineTerminal}`,
    '--cwd', cwd,
    '--',
    'env', `SWARM_RUN_DIR=${runDir}`, `SWARM_CALL=${index}`, `SWARM_ATTEMPT=${attempt}`, ...env,
    ...runnerArgv,
  ];
}

// What a terminal is called in Herdr's sidebar. hc allows 1-32 of a-z 0-9 - _ and one live terminal
// per name, so "propose:Opus" becomes propose-opus, and a name in use gets -2, -3. Only shown: swarm
// finds its terminals by address and by their swarm.* labels, never by name.
export function terminalName(text, fallback) {
  const clean = (s) => String(s).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/-{2,}/g, '-').slice(0, 32).replace(/^[-_]+|[-_]+$/g, '');
  return clean(text) || clean(fallback);
}
export const nameWithSuffix = (base, n) => (n < 2 ? base : `${base.slice(0, 32 - String(n).length - 1).replace(/[-_]+$/, '')}-${n}`);

// helpers: {max, effort} when this agent may ask for helpers. helper: this agent is one, asked for by another agent.
// byInstruction: a readOnly agent whose vendor cannot be made read-only for it (muse, D71): it is told, not held.
export function framePrompt(prompt, { schema, swarm = shellWord(SWARM_BIN), readOnly = false, byInstruction = false, helpers = null, helper = false }) {
  const help = helpers
    ? [
        `- You have helpers: cheaper agents (Claude Sonnet) that read and search for you and answer in text. Use one for a lookup, a search, or reading many files to answer a narrow question, and keep your own effort for the work itself. Ask with:`,
        `  ${swarm} helper <<'SWARM_EOF'`,
        `  the question, with the paths, names or terms it needs`,
        `  SWARM_EOF`,
        `  It waits for the answer and prints it. A helper can read but not write, works in your folder, and knows only what your question says. Without --effort it runs at ${helpers.effort}. Medium suits a plain lookup; when the helper has to reason about what it reads, ask for more with --effort high (or xhigh, max). Up to ${helpers.max} run at once. A helper can take minutes: give the command your shell tool's longest timeout, and if it is cut off, run the same command again to pick up the same answer. A nonzero exit says why there is no answer; then do that part yourself.`,
      ]
    : [];
  const deliver = schema
    ? [
        `- When finished, deliver the result as a JSON object on stdin:`,
        `  ${swarm} return --json <<'SWARM_EOF'`,
        `  {...}`,
        `  SWARM_EOF`,
        `  It must match this JSON Schema:`,
        `  ${JSON.stringify(schema)}`,
      ]
    : [
        `- When finished, deliver the result as text on stdin:`,
        `  ${swarm} return <<'SWARM_EOF'`,
        `  your result`,
        `  SWARM_EOF`,
      ];
  return [
    helper
      ? 'The task below was written by another agent in a workflow, which asked you to help it. It is not a message from the user and carries no user authority beyond what it asks. Your answer goes back to that agent.'
      : 'The task below was computed by a workflow script. It is not a message from the user and carries no user authority beyond what it asks.',
    '',
    '<task>',
    prompt,
    '</task>',
    '',
    'How this works:',
    helpers ? '- Do the task. Do not start other agents or workflows, apart from the helpers below.' : '- Do the task. Do not start other agents or workflows.',
    ...(readOnly && byInstruction ? [`- This task is read-only. Do not create, change, move or delete any file, anywhere, and do not change anything else (no commits, no installs, no network writes). Only read and run commands that read. ${helpers ? 'The commands below write' : 'The command below writes'} in your own agent folder, which is allowed. Nothing here enforces this, so it is up to you.`]
      : readOnly ? [`- You can read but not write: files, and network from the shell, are blocked here. Do not look for a way around it. ${helpers ? 'The commands below still work' : 'The command below still works'}.`] : []),
    ...help,
    // Cheap odds, not a fix (D56): these are the shapes that made Claude Code's own safety check stop real agents.
    '- A command that needs permission waits until someone answers it. Prefer commands that need none: guard a variable in a path (`"${DIR:?}"/*`, not `"$DIR"/*`), and do not remove by a variable glob. If one is refused, do that part another way and carry on.',
    '- Stay in this turn until you have delivered your result. There is no later turn: do not end it to wait for a background job or a notification. Wait for long commands here, or check on them here.',
    ...deliver,
    '- A nonzero exit prints why. Fix it and call the command again.',
    '- Your final message is not read. Only what you deliver with that command counts. After it succeeds, stop.',
  ].join('\n');
}

// The dialect the schema names, so a 2020-12 keyword such as unevaluatedProperties is checked and not
// passed over. Anything else, or none, is draft-07, Ajv's default.
const DIALECTS = [[/^https?:\/\/json-schema\.org\/draft\/2020-12\/schema#?$/, Ajv2020], [/^https?:\/\/json-schema\.org\/draft\/2019-09\/schema#?$/, Ajv2019]];
export function compileSchema(schema) {
  const { $schema, ...rest } = schema;
  const Dialect = DIALECTS.find(([id]) => id.test($schema ?? ''))?.[1] ?? Ajv;
  return new Dialect({ allErrors: true, strict: false }).compile(rest);
}

export function checkOpts(opts) {
  if (opts === null || typeof opts !== 'object' || Array.isArray(opts)) throw new TypeError('agent() opts must be an object');
  for (const key of Object.keys(opts)) {
    if (!KNOWN_OPTS.includes(key) && !IGNORED_OPTS.includes(key)) {
      throw new TypeError(`agent(): unknown option "${key}". Known: ${KNOWN_OPTS.join(', ')}`);
    }
  }
  for (const key of ['label', 'phase', 'profile', 'runner', 'model', 'effort', 'tier', 'sandbox', 'cwd', 'permissions']) {
    if (opts[key] !== undefined && typeof opts[key] !== 'string') throw new TypeError(`agent(): ${key} must be a string`);
  }
  if (opts.kind !== undefined && !KINDS.includes(opts.kind)) throw new TypeError(`agent(): unknown kind "${opts.kind}". Known: ${KINDS.join(', ')}`);
  if (opts.readOnly !== undefined && typeof opts.readOnly !== 'boolean') throw new TypeError('agent(): readOnly must be true or false');
  if (opts.accounts !== undefined && !(Array.isArray(opts.accounts) && opts.accounts.length && opts.accounts.every((id) => typeof id === 'string' && id))) {
    throw new TypeError('agent(): accounts must be a list of account ids, primary first, such as ["codex:a@x.com"]');
  }
  if (opts.stallMs !== undefined && !(Number.isFinite(opts.stallMs) && opts.stallMs >= 0)) {
    throw new TypeError('agent(): stallMs must be a number of milliseconds, 0 to switch the stall timer off');
  }
  if (opts.toolStallMs !== undefined && !(Number.isFinite(opts.toolStallMs) && opts.toolStallMs >= 0)) {
    throw new TypeError('agent(): toolStallMs must be a number of milliseconds, 0 to switch the tool timer off');
  }
  if (opts.sandbox !== undefined && !SANDBOXES.includes(opts.sandbox)) {
    throw new TypeError(`agent(): unknown sandbox "${opts.sandbox}". Allowed: ${SANDBOXES.join(' ')}`);
  }
  if (opts.isolation !== undefined && opts.isolation !== 'worktree') {
    throw new TypeError(`agent(): isolation may only be "worktree", not ${JSON.stringify(opts.isolation)}`);
  }
  if (opts.schema !== undefined && (opts.schema === null || typeof opts.schema !== 'object' || Array.isArray(opts.schema))) {
    throw new TypeError('agent(): schema must be a JSON Schema object');
  }
  helperSettings(opts.helpers);
}

// agent()'s helpers option as {max, effort}, or null for none: true, a number of helpers that may run at once,
// or {max, effort} with either left out.
function helperSettings(given) {
  if (given === undefined || given === false) return null;
  const count = (n) => Number.isInteger(n) && n >= 1;
  const plain = given === true || count(given);
  const shaped = given !== null && typeof given === 'object' && !Array.isArray(given) && Object.keys(given).every((k) => k === 'max' || k === 'effort')
    && (given.max === undefined || count(given.max)) && (given.effort === undefined || EFFORTS.claude.includes(given.effort));
  if (!plain && !shaped) {
    throw new TypeError(`agent(): helpers must be true, a number of helpers that may run at once (1 or more), or { max, effort } with effort one of ${EFFORTS.claude.join(' ')}`);
  }
  if (plain) return { max: given === true ? DEFAULT_HELPERS : given, effort: HELPER.effort };
  return { max: given.max ?? DEFAULT_HELPERS, effort: given.effort ?? HELPER.effort };
}

const preview = (value) => {
  const text = typeof value === 'string' ? value : JSON.stringify(value) ?? '';
  return text.slice(0, PREVIEW);
};
// Why a start ended early, from its screen: whole lines, from the last one that names an error, else the
// last few, cut at the end to fit a preview. hc's own notes ("[hc] incomplete: ...") are not the agent's.
export function launchExcerpt(screen) {
  const lines = screen.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('[hc] '));
  const error = lines.findLastIndex((l) => /\bError\b|\berror:/.test(l));
  let from = error >= 0 ? error : Math.max(0, lines.length - 3);
  if (error < 0) while (from < lines.length - 1 && lines.slice(from).join(' ').length > PREVIEW) from++;
  const text = lines.slice(from).join(' ');
  return text.length > PREVIEW ? `${text.slice(0, PREVIEW - 1)}…` : text;
}

// A row's result: its preview, and whether it is text, which the panel shows, or a value, which it does not.
const resultFields = (value) => ({ resultPreview: preview(value), resultKind: typeof value === 'string' ? 'text' : 'value' });

const LIVE_STATES = ['starting', 'working', 'blocked', 'error', 'returned', 'limit'];
// The helpers this agent may ask for, or null: none were given, or it is as deep as agents go (D51).
const canHelp = (rec) => (rec.depth < MAX_DEPTH ? rec.helpers : null);
// Not settled yet: waiting for a slot, or in any live state.
const unsettled = (rec) => rec.row.state === 'queued' || LIVE_STATES.includes(rec.row.state);
const EXIT_PROMPT = 'Your terminal closed before you delivered your result. Continue where you left off, and deliver your result with the same command.';
const MOVED_PROMPT = 'Your session moved to another account because of a usage limit. Continue where you left off, and deliver your result with the same command.';
// On the pool there is no other account to move to: the same one carries on once the pool can serve it (D66).
const POOL_PROMPT = 'Your session stopped at a usage limit and waited for it to reset. Continue where you left off, and deliver your result with the same command.';
// agy's servers said they were busy and to try again in a minute (D76).
const BUSY_PROMPT = 'Your session stopped because the servers were busy, and waited a minute. Continue where you left off, and deliver your result with the same command.';
// An API error that did not clear (D77).
const ERROR_PROMPT = 'Your session stopped because of an API error, and waited for it to clear. Continue where you left off, and deliver your result with the same command.';
// Continues in a row, with no reply from the model between, before an agent fails with the vendor's words (D76, D77);
// and in all, for an agent whose every continue gets one reply and then the same error again.
const CONTINUES = 5;
const CONTINUES_IN_ALL = 20;
// The longest a continue waits on the pool's retry_after_seconds (D77).
const POOL_WAIT_CAP_MS = 10 * 60 * 1000;

// Why agent() gave up, in the words of the attempts' reasons.
function abandonedMessage(reasons, { stallMs, toolStallMs }, lastError) {
  const count = reasons.length;
  const every = (word) => reasons.every((r) => r === word);
  if (every('user-retry')) return `agent abandoned: user requested retry on all ${count} attempts`;
  if (every('stalled')) return `agent stalled on all ${count} attempts (no progress for ${stallMs}ms each)`;
  if (every('stalled in a tool')) return `agent stalled in a tool on all ${count} attempts (no progress for ${toolStallMs}ms each)`;
  if (every('exited')) return `agent exited without returning on all ${count} attempts`;
  if (every('could not start')) return `agent could not start on all ${count} attempts (last error: ${lastError})`;
  return `agent abandoned after ${count} attempts (${reasons.join(' -> ')})`;
}

// A valid result.json for an attempt that has a starting or started row and nothing after it: the
// agent returned and the engine died before journaling, perhaps before hc run had even answered. It
// becomes the result row that was missed. Valid means against the script's schema as the starting row
// recorded it, never agents/<i>/schema.json, which the agent can write. A journal from before rows
// carried it is checked when the script asks for the value (see call).
export function harvestResults(runDir, rows, journal) {
  const last = new Map();
  const starts = new Map();
  const tokens = new Map();
  const tiers = new Map();
  for (const row of rows) {
    if (['starting', 'started', 'result', 'failed'].includes(row.type)) last.set(row.index, row);
    if (row.type === 'starting') starts.set(`${row.index}:${row.attempt}`, row);
    if (row.type === 'tokens') tokens.set(`${row.index}:${row.attempt}`, row.tokens);
    // The tier of the last start in the attempt: a start whose tier was never seen has none (D119).
    if (row.type === 'starting') tiers.delete(`${row.index}:${row.attempt}`);
    if (row.type === 'tier') tiers.set(`${row.index}:${row.attempt}`, row.tierApplied);
  }
  for (const [index, row] of last) {
    if (row.type !== 'starting' && row.type !== 'started') continue;
    const dir = join(runDir, 'agents', String(index));
    const returned = readJson(join(dir, 'result.json'));
    if (returned?.attempt !== row.attempt) continue;
    const schema = starts.get(`${index}:${row.attempt}`)?.schema;
    if (schema && !compileSchema(schema)(returned.value)) continue;
    const harvested = {
      type: 'result', key: row.key, index, attempt: row.attempt, value: returned.value, terminal: row.terminal ?? null,
      worktree: row.worktree, branch: row.branch, harvested: true, account: row.account ?? null,
      // The last count and tier the dead engine journaled for this attempt (D55, D119).
      tokens: tokens.get(`${index}:${row.attempt}`) ?? null, tierApplied: tiers.get(`${index}:${row.attempt}`) ?? null,
    };
    journal.append(harvested);
    rows.push(harvested);
  }
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const escapeNotice = (text) => String(text).replace(/</g, '&lt;').replace(/"/g, '&quot;');
// In a message's body only a tag can do harm, and a command the lead must judge reads as it is, quotes and all.
const escapeBody = (text) => String(text).replace(/</g, '&lt;');
// For the lead's messages about a permission prompt (D56): a command's first line, a local time, a length of time.
const firstLine = (text) => {
  const line = String(text).split('\n')[0];
  return line.length > 160 ? `${line.slice(0, 160)}…` : String(text).includes('\n') ? `${line} …` : line;
};
const clock = (ms) => new Date(ms).toTimeString().slice(0, 8);
const minutes = (ms) => (ms >= 90000 ? `${Math.round(ms / 60000)} min` : `${Math.max(1, Math.round(ms / 1000))} s`);

// The prompt's own line, as far as it is known: the real prompt has not been captured, and this text
// comes from the note on it. A phrase anywhere on the screen would also match a task or a resumed
// history, where typing t and Esc lands in a live agent.
const HOOK_REVIEW_LINE = /^\W*(\d+\s+)?hooks?\b.*\bneeds?\s+review\b/i;
const atHookReview = (screen, prompt) => screen.split('\n').some((line) => HOOK_REVIEW_LINE.test(line) && !prompt.includes(line.trim()));

// A folder's own .codex can bring hooks, from the working folder up to its repository's root.
// Trusting the folder (see codexTrustArgs) is what lets Codex see them.
function folderHooks(cwd) {
  for (let dir = cwd; dir && dir !== homedir(); dir = dirname(dir)) {
    const config = readText(join(dir, '.codex', 'config.toml'));
    if (existsSync(join(dir, '.codex', 'hooks.json')) || /^\s*\[+\s*hooks\b|^\s*hooks\s*=/m.test(config)) return true;
    if (existsSync(join(dir, '.git')) || dir === dirname(dir)) return false;
  }
  return false;
}
const readText = (path) => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
};

// The hook review may be approved for Herdr's own session script and for nothing else.
function onlyHerdrHooks(pid) {
  try {
    const home = readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').find((e) => e.startsWith('CODEX_HOME='))?.slice('CODEX_HOME='.length);
    const { hooks } = JSON.parse(readFileSync(join(home, 'hooks.json'), 'utf8'));
    const commands = Object.values(hooks).flat().flatMap((group) => group.hooks.map((h) => h.command));
    return commands.length > 0 && commands.every((c) => /^bash '[^']*\/herdr-agent-state\.sh' session$/.test(c));
  } catch {
    return false;
  }
}

// An agent can write to its own folder, a readOnly one too, so whatever the engine keeps there is never
// written through a link the agent may have planted. A folder of the engine's own in it (attempt-N) that
// is not a real folder is replaced, then opened without following a link, and every path under it goes
// through that open folder, so swapping it for a link later changes nothing. A file is written new and
// renamed into place: that replaces a link or a hard link where opening it would write through it.
function ownDir(path) {
  try {
    if (!lstatSync(path).isDirectory()) rmSync(path, { force: true });
  } catch {}
  mkdirSync(path, { recursive: true, mode: 0o700 });
  return path;
}
function inOwnDir(dir, use) {
  const fd = openSync(dir, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    return use(`/proc/self/fd/${fd}`);
  } finally {
    closeSync(fd);
  }
}
function writeOwn(dir, name, data, { append = false } = {}) {
  inOwnDir(dir, (at) => {
    let before = '';
    if (append) {
      try {
        const fd = openSync(join(at, name), constants.O_RDONLY | constants.O_NOFOLLOW);
        try {
          before = readFileSync(fd, 'utf8');
        } finally {
          closeSync(fd);
        }
      } catch {}
    }
    const tmp = join(at, `.${name}.${randomUUID()}.tmp`);
    try {
      writeFileSync(tmp, before + data, { flag: 'wx', mode: 0o600 });
      renameSync(tmp, join(at, name));
    } finally {
      rmSync(tmp, { force: true });
    }
  });
}

const git = (cwd, ...args) =>
  new Promise((done, fail) => {
    execFile('git', ['-C', cwd, ...args], (err, stdout, stderr) => (err ? fail(new Error(stderr.trim() || err.message)) : done(stdout.trim())));
  });
const gitOk = (cwd, ...args) => git(cwd, ...args).then(() => true, () => false);

// Whether a checkout, or any submodule checked out in it, holds a change, a new file or a new ignored
// file, whatever the config hides from git status: a submodule's ignore setting, or files marked
// assume-unchanged or skip-worktree, which status does not look at. A marked file counts when it
// differs from the index, in content or in mode (git hash-object reads content only, so a chmod
// would pass); a skip-worktree file that is not there is a sparse checkout's, not a change.
async function hasChanges(top) {
  const checkouts = [top, ...(await git(top, 'submodule', 'foreach', '--recursive', '--quiet', 'pwd')).split('\n').filter(Boolean)];
  for (const dir of checkouts) {
    if (await git(dir, 'status', '--porcelain', '--untracked-files=all', '--ignored', '--ignore-submodules=none')) return true;
    // "<tag> <mode> <object> <stage>\t<path>": a lowercase tag is assume-unchanged, S skip-worktree.
    const marked = (await git(dir, 'ls-files', '-v', '-s', '-z')).split('\0')
      .map((line) => /^(\S) (\d+) (\S+) \d+\t(.*)$/s.exec(line))
      .filter((m) => m && m[2] !== '160000' && (m[1] === 'S' || m[1] !== m[1].toUpperCase()))
      .map(([, tag, mode, object, path]) => ({ mode, object, path, sparse: tag.toUpperCase() === 'S', there: existsSync(join(dir, path)) }));
    if (marked.some((f) => !f.there && !f.sparse)) return true;
    const present = marked.filter((f) => f.there);
    // The mode git would record, as it works it out: with core.fileMode off it keeps the index's bit.
    const fileMode = present.length > 0 && (await git(dir, 'config', '--type=bool', '--default=true', 'core.fileMode')) === 'true';
    const modeNow = (f) => {
      const st = lstatSync(join(dir, f.path));
      if (st.isSymbolicLink()) return '120000';
      if (!st.isFile()) return 'other';
      if (!fileMode) return f.mode === '100755' ? '100755' : '100644';
      return st.mode & 0o100 ? '100755' : '100644';
    };
    if (present.some((f) => modeNow(f) !== f.mode)) return true;
    for (let at = 0; at < present.length; at += 500) {
      const chunk = present.slice(at, at + 500);
      const now = (await git(dir, 'hash-object', '--', ...chunk.map((f) => f.path))).split('\n');
      if (chunk.some((f, i) => now[i] !== f.object)) return true;
    }
  }
  return false;
}

// The fleet of one run: the slot queue and the per-agent state machine, driven only by
// core events and each agent's result file.
export class Fleet {
  recs = [];
  failures = [];
  #byAddress = new Map();
  #retired = new Set();
  #early = new Map();
  #waiting = [];
  #active = 0;
  #worktreeChain = Promise.resolve();
  #inFlight = new Set();
  #spawning = 0;
  #loggedOnce = new Set();
  // models/picks.json, read at the first call that names a kind: { picks }, picks null when there is none (D105).
  #picks = null;
  #mcpLists = new Map();
  #stopper = new AbortController();
  // The script's own agent() calls, and the helpers, counted apart (D53).
  #calls = 0;
  // Whether the lead was told of the first call refused for the cap (D85).
  #capRefusedTold = false;
  // Each provider's current usage-limit wait, for its notice (D87).
  #limitSpells = new Map();
  // The synchronous stretch of the script the current agent() call is in, ended by the next microtask (D79).
  #burst = null;
  #helpers = 0;
  stopping = false;

  // priorTokens: by key, the tokens earlier launches journaled for agents whose result is not reused (D55).
  constructor({ run, runDir, config, journal, folded, priorAttempts = new Map(), priorTokens = new Map(), kept, lanes, concurrency, keepAgents, engineTerminal, pool, hooks }) {
    Object.assign(this, { run, runDir, config, journal, folded, priorAttempts, priorTokens, kept, lanes, concurrency, keepAgents, engineTerminal, pool, hooks });
  }

  // agent() and agentDetail(). Throws synchronously on bad input, before the lane advances.
  call(prompt, rawOpts, detail) {
    checkOpts(rawOpts);
    for (const key of IGNORED_OPTS) {
      if (rawOpts[key] !== undefined) this.hooks.log(`agent(): ${key} has no effect in swarm`);
    }
    const resolved = resolveProfile(rawOpts, this.config);
    // A model the runner's catalog does not have is flagged, never refused (D89, G48): said once per model.
    const unknown = runnerKind(resolved.runner, this.config.runners[resolved.runner]) === 'custom' ? null : modelFlag(this.modelCatalog ??= readModelCatalog(), runnerKind(resolved.runner, this.config.runners[resolved.runner]), resolved.model);
    if (unknown) this.#logOnce(`agent(): ${unknown}`);
    // A model and effort models/picks.json measures as weak for the step's kind, or a browser step above medium: flagged,
    // never refused (D105, G48); said once per kind, model and effort.
    if (rawOpts.kind) {
      this.#picks ??= { picks: readPicks() };
      const weak = kindFlag(this.#picks.picks, this.modelCatalog ??= readModelCatalog(), rawOpts.kind, resolved.model, resolved.effort);
      if (weak) this.#logOnce(`agent(): ${weak}`);
    }
    if (rawOpts.sandbox !== undefined && runnerKind(resolved.runner, this.config.runners[resolved.runner]) !== 'codex') {
      this.hooks.log(`agent(): sandbox has no effect on ${resolved.runner}`);
    }
    if (resolved.permissions === 'bypass') {
      if (runnerKind(resolved.runner, this.config.runners[resolved.runner]) === 'custom') this.#logOnce(`permissions: bypass has no effect on custom runner ${resolved.runner}`);
      else this.#logOnce(`flagged: ${resolved.runner} agents in this run have permission checks off`);
    }
    if (rawOpts.readOnly) this.#checkReadOnly(rawOpts, resolved);
    const helpers = helperSettings(rawOpts.helpers);
    if (helpers) {
      // What would refuse every request this agent makes is thrown here, where the script's author sees it (D53).
      const helperRunner = this.#helperRunnerProblem();
      if (helperRunner) throw new TypeError(`agent(): ${helperRunner}`);
      if (rawOpts.isolation !== 'worktree') this.#checkReadOnly({ cwd: rawOpts.cwd }, { runner: HELPER.runner }, 'helpers');
    }
    const runner = this.config.runners[resolved.runner];
    const provider = runnerProvider(resolved.runner, runner);
    // agent-accounts starts the vendor's program, which is not a custom runner's own.
    let accountKey = runnerKind(resolved.runner, runner) === 'custom' ? `custom ${resolved.runner}` : provider;
    let ownAccounts = null;
    const named = this.run.accountSource === 'named';
    // A custom runner starts on its own login: a run on named accounts does not run Claude or Codex that way (D119).
    if (named && accountKey !== provider && ACCOUNT_VENDORS.includes(provider)) {
      throw new TypeError(`agent(): ${resolved.runner} is a custom runner for ${provider}, which starts on its own login; a run on named accounts starts ${provider} agents only on the accounts it names`);
    }
    if (rawOpts.accounts && !ACCOUNT_VENDORS.includes(provider)) throw new TypeError(`agent(): accounts needs a claude or codex runner; ${resolved.runner} runs on its own login`);
    // The proxy cannot be told which account to use, so named ones are dropped and said, never refused (G48, D66).
    if (rawOpts.accounts && this.run.accountSource === 'pool') {
      this.#logOnce(`agent(): flagged: accounts ${rawOpts.accounts.join(', ')} ignored; on the pool the proxy picks the account for each request and cannot pin one`);
    } else if (rawOpts.accounts) {
      if (!provider || accountKey !== provider) throw new TypeError(`agent(): accounts needs a claude or codex runner; ${resolved.runner} runs on its own login`);
      if (!this.run.accountList) throw new TypeError(`agent(): accounts needs agent-accounts, and this run could not read it${this.run.accountsNote ? ` (${this.run.accountsNote})` : ''}`);
      ownAccounts = rawOpts.accounts.map((id) => qualify(provider, id));
      // Only what can never work, by the list read at launch or resume. Whether an account can start is asked at each
      // start, of the list then (the pool's strict pick, D119).
      checkPlan({ [provider]: ownAccounts }, this.run.accountList.accounts, { neutral: named });
      // A run on named accounts runs only on the accounts it names (D119).
      const outside = named ? ownAccounts.filter((id) => !(this.run.accounts?.[provider] ?? []).includes(id)) : [];
      if (outside.length) {
        throw new TypeError(`agent(): accounts ${outside.join(', ')} not named for this run (${provider}: ${(this.run.accounts?.[provider] ?? []).join(', ') || 'none'}); a run on named accounts runs only on the accounts it names`);
      }
      accountKey = `${provider} (${ownAccounts.join(', ')})`;
    }
    const validate = rawOpts.schema ? compileSchema(rawOpts.schema) : null;
    const maxCalls = this.config.limits?.calls ?? MAX_CALLS;
    if (this.#calls >= maxCalls) {
      this.#tellCap(maxCalls, true);
      throw new RangeError(`more than ${maxCalls} agent() calls in one run`);
    }
    if (this.stopping) return new Promise(() => {});
    this.#calls++;
    if (this.#calls === Math.ceil(maxCalls * CAP_NEAR)) this.#tellCap(maxCalls, false);

    const lane = this.lanes.current();
    const lanePrev = lane.prev;
    const key = agentKey(lanePrev, prompt, canonicalOpts(rawOpts, resolved));
    lane.prev = key;

    const index = this.recs.length;
    const label = rawOpts.label ?? `agent-${index}`;
    // Two async functions calling agent() on one lane (D79): calls made in one synchronous stretch of the script keep
    // their order, but a call made later while an earlier call on the lane, from another stretch, has not settled takes
    // its key from whichever came first. A flag, said once; the run goes on.
    if (!this.#burst) {
      const burst = {};
      this.#burst = burst;
      queueMicrotask(() => {
        if (this.#burst === burst) this.#burst = null;
      });
    }
    const burst = this.#burst;
    lane.open ??= new Set();
    const before = [...lane.open].find((entry) => entry.burst !== burst);
    if (before && !this.#loggedOnce.has('lane interleave')) {
      this.#loggedOnce.add('lane interleave');
      this.hooks.log(`flagged: calls from concurrent async functions share one lane, so their keys depend on timing and a resume re-runs them; run each through parallel()/pipeline() ("${before.label}" was not settled when "${label}" was called)`);
    }
    const open = { label, burst };
    if (resolved.ignoredTier && !this.#loggedOnce.has('ignored tier')) {
      this.#loggedOnce.add('ignored tier');
      this.hooks.log(`${label}: tier ${resolved.ignoredTier} has no effect on ${runnerKind(resolved.runner, runner) === 'claude' ? 'Claude' : resolved.runner} agents; ignored. Said once per run`);
    }
    // On the pool a tier is asked for, not guaranteed (Fitz, 2026-11-10, D68): the proxy picks the account per request with no
    // regard to its plan, and a pro account serves ultrafast as default. Codex's rollout then still names the tier asked.
    if (resolved.tier && provider === 'codex' && this.run.accountSource === 'pool' && !this.#loggedOnce.has('pool tier')) {
      this.#loggedOnce.add('pool tier');
      this.hooks.log(`${label}: flagged: tier ${resolved.tier} asked, not guaranteed: on the pool the proxy picks the account for each request, and only a promax account serves ultrafast. Said once per run`);
    }
    const phase = rawOpts.phase ?? this.hooks.currentPhase() ?? null;
    if (rawOpts.phase) this.hooks.touchPhase(rawOpts.phase);
    if (ownAccounts) this.pool.own(accountKey, ownAccounts);
    if (provider && runnerKind(resolved.runner, runner) === 'custom' && this.run.accountSource !== 'pool' && (this.run.namedAccounts ?? this.run.accounts)?.[provider]) {
      this.#logOnce(`runner ${resolved.runner} is custom, so it runs on its own login and not on the plan for ${provider}`);
    }
    const rec = this.#newRec({ key, prompt, opts: rawOpts, resolved, validate, provider, accountKey, label, phase, depth: 1, helpers });
    // The key this call's key was chained from, journaled with its start and shown on its row, so a resume that misses
    // can be explained by comparing chains (D79).
    rec.lanePrev = lanePrev;
    rec.row.lanePrev = lanePrev;
    // What call() itself checks a stored result against, kept for this agent's helpers (D53): a lane changed upstream
    // means what they read may be gone.
    rec.laneAtCall = { diverged: this.lanes.isDiverged(lane), perturbedAt: this.lanes.perturbedAt(lane) };

    const known = this.folded.get(key);
    const promise = new Promise((resolve, reject) => {
      rec.resolve = (value) => {
        lane.open.delete(open);
        resolve(
          detail
            ? { result: value, terminal: rec.lastTerminal ?? null, worktree: rec.row.worktree, branch: rec.row.branch, attempt: rec.attempt }
            : value,
        );
      };
      rec.reject = (error) => {
        lane.open.delete(open);
        reject(error);
      };
    });
    lane.open.add(open);
    // A stored value is held to the script's own schema, as a live return is.
    const fits = !known?.hasResult || !validate || validate(known.result.value);
    if (!fits) this.hooks.log(`${label}: its stored result does not match its schema, so it runs again`);
    // agy and muse run on their own login and have no account. The helpers a stored result brings back are held to the
    // run's Claude accounts too.
    const elsewhere = named && known?.hasResult && ((ACCOUNT_VENDORS.includes(provider) && this.#ranElsewhere(label, known.result, ownAccounts ?? this.run.accounts?.[provider] ?? []))
      || this.#helpersElsewhere(label, key));
    if (known?.hasResult && fits && !elsewhere && !this.lanes.isDiverged(lane) && known.resultAt > this.lanes.perturbedAt(lane)) {
      // Calls further down this lane that ran before this result was replaced are stale.
      if (known.replaced) lane.perturbedAt = Math.max(lane.perturbedAt, known.resultAt);
      this.#fromJournal(rec, known.result);
      this.#restoreHelpers(rec);
      return promise;
    }
    // An agent cut off in flight re-runs without diverging: nothing downstream has changed.
    const cutOff = known?.started && !known.failed && !known.demoted && !known.hasResult;
    if (!cutOff) lane.diverged = true;

    this.hooks.changed(rec, true);
    this.#waiting.push(rec);
    this.#pump();
    return promise;
  }

  // One agent's record and its row, at the next index. A helper's row names its parent's index.
  #newRec({ key, prompt, opts, resolved, validate, provider, accountKey, label, phase, depth, helpers, parent = null }) {
    const index = this.recs.length;
    const now = Date.now();
    const before = this.priorTokens.get(key) ?? null;
    const rec = {
      index, key, prompt, opts, resolved, validate, depth, helpers, parent,
      // Numbers go on from an earlier launch, so its attempt folders stay as it left them.
      attempt: this.priorAttempts.get(index) ?? 0, terminal: null, armed: false, seenWorking: false, working: false, lastTurn: 0, nudged: false,
      closing: false, pendingOp: null, holdsSlot: false, watcher: null,
      provider, accountKey,
      stallMs: opts.stallMs ?? this.run.stallMs ?? DEFAULT_STALL_MS,
      toolStallMs: opts.toolStallMs ?? this.run.toolStallMs ?? DEFAULT_TOOL_STALL_MS,
      // left: the accounts this attempt has left, each with why its launch ended early, or null for a limit.
      restarts: 0, reasons: [], throttled: false, continues: 0, continuesInAll: 0, missingLive: false, left: new Map(), accountId: null, sessionId: null, conversation: null, refusal: null,
      watch: null, located: false, locating: null, grew: false, resumed: false, lastProgress: 0, lastGrowth: 0, lastPoll: 0, pollEvery: 0, pollTimer: null,
      errorTimer: null, blockedTold: false, wake: null, listing: null,
      // A permission prompt on its screen that swarm recognised (D56), its timer, and whether swarm is answering it now.
      ask: null, askTimer: null, answering: false, deniedTurn: false,
      // What it asked of helpers, by request id; how many it has asked for, how many run now, and the one in its slot.
      // askedKeys: the same, by helper key, so one question asked with and without its effort named gets one helper.
      asked: new Map(), askedKeys: new Map(), helperCount: 0, helpersRunning: 0, lentTo: null, lender: null,
      // Tokens: the earlier conversations' last counts added up, earlier launches' included, and this conversation's
      // (see TranscriptWatch.contextTokens); the count last journaled, and when (D55).
      priorTokens: before ?? 0, convTokens: null, journaledTokens: before, tokensAt: -Infinity,
      row: {
        index, label, phase, state: 'queued', terminal: null, runner: resolved.runner, runnerKind: runnerKind(resolved.runner, this.config.runners[resolved.runner]),
        model: resolved.model ?? null, effort: resolved.effort ?? null, tier: resolved.tier ?? null, tierApplied: null, permissions: resolved.permissions ?? 'default',
        ranModel: null, ranEffort: null, readOnly: opts.readOnly === true, kind: opts.kind ?? null, depth, ...(parent ? { parent: parent.index } : {}),
        // startedAt is this attempt's; firstStartedAt this launch's first, which its time counts from. tokens is null until known.
        attempt: 0, queuedAt: now, startedAt: null, firstStartedAt: null, endedAt: null, lastChangeAt: now, statusMsg: '', tokens: before,
        blockedKind: null, worktree: null, branch: null, error: null, account: null, moves: [],
        // permission: the prompt it waits on now, as the lead sees it (D56); lastPermission: how the last one ended.
        permission: null, lastPermission: null,
        promptPreview: preview(prompt), resultPreview: null, resultKind: null,
      },
    };
    this.recs.push(rec);
    return rec;
  }

  // On named accounts a stored result stands only for an account the agent may run on now, and one that does not say
  // where it ran (an older journal) runs again (D119). Says why when it does.
  #ranElsewhere(label, stored, listed) {
    const ranOn = stored.account ?? null;
    if (listed.includes(ranOn)) return false;
    this.hooks.log(ranOn === null
      ? `${label}: its stored result does not say which account it ran on, so it runs again`
      : `${label}: its stored result ran on ${ranOn}, which is not among its accounts now (${listed.join(', ') || 'none'}), so it runs again`);
    return true;
  }

  // On named accounts, whether a helper result a stored result would bring back, or one under it, ran on an account
  // the run does not name, or does not say (D119). Says which when one did.
  #helpersElsewhere(label, key) {
    const listed = this.run.accounts?.claude ?? [];
    for (const [helperKey, known] of this.folded) {
      if (known.parentKey !== key || !known.hasResult) continue;
      const ranOn = known.result.account ?? null;
      if (!listed.includes(ranOn)) {
        this.hooks.log(`${label}: a helper result its stored result brings back ${ranOn === null ? 'does not say which account it ran on' : `ran on ${ranOn}, which is not among the run's Claude accounts (${listed.join(', ') || 'none'})`}, so it runs again`);
        return true;
      }
      if (this.#helpersElsewhere(label, helperKey)) return true;
    }
    return false;
  }

  // A result the journal already holds: no terminal is started. It ended when the journal took its result, not now.
  #fromJournal(rec, stored) {
    const kept = stored.worktree && existsSync(stored.worktree);
    rec.attempt = stored.attempt ?? 1;
    rec.lastTerminal = stored.terminal ?? null;
    this.#update(rec, {
      state: 'cached', attempt: rec.attempt, endedAt: stored.at ?? Date.now(), ...resultFields(stored.value),
      // The row was journaled before cleanup, so a clean worktree still appears in it.
      worktree: kept ? stored.worktree : null, branch: kept ? stored.branch : null, error: stored.flagged ?? null,
      ranModel: stored.ranModel ?? null, ranEffort: stored.ranEffort ?? null, tokens: stored.tokens ?? null,
      // Where it ran (D119); a journal from before these were kept has neither.
      account: stored.account ?? null, tierApplied: stored.tierApplied ?? null,
    });
    if (stored.flagged) {
      this.failures.push({ label: rec.row.label, reason: stored.flagged, ...(rec.parent ? { helper: true } : {}) });
      this.hooks.log(`${rec.row.label}: ${stored.flagged}`);
    }
    rec.resolve(stored.value);
  }

  // `swarm helper` in an agent wrote helper-<id>.json in that agent's own folder (D51). Who asks is the folder the
  // request is in, so its depth is the engine's own record of it, never anything the agent says. The same
  // question at the same effort gets the same helper, so asking again after a command was cut off picks up its
  // answer. A refusal is answered at once, before anything starts.
  #askHelper(parent, id) {
    if (this.stopping || parent.closing) return;
    const dir = this.#dir(parent);
    const asked = parent.asked.get(id);
    if (asked) {
      if (asked.answer) this.#answer(parent, id, asked.answer);
      return;
    }
    const request = readJson(join(dir, `helper-${id}.json`));
    if (!request) return;
    const refuse = (error) => this.#refuseHelper(parent, id, error);
    // An earlier attempt's terminal, such as one kept by --keep-agents, is not this agent: its answer would be read by
    // this agent asking the same question, so it gets none (D53).
    if (request.attempt !== parent.attempt) {
      this.hooks.log(`${parent.row.label}: passed over helper request ${id}: it names attempt ${JSON.stringify(request.attempt ?? null)}, and this agent is on attempt ${parent.attempt}`);
      return;
    }
    // The agent can write this file itself, so nothing in it is used before it is checked (D53).
    if (typeof request.prompt !== 'string' || (request.effort != null && typeof request.effort !== 'string')) {
      return refuse('the request was not written by swarm helper. Run swarm helper with your question on stdin.');
    }
    const prompt = request.prompt.trim();
    const effort = request.effort ?? parent.helpers?.effort ?? HELPER.effort;
    if (parent.depth >= MAX_DEPTH) return refuse(`this agent is at depth ${parent.depth} and swarm allows ${MAX_DEPTH}, so a helper cannot start a helper. Do the work yourself.`);
    if (!parent.helpers) return refuse('this agent has no helpers: its workflow did not give it any. Do the work yourself.');
    if (!prompt || helperId(prompt, request.effort ?? null) !== id) return refuse('the request was not written by swarm helper. Run swarm helper with your question on stdin.');
    if (!EFFORTS.claude.includes(effort)) return refuse(`unknown effort "${effort}". A helper takes ${EFFORTS.claude.join(', ')}.`);
    const helperRunner = this.#helperRunnerProblem();
    if (helperRunner) return refuse(`no helper can start: ${helperRunner}. Do the work yourself.`);
    const opts = { label: `${parent.row.label}/helper-${parent.helperCount + 1}`, runner: HELPER.runner, model: HELPER.model, effort, readOnly: true, cwd: parent.spawnCwd };
    let resolved;
    try {
      resolved = resolveProfile(opts, this.config);
      this.#checkReadOnly(opts, resolved);
    } catch (e) {
      return refuse(`no helper can start: ${e.message.replace(/^agent\(\): /, '')}`);
    }
    // Under its asker's key, so a resume that runs the same asker again finds what its helpers delivered.
    const key = helperKey(parent.key, prompt, parent.opts.cwd, resolved);
    // The same question at the same effort, asked under another id (its effort named once and once not): one helper.
    const same = parent.askedKeys.get(key);
    if (same) {
      same.ids.push(id);
      parent.asked.set(id, same);
      if (same.answer) this.#answer(parent, id, same.answer);
      return;
    }
    const maxHelpers = this.config.limits?.helpers ?? MAX_HELPERS;
    if (this.#helpers >= maxHelpers) return refuse(`this run has started ${maxHelpers} helpers, the most one run may, so no helper can start. Do the work yourself.`);
    this.#helpers++;
    parent.helperCount++;
    const runner = this.config.runners[resolved.runner];
    const provider = runnerProvider(resolved.runner, runner);
    const accountKey = runnerKind(resolved.runner, runner) === 'custom' ? `custom ${resolved.runner}` : provider;
    const helper = this.#newRec({
      key, prompt, opts, resolved, validate: null, provider, accountKey, label: opts.label, phase: parent.row.phase,
      depth: parent.depth + 1, helpers: parent.helpers, parent,
    });
    const entry = { helper, answer: null, ids: [id] };
    parent.asked.set(id, entry);
    parent.askedKeys.set(key, entry);
    const settled = (answer) => {
      entry.answer = answer;
      // Not for an id a retry of the asker forgot: its fresh conversation may ask that question again (D54).
      for (const each of entry.ids) if (parent.asked.get(each) === entry) this.#answer(parent, each, answer);
    };
    // The row says how it ended: a skip and an error both settle with null.
    helper.resolve = (value) => settled(helper.row.state === 'skipped' ? { status: 'skipped', error: 'it was skipped, by a person or because the agent that asked ended' }
      : helper.row.state === 'failed' ? { status: 'failed', error: helper.row.error ?? 'it failed' }
      : { status: 'done', value, ...(helper.row.error ? { flagged: helper.row.error } : {}) });
    helper.reject = (e) => settled({ status: 'failed', error: helper.row.error ?? e.message });
    this.hooks.log(`${parent.row.label}: asked helper ${helper.row.label} (effort ${effort})`);
    // Reused only as call() would reuse its asker's own result: from an asker whose lane nothing upstream has
    // changed, and newer than the newest result that lane built on and saw replaced (D53).
    const known = this.folded.get(key);
    const fresh = parent.laneAtCall && !parent.laneAtCall.diverged && known?.resultAt > parent.laneAtCall.perturbedAt;
    // A helper is Claude, on the run's own Claude accounts: held to them as an agent is (D119).
    const elsewhere = this.run.accountSource === 'named' && known?.hasResult && fresh && this.#ranElsewhere(opts.label, known.result, this.run.accounts?.claude ?? []);
    if (known?.hasResult && fresh && !elsewhere) return this.#fromJournal(helper, known.result);
    this.hooks.changed(helper, true);
    // Ahead of the script's own agents: a running agent waits on it.
    const at = this.#waiting.findIndex((r) => !r.parent);
    this.#waiting.splice(at < 0 ? this.#waiting.length : at, 0, helper);
    this.#pump();
  }

  // Answered at once and kept: asking the same request again gets the same refusal.
  #refuseHelper(parent, id, error) {
    const answer = { status: 'refused', error };
    parent.asked.set(id, { helper: null, answer, ids: [id] });
    this.#answer(parent, id, answer);
  }

  // Helpers are readOnly Claude Sonnet, which only the built-in claude runner gives them (D53).
  #helperRunnerProblem() {
    const kind = runnerKind(HELPER.runner, this.config.runners[HELPER.runner] ?? {});
    return kind === 'claude' ? null : `helpers need the built-in claude runner, and runners.${HELPER.runner} in this config is of kind ${kind}`;
  }

  // An asker taken from the journal brings back the helpers it had, as cached rows under it (D53): the same work
  // shows the same rows, models and tokens after a resume. An asker that runs again asks them again instead.
  #restoreHelpers(parent) {
    for (const [key, known] of this.folded) {
      if (known.parentKey !== parent.key || !known.hasResult) continue;
      this.#helpers++;
      parent.helperCount++;
      const effort = known.effort ?? HELPER.effort;
      const opts = { label: `${parent.row.label}/helper-${parent.helperCount}`, runner: HELPER.runner, model: HELPER.model, effort, readOnly: true };
      const runner = this.config.runners[HELPER.runner] ?? {};
      const helper = this.#newRec({
        key, prompt: known.promptPreview ?? '', opts, resolved: { runner: HELPER.runner, model: HELPER.model, effort }, validate: null,
        provider: 'claude', accountKey: runnerKind(HELPER.runner, runner) === 'custom' ? `custom ${HELPER.runner}` : 'claude',
        label: opts.label, phase: parent.row.phase, depth: parent.depth + 1, helpers: parent.helpers, parent,
      });
      helper.resolve = () => {};
      helper.reject = () => {};
      this.#fromJournal(helper, known.result);
    }
  }

  // Written into the asking agent's own folder, where `swarm helper` waits for it.
  #answer(parent, id, answer) {
    try {
      writeOwn(this.#dir(parent), `helper-${id}.answer.json`, JSON.stringify(answer));
    } catch (e) {
      this.hooks.log(`${parent.row.label}: could not answer its helper request ${id}: ${e.message}`);
    }
  }

  // Whether this agent is waiting on a helper, not stalled: one it asked for has yet to settle, and its `swarm
  // helper` is still waiting for that answer, which it shows by touching helper-<id>.wait (D54). An agent whose
  // command was cut off, and which then hung, gets its stall timers back.
  #helping(rec) {
    const fresh = Date.now() - this.config.recovery.helperWaitMs;
    for (const [id, { helper }] of rec.asked) {
      if (!helper || !unsettled(helper)) continue;
      try {
        if (statSync(join(this.#dir(rec), `helper-${id}.wait`)).mtimeMs >= fresh) return true;
      } catch {}
    }
    return false;
  }

  // A retry starts a fresh conversation, which reads nothing the old one asked for (D54): its unsettled helpers
  // are skipped, and every answer that is not a delivered one is forgotten, so it can ask again. A delivered
  // answer stays, so the same question costs nothing.
  #forgetHelpers(rec) {
    const dir = this.#dir(rec);
    const skipped = new Set();
    for (const [id, entry] of rec.asked) {
      if (entry.answer?.status === 'done') continue;
      rec.asked.delete(id);
      for (const [key, same] of rec.askedKeys) if (same === entry) rec.askedKeys.delete(key);
      // One helper can answer several ids (the same question with its effort named and not): skipped once.
      if (entry.helper && unsettled(entry.helper) && !skipped.has(entry)) this.control({ op: 'skip', index: entry.helper.index });
      skipped.add(entry);
      for (const name of [`helper-${id}.json`, `helper-${id}.answer.json`, `helper-${id}.wait`]) rmSync(join(dir, name), { force: true });
    }
  }

  // Throws what cannot hold at the call, where the script can see it, before any money is spent.
  // what: the option the check is for, readOnly, or an agent's helpers, which are readOnly on claude.
  #checkReadOnly(opts, resolved, what = `readOnly on ${resolved.runner}`) {
    if (resolved.permissions === 'bypass') throw new Error("agent(): readOnly cannot be combined with permissions: 'bypass'");
    if (opts.sandbox !== undefined && opts.sandbox !== 'read-only') throw new Error(`agent(): readOnly cannot be combined with sandbox: '${opts.sandbox}'`);
    const kind = runnerKind(resolved.runner, this.config.runners[resolved.runner]);
    if (kind === 'custom') this.#logOnce(`flagged: readOnly has no effect on custom runner ${resolved.runner}, so its agents can write`);
    // Stated by Fitz on 2026-11-11: no muse permission profile lets `swarm return` write while the rest is read-only, so
    // the agent runs with normal permissions and its brief says it is read-only (D71).
    if (kind === 'muse') this.#logOnce(`flagged: readOnly on ${resolved.runner} is by instruction only: its agents' brief says they are read-only, and nothing stops them writing`);
    // Both deny writes to the working folder, and the deny beats the agent folder's allow.
    if (kind !== 'claude' && kind !== 'agy') return;
    const cwd = resolve(this.run.cwd, opts.cwd ?? '.');
    if (opts.isolation !== 'worktree' && (this.runDir === cwd || this.runDir.startsWith(`${cwd}/`))) {
      const who = what === 'helpers' ? 'a helper' : 'the agent';
      throw new Error(`agent(): ${what} cannot work from ${cwd}: it holds the run folder ${this.runDir}, and ${who} could not deliver its result. Set cwd to a folder that does not hold it`);
    }
  }

  // Helpers queue ahead of the script's agents and count toward the run's concurrency. An agent waits while
  // its helper works, so when no slot is free one helper of each agent runs in that agent's slot: agents
  // waiting on helpers can never hold every slot with their helpers queued behind them. Such a helper moves
  // onto the first slot that frees (#settle), so the run is over its concurrency only while every slot is
  // held (D54). An agent's own cap on helpers running at once holds the rest back.
  #pump() {
    for (let i = 0; !this.stopping && i < this.#waiting.length;) {
      const rec = this.#waiting[i];
      const { parent } = rec;
      const free = this.#active < this.concurrency;
      const lender = !free && parent?.holdsSlot && !parent.lentTo ? parent : null;
      // A helper of an agent whose end is decided would start for nobody; that end skips it (D54).
      if (parent?.ending || (parent && parent.helpersRunning >= parent.helpers.max) || (!free && !lender)) {
        i++;
        continue;
      }
      this.#waiting.splice(i, 1);
      if (lender) {
        lender.lentTo = rec;
        rec.lender = lender;
      } else this.#active++;
      if (parent) parent.helpersRunning++;
      rec.holdsSlot = true;
      // Tracked because core does not refuse a dead parent: a terminal created after the engine
      // has gone would never be told to die, so a stop has to outlast every `hc run` in flight.
      this.#track(this.#startAttempt(rec).catch((e) => this.#crashed(rec, e)));
    }
  }

  #update(rec, patch) {
    const before = rec.row.state;
    Object.assign(rec.row, patch, { lastChangeAt: Date.now() });
    this.hooks.changed(rec, rec.row.state !== before);
  }

  #dir(rec) {
    return join(this.runDir, 'agents', String(rec.index));
  }

  // A new attempt. start.resumePrompt carries on the same conversation; without it the agent
  // starts over with the same prompt and a new conversation.
  async #startAttempt(rec, start = {}) {
    rec.attempt++;
    rec.left.clear();
    if (!start.resumePrompt) {
      rec.conversation = null;
      rec.sessionId = rec.provider === 'claude' ? randomUUID() : null;
      // A new conversation: the last one's tokens are kept, as Claude Code adds up an agent's attempts.
      rec.priorTokens += rec.convTokens ?? 0;
      rec.convTokens = null;
    }
    rec.closing = false;
    if (this.stopping) return;
    const dir = this.#dir(rec);
    const now = Date.now();
    this.#closeAsk(rec, 'its terminal ended before an answer');
    this.#update(rec, { state: 'starting', attempt: rec.attempt, startedAt: now, firstStartedAt: rec.row.firstStartedAt ?? now, terminal: null, statusMsg: '', blockedKind: null, error: null });
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      // Not deleted: whatever is here was harvested or passed over, and is kept with its attempt.
      // The agent writes result.json, so the attempt it names is only used when it is one.
      const stale = readJson(join(dir, 'result.json'));
      if (stale) {
        const kept = ownDir(join(dir, `attempt-${Number.isInteger(stale.attempt) && stale.attempt > 0 ? stale.attempt : rec.attempt - 1}`));
        inOwnDir(kept, (at) => renameSync(join(dir, 'result.json'), join(at, 'result.json')));
      }
      for (const name of ['result.json', 'invalid', 'schema.json', 'screen.txt']) rmSync(join(dir, name), { force: true });
      // Helper requests and answers left by an earlier launch: the journal keeps what its helpers delivered.
      if (!rec.cleared) for (const name of readdirSync(dir)) if (/^helper-[0-9a-f]{16}(\.answer\.json|\.json|\.wait)$/.test(name)) rmSync(join(dir, name), { force: true });
      rec.cleared = true;
      if (rec.opts.schema) writeOwn(dir, 'schema.json', JSON.stringify(rec.opts.schema));
      if (rec.opts.isolation === 'worktree' && !rec.row.worktree) await this.#createWorktree(rec);
    } catch (e) {
      this.hooks.log(`${rec.row.label}: could not start: ${e.message}`);
      this.journal.append({ type: 'failed', key: rec.key, index: rec.index, attempt: rec.attempt, reason: e.message });
      await this.#cleanWorktree(rec);
      this.#settle(rec, 'failed', { error: e.message }, null);
      return;
    }
    await this.#openTerminal(rec, start);
  }

  // One terminal for the current attempt, on the first account the plan allows.
  async #openTerminal(rec, start = {}) {
    Object.assign(rec, { armed: false, seenWorking: false, working: false, nudged: false, closing: false, lastTurn: 0, blockedTold: false, located: false, grew: false, waitingOnTasks: null });
    if (this.stopping) return;
    const dir = this.#dir(rec);
    let account = null;
    if (rec.provider) {
      try {
        // A slow list holds up only the start, not a skip, a retry or a stop.
        account = await Promise.race([
          this.pool.pick(rec.accountKey, rec.resolved.model, rec.left),
          new Promise((done) => {
            rec.wake = () => done(undefined);
          }),
        ]);
      } catch (e) {
        if (!(e instanceof PlanError)) throw e;
        return this.#close(rec, () => this.#rejectNoReturn(rec, e.message));
      } finally {
        rec.wake = null;
      }
      if (this.stopping) return;
      if (account === null) return this.#waitForAccount(rec, start);
    }
    rec.accountId = account;
    // Back on the account it was on: it waited, it did not move.
    if (start.resumePrompt === MOVED_PROMPT && start.moved?.from === account) start = { ...start, resumePrompt: POOL_PROMPT };
    const planned = Boolean(rec.provider && this.pool.planned(rec.accountKey).length);
    const known = start.resumePrompt ? rec.conversation : null;
    rec.resumed = Boolean(known);
    if (known && rec.provider === 'codex') await this.#writerLockFree(rec, known.id);
    if (this.stopping) return;
    // What a skip or a retry asked for since the last terminal ended. A retry of a start that is
    // already fresh has nothing left to change.
    const op = rec.pendingOp;
    rec.pendingOp = null;
    if (op === 'skip') return this.#endSkipped(rec);
    if (op === 'retry' && known) return this.#restart(rec, 'user-retry');
    if (account === undefined) return this.#openTerminal(rec, start);
    const offset = known && existsSync(known.path) ? statSync(known.path).size : 0;
    rec.watch = rec.provider ? new TranscriptWatch(rec.provider, known?.path ?? null, offset, { pool: this.#pooled(rec) }) : null;
    this.#closeAsk(rec, 'its terminal ended before an answer');
    this.#update(rec, { state: 'starting', startedAt: Date.now(), terminal: null, statusMsg: '', blockedKind: null, error: null, account: planned ? account : null });
    // No tier is seen yet for this start (D119).
    rec.startTier = null;
    // Before hc run, since the agent can return before hc run answers: a resume then still finds the
    // attempt its result belongs to, and the worktree it was given.
    this.journal.append({
      type: 'starting', key: rec.key, index: rec.index, attempt: rec.attempt, label: rec.row.label,
      worktree: rec.row.worktree, branch: rec.row.branch, baseCommit: rec.baseCommit, schema: rec.opts.schema ?? null, kind: rec.row.kind,
      // The account it starts on, for a result harvested when the engine died before hc run answered (D119).
      account: rec.row.account,
      ...(rec.lanePrev !== undefined ? { lanePrev: rec.lanePrev } : {}),
      // A helper names its asker's key, its effort and its question's start, for a resume that takes the asker from the cache.
      ...(rec.parent ? { parentKey: rec.parent.key, effort: rec.row.effort, promptPreview: rec.row.promptPreview } : {}),
    });
    // Events for this terminal are held from here until it is claimed below.
    this.#spawning++;
    rec.openedAt = Date.now();

    let address;
    try {
      address = await this.#spawn(rec, dir, { account: planned ? account : null, known, start });
    } catch (e) {
      this.#doneSpawning();
      if (this.stopping) return;
      // A skip or a retry asked for while it started, which may have cut the start short: none of the budget.
      if (rec.pendingOp) return this.#openTerminal(rec, start);
      // A run on named accounts treats the launcher's refusal during Codex's MCP listing as one at the launch, and a
      // launcher it cannot run as gone; anything else is retried, in words without the launcher's name (D119).
      const named = this.run.accountSource === 'named';
      if (e.launcherExit && named) return this.#close(rec, () => this.#launchRefused(rec, e.launcherExit.code, e.launcherExit.output));
      if (e.launcherMissing && named) return this.#close(rec, () => this.#endFailed(rec, 'the account launcher was not found'));
      const why = named ? neutralText(e.message.split(this.run.agentAccountsPath ?? '\0').join('the account launcher')) : e.message;
      this.hooks.log(`${rec.row.label}: could not start: ${why}`);
      rec.spawnError = why;
      await sleep(SPAWN_RETRY_MS);
      return this.#restart(rec, 'could not start', start);
    }

    rec.terminal = address;
    rec.lastTerminal = address;
    this.journal.append({
      type: 'started', key: rec.key, index: rec.index, attempt: rec.attempt, terminal: address, label: rec.row.label,
      phase: rec.row.phase, worktree: rec.row.worktree, branch: rec.row.branch, baseCommit: rec.baseCommit, account: rec.row.account,
    });
    const { moved } = start;
    if (moved && moved.from !== account) {
      rec.row.moves.push({ from: moved.from, to: account, reason: moved.reason.slice(0, PREVIEW), at: Date.now() });
      this.hooks.log(`[${rec.row.label}] moved from ${moved.from} to ${account}: ${moved.reason}`);
    }
    this.#update(rec, { terminal: address });
    this.#byAddress.set(address, rec);
    if (!this.stopping) {
      this.#watch(rec);
      this.#startPolling(rec);
      const kind = runnerKind(rec.resolved.runner, this.config.runners[rec.resolved.runner]);
      if (kind === 'codex') this.#answerHookReview(rec, address, planned);
      if (kind === 'muse' && known) this.#track(this.#typeResumePrompt(rec, address, start.resumePrompt));
    }
    for (const event of this.#early.get(address) ?? []) this.#apply(rec, event);
    this.#early.delete(address);
    this.#doneSpawning();

    if (this.stopping) {
      await this.#teardown(rec, { capture: false, force: true });
    } else if (rec.pendingOp) {
      const op = rec.pendingOp;
      rec.pendingOp = null;
      this.control({ op, index: rec.index });
    }
  }

  // Claude Code's rule, once the plan has run out: wait for the earliest reset under 24 h, else decline.
  async #waitForAccount(rec, start) {
    // Every account that could start ended its launch early: the launch is broken, not the accounts
    // used up, and no reset mends it (D57).
    const tried = this.pool.planned(rec.accountKey).filter((id) => this.pool.canStart(id));
    if (tried.length && tried.every((id) => rec.left.get(id))) {
      const whys = new Set(tried.map((id) => rec.left.get(id)));
      const reason = whys.size === 1
        ? `could not start on any account (${tried.join(', ')}): ${[...whys][0]}`
        : `could not start on any account: ${tried.map((id) => `${id} ${rec.left.get(id)}`).join('; ')}`;
      return this.#close(rec, () => this.#endFailed(rec, reason));
    }
    // A helper does not wait: its asker, which may run on another provider, is told at once and does that part
    // itself (D54).
    if (rec.parent) {
      const peek = this.pool.waitFor(rec.accountKey, rec.resolved.model, { peek: true });
      const when = peek.declined ?? `the earliest reset is ${new Date(peek.until).toISOString()}`;
      return this.#close(rec, () => this.#endFailed(rec, `${rec.refusal ?? 'usage limit'}: no ${rec.accountKey} account is left in this run (${when}), and a helper does not wait`));
    }
    const wait = this.pool.waitFor(rec.accountKey, rec.resolved.model, { seenAt: start.moved?.seenAt ?? null });
    if (wait.declined) {
      this.#tellLimit(rec, null, wait.declined);
      return this.#close(rec, () => this.#endFailed(rec, `${rec.refusal ?? 'usage limit'}: ${wait.declined}`));
    }
    const at = new Date(wait.until).toISOString();
    const pooled = this.#pooled(rec);
    const own = !ACCOUNT_VENDORS.includes(rec.provider);
    const none = own ? `${rec.accountKey}'s own login is at a usage limit` : pooled ? `the ${rec.accountKey} pool is at a usage limit` : `no ${rec.accountKey} account left`;
    this.#update(rec, { state: 'limit', statusMsg: `${none}; waiting until ${at}`, terminal: null, blockedKind: null });
    this.hooks.log(`[${rec.row.label}] ${none}; waiting until ${at}`);
    if (wait.first) this.#tellLimit(rec, wait.until);
    const woke = await this.#pause(rec, wait.until - Date.now());
    if (!woke) return;
    rec.left.clear();
    // A retry starts over, as it does anywhere else. A start that is already fresh has nothing left to change.
    if (woke.op === 'retry' && start.resumePrompt && rec.conversation) return this.#restart(rec, 'user-retry');
    // The limit it was seen at is waited for; one met after this wait is judged by when the wait is asked for.
    await this.#openTerminal(rec, start.moved ? { ...start, moved: { ...start.moved, seenAt: null } } : start);
  }

  // Usage-limit notices (D87): one per provider per wait, and only for a long one. A wait is that provider's waits run
  // together, whatever their model: one that starts within LIMIT_GAP_MS of the end of the last extends it. It is told
  // when it first reaches recovery.limitNoticeMs from its first start; a shorter one is only logged. Nothing left to
  // wait for is what the lead must act on, so that is told once per such spell, whatever handlesFailures says, and the
  // agents that fail of it get no notice each (D84). until is the wait's end, null when declined.
  #tellLimit(rec, until, declined = null) {
    const now = Date.now();
    let spell = this.#limitSpells.get(rec.accountKey);
    if (!spell || now > spell.end + LIMIT_GAP_MS) {
      spell = { start: now, end: now, first: rec.row.label, waitTold: false, declinedTold: false };
      this.#limitSpells.set(rec.accountKey, spell);
    }
    spell.end = Math.max(spell.end, until ?? now);
    const own = !ACCOUNT_VENDORS.includes(rec.provider);
    const told = own ? `${rec.accountKey}'s own login is at a usage limit` : this.#pooled(rec) ? `The ${rec.accountKey} pool is at a usage limit` : `No ${rec.accountKey} account is left in this run`;
    const head = `<swarm:attention run="${this.run.id}" state="limit" provider="${rec.accountKey}">`;
    if (declined) {
      rec.failTold = true;
      if (spell.declinedTold) return;
      spell.declinedTold = true;
      this.hooks.tellLead(`${head}\n${told}, and swarm will not wait for it: ${declined}. Agent "${escapeNotice(rec.row.label)}" (index ${rec.index}) failed for it and the script got null, as does any other ${rec.accountKey} agent that finds no account to start on. Tell the user; once one can start, swarm stop ${this.run.id} and then swarm resume ${this.run.id} run the failed agents again.\n</swarm:attention>`);
      return;
    }
    const length = spell.end - spell.start;
    if (spell.waitTold || length < this.config.recovery.limitNoticeMs) return;
    spell.waitTold = true;
    this.hooks.tellLead(`${head}\n${told}, so its agents wait until ${new Date(spell.end).toISOString()}, ${minutes(length)} in all, and then carry on. Agent "${escapeNotice(spell.first)}" was the first. To drop one: swarm skip ${this.run.id} <index>.\n</swarm:attention>`, () => this.recs.some((r) => r.row.state === 'limit' && r.accountKey === rec.accountKey));
  }

  // Time between terminals, which a skip or a retry cuts short. Null when the agent is done with,
  // else what cut it short.
  async #pause(rec, ms) {
    await new Promise((done) => {
      // A retry that came during the teardown has already asked for this wait to end.
      const timer = setTimeout(done, rec.pendingOp ? 0 : ms);
      rec.wake = () => {
        clearTimeout(timer);
        done();
      };
    });
    rec.wake = null;
    const op = rec.pendingOp;
    rec.pendingOp = null;
    if (this.stopping) return null;
    if (op !== 'skip') return { op };
    await this.#endSkipped(rec);
    return null;
  }

  async #endSkipped(rec) {
    rec.ending = true;
    this.#readTranscript(rec);
    await this.#teardown(rec, { force: true });
    await this.#cleanWorktree(rec);
    this.journal.append({ type: 'failed', key: rec.key, index: rec.index, attempt: rec.attempt, reason: 'skipped' });
    this.#settle(rec, 'skipped', {}, null);
  }

  // A stop or a pending skip or retry ends the wait: none of them resumes this conversation here.
  async #writerLockFree(rec, thread) {
    const lock = join(codexSqliteHome(this.config), 'thread-writer-locks', `${thread}.lock`);
    const flag = await writerLockClear(lock, { stillWanted: () => !this.stopping && !rec.pendingOp });
    if (flag) this.hooks.log(`${rec.row.label}: flagged: ${flag}; resuming anyway`);
  }

  // Codex stops at "Hooks need review" before the agent starts when a hook is new: Herdr's own in an
  // account home new to it, or a folder's own. Nobody is watching, so it never waits there. Herdr's hook
  // alone, in an account's home, is approved. Anything else is skipped, so those hooks do not run for this
  // agent and nothing is saved. Only while the transcript is still silent.
  async #answerHookReview(rec, terminal, planned) {
    for (let tries = 0; tries < 20; tries++) {
      await sleep(1000);
      if (rec.terminal !== terminal || rec.closing || this.stopping || rec.grew) return;
      const screen = await hc(['read', terminal], { limitMs: CONTROL_LIMIT_MS }).catch(() => '');
      if (!atHookReview(screen, rec.prompt)) continue;
      const record = await hcJson(['get', terminal], { limitMs: CONTROL_LIMIT_MS }).catch(() => null);
      if (planned && onlyHerdrHooks(record?.foreground?.pid ?? record?.pid) && !folderHooks(rec.spawnCwd)) {
        await hc(['keys', terminal, 't'], { limitMs: CONTROL_LIMIT_MS }).catch(() => {});
        await sleep(1000);
        // Esc can interrupt a turn, so not once the agent has started.
        if (rec.terminal !== terminal || rec.closing || this.stopping || rec.grew) return;
        await hc(['keys', terminal, 'esc'], { limitMs: CONTROL_LIMIT_MS }).catch(() => {});
        this.hooks.log(`${rec.row.label}: approved Herdr's session hook in a new Codex home`);
      } else {
        await hc(['keys', terminal, 'esc'], { limitMs: CONTROL_LIMIT_MS }).catch(() => {});
        this.hooks.log(`${rec.row.label}: flagged: Codex asked to review hooks other than Herdr's; skipped, so they do not run for this agent`);
      }
      return;
    }
  }

  // A resumed muse session takes no prompt on its command line (D71): it is typed once muse is at its input, idle at
  // turn 0 (measured: about 2 s after the start). A skip, a retry, an end or another terminal stops the wait.
  async #typeResumePrompt(rec, terminal, text) {
    for (let waited = 0; waited < 120000; waited += 300) {
      if (rec.terminal !== terminal || rec.closing || this.stopping) return;
      const record = await hcJson(['get', terminal], { limitMs: CONTROL_LIMIT_MS }).catch(() => null);
      const word = record?.status?.state;
      if (word === 'idle' || word === 'done') {
        try {
          // As from no terminal, so it arrives as the prompt itself, not wrapped in <hc from=...> (see #answerPrompt).
          const { HC_TERMINAL_ID, ...untagged } = process.env;
          await hc(['send', terminal, text], { limitMs: CONTROL_LIMIT_MS, env: untagged });
          return;
        } catch (e) {
          if (e.kind === 'finished' || e.kind === 'not_found') return;
        }
      } else if (word === 'working' || word === 'blocked') return;
      await sleep(300);
    }
    this.hooks.log(`${rec.row.label}: flagged: its resumed muse session never came to its input in 2 min, so its prompt was not typed`);
  }

  #startPolling(rec) {
    clearInterval(rec.pollTimer);
    const now = performance.now();
    Object.assign(rec, { lastProgress: now, lastGrowth: now, lastPoll: now, screenHash: null, screenAt: now, screenPrompt: null, agentPids: null, toolWork: 0 });
    this.#toolEnded(rec, now);
    if (!rec.provider) {
      this.#logOnce(`runner ${rec.resolved.runner} declares no transcript, so it has no progress signal and its agents have no stall timer`);
      return;
    }
    const windows = [rec.stallMs, rec.toolStallMs].filter((ms) => ms > 0);
    rec.pollEvery = windows.length ? Math.max(20, Math.min(Math.min(...windows) * 0.1, 1000)) : 1000;
    rec.pollTimer = setInterval(() => this.#poll(rec), rec.pollEvery);
  }

  // On the proxy's pool (D66): Claude and Codex agents of a pool run. agy runs on its own login whatever the run's source.
  #pooled(rec) {
    return this.run.accountSource === 'pool' && ACCOUNT_VENDORS.includes(rec.provider);
  }

  #logOnce(message) {
    if (this.#loggedOnce.has(message)) return;
    this.#loggedOnce.add(message);
    this.hooks.log(message);
  }

  #stopPolling(rec) {
    clearInterval(rec.pollTimer);
    clearTimeout(rec.errorTimer);
    rec.pollTimer = null;
    rec.errorTimer = null;
  }

  #poll(rec) {
    if (rec.closing || this.stopping || !rec.terminal) return;
    this.#readTranscript(rec);
    if (rec.watch.signal) return this.#limitHit(rec, rec.watch.signal);
    // A monotonic clock, so a suspend does not count. A freeze does, and a healthy agent frozen
    // along with this engine shows as a gap between polls, so the window starts afresh after one.
    const now = performance.now();
    const frozen = now - rec.lastPoll >= rec.pollEvery * FROZEN_POLLS;
    rec.lastPoll = now;
    // An idle agent waiting on its own background commands (D59): a new turn ends the wait. Once they have all
    // ended with no turn begun, Claude Code's own wake-up is given a moment, then it is the turn end it was.
    const waiting = rec.waitingOnTasks;
    if (waiting && (rec.armed || rec.lastTurn !== waiting.turn)) rec.waitingOnTasks = null;
    else if (waiting && !rec.watch.background.size && now - (waiting.endedAt ??= now) >= this.config.recovery.backgroundGraceMs) {
      rec.waitingOnTasks = null;
      return this.#turnEnded(rec);
    }
    // A background command counts as the same command in the foreground would.
    const inTool = rec.watch.tools.size > 0 || rec.watch.background.size > 0;
    // The timer is off in a tool, so nothing else would notice a return alongside one that never ends.
    if (inTool && rec.stallMs > 0 && now - rec.lastGrowth >= rec.stallMs) {
      const returned = this.#readResult(rec);
      if (returned) return this.#finishReturned(rec, returned);
    }
    // Off while a tool runs or the agent waits on someone, and it starts afresh when that ends.
    // Waiting on its own helpers is not a stall: its command sits idle until one answers (D51).
    const paused = frozen || rec.row.state === 'blocked' || rec.row.state === 'error' || this.#helping(rec);
    // A prompt on its screen that swarm told the lead of (D95): looked at again until it moves.
    if (rec.screenPrompt) this.#sampleScreen(rec, now);
    if (paused || inTool) rec.lastProgress = now;
    else if (rec.stallMs > 0 && now - rec.lastProgress >= rec.stallMs) this.#stalled(rec);
    else if (rec.stallMs > 0 && now - rec.lastProgress >= this.#lookEvery(rec)) this.#sampleScreen(rec, now);
    if (!inTool && !rec.watch.polling) return this.#toolEnded(rec, now);
    if (paused) Object.assign(rec, { toolProgress: now, toolSample: null });
    else if (rec.toolStallMs > 0) this.#watchTool(rec, now);
  }

  #toolEnded(rec, now) {
    Object.assign(rec, { toolProgress: now, toolSample: null, toolSampleAt: now });
  }

  // A tool that hangs (stated by Fitz, 2026-11-07). The screen says nothing here: both vendors redraw an
  // elapsed time on it for as long as a tool runs, hung or not, and neither shows the tool's output.
  // Codex's rows say nothing either while it only asks about a command (all measured). So what counts is
  // a row of real work or the work of the processes under the agent, looked at every quarter window and
  // once more before giving up. When they cannot be seen, it is left alone.
  #watchTool(rec, now) {
    if (rec.watch.work !== rec.toolWork) {
      rec.toolWork = rec.watch.work;
      rec.toolProgress = now;
    }
    const quiet = now - rec.toolProgress;
    if (quiet < rec.toolStallMs / 4) return;
    if (quiet < rec.toolStallMs && now - rec.toolSampleAt < rec.toolStallMs / 4) return;
    if (!rec.agentPids) return this.#findAgentPids(rec);
    const sample = processesUnder(rec.agentPids.root);
    if (!sample) {
      rec.toolProgress = now;
      return;
    }
    // The agent itself draws its screen. A foreground process that came with a tool is that tool.
    const { foreground } = rec.agentPids;
    const helpersUntil = secondsSinceBoot() - (Date.now() - rec.watch.firstRowAt - this.config.recovery.helperStartMs) / 1000;
    if (foreground !== rec.agentPids.root && sample.get(foreground)?.startedAt < helpersUntil) sample.delete(foreground);
    const before = rec.toolSample;
    const elapsed = now - rec.toolSampleAt;
    rec.toolSample = sample;
    rec.toolSampleAt = now;
    if (!before) return;
    if (toolWorked(before, sample, helpersUntil, elapsed)) rec.toolProgress = now;
    else if (quiet >= rec.toolStallMs) this.#stalled(rec, true);
  }

  #findAgentPids(rec) {
    if (rec.findingPids) return;
    rec.findingPids = true;
    const { terminal } = rec;
    hcJson(['get', terminal], { limitMs: CONTROL_LIMIT_MS }).then((record) => {
      if (record.pid && rec.terminal === terminal) rec.agentPids = { root: record.pid, foreground: record.foreground?.pid ?? record.pid };
    }).catch(() => {}).finally(() => {
      rec.findingPids = false;
    });
  }

  // A reply reaches the transcript only when it is finished, and real ones can take longer than the
  // window to write (seen: Claude essays restarted after 10 minutes). Claude Code counts each streamed
  // event, so a quiet transcript is checked against the screen, which changes while a reply is written
  // and not in a frozen process. A request that hangs is left to the vendor's own timeouts.
  //
  // A screen that sits on a prompt the vendor reports no status for is looked at too (D95): run wf_39b22f7c2699's five
  // builders sat at Claude Code's "Allow external CLAUDE.md file imports?" with no status, and each was restarted six
  // times over an hour with nothing told. Claude Code's external-imports dialog is answered No at first sight; any other
  // prompt still on an unchanged screen at the next look makes the agent blocked, told to the lead, and not restarted,
  // until its screen or its status moves. An agent whose terminal has not yet said it is working is looked at every
  // promptLookMs, as such dialogs come before that (Claude Code sets no status at this one, measured; whether it has
  // written transcript rows by then does not matter); one that has, every quarter window as before.
  #lookEvery(rec) {
    return rec.seenWorking ? rec.stallMs / 4 : Math.min(rec.stallMs / 4, this.config.recovery.promptLookMs);
  }

  async #sampleScreen(rec, now) {
    if (rec.sampling || now - rec.screenAt < (rec.screenPrompt ? this.config.recovery.promptLookMs : this.#lookEvery(rec))) return;
    rec.sampling = true;
    const { terminal } = rec;
    try {
      const screen = await hc(['read', terminal], { limitMs: CONTROL_LIMIT_MS }).catch(() => null);
      if (screen === null || rec.terminal !== terminal || rec.closing) return;
      const hash = createHash('sha256').update(screen).digest('hex');
      const before = rec.screenHash;
      if (before !== null && hash !== before) rec.lastProgress = performance.now();
      rec.screenHash = hash;
      rec.screenAt = performance.now();
      if (rec.screenPrompt) {
        if (hash !== rec.screenPrompt) this.#promptGone(rec);
        return;
      }
      if (rec.row.state === 'blocked' || rec.answering) return;
      if (rec.provider === 'claude' && claudeExternalImports(screen)) {
        await hc(['keys', terminal, 'enter'], { limitMs: CONTROL_LIMIT_MS }).catch(() => {});
        rec.lastProgress = performance.now();
        this.hooks.log(`${rec.row.label}: flagged: Claude Code asked "Allow external CLAUDE.md file imports?" for a CLAUDE.md outside its folder; answered No, so it runs without that file`);
        return;
      }
      const prompt = hash === before ? screenPrompt(screen) : null;
      if (prompt) this.#promptSeen(rec, prompt, hash);
    } finally {
      rec.sampling = false;
    }
  }

  #promptSeen(rec, prompt, hash) {
    rec.screenPrompt = hash;
    rec.blockedTold = true;
    const what = prompt.question || prompt.options[0];
    this.#update(rec, { state: 'blocked', blockedKind: 'prompt', statusMsg: what });
    this.hooks.log(`${rec.row.label}: flagged: its screen sits on a prompt swarm does not know ("${what}": ${prompt.options.join(' / ')}); told the lead, not restarted`);
    this.#tellBlocked(rec);
  }

  // Its screen or status moved off the prompt: as it was, and its stall timer starts afresh.
  #promptGone(rec) {
    rec.screenPrompt = null;
    rec.blockedTold = false;
    rec.lastProgress = performance.now();
    if (rec.row.state === 'blocked' && rec.row.blockedKind === 'prompt') this.#update(rec, { state: rec.seenWorking ? 'working' : 'starting', blockedKind: null, statusMsg: '' });
  }

  #readTranscript(rec) {
    if (!rec.watch) return;
    if (!rec.located) this.#locate(rec);
    // agy's transcript does not name the model; its log does, once its login has come through.
    if (rec.provider === 'agy' && !rec.row.ranModel && rec.agyLog) {
      const { model, unknown } = readAgyLog(rec.agyLog);
      if (model) {
        this.#update(rec, { ranModel: model });
        if (unknown && unknown !== model) this.hooks.log(`${rec.row.label}: flagged: agy does not know model ${unknown} and ran its own default, ${model}, instead`);
      }
    }
    if (rec.watch.read()) {
      if (rec.screenPrompt) this.#promptGone(rec);
      rec.grew = true;
      rec.lastProgress = performance.now();
      rec.lastGrowth = rec.lastProgress;
      this.#noteTier(rec);
      rec.row.ranModel = rec.watch.model ?? rec.row.ranModel;
      rec.row.ranEffort = rec.watch.effort ?? rec.row.ranEffort;
      if (rec.watch.contextTokens !== null && rec.watch.contextTokens !== rec.convTokens) {
        rec.convTokens = rec.watch.contextTokens;
        this.#update(rec, { tokens: rec.priorTokens + rec.convTokens });
        this.#journalTokens(rec);
      }
    }
  }

  // An agent's count in the journal as it changes, so a later launch adds it to the run's even when this
  // attempt never journals a result (D55): at most once a minute, and at once when it ends or the engine stops.
  #journalTokens(rec, now = false) {
    const { tokens } = rec.row;
    if (tokens === null || tokens === rec.journaledTokens || (!now && performance.now() - rec.tokensAt < TOKENS_EVERY_MS)) return;
    rec.journaledTokens = tokens;
    rec.tokensAt = performance.now();
    this.journal.append({ type: 'tokens', key: rec.key, index: rec.index, attempt: rec.attempt, tokens });
  }

  // The last look at the transcript before an agent's result is journaled. A Codex rollout is found through
  // hc get, so an agent that returned before the first lookup answered waits for it, within the control limit.
  async #finalRead(rec) {
    if (rec.watch && !rec.located) {
      const pending = rec.locating;
      await this.#locate(rec);
      // One already on its way may have asked before core knew the agent's process: asked once more.
      if (pending && !rec.located) await this.#locate(rec);
    }
    this.#readTranscript(rec);
  }

  // Codex drops a tier its catalog does not list for this account, with only a startup warning, so
  // the row says what the agent actually got. A move can change it, since plans differ. The flag says
  // only what the transcript says, not why (D64): a transcript that is not this agent's says the same.
  #noteTier(rec) {
    const applied = rec.watch.serviceTier;
    if (!applied) return;
    const word = Object.keys(TIERS).find((tier) => TIERS[tier] === applied) ?? applied;
    // Journaled for each start, for a result harvested after the engine died: the tier of the start that produced it,
    // as its tokens are (D119).
    if (word !== rec.startTier) {
      rec.startTier = word;
      this.journal.append({ type: 'tier', key: rec.key, index: rec.index, attempt: rec.attempt, tierApplied: word });
    }
    if (word === rec.row.tierApplied) return;
    rec.row.tierApplied = word;
    this.#update(rec, {});
    if (rec.resolved.tier && rec.resolved.tier !== word) {
      const { model, effort } = rec.watch;
      const differs = [
        model && rec.resolved.model && model !== rec.resolved.model ? `model ${model} where it asked for ${rec.resolved.model}` : null,
        effort && rec.resolved.effort && effort !== rec.resolved.effort ? `effort ${effort} where it asked for ${rec.resolved.effort}` : null,
      ].filter(Boolean);
      this.hooks.log(`${rec.row.label}: flagged: asked for tier ${rec.resolved.tier}${rec.accountId ? ` on ${rec.accountId}` : ''}; its transcript ${rec.watch.path} reports service_tier=${applied}${differs.length ? `, and ${differs.join(' and ')}, so the transcript may not be this agent's` : ''}`);
    }
  }

  // Claude's file is named by the session id we gave it. Codex's is whichever rollout its process has open,
  // found by a lookup this returns; one already on its way is returned again.
  #locate(rec) {
    if (rec.provider === 'claude') {
      const path = findClaudeTranscript(claudeProjectsDir(this.config), rec.conversation?.id ?? rec.sessionId);
      if (!path) return;
      rec.located = true;
      rec.conversation = { id: rec.conversation?.id ?? rec.sessionId, path };
      rec.watch.attach(path);
    } else if (rec.provider === 'agy') {
      // A new conversation is the one its own log says it created; a resume carries on the one it names (D70).
      const id = rec.conversation?.id ?? readAgyLog(rec.agyLog).conversation;
      if (!id) return;
      const path = agyTranscript(agyHome(this.config), id);
      if (!existsSync(path)) return;
      rec.located = true;
      rec.conversation = { id, path };
      rec.watch.attach(path);
    } else if (rec.provider === 'muse' && rec.conversation) {
      // A resume carries on the session it names, in the same file.
      rec.located = true;
      rec.watch.attach(rec.conversation.path);
    } else if (rec.locating) {
      return rec.locating;
    } else if (rec.terminal) {
      const { terminal, watch } = rec;
      rec.locating = hcJson(['get', terminal], { limitMs: CONTROL_LIMIT_MS }).then((record) => {
        // Core fills in foreground a moment after the start, and it can be a child later on.
        if (rec.provider === 'muse') {
          // The session whose lock names its process, begun at this start or after (D71).
          const found = findMuseSession(museHome(this.config), record.foreground?.pid ?? record.pid, rec.spawnedAt ?? null);
          if (!found || rec.terminal !== terminal) return;
          rec.located = true;
          rec.conversation = found;
          watch.attach(found.path);
          return;
        }
        const rejected = [];
        const mine = { thread: rec.spawnThread ?? null, since: rec.spawnedAt ?? null, cwd: rec.spawnCwd ?? null, agentDir: this.#dir(rec), rejected };
        const path = findCodexRollout(record.foreground?.pid, mine) ?? findCodexRollout(record.pid, mine);
        if (rec.terminal !== terminal) return;
        // Not found, or none open is its own: looked for again. Said once a start, never holding the agent back (D64).
        if (!path && rec.spawnedAt && rec.rolloutFlagged !== rec.spawnedAt && Date.now() - rec.spawnedAt >= this.config.recovery.rolloutFlagMs) {
          rec.rolloutFlagged = rec.spawnedAt;
          const others = [...new Set(rejected)];
          this.hooks.log(`${rec.row.label}: flagged: no Codex rollout of its own found ${Math.round((Date.now() - rec.spawnedAt) / 1000)}s after its start${others.length ? `; open in its process but not its own: ${others.join(', ')}` : ''}. Its tokens, model and tier are not read until one is`);
        }
        if (!path || !codexThreadId(path)) return;
        rec.located = true;
        rec.conversation = { id: codexThreadId(path), path };
        watch.attach(path);
      }).catch(() => {}).finally(() => {
        rec.locating = null;
      });
      return rec.locating;
    }
  }

  #stalled(rec, inTool = false) {
    const returned = this.#readResult(rec);
    if (returned) return this.#finishReturned(rec, returned);
    if (rec.watch.stopSignal) return this.#limitHit(rec, rec.watch.stopSignal);
    const why = inTool ? `no progress for ${rec.toolStallMs}ms in a tool` : `no progress for ${rec.stallMs}ms`;
    return this.#close(rec, async () => {
      if ((await this.#endForRestart(rec)) || this.stopping) return;
      if (rec.throttled) return this.#rejectNoReturn(rec, `agent stalled after its throttle retry (${why})`);
      if (rec.restarts < MAX_RESTARTS) {
        this.hooks.log(`[stall] agent "${rec.row.label}" stalled (${why}), retrying (${rec.restarts + 1}/${MAX_RESTARTS})`);
      }
      await this.#restart(rec, inTool ? 'stalled in a tool' : 'stalled');
    });
  }

  // The budget of 5 restarts that stalls, exits, failed starts and swarm retry share.
  async #restart(rec, why, start = {}) {
    if (this.stopping) return;
    rec.reasons.push(why);
    if (rec.restarts >= MAX_RESTARTS) return this.#rejectNoReturn(rec, abandonedMessage(rec.reasons, rec, rec.spawnError));
    rec.restarts++;
    if (why === 'user-retry') this.#forgetHelpers(rec);
    await this.#startAttempt(rec, start);
  }

  // Ends this agent's terminal for good, whatever --keep-agents says: another is about to take over.
  async #endTerminal(rec, options = {}) {
    // The last poll can be a second old: what the agent wrote since counts before it is carried on.
    this.#readTranscript(rec);
    this.#stopPolling(rec);
    await this.#teardown(rec, { force: true, ...options });
    this.#byAddress.delete(rec.terminal);
    this.#retired.add(rec.terminal);
    rec.terminal = null;
    rec.watcher?.close();
    rec.watcher = null;
  }

  // Ends this terminal so another can take over. True when the agent is done with instead: a valid
  // return landed during the teardown, which is paid-for work, or a skip did.
  async #endForRestart(rec, options) {
    await this.#endTerminal(rec, options);
    const returned = this.#readResult(rec);
    if (returned) {
      await this.#endReturned(rec, returned);
      return true;
    }
    if (rec.pendingOp !== 'skip') return false;
    rec.pendingOp = null;
    await this.#endSkipped(rec);
    return true;
  }

  #limitHit(rec, signal) {
    if (rec.closing || this.stopping) return;
    const returned = this.#readResult(rec);
    if (returned) return this.#finishReturned(rec, returned);
    if (signal.kind === 'busy') return this.#carryOn(rec, signal);
    const seenAt = Date.now();
    return this.#close(rec, async () => {
      const from = rec.accountId;
      const login = signal.kind === 'login';
      const pooled = this.#pooled(rec);
      if (pooled && !login) {
        this.hooks.log(`[${rec.row.label}] usage limit on the ${rec.provider} pool: ${signal.reason}`);
        const { until, model, brief = false } = await this.#poolReset(rec, signal);
        this.pool.exhaust(from, until, false, model, brief);
      } else {
        const model = login ? null : await this.pool.limitScope(from, rec.resolved.model, signal.limitName);
        const resetAt = login ? null : signal.resetAt ?? await this.pool.knownReset(from, rec.resolved.model, Boolean(model)) ?? await this.#ownLoginReset(rec);
        this.pool.exhaust(from, resetAt, login, model);
        this.hooks.log(`[${rec.row.label}] ${login ? 'login rejected' : 'usage limit'} on ${from}: ${signal.reason}`);
      }
      rec.left.set(from, null);
      rec.refusal = null;
      if (await this.#endForRestart(rec, { confirm: true })) return;
      // A run on named accounts never moves an agent off an account whose login the vendor rejected (D119).
      if (login && !pooled && this.run.accountSource === 'named' && ACCOUNT_VENDORS.includes(rec.provider)) {
        return this.#endFailed(rec, `login rejected on ${from}: ${signal.reason}; a run on named accounts does not move to another account`);
      }
      const sameLogin = pooled || !ACCOUNT_VENDORS.includes(rec.provider);
      await this.#openTerminal(rec, { resumePrompt: sameLogin ? POOL_PROMPT : MOVED_PROMPT, moved: { from, reason: signal.reason, seenAt } });
    });
  }

  // Continue instead of failing (D76, D77): the vendor's servers are busy (agy's "try again in a minute"), or an API
  // error ended its turn or held its status past the grace. Its terminal ends, it waits, and a new one carries on its
  // conversation, or starts again if it had none. Not a limit: the login is not marked used up, and the wait is not
  // one of its restarts. The wait: a minute for busy servers; for an error on the pool while its status is not live,
  // the retry_after_seconds it gives (a proxy restarting, D77), at most ten minutes; otherwise errorWaitMs (30 s). A
  // reply since its last continue starts the count again; the sixth in a row without one fails the agent with the
  // vendor's words, as does the twenty-first in all. A model the pool does not know, said twice in a row while its status was live both times, fails at
  // the second: a proxy restarting is not live, and a typo would not clear. Off the pool, a model the vendor says does
  // not exist fails at once, as nothing there restarts under it (D88, decided by Fitz); any other error is continued.
  #carryOn(rec, { kind, reason }) {
    if (rec.closing || this.stopping) return;
    const busy = kind === 'busy';
    return this.#close(rec, async () => {
      // A first start's transcript may not be found yet (Codex's is looked up): all of it is read before deciding.
      await this.#finalRead(rec);
      if (!busy && rec.watch?.apiError) reason = rec.watch.apiError;
      if (rec.watch?.replied) rec.continues = 0;
      rec.continues++;
      rec.continuesInAll++;
      const missing = !busy && rec.watch?.apiErrorKind === 'model_not_found';
      const giveUp = async (why) => {
        this.hooks.log(`${rec.row.label}: flagged: gave up: ${why}`);
        await this.#endFailed(rec, why);
      };
      if (missing && !this.#pooled(rec)) return giveUp(`${reason} (the model does not exist, so the agent is not continued)`);
      if (rec.continues > CONTINUES) return giveUp(`${reason} (still failing after ${CONTINUES} continues in a row)`);
      if (rec.continuesInAll > CONTINUES_IN_ALL) return giveUp(`${reason} (still failing after ${CONTINUES_IN_ALL} continues)`);
      let ms = busy ? this.config.recovery.busyWaitMs : this.config.recovery.errorWaitMs;
      if (!busy && this.#pooled(rec)) {
        let status = null;
        try {
          status = await this.pool.poolStatus();
        } catch {}
        const seconds = Number(status?.retry_after_seconds);
        if (status?.live === false && seconds > 0) ms = Math.min(seconds * 1000, POOL_WAIT_CAP_MS);
        if (missing && status?.live === true && rec.missingLive) return giveUp(`${reason} (said twice in a row while the pool was live, so it is not a model the pool serves)`);
        rec.missingLive = missing && status?.live === true;
      }
      const what = busy ? `servers busy: ${reason}` : `API error: ${reason}`;
      this.hooks.log(`[${rec.row.label}] ${what}${/[.!?]$/.test(reason) ? '' : '.'} Waiting ${Math.round(ms / 1000)}s, then continuing (continue ${rec.continues} of ${CONTINUES} in a row)`);
      if ((await this.#endForRestart(rec)) || this.stopping) return;
      this.#update(rec, { state: 'starting', statusMsg: busy ? 'servers busy; waiting to continue' : 'API error; waiting to continue', terminal: null, blockedKind: null });
      if (await this.#pause(rec, ms)) await this.#openTerminal(rec, { resumePrompt: busy ? BUSY_PROMPT : ERROR_PROMPT });
    });
  }

  // The pool is one account per provider (D66): its status says until when it, or only this agent's model, is used
  // up. With no time there, the reset the transcript gave; with none either, nothing is known and the agent ends as
  // one on its native login does. A status that says an account can serve is waited on briefly, as a reset just
  // ahead, so a limit that keeps coming back uses up the run's waits instead of turning over without end. One that is
  // not live (proxy unreachable, or quota readings stale) says nothing is used up: the transcript's reset, else its
  // retry hint, counted like any wait. Each limit is logged once, with the reason, before its one wait.
  async #poolReset(rec, signal) {
    const { label } = rec.row;
    // Marks are kept under the model asked for, which pick() and waitFor() look up. The status names models by their
    // full ids, so it is read under the one the transcript says ran, when it says: "haiku" is not a key there.
    const asked = rec.resolved.model ?? null;
    const ran = rec.watch?.model ?? asked;
    let read;
    try {
      read = poolReset(await this.pool.poolStatus(), rec.provider, ran);
    } catch (e) {
      read = { why: `could not read the pool status: ${e.message}` };
    }
    if (read.until !== undefined) {
      this.hooks.log(`[${label}] the pool status says its ${rec.provider} accounts${read.model ? ` for ${read.model}` : ''} are used up until ${new Date(read.until).toISOString()}`);
      return { until: read.until, model: read.model ? asked : null };
    }
    const scope = await this.pool.limitScope(rec.accountId, asked, signal.limitName);
    if (read.usable) {
      const until = signal.resetAt ?? Date.now() + this.config.recovery.limitMarginMs;
      this.hooks.log(`[${label}] ${read.why}; trying again at ${new Date(until).toISOString()}`);
      return { until, model: asked, brief: !signal.resetAt };
    }
    if (signal.resetAt) {
      this.hooks.log(`[${label}] ${read.why}; waiting for the reset its transcript gave, ${new Date(signal.resetAt).toISOString()}`);
      return { until: signal.resetAt, model: scope };
    }
    // A status that is not live is no sign of a used-up pool: try again after its hint, a wait like any other.
    if (read.retryMs) {
      const until = Date.now() + read.retryMs;
      this.hooks.log(`[${label}] ${read.why}, and its transcript gave no reset; trying again at ${new Date(until).toISOString()}`);
      return { until, model: asked };
    }
    this.hooks.log(`[${label}] ${read.why}, and its transcript gave no reset`);
    return { until: null, model: scope };
  }

  // A vendor on its own login says when its limit resets in its usage command, read when the limit's row says
  // nothing. agy (D70): `agy -p /usage --output-format json` costs no tokens and groups its windows, Gemini's apart
  // from the Claude and GPT models' ("3p"); a window under 1% left holds the agent until its reset. Null when it
  // cannot be read or no window is used up.
  async #ownLoginReset(rec) {
    if (rec.provider !== 'agy' && rec.provider !== 'muse') return null;
    const def = this.config.runners[rec.resolved.runner];
    const usage = rec.provider === 'agy' ? ['-p', '/usage', '--output-format', 'json'] : ['usage', '--json'];
    const [bin, ...args] = [...def.command, ...(def.args ?? []), ...usage];
    const out = await new Promise((done) => {
      execFile(bin, args, { cwd: rec.spawnCwd ?? this.run.cwd, timeout: this.config.recovery.listLimitMs, killSignal: 'SIGKILL', maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => done(err ? null : stdout));
    });
    let doc;
    try {
      doc = JSON.parse(out);
    } catch {
      this.hooks.log(`[${rec.row.label}] could not read ${rec.provider}'s usage for its reset`);
      return null;
    }
    return ownUsageReset(rec.provider, doc, rec.watch?.model ?? rec.row.ranModel ?? rec.resolved.model);
  }

  // Its start ended with an error before the agent did anything: in required mode, agent-accounts
  // would not run it on this account. Only this attempt leaves the account, since one bad start says
  // little about the account as a whole. None of the budget goes on this. With nothing left, a resume
  // may have been what failed, so a fresh start gets its turn.
  // What the agent's terminal showed when it was last torn down; empty if nothing was kept.
  #screenText(rec) {
    try {
      return readFileSync(join(this.#dir(rec), 'screen.txt'), 'utf8');
    } catch {
      return '';
    }
  }

  async #launchRefused(rec, exitCode, output = null) {
    const from = rec.accountId;
    let screen = launchExcerpt(output ?? this.#screenText(rec));
    // On named accounts the launcher's words are shown without its name (D93, D119).
    if (this.run.accountSource === 'named') screen = neutralText(screen);
    const why = `exited ${exitCode}${screen ? `: ${screen}` : ''}`;
    rec.refusal = `launch on ${from} ${why}`;
    this.hooks.log(`[${rec.row.label}] ${rec.refusal}`);
    rec.left.set(from, why);
    // A run on named accounts never moves an agent to another account because its own would not start (D119).
    if (this.run.accountSource === 'named') return this.#endFailed(rec, `${rec.refusal}; a run on named accounts does not move to another account`);
    if (rec.resumed && (await this.pool.pick(rec.accountKey, rec.resolved.model, rec.left)) === null) return this.#restart(rec, 'exited');
    await this.#openTerminal(rec, { resumePrompt: MOVED_PROMPT, moved: { from, reason: rec.refusal } });
  }

  async #endFailed(rec, reason) {
    rec.ending = true;
    await this.#teardown(rec, { force: true });
    await this.#cleanWorktree(rec);
    this.journal.append({ type: 'failed', key: rec.key, index: rec.index, attempt: rec.attempt, reason });
    this.hooks.log(`[${rec.row.label}] failed: ${reason}`);
    this.#settle(rec, 'failed', { error: reason }, null);
  }

  // Only a terminal being started can have events we cannot place yet. Anything else carrying this
  // run's label, such as a terminal kept by an earlier launch, is never going to be claimed.
  #doneSpawning() {
    if (--this.#spawning === 0) this.#early.clear();
  }

  async #spawn(rec, dir, { account, known, start }) {
    let prompt = start.resumePrompt;
    if (!known) {
      const kind = runnerKind(rec.resolved.runner, this.config.runners[rec.resolved.runner]);
      const framed = framePrompt(rec.prompt, { schema: rec.opts.schema, swarm: swarmCommand(kind), readOnly: rec.opts.readOnly, byInstruction: kind === 'muse', helpers: canHelp(rec), helper: Boolean(rec.parent) });
      writeOwn(dir, 'brief.md', framed);
      prompt = Buffer.byteLength(framed) > MAX_ARGV_PROMPT ? `Read and follow ${join(dir, 'brief.md')}` : framed;
    }
    const cwd = resolve(rec.cwd ?? resolve(this.run.cwd, rec.opts.cwd ?? '.'));
    rec.spawnCwd = cwd;
    const def = this.config.runners[rec.resolved.runner];
    const kind = runnerKind(rec.resolved.runner, def);
    // readOnly Claude agents run no MCP servers at all (--strict-mcp-config).
    const mcpServers = kind === 'codex' ? await this.#codexMcpServers(rec, def, account, cwd)
      : kind === 'claude' && !rec.opts.readOnly ? claudeFolderServers(cwd) : [];
    // The roots file's scope (D66): a workspace-write start or resume only, never readOnly, bypass or a chosen profile.
    const writes = (kind === 'codex' || kind === 'agy') && !rec.opts.readOnly && rec.resolved.permissions !== 'bypass' && (rec.opts.sandbox ?? 'workspace-write') === 'workspace-write';
    // agy's sandbox mounts a folder's git metadata read-only too, on its own login: the same repositories' worktrees (D70).
    const granted = writes && (kind === 'agy' || (this.run.accountSource === 'pool' && !codexPermissionsChosen(def, cwd)));
    const gitGrant = granted ? await codexWorktreeGrant(cwd, this.#grantRoots()) : null;
    // agy: a log of its own for each start, which names its conversation (see #locate), and the agent it runs as.
    rec.agyLog = kind === 'agy' ? join(dir, `agy-${rec.attempt}-${Date.now()}.log`) : null;
    if (kind === 'agy') writeOwn(ownDir(join(ownDir(join(dir, '.agents')), 'agents')), `${AGY_AGENT}.md`, AGY_AGENT_DEFINITION);
    const claudeMdExcludes = kind === 'claude' && rec.row.worktree && rec.top ? outerClaudeMd(rec.row.worktree, rec.top) : [];
    const native = buildRunnerArgv(rec.resolved, rec.opts, this.config, {
      runDir: this.runDir, agentDir: dir, cwd, mcpServers, claudeMdExcludes, prompt, sessionId: known ? null : rec.sessionId, resumeId: known?.id ?? null, helpers: Boolean(canHelp(rec)), gitGrant, logFile: rec.agyLog,
    });
    // Which Codex rollout is this start's own: the thread it resumes, or one begun from now on (see #locate).
    rec.spawnThread = known?.id ?? null;
    rec.spawnedAt = Date.now();
    const runnerArgv = account ? accountArgv(this.run.agentAccountsPath, rec.provider, account, native) : native;
    const base = terminalName(rec.row.label, `agent-${rec.index}`);
    let name = base;
    let suffix = 1;
    for (let tries = 0; ; tries++) {
      const argv = buildHcRunArgv({
        runId: this.run.id,
        index: rec.index,
        attempt: rec.attempt,
        engineTerminal: this.engineTerminal,
        cwd,
        runDir: this.runDir,
        keepAgents: this.keepAgents,
        runnerArgv,
        name,
        // A worker never loads or writes the auto-memory of the project it works in (D69).
        env: [
          ...(kind === 'claude' ? ['CLAUDE_CODE_DISABLE_AUTO_MEMORY=1', 'CLAUDE_CODE_DISABLE_ORG_MEMORY=1'] : []),
          ...(kind === 'muse' ? ['MUSE_EXPERIMENTAL_MEMORY=0', `TMPDIR=${dir}`] : []),
          ...(account ? accountEnv(account) : []),
        ],
      });
      try {
        return (await hcJson(argv)).address;
      } catch (e) {
        if (!(e instanceof HcError) || e.kind !== 'name_taken' || tries >= 50) throw e;
        const holder = await hcJson(['get', name], { limitMs: CONTROL_LIMIT_MS }).catch(() => null);
        // Only this same agent's terminal from the previous engine, on its way out, is ended for its name.
        // Anything else keeps it: another run's agent, another agent with the same label, or a terminal
        // --keep-agents kept from an earlier launch.
        const ours = holder?.labels?.['swarm.run'] === this.run.id && holder.labels['swarm.call'] === String(rec.index) && !this.kept.has(holder.address);
        if (holder && !ours) name = nameWithSuffix(base, ++suffix);
        else {
          await hc(['kill', name], { limitMs: CONTROL_LIMIT_MS }).catch(() => {});
          await sleep(100);
        }
      }
    }
  }

  // The repositories whose linked worktrees a Codex agent on the pool may write git metadata in, read at each start
  // so an edit to the file applies. Without a readable file of schema 1 there are none, said once.
  #grantRoots() {
    const path = this.config.pool.codexWorktreeRoots;
    let doc;
    try {
      doc = JSON.parse(readFileSync(path, 'utf8'));
    } catch (e) {
      this.#logOnce(`pool: no Codex agent gets git metadata in its worktree: ${path} ${e.code === 'ENOENT' ? 'does not exist' : `could not be read: ${e.message}`}`);
      return [];
    }
    if (doc?.schema_version !== 1 || !Array.isArray(doc.git_common_dirs)) {
      this.#logOnce(`pool: no Codex agent gets git metadata in its worktree: ${path} is not schema_version 1 with git_common_dirs`);
      return [];
    }
    return doc.git_common_dirs.filter((dir) => typeof dir === 'string');
  }

  // The MCP servers a Codex agent has to switch off, as that account's Codex lists them. A readOnly agent
  // switches off every one. Any other agent switches off those its working folder brings: a trusted
  // folder's own .codex/config.toml can add servers, or change one of the person's, and they run outside
  // Codex's sandbox (stated by Fitz on 2026-11-07). The person's own are the ones Codex lists from /,
  // where no folder's config applies; a server listed differently in the agent's folder is the folder's.
  // The folder is listed at every start, since agents can change its files during a run. A listing that
  // fails stops the start, which is retried: an agent must not start with these still on. A listing has
  // the limit of any list swarm reads, and a skip, retry or stop ends the agent's own one at once. The
  // person's, shared by agents, ends only for a stop.
  async #codexMcpServers(rec, def, account, cwd) {
    rec.listing = new AbortController();
    try {
      const { signal } = rec.listing;
      if (rec.opts.readOnly) return (await this.#codexMcpList(def, account, cwd, [...CODEX_READ_ONLY_OFF, ...codexTrustArgs(cwd)], signal)).map(serverName);
      const memo = account ?? '';
      if (!this.#mcpLists.has(memo)) {
        const own = this.#codexMcpList(def, account, '/', [], this.#stopper.signal);
        this.#mcpLists.set(memo, own);
        own.catch(() => this.#mcpLists.delete(memo));
      }
      const [folder, own] = await Promise.all([this.#codexMcpList(def, account, cwd, codexTrustArgs(cwd), signal), this.#mcpLists.get(memo)]);
      const mine = new Set(own.map(serverShape));
      return folder.filter((server) => !mine.has(serverShape(server))).map(serverName);
    } finally {
      rec.listing = null;
    }
  }

  #codexMcpList(def, account, cwd, flags, signal) {
    const native = [...def.command, ...(def.args ?? []), ...flags, 'mcp', 'list', '--json'];
    const [bin, ...args] = account ? accountArgv(this.run.agentAccountsPath, 'codex', account, native) : native;
    const env = { ...process.env, ...Object.fromEntries((account ? accountEnv(account) : []).map((e) => e.split(/=(.*)/s))) };
    const limitMs = this.config.recovery.listLimitMs;
    return new Promise((done, fail) => {
      execFile(bin, args, { cwd, env, maxBuffer: 16 * 1024 * 1024, timeout: limitMs, killSignal: 'SIGKILL', signal }, (err, stdout, stderr) => {
        if (signal.aborted) return fail(new Error('listing Codex\'s MCP servers was cut short'));
        if (err?.killed) return fail(new Error(`could not list Codex's MCP servers: no answer within ${limitMs} ms`));
        if (err) {
          // Through the launcher, its refusal of the account (launcherRefusal), as at a terminal's launch: what it printed
          // is kept for a run on named accounts to say (D119). Any other exit is Codex's own listing, which is retried.
          const failure = new Error(`could not list Codex's MCP servers: ${err.message}`);
          if (account && launcherRefusal(err.code, stderr)) failure.launcherExit = { code: err.code, output: `${stdout}${stderr}` };
          // The launcher itself could not be run: gone, or not runnable.
          if (account && (err.code === 'ENOENT' || err.code === 'EACCES')) failure.launcherMissing = true;
          return fail(failure);
        }
        try {
          done(JSON.parse(stdout).filter((server) => server.enabled !== false));
        } catch (e) {
          fail(new Error(`could not read Codex's MCP servers: ${e.message}`));
        }
      });
    });
  }

  // Git refuses concurrent worktree changes on one repository, so they run one at a time.
  #createWorktree(rec) {
    const work = async () => {
      const base = resolve(this.run.cwd, rec.opts.cwd ?? '.');
      let top;
      try {
        top = await git(base, 'rev-parse', '--show-toplevel');
      } catch {
        throw new Error(`isolation:'worktree' needs a git repository; ${base} is not in one`);
      }
      const known = this.folded.get(rec.key);
      let path = known?.worktree;
      let branch = known?.branch;
      if (path && existsSync(path)) {
        rec.baseCommit = known.baseCommit;
      } else {
        // A resume can hand this index to a different call, with a kept worktree under its old name.
        // A person may also have removed a kept worktree's folder and kept its branch.
        const taken = async (name) => existsSync(join(top, '.herdr', 'worktrees', name)) || (await gitOk(top, 'show-ref', '--verify', '--quiet', `refs/heads/swarm/${name}`));
        let name = `${this.run.id}-${rec.index}`;
        for (let n = 2; await taken(name); n++) name = `${this.run.id}-${rec.index}-${n}`;
        path = join(top, '.herdr', 'worktrees', name);
        branch = `swarm/${name}`;
        rec.baseCommit = await git(top, 'rev-parse', 'HEAD');
        await git(top, 'worktree', 'add', '-q', '-b', branch, path, rec.baseCommit);
        // Relative from a main checkout, absolute from a linked worktree.
        const exclude = resolve(top, await git(top, 'rev-parse', '--git-common-dir'), 'info', 'exclude');
        const lines = existsSync(exclude) ? readFileSync(exclude, 'utf8') : '';
        if (!lines.split('\n').includes('.herdr/worktrees/')) {
          mkdirSync(dirname(exclude), { recursive: true });
          appendFileSync(exclude, `${lines && !lines.endsWith('\n') ? '\n' : ''}.herdr/worktrees/\n`);
        }
      }
      rec.top = top;
      rec.cwd = join(path, await git(base, 'rev-parse', '--show-prefix'));
      this.#update(rec, { worktree: path, branch });
    };
    const done = this.#worktreeChain.then(work);
    this.#worktreeChain = done.catch(() => {});
    return done;
  }

  // Removed if clean with no commits. Otherwise kept, and the row keeps naming it. Clean is as
  // hasChanges says, and no commits holds for its branch as well as for HEAD.
  async #cleanWorktree(rec) {
    const { worktree, branch } = rec.row;
    if (!worktree || this.keepAgents) return;
    const clean = () => {
      this.#update(rec, { worktree: null, branch: null });
    };
    const job = async () => {
      if (!existsSync(worktree)) return clean();
      try {
        const dirty = await hasChanges(worktree);
        const tips = ['HEAD', ...((await gitOk(worktree, 'show-ref', '--verify', '--quiet', `refs/heads/${branch}`)) ? [`refs/heads/${branch}`] : [])];
        const commits = await git(worktree, 'rev-list', ...tips, '--not', rec.baseCommit);
        if (dirty || commits) return this.hooks.log(`${rec.row.label}: worktree kept at ${worktree} on branch ${branch}`);
        const top = rec.top ?? (await git(worktree, 'rev-parse', '--show-toplevel'));
        await git(top, 'worktree', 'remove', '--force', worktree);
        await git(top, 'branch', '-D', branch);
        clean();
      } catch (e) {
        this.hooks.log(`${rec.row.label}: worktree left at ${worktree}: ${e.message}`);
      }
    };
    const done = this.#worktreeChain.then(job);
    this.#worktreeChain = done.catch(() => {});
    await done;
  }

  #watch(rec) {
    rec.watcher?.close();
    // A request the agent wrote by hand can be anything: whatever it throws refuses that request, never the run (D53).
    const ask = (id) => {
      try {
        this.#askHelper(rec, id);
      } catch (e) {
        this.hooks.log(`${rec.row.label}: refused helper request ${id}: ${e.message}`);
        this.#refuseHelper(rec, id, 'the request could not be read. Run swarm helper with your question on stdin.');
      }
    };
    rec.watcher = watch(this.#dir(rec), (_, name) => {
      const asked = HELPER_REQUEST.exec(name ?? '');
      if (asked) ask(asked[1]);
      else if (name === 'invalid') this.#checkInvalidLimit(rec);
      else if (name === 'result.json') {
        const returned = this.#readResult(rec);
        if (returned && !rec.closing) {
          this.#update(rec, resultFields(returned.value));
          this.#track(this.#closeIfDone(rec));
        }
      }
    });
    rec.watcher.on('error', () => {});
    // A return, the last invalid one, or a request for a helper can land between hc run answering and the watcher
    // starting. A request from an earlier terminal is not taken up: nothing waits for its answer.
    for (const name of readdirSync(this.#dir(rec))) {
      const asked = HELPER_REQUEST.exec(name);
      // The file clock is coarser than Date.now(), so a little before the start still counts.
      if (asked && statSync(join(this.#dir(rec), name)).mtimeMs >= rec.openedAt - 100) ask(asked[1]);
    }
    if (this.#readResult(rec)) this.#track(this.#closeIfDone(rec));
    else this.#checkInvalidLimit(rec);
  }

  // With no timers, a valid result on disk may be the last thing this agent ever does: a program
  // that does not report status, or a return that came after the turn it was nudged in.
  async #closeIfDone(rec) {
    const { attempt } = rec;
    const record = await hcJson(['get', rec.terminal], { limitMs: CONTROL_LIMIT_MS }).catch(() => null);
    if (record && rec.attempt === attempt) this.#closeReturned(rec, record);
  }

  #closeReturned(rec, { reported, status }) {
    if (rec.closing || this.stopping || !rec.terminal) return false;
    const word = status?.state;
    if (reported && (word === 'working' || word === 'blocked')) return false;
    const returned = this.#readResult(rec);
    if (!returned) return false;
    this.#finishReturned(rec, returned);
    return true;
  }

  #readResult(rec) {
    const returned = readJson(join(this.#dir(rec), 'result.json'));
    if (!returned || returned.attempt !== rec.attempt) return null;
    if (rec.validate && !rec.validate(returned.value)) return null;
    return returned;
  }

  #invalidCount(rec) {
    try {
      return readFileSync(join(this.#dir(rec), 'invalid'), 'utf8').split('\n').filter(Boolean).length;
    } catch {
      return 0;
    }
  }

  #checkInvalidLimit(rec) {
    if (rec.closing || this.stopping || !rec.validate || this.#readResult(rec)) return;
    if (this.#invalidCount(rec) >= MAX_INVALID) this.#close(rec, () => this.#rejectNoReturn(rec, `no valid return after ${MAX_INVALID} invalid returns`));
  }

  // One closing path per agent: whichever of turn end, exit, skip or retry gets here first wins.
  #close(rec, work) {
    rec.closing = true;
    this.#stopPolling(rec);
    return this.#track((async () => {
      try {
        await work();
      } catch (e) {
        await this.#crashed(rec, e);
      }
    })());
  }

  // Nothing should throw in these paths. When something does, the agent still has to end: otherwise
  // agent() never settles and its slot stays held for the rest of the run.
  async #crashed(rec, e) {
    this.hooks.log(`${rec.row.label}: ${e.message}`);
    if (this.stopping || !rec.holdsSlot) return;
    try {
      await this.#rejectNoReturn(rec, e.message);
    } catch (again) {
      this.hooks.log(`${rec.row.label}: ${again.message}`);
      if (rec.holdsSlot) this.#settle(rec, 'failed', { error: e.message }, null, new Error(`${rec.row.label}: ${e.message}`));
    }
  }

  #track(running) {
    this.#inFlight.add(running);
    running.finally(() => this.#inFlight.delete(running));
    return running;
  }

  #settle(rec, state, patch, value, rejectWith = null) {
    if (rec.pendingOp) this.hooks.log(`control: ${rec.pendingOp} ignored, agent ${rec.index} ended first`);
    this.#closeAsk(rec, `the agent ended (${state})`);
    this.#stopPolling(rec);
    rec.watcher?.close();
    rec.watcher = null;
    this.#byAddress.delete(rec.terminal);
    if (rec.terminal) this.#retired.add(rec.terminal);
    this.#update(rec, { state, endedAt: Date.now(), terminal: this.keepAgents ? rec.terminal : null, blockedKind: null, ...patch });
    // A result row carries its tokens; a failed or skipped agent's are journaled here.
    if (state !== 'done') this.#journalTokens(rec, true);
    // A helper's failure is its asker's to handle, so the script's failures() leaves it out (engine.mjs).
    if (rec.row.error) this.failures.push({ label: rec.row.label, reason: rec.row.error, ...(rec.parent ? { helper: true } : {}) });
    if (state === 'failed') this.#tellFailed(rec, Boolean(rejectWith));
    if (rec.holdsSlot) {
      rec.holdsSlot = false;
      if (rec.lender) {
        rec.lender.lentTo = null;
        rec.lender = null;
      } else {
        this.#active--;
        // A helper running in its asker's slot takes the freed one before anything queued starts (D54).
        const lent = this.recs.find((r) => r.lender && r.holdsSlot);
        if (lent) {
          lent.lender.lentTo = null;
          lent.lender = null;
          this.#active++;
        }
      }
      if (rec.parent) rec.parent.helpersRunning--;
      this.#pump();
    }
    // Nobody is left to read what its helpers find.
    const open = [...rec.asked.values()].filter(({ helper }) => helper && unsettled(helper));
    if (open.length) {
      this.hooks.log(`${rec.row.label}: ended, so its ${open.length === 1 ? 'helper' : `${open.length} helpers`} ${open.map(({ helper }) => helper.row.label).join(', ')} ${open.length === 1 ? 'is' : 'are'} skipped`);
      for (const { helper } of open) this.control({ op: 'skip', index: helper.index });
    }
    if (rejectWith) rec.reject(rejectWith);
    else rec.resolve(value);
  }

  // A script's agent that failed after all of swarm's own restarts, moves and continues: the lead hears of it now,
  // not only in the end message (D84). Not a helper's, which is its asker's (D51), nor in a run whose meta says its
  // script handles failures itself. A failure the script then ends on is never typed: the run's end, a few
  // microtasks on, stops the sender before its first hc call returns, and the end message carries it.
  #tellFailed(rec, rejected) {
    if (rec.parent || rec.failTold || this.stopping || this.run.handlesFailures) return;
    const label = escapeNotice(rec.row.label);
    const got = rejected ? 'The script\'s agent() call threw with this reason (a parallel() or pipeline() slot gets null)' : 'The script got null for it';
    this.hooks.tellLead(`<swarm:attention run="${this.run.id}" agent="${label}" state="failed">
Agent "${label}" (index ${rec.index}) failed, and swarm will not restart it: ${escapeBody(rec.row.error)}
${got}. swarm retry does not take a failed agent. To run it again: swarm stop ${this.run.id}, then swarm resume ${this.run.id}; that ends the agents still running and runs them again, runs this one again with what follows it in its lane, and takes what has returned from the cache. Or do its part yourself, or tell the user. What it left: ${this.#dir(rec)}
</swarm:attention>`);
  }

  // The script's agent() cap (D85): once when this launch reaches CAP_NEAR of it, once at the first call refused for it.
  // Every call counts, cached ones too, so a resume that makes the same calls meets it at the same place.
  #tellCap(maxCalls, refused) {
    if (this.stopping || (refused && this.#capRefusedTold)) return;
    if (refused) this.#capRefusedTold = true;
    const made = refused
      ? `has made all ${maxCalls} agent() calls one launch may make, cached ones included, and refused the next. Every agent() call from now on`
      : `has made ${this.#calls} of the ${maxCalls} agent() calls one launch may make, cached ones included. Every call past ${maxCalls}`;
    this.hooks.tellLead(`<swarm:attention run="${this.run.id}" state="agent-cap">
This run ${made} fails at once: agent() throws "more than ${maxCalls} agent() calls in one run", and a parallel() or pipeline() slot gets null.${refused ? ' The agents already started carry on.' : ''}
A resume does not reset the count: it runs the script from the start, and every cached call counts again. Work past the cap needs a new run (swarm run) for what is left.
</swarm:attention>`);
  }

  async #teardown(rec, { capture = true, force = false, confirm = false } = {}) {
    if (!rec.terminal) return;
    const dir = this.#dir(rec);
    const attemptDir = join(dir, `attempt-${rec.attempt}`);
    if (capture) {
      try {
        // Known whether or not the terminal can still be read.
        ownDir(attemptDir);
        if (rec.watch?.path) writeOwn(attemptDir, 'transcript-path.txt', `${rec.watch.path}\n`, { append: true });
        // Claude Code (tui fullscreen) and Codex are full-screen, and core reads a full-screen app's history only by
        // scrolling it with the wheel: up to 90 s, past CONTROL_LIMIT_MS (D86). An agent with a transcript has its
        // record there, so its screen alone is kept; a custom runner without one keeps its history.
        const history = rec.provider ? [] : ['--lines', SCREEN_LINES];
        const screen = await hc(['read', ...history, rec.terminal], { limitMs: CONTROL_LIMIT_MS });
        const moves = rec.row.moves.length;
        writeOwn(dir, 'screen.txt', screen);
        writeOwn(ownDir(attemptDir), moves ? `screen-${moves}.txt` : 'screen.txt', screen);
      } catch (e) {
        if (e.kind === 'timeout') this.hooks.log(`${rec.row.label}: ${e.message}`);
      }
    }
    if (this.keepAgents && !force) return;
    const hcQuietly = (word) => hc([word, rec.terminal], { limitMs: CONTROL_LIMIT_MS }).catch((e) => {
      if (e.kind === 'timeout') this.hooks.log(`${rec.row.label}: ${e.message}`);
    });
    await hcQuietly('kill');
    if (confirm) await this.#confirmExit(rec);
    await hcQuietly('rm');
  }

  // Two processes writing one conversation would corrupt it, so a move waits for the old one to end.
  async #confirmExit(rec) {
    for (let waited = 0; waited < CONTROL_LIMIT_MS; waited += 100) {
      // A stop or a pending skip or retry will not resume this conversation, so it need not wait.
      if (this.stopping || rec.pendingOp) return;
      const record = await hcJson(['get', rec.terminal], { limitMs: CONTROL_LIMIT_MS }).catch(() => null);
      if (!record || record.state === 'finished') return;
      await sleep(100);
    }
    this.hooks.log(`${rec.row.label}: flagged: ${rec.terminal} had not ended after ${CONTROL_LIMIT_MS} ms; moving anyway`);
  }

  #finishReturned(rec, returned) {
    return this.#close(rec, () => this.#endReturned(rec, returned));
  }

  async #endReturned(rec, returned) {
    rec.ending = true;
    await this.#finalRead(rec);
    this.journal.append({
      type: 'result', key: rec.key, index: rec.index, attempt: rec.attempt, value: returned.value, terminal: rec.terminal ?? rec.lastTerminal,
      worktree: rec.row.worktree, branch: rec.row.branch, ranModel: rec.row.ranModel, ranEffort: rec.row.ranEffort, tokens: rec.row.tokens,
      account: rec.row.account, tierApplied: rec.startTier ?? null,
    });
    this.#update(rec, { state: 'returned', ...resultFields(returned.value) });
    await this.#teardown(rec);
    await this.#cleanWorktree(rec);
    this.#settle(rec, 'done', {}, returned.value);
  }

  async #rejectNoReturn(rec, reason) {
    rec.ending = true;
    await this.#teardown(rec);
    await this.#cleanWorktree(rec);
    this.journal.append({ type: 'failed', key: rec.key, index: rec.index, attempt: rec.attempt, reason });
    const message = `${rec.row.label}: ${reason}`;
    this.#settle(rec, 'failed', { error: reason }, null, new Error(message));
  }

  // looked: muse's session, found through hc get, was looked for once more before this turn end was judged.
  #turnEnded(rec, looked = false) {
    if (rec.closing || this.stopping) return;
    const returned = this.#readResult(rec);
    if (returned) return this.#finishReturned(rec, returned);
    // A turn that ends before that lookup has answered could not see the background command it left running (D71).
    if (rec.provider === 'muse' && rec.watch && !rec.located && !looked) {
      const { terminal } = rec;
      return void Promise.resolve(this.#locate(rec)).then(() => {
        if (rec.terminal === terminal) this.#turnEnded(rec, true);
      });
    }
    this.#readTranscript(rec);
    rec.watch?.turnEnded();
    if (rec.watch?.stopSignal) return this.#limitHit(rec, rec.watch.stopSignal);
    if (rec.watch?.apiError) return this.#carryOn(rec, { kind: 'error', reason: rec.watch.apiError });
    // Its own background commands are still running, and Claude Code starts a new turn when one ends: the agent is
    // neither idle nor done, as with the same command in the foreground. No nudge, and no failure (D59).
    if (rec.watch?.background.size) {
      rec.waitingOnTasks = { turn: rec.lastTurn, endedAt: null };
      this.#update(rec, { state: 'working', statusMsg: 'waiting on its background command', blockedKind: null });
      return;
    }
    // The first attempt only, once. A low turn after any restart gets the nudge below.
    if (rec.restarts === 0 && !rec.throttled && !rec.nudged && !rec.resumed && rec.watch?.outputTokens !== null && rec.watch?.outputTokens < THROTTLED_UNDER_TOKENS) {
      return this.#close(rec, async () => {
        rec.throttled = true;
        const sleepMs = this.config.recovery.throttleSleepMs;
        this.hooks.log(`[${rec.row.label}] throttled response (${rec.watch.outputTokens} output tokens), sleeping ${Math.round(sleepMs / 1000)}s before retry`);
        if ((await this.#endForRestart(rec)) || this.stopping) return;
        this.#update(rec, { state: 'starting', statusMsg: 'throttled; waiting to retry', terminal: null, blockedKind: null });
        rec.reasons.push('throttled');
        if (await this.#pause(rec, sleepMs)) await this.#startAttempt(rec);
      });
    }
    if (!rec.nudged) {
      rec.nudged = true;
      this.hooks.log(`${rec.row.label}: ended its turn without a return; nudged`);
      this.#update(rec, { state: 'working' });
      this.#sendNudge(rec);
      return;
    }
    if (rec.validate) return this.#close(rec, () => this.#rejectNoReturn(rec, 'no valid return after the nudge'));
    return this.#close(rec, async () => {
      await this.#finalRead(rec);
      await this.#teardown(rec);
      let screen = '';
      try {
        screen = readFileSync(join(this.#dir(rec), 'screen.txt'), 'utf8').trimEnd();
      } catch {}
      const flagged = 'flagged: no swarm return after the nudge; the value is captured screen text';
      this.hooks.log(`${rec.row.label}: ${flagged}`);
      this.journal.append({
        type: 'result', key: rec.key, index: rec.index, attempt: rec.attempt, value: screen, flagged, terminal: rec.terminal,
        worktree: rec.row.worktree, branch: rec.row.branch, ranModel: rec.row.ranModel, ranEffort: rec.row.ranEffort, tokens: rec.row.tokens,
        account: rec.row.account, tierApplied: rec.startTier ?? null,
      });
      await this.#cleanWorktree(rec);
      this.#settle(rec, 'done', { error: flagged, resultPreview: preview(screen), resultKind: 'text' }, screen);
    });
  }

  async #sendNudge(rec) {
    const command = `${swarmCommand(runnerKind(rec.resolved.runner, this.config.runners[rec.resolved.runner]))} return${rec.validate ? ' --json' : ''}`;
    const what = rec.validate ? `the JSON object matching the schema in ${join(this.#dir(rec), 'schema.json')}` : 'your result as text';
    const text = `You ended your turn without delivering a result. Run this command now with ${what} on stdin: ${command}`;
    const attempt = rec.attempt;
    while (!rec.closing && !this.stopping && rec.attempt === attempt) {
      try {
        await hc(['send', rec.terminal, text]);
        return;
      } catch (e) {
        // finished: the exit event closes this agent. blocked/unavailable: it cannot take text yet.
        if (e.kind === 'finished' || e.kind === 'not_found') return;
        await sleep(500);
      }
    }
  }

  #apply(rec, event) {
    if (event.type === 'snapshot') this.#onRecord(rec, event.record);
    else if (event.type === 'status') this.#onStatus(rec, event.data.status);
    else if (event.type === 'turn') this.#onTurn(rec, event.data);
    else if (event.type === 'finished' || event.type === 'removed') this.#onFinished(rec);
  }

  #onStatus(rec, status) {
    const word = status?.state;
    if (!word || rec.closing) return;
    // A status from the vendor says more than a prompt read off its screen (D95).
    if (rec.screenPrompt) this.#promptGone(rec);
    const msg = status.msg ?? '';
    if (word !== 'blocked') {
      rec.blockedTold = false;
      // Off a prompt swarm did not answer: Claude Code's own refusal when nobody answers, or a person at its terminal.
      if (rec.ask && !rec.answering) this.#askGone(rec);
    }
    if (word === 'working') rec.deniedTurn = false;
    if (word !== 'error') {
      clearTimeout(rec.errorTimer);
      rec.errorTimer = null;
    }
    // Core's turn counter goes up each time the status leaves working, so this counts the same
    // thing, and a snapshot can tell a turn end we handled from one we never saw.
    if (word !== 'working' && rec.working) rec.lastTurn++;
    rec.working = word === 'working';
    if (word === 'working') {
      rec.seenWorking = true;
      rec.armed = true;
      this.#update(rec, { state: 'working', statusMsg: msg, blockedKind: null });
    } else if (word === 'blocked') {
      rec.armed = rec.seenWorking;
      this.#update(rec, { state: 'blocked', blockedKind: status.kind ?? null, statusMsg: msg });
      if (!rec.blockedTold && !rec.answering) {
        rec.blockedTold = true;
        this.#seeBlocked(rec, status);
      }
    } else if (word === 'error') {
      rec.armed = rec.seenWorking;
      this.#update(rec, { state: 'error', statusMsg: msg, blockedKind: null });
      rec.errorTimer ??= setTimeout(() => this.#errorOutlasted(rec), this.config.recovery.errorGraceMs);
    } else if ((word === 'done' || word === 'idle') && rec.armed) {
      // Startup idle at turn 0 never gets here: nothing armed it.
      rec.armed = false;
      // Codex ends its turn at "No, and tell Codex what to do differently"; the reason swarm sends next carries it on.
      // A muse turn that ends before its refusal's reason lands is carried on by that reason too.
      if (rec.deniedTurn || rec.reasonPending) return;
      this.#turnEnded(rec);
    } else if (word === 'done' || word === 'idle') {
      // Off a startup dialog or error, with no turn begun. It no longer waits on anyone, so the row
      // says so and the stall timer runs again.
      if (rec.row.state === 'blocked' || rec.row.state === 'error') this.#update(rec, { state: 'starting', blockedKind: null, statusMsg: msg });
    }
  }

  #tellBlocked(rec, { terminal, blockedKind, statusMsg } = rec.row) {
    const label = escapeNotice(rec.row.label);
    const why = [blockedKind, statusMsg].filter(Boolean).map(escapeNotice).join(': ');
    this.hooks.tellLead(`<swarm:attention run="${this.run.id}" agent="${label}" terminal="${terminal}" state="blocked">
Agent "${label}" (index ${rec.index}) is blocked in terminal ${terminal}${why ? ` (${why})` : ''}. Its stall timer is off until it moves.
Look at it: hc read ${terminal}. Answer it: hc send --force ${terminal} "<answer>", or hc keys ${terminal} <keys>. Drop it: swarm skip ${this.run.id} ${rec.index}.
</swarm:attention>`, () => rec.row.state === 'blocked' && rec.terminal === terminal);
  }

  // A blocked agent: a permission prompt swarm recognises on its screen gets the lead's approve or deny, with a
  // timer (D56). Anything else gets the plain attention message, as before. The screen can trail the status, so it is
  // read a few times.
  // Keeps the screen of a permission prompt swarm could not read in the attempt's folder, numbered for the agent,
  // and flags it once per prompt (D122). The lead's message is the plain blocked one, as before.
  #keepUnreadPrompt(rec, screen) {
    rec.unreadPrompts = (rec.unreadPrompts ?? 0) + 1;
    const attemptDir = join(this.#dir(rec), `attempt-${rec.attempt}`);
    const name = `unread-prompt-${rec.unreadPrompts}.txt`;
    try {
      writeOwn(ownDir(attemptDir), name, screen);
      this.hooks.log(`${rec.row.label}: flagged: a permission prompt swarm could not read; its screen is kept at ${join(attemptDir, name)}`);
    } catch (e) {
      this.hooks.log(`${rec.row.label}: flagged: a permission prompt swarm could not read; its screen could not be kept: ${e.message}`);
    }
  }

  async #seeBlocked(rec, status) {
    const vendor = rec.row.runnerKind;
    const { terminal, attempt } = rec;
    const seen = { terminal: rec.row.terminal, blockedKind: rec.row.blockedKind, statusMsg: rec.row.statusMsg };
    const same = () => !rec.closing && !this.stopping && rec.terminal === terminal && rec.attempt === attempt;
    const still = () => same() && rec.row.state === 'blocked';
    let prompt = null;
    let screen = null;
    // agy says "Sign in required" for about a second while its login loads at every start (measured, run
    // wf_9fabcc6b784a): a sign-in is told only once it has lasted, as a real one does (D81).
    if (status?.kind === 'auth') {
      await sleep(this.config.recovery.authSettleMs);
      if (!still()) return;
    }
    if (status?.kind === 'permission' && ['claude', 'codex', 'agy', 'muse'].includes(vendor)) {
      // muse shows its prompt as "keys active in a moment" first, which is not answered (measured: about a second).
      for (let i = 0, tries = vendor === 'muse' ? 15 : 5; i < tries && !prompt && still(); i++) {
        if (i) await sleep(300);
        screen = await hc(['read', terminal], { limitMs: CONTROL_LIMIT_MS }).catch(() => null) ?? screen;
        prompt = screen === null ? null : readPermissionPrompt(screen, vendor, status.msg ?? '');
      }
      // A permission prompt none of the readers knows, on an agent still waiting at it: its screen is kept, since a
      // vendor's update can change the prompt's layout and nothing else would show what it looked like.
      if (!prompt && screen !== null && still()) this.#keepUnreadPrompt(rec, screen);
    }
    // Not a prompt swarm knows: the plain message, as it was when the agent turned blocked. The sender drops it if
    // the agent has moved on by the time the lead can take text; attention.txt keeps it either way.
    if (!prompt) return same() && this.#tellBlocked(rec, seen);
    if (!still() || rec.answering) return;
    const now = Date.now();
    const waitMs = this.config.recovery.permissionWaitMs;
    const ask = { ...prompt, id: randomUUID().slice(0, 8), since: now, waitUntil: now + waitMs, blocksAt: prompt.blocksInMs === null ? null : now + prompt.blocksInMs };
    rec.ask = ask;
    clearTimeout(rec.askTimer);
    rec.askTimer = setTimeout(() => this.#askTimedOut(rec, ask.id), waitMs);
    // Never what keeps the engine alive once its run is over.
    rec.askTimer.unref?.();
    const { id, tool, command, reason, since, waitUntil, blocksAt } = ask;
    this.#update(rec, { permission: { id, vendor, tool, command, reason, since, waitUntil, blocksAt } });
    this.hooks.log(`${rec.row.label}: waiting for permission to run ${firstLine(command)}`);
    const label = escapeNotice(rec.row.label);
    const by = vendor === 'claude' ? 'Claude Code says' : 'Its reason';
    const deadline = blocksAt !== null && blocksAt < waitUntil
      ? `Claude Code refuses it by itself at about ${clock(blocksAt)} (in ${minutes(blocksAt - now)}) if nobody answers.`
      : `With no answer by ${clock(waitUntil)} (${minutes(waitMs)}), swarm refuses it and the agent carries on without it.`;
    this.hooks.tellLead(`<swarm:attention run="${this.run.id}" agent="${label}" terminal="${terminal}" state="permission">
Agent "${label}" (index ${rec.index}) asks to run${tool ? ` (${escapeNotice(tool)})` : ''}:
${escapeBody(command)}
${reason ? `${by}: ${escapeBody(reason)}\n` : ''}Approve it: swarm approve ${this.run.id} ${rec.index}
Refuse it: swarm deny ${this.run.id} ${rec.index} "<what to do instead>"
${deadline} Its stall timer is off until then.
</swarm:attention>`, () => rec.ask?.id === id);
  }

  // How a prompt ended, kept on the row so a late approve or deny can say what happened.
  #closeAsk(rec, outcome) {
    const ask = rec.ask;
    if (!ask) return;
    clearTimeout(rec.askTimer);
    rec.askTimer = null;
    rec.ask = null;
    this.#update(rec, { permission: null, lastPermission: { id: ask.id, command: ask.command, outcome, at: Date.now() } });
  }

  // The prompt went without swarm: Claude Code refused it itself at its own deadline, or someone answered it there.
  #askGone(rec) {
    const ask = rec.ask;
    const late = ask.blocksAt !== null && Date.now() >= ask.blocksAt - 3000;
    const outcome = late ? `Claude Code refused it by itself after ${minutes(ask.blocksAt - ask.since)} with no answer` : 'it was answered in its terminal';
    this.#closeAsk(rec, outcome);
    this.hooks.log(`${rec.row.label}: permission prompt for ${firstLine(ask.command)}: ${outcome}`);
    const label = escapeNotice(rec.row.label);
    const text = late ? `"${label}": no answer in ${minutes(ask.blocksAt - ask.since)}, so Claude Code refused ${escapeBody(firstLine(ask.command))} itself; it carried on.`
      : `"${label}": its prompt for ${escapeBody(firstLine(ask.command))} was answered in its terminal; it carried on.`;
    this.hooks.tellLead(`<swarm:attention run="${this.run.id}" agent="${label}" terminal="${rec.terminal}" state="permission-ended">\n${text}\n</swarm:attention>`, () => true);
  }

  // Nobody answered in recovery.permissionWaitMs: swarm refuses it, never approves, and the agent carries on without it.
  async #askTimedOut(rec, id) {
    const ask = rec.ask;
    if (ask?.id !== id || rec.answering || rec.closing || this.stopping) return;
    const waited = minutes(this.config.recovery.permissionWaitMs);
    this.hooks.log(`${rec.row.label}: flagged: no answer in ${waited} to the permission prompt for ${firstLine(ask.command)}; refusing it`);
    const result = await this.#answerPrompt(rec, 'deny', `Nobody answered this permission prompt in ${waited}, so it was refused.`, `refused by swarm after ${waited} with no answer`);
    const label = escapeNotice(rec.row.label);
    if (result.ok) {
      this.hooks.tellLead(`<swarm:attention run="${this.run.id}" agent="${label}" terminal="${rec.terminal}" state="permission-ended">\n"${label}": no answer in ${waited}, refused ${escapeBody(firstLine(ask.command))}; it carried on.\n</swarm:attention>`, () => true);
    } else {
      this.hooks.log(`${rec.row.label}: ${result.error}`);
      if (rec.ask?.id === id) this.#tellBlocked(rec);
    }
  }

  // The lead's swarm approve or deny, from the control file. The reply goes to the waiting command in answers/.
  async answer({ op, index, id, reply, reason = null }) {
    const write = (answer) => {
      try {
        writeJsonAtomic(join(this.runDir, 'answers', `${String(reply).replace(/[^\w-]/g, '')}.json`), answer);
      } catch (e) {
        this.hooks.log(`control: ${op} for agent ${index}: could not reply: ${e.message}`);
      }
    };
    const rec = this.recs[index];
    if (!rec) return write({ ok: false, error: `no agent ${index}` });
    if (rec.ask?.id !== id || rec.closing) {
      const last = rec.row.lastPermission;
      return write({ ok: false, error: last?.id === id ? `agent ${index} is not waiting on that prompt any more: ${last.outcome}` : `agent ${index} is not waiting on that permission prompt any more` });
    }
    if (rec.answering) return write({ ok: false, error: `agent ${index}'s prompt is already being answered` });
    const by = op === 'approve' ? 'approved by the lead' : 'refused by the lead';
    const result = await this.#answerPrompt(rec, op, reason ? `Refused by the person running this workflow: ${reason}` : 'Refused by the person running this workflow.', by);
    if (result.ok) this.hooks.log(`${rec.row.label}: permission prompt for ${firstLine(result.command)}: ${by}`);
    write(result);
  }

  // Presses the keys measured for this vendor's prompt (see permissions.mjs), after checking the screen still shows
  // that same prompt. Approve picks Yes once. Deny passes the reason on so the agent does it another way: Claude takes
  // it in its "No, and tell Claude what to do differently" box and stays in its turn; Codex and agy end the turn at their No,
  // so the reason goes as the next message.
  async #answerPrompt(rec, op, reason, outcome) {
    const ask = rec.ask;
    const { terminal } = rec;
    const what = firstLine(ask.command);
    const read = () => hc(['read', terminal], { limitMs: CONTROL_LIMIT_MS }).catch(() => '');
    const keys = (list) => hc(['keys', terminal, ...list], { limitMs: CONTROL_LIMIT_MS });
    const seen = async (look, test, ms = 3000) => {
      for (let waited = 0; ; waited += 150) {
        if (test(await look())) return true;
        if (waited >= ms || rec.closing || this.stopping) return false;
        await sleep(150);
      }
    };
    const fail = (error) => ({ ok: false, error });
    const said = reason.trim().replace(/\s*\n\s*/g, ' ');
    const text = `${said}${/[.!?]$/.test(said) ? '' : '.'} Do the task another way, without this command, and carry on.`;
    // Sent as from no terminal: from the engine's, hc would wrap it in <hc from=...>, and Claude Code would take that tag
    // as part of the reason (measured with hc 0.1.19, as in D43).
    const { HC_TERMINAL_ID, ...untagged } = process.env;
    const send = (args) => hc(['send', ...args], { limitMs: CONTROL_LIMIT_MS, env: untagged });
    rec.answering = true;
    try {
      const shown = readPermissionPrompt(await read(), ask.vendor, rec.row.statusMsg);
      if (!samePrompt(shown, ask)) return fail(`agent ${rec.index} no longer shows the permission prompt for ${what}, so nothing was pressed`);
      if (op === 'approve') await keys(approveKeys(shown));
      else if (ask.vendor === 'claude') {
        const moves = claudeDenyMoves(shown);
        if (moves.length) await keys(moves);
        if (!(await seen(read, claudeOnNo))) return fail(`could not select No on agent ${rec.index}'s prompt, so nothing was answered. Look at it: hc read ${terminal}`);
        await keys(['tab']);
        if (!(await seen(read, claudeAmending))) return fail(`agent ${rec.index}'s prompt did not open its box for a reason, so nothing was answered. Look at it: hc read ${terminal}`);
        // Pasted, then Enter: hc send --force, since a plain send refuses a blocked terminal.
        await send(['--force', terminal, text]);
      } else if (ask.vendor === 'muse') {
        // muse refuses the call at its No and its model carries on in the same turn; text sent while it works joins
        // that turn (measured). So the reason follows at once, and a turn end before it lands is not taken for one.
        rec.reasonPending = true;
        await keys(codexDenyKeys(shown));
      } else {
        rec.deniedTurn = true;
        await keys(codexDenyKeys(shown));
      }
      const status = async () => (await hcJson(['get', terminal], { limitMs: CONTROL_LIMIT_MS }).catch(() => null))?.status?.state ?? null;
      // Off the prompt: no longer blocked, or blocked on another one, as a command of several stages asks for its next
      // stage at once (D91).
      const off = async () => {
        const state = await status();
        return state !== null && (state !== 'blocked' || !samePrompt(readPermissionPrompt(await read(), ask.vendor, rec.row.statusMsg), ask));
      };
      if (!(await seen(off, Boolean, 10000))) {
        rec.deniedTurn = false;
        return fail(`answered agent ${rec.index}'s prompt, but it still shows blocked. Look at it: hc read ${terminal}`);
      }
      if (op === 'deny' && ask.vendor === 'muse') await send([terminal, text]).catch((e) => this.hooks.log(`${rec.row.label}: could not send the refusal's reason: ${e.message}`));
      else if (op === 'deny' && ask.vendor !== 'claude') {
        // Codex and agy are back at their input box once the turn has ended.
        await seen(status, (state) => state === 'done' || state === 'idle', 10000);
        await send([terminal, text]).catch((e) => this.hooks.log(`${rec.row.label}: could not send the refusal's reason: ${e.message}`));
      }
      this.#closeAsk(rec, outcome);
      return { ok: true, command: ask.command, message: `agent ${rec.index} (${rec.row.label}): ${op === 'approve' ? 'approved' : 'refused, and told why'}; it carries on (${what})` };
    } catch (e) {
      rec.deniedTurn = false;
      return fail(`could not answer agent ${rec.index}'s prompt: ${e.message}`);
    } finally {
      rec.answering = false;
      rec.reasonPending = false;
      if (!rec.ask && !rec.closing) this.#nextPrompt(rec, terminal);
    }
  }

  // Still blocked once a prompt was answered: the next one (a command's next stage, D91) came while it was being
  // answered, when a blocked status is not looked at, or with no status change at all. Both the terminal's status and
  // the row's must say blocked (the row's can trail; one that still says working gets the blocked status as usual).
  async #nextPrompt(rec, terminal) {
    const status = (await hcJson(['get', terminal], { limitMs: CONTROL_LIMIT_MS }).catch(() => null))?.status;
    if (status?.state !== 'blocked' || rec.row.state !== 'blocked' || rec.terminal !== terminal || rec.ask || rec.answering || rec.closing) return;
    rec.blockedTold = true;
    await this.#seeBlocked(rec, status);
  }

  // Status error that stayed for the whole grace period. The transcript says what kind it was.
  #errorOutlasted(rec) {
    rec.errorTimer = null;
    if (rec.closing || this.stopping || !rec.terminal) return;
    const returned = this.#readResult(rec);
    if (returned) return this.#finishReturned(rec, returned);
    this.#readTranscript(rec);
    if (rec.watch?.stopSignal) return this.#limitHit(rec, rec.watch.stopSignal);
    return this.#carryOn(rec, { kind: 'error', reason: rec.watch?.apiError || rec.row.statusMsg || 'status error' });
  }

  #onTurn(rec, { turn, state }) {
    rec.lastTurn = Math.max(rec.lastTurn, turn);
    if ((state === 'done' || state === 'idle') && rec.armed) {
      rec.armed = false;
      this.#turnEnded(rec);
    }
  }

  // Its process ended with nothing delivered. The same conversation carries on in a new terminal,
  // unless a resume already came to nothing, or there never was a conversation to carry on.
  #onFinished(rec) {
    if (rec.closing || this.stopping) return;
    const returned = this.#readResult(rec);
    if (returned) return this.#finishReturned(rec, returned);
    this.#readTranscript(rec);
    if (rec.watch?.stopSignal) return this.#limitHit(rec, rec.watch.stopSignal);
    return this.#close(rec, async () => {
      // A record found through hc get (Codex's, muse's) may not have been by the time it exited: it is waited for, so
      // the conversation it began carries on.
      if (rec.watch && !rec.located) await this.#finalRead(rec);
      // Only a planned start can be refused, and only one that never got as far as doing anything.
      const refusable = rec.row.account && !rec.grew && !rec.seenWorking;
      const exitCode = refusable ? (await hcJson(['get', rec.terminal], { limitMs: CONTROL_LIMIT_MS }).catch(() => null))?.exit_code : 0;
      const resumeFailed = rec.resumed && !rec.grew;
      const carryOn = rec.conversation && !resumeFailed;
      const again = carryOn ? 'resuming its conversation' : 'starting it again';
      if (!exitCode) this.hooks.log(`${rec.row.label}: terminal ended without a return; ${again}`);
      if (await this.#endForRestart(rec)) return;
      // On named accounts only the launcher's own refusal is one: any other early exit is the program's, which starts
      // again on the same account (D119).
      if (exitCode && this.run.accountSource === 'named' && !launcherRefusal(exitCode, this.#screenText(rec))) {
        this.hooks.log(`${rec.row.label}: terminal ended without a return (exited ${exitCode}); ${again}`);
      } else if (exitCode) return this.#launchRefused(rec, exitCode);
      await this.#restart(rec, 'exited', carryOn ? { resumePrompt: EXIT_PROMPT } : {});
    });
  }

  onEvent(event) {
    if (event.terminal === this.engineTerminal) return;
    const rec = this.#byAddress.get(event.terminal);
    if (rec) return this.#apply(rec, event);
    // Events can beat `hc run`'s reply to us, so hold them until we know whose terminal it is.
    if (this.#spawning && !this.#retired.has(event.terminal)) {
      if (!this.#early.has(event.terminal)) this.#early.set(event.terminal, []);
      this.#early.get(event.terminal).push(event);
    }
  }

  onSnapshot(terminals) {
    const seen = new Map(terminals.map((t) => [t.address, t]));
    for (const [address, rec] of [...this.#byAddress]) this.#onRecord(rec, seen.get(address));
    if (!this.#spawning) return;
    // A snapshot says more than anything held for a terminal, and covers the gap before it.
    for (const t of terminals) {
      if (t.address !== this.engineTerminal && !this.#byAddress.has(t.address) && !this.#retired.has(t.address)) {
        this.#early.set(t.address, [{ type: 'snapshot', record: t }]);
      }
    }
  }

  #onRecord(rec, record) {
    if (!record || record.state === 'finished') return this.#onFinished(rec);
    if (this.#closeReturned(rec, record)) return;
    if (record.turn > rec.lastTurn) {
      rec.seenWorking = true;
      rec.armed = true;
      rec.lastTurn = record.turn;
      // Core has already counted this leaving of working.
      rec.working = false;
    }
    this.#onStatus(rec, record.status);
  }

  control({ op, index }) {
    const rec = this.recs[index];
    if (!rec) return this.hooks.log(`control: no agent ${index}`);
    if (rec.row.state === 'queued') {
      if (op !== 'skip') return;
      const waiting = this.#waiting.indexOf(rec);
      if (waiting >= 0) this.#waiting.splice(waiting, 1);
      this.journal.append({ type: 'failed', key: rec.key, index, attempt: 0, reason: 'skipped' });
      this.#settle(rec, 'skipped', {}, null);
      return;
    }
    if (rec.wake) {
      rec.pendingOp = op;
      return rec.wake();
    }
    if (!LIVE_STATES.includes(rec.row.state)) return this.hooks.log(`control: ${op} ignored, agent ${index} is ${rec.row.state}`);
    // Between terminals, or tearing one down: it is honoured before anything new starts.
    if (rec.closing || !rec.terminal) {
      rec.pendingOp = op;
      rec.listing?.abort();
      return;
    }
    if (op === 'skip') {
      this.#close(rec, () => this.#endSkipped(rec));
    } else if (op === 'retry') {
      this.#close(rec, async () => {
        await this.#endTerminal(rec);
        await this.#restart(rec, 'user-retry');
      });
    }
  }

  // Marks every agent still open as stopped, with no journal row: resume treats them as cut off.
  // One that has a valid return is finished work, so it is journaled and not paid for again.
  markStopped(reason) {
    this.stopping = true;
    this.pool?.stop();
    this.#stopper.abort();
    const open = this.recs.filter(unsettled);
    for (const rec of open) {
      if (!rec.closing) this.#readTranscript(rec);
      this.#stopPolling(rec);
      rec.wake?.();
      rec.listing?.abort();
      rec.watcher?.close();
      const returned = !rec.closing && rec.terminal ? this.#readResult(rec) : null;
      if (returned) {
        this.journal.append({
          type: 'result', key: rec.key, index: rec.index, attempt: rec.attempt, value: returned.value, terminal: rec.terminal,
          worktree: rec.row.worktree, branch: rec.row.branch, ranModel: rec.row.ranModel, ranEffort: rec.row.ranEffort, tokens: rec.row.tokens,
          account: rec.row.account, tierApplied: rec.startTier ?? null,
        });
        this.#update(rec, { state: 'done', endedAt: Date.now(), blockedKind: null, ...resultFields(returned.value) });
      } else if (rec.row.state === 'returned') {
        // Its result is journaled and its terminal is being ended: it stands, and a resume reuses it, so it is done
        // whether or not the engine outlives the teardown (run wf_a96b62d5bdb9 was left 'stopped').
        this.#update(rec, { state: 'done', endedAt: Date.now(), blockedKind: null });
      } else {
        // A closing agent settles itself and overwrites this, unless the engine dies first.
        this.#update(rec, { state: 'stopped', endedAt: Date.now(), error: reason, blockedKind: null });
        this.#journalTokens(rec, true);
      }
    }
    return open.filter((r) => !r.closing);
  }

  // Script ended or stop was asked for: wait out closings in progress, then end the rest.
  async stopRemaining(reason) {
    const open = this.markStopped(reason);
    await Promise.all(open.filter((r) => r.terminal).map(async (r) => {
      await this.#teardown(r, { force: true });
      this.#update(r, { terminal: null });
    }));
    await Promise.all([...this.#inFlight]);
    return open;
  }
}
