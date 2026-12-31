// What a call's options and the config file resolve to: the config file and its defaults, profiles, runners and
// their kinds, efforts and tiers, the options agent() takes, and the paths and words an agent uses to call fleet.
// Nothing here starts a process. Moved verbatim from agents.mjs (Astra council plan, step 1.2).
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONTROL_LIMIT_MS } from './hc.mjs';
import { KINDS } from './kinds.mjs';
import { DEFAULT_EFFORT, FALLBACK_MODELS } from './lead.mjs';
import { fitToSuccessor } from './successors.mjs';
import { appDir, configHome } from './state.mjs';

export const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const FLEET_BIN = join(PKG_ROOT, 'bin', 'fleet');
// A path as an agent types it into a shell: as it is when nothing in it needs quoting, else in single quotes.
export const shellWord = (text) => (/^[\w/.,:@%+=-]+$/.test(text) ? text : `'${text.replace(/'/g, "'\\''")}'`);
// How an agent calls fleet. agy runs its agents' commands with its login shell's PATH, whatever PATH it is started with
// (measured: a PATH hc kept was gone in agy's shell), and there node is mise's node/latest, a symlink agy's sandbox
// does not show, so bin/fleet's `env node` failed and every agy agent's first fleet command exited 127 (D83). An agy
// agent calls node by its own path instead.
export const fleetCommand = (kind, fleet = FLEET_BIN) => (kind === 'agy' ? `${shellWord(process.execPath)} ${shellWord(fleet)}` : shellWord(fleet));

export const MAX_CALLS = 1000;

// Helpers have a cap of their own, so however much agents ask, the script's own agent() never meets MAX_CALLS for it (D53).
export const MAX_HELPERS = 1000;

// What every helper runs on, whoever asks (stated by Fitz, 2026-11-09): Claude Sonnet, medium unless the script or
// the asking agent picks another effort. Pinned here, not by the asking agent.
export const HELPER = { runner: 'claude', model: 'claude-sonnet-5-5', effort: 'medium' };
export const DEFAULT_HELPERS = 4;

// The effort is part of an agy model's id (gemini-4-carbon-medium); --effort is only for a family's bare name.
export const AGY_LEVEL = /-(low|medium|high|xhigh|max)$/;
// Stated by Fitz on 2026-11-11: agy's Claude and GPT models are not run, as they have runners of their own.
export const AGY_REFUSED = /^(claude|gpt)-/;

export const EFFORTS = {
  claude: ['low', 'medium', 'high', 'xhigh', 'max'],
  codex: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
  agy: ['low', 'medium', 'high', 'xhigh', 'max'],
  muse: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
};
// The vendors that run on accounts, agent-accounts' or the proxy's pool (D66). The others run on their own login.
export const ACCOUNT_VENDORS = ['claude', 'codex'];
// The vendors a run on the proxy's pool sends through it (their names in its status: POOL_NAMES, accounts.mjs). agy joined on
// 2026-12-11 (Fitz, D155): the console pinned it to the account bridge, so its workers run on the pool; it still has no
// named accounts of its own.
export const POOL_VENDORS = ['claude', 'codex', 'agy'];
// Our word for each tier, and Codex's. Which of them a model offers depends on the account's plan.
export const TIERS = { standard: 'default', fast: 'priority', ultrafast: 'ultrafast' };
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
  // A run keeps a Mac awake until it ends. On Linux it does nothing.
  keepAwake: true,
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
  // permissionWaitMs: how long a permission prompt waits for the lead's fleet approve or deny before fleet refuses it (D56).
  // backgroundGraceMs: once the background commands an idle agent waits on have all ended, how long Claude Code has to
  // start its own new turn before fleet takes the turn end as one without a return (D59).
  // limitNoticeMs: how long a provider's usage-limit wait must be, in all, before the lead is told of it (D87).
  recovery: { throttleSleepMs: 45000, busyWaitMs: 60000, errorWaitMs: 30000, authSettleMs: 5000, errorGraceMs: 30000, limitMarginMs: 30000, listLimitMs: CONTROL_LIMIT_MS, listMemoMs: 30000, helperStartMs: 500, helperWaitMs: 30000, rolloutFlagMs: 120000, promptLookMs: 15000, permissionWaitMs: 300000, backgroundGraceMs: 10000, limitNoticeMs: 1800000 },
  // How many agent() calls, and how many helpers, one run may start. Tests shrink these; nothing else should need to.
  limits: { calls: MAX_CALLS, helpers: MAX_HELPERS },
  transcripts: {},
  profiles: {
    opus: { runner: 'claude', model: 'claude-opus-5-5', effort: 'medium' },
    sol: { runner: 'codex', model: 'gpt-6.2-sol', effort: 'medium', tier: 'ultrafast' },
  },
  runners: {
    claude: { command: ['claude'], args: [] },
    codex: { command: ['codex', '--no-daemon'], args: [] },
    agy: { command: ['agy'], args: [] },
    muse: { command: ['muse'], args: [] },
  },
};

// Read the legacy config if it is the only copy.
export const configPath = () => join(appDir(configHome(), 'config.json'), 'config.json');

export class ConfigError extends Error {}

export function loadConfig(path = configPath(), onFallback = () => {}) {
  if (!existsSync(path)) {
    const current = configPath();
    if (current !== path) {
      const source = existsSync(current) ? current : `built-in defaults (no ${current})`;
      onFallback(`Recorded config ${path} is missing. Using ${source}.`, current);
      path = current;
    }
  }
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

export const runnerKind = (name, def) => def.kind ?? name;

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
      throw new Error(`model "${resolved.model}" is not run on agy: fleet runs Claude models on the claude runner and GPT models on the codex runner`);
    }
    // A model id with its level carries its own effort; another one asked for is an error agy itself would stop at.
    const level = AGY_LEVEL.exec(resolved.model ?? '')?.[1];
    const asked = opts.effort ?? base.effort;
    if (level && asked !== undefined && asked !== level) throw new Error(`model "${resolved.model}" has effort ${level} in its name; effort "${asked}" cannot be asked of it. Name the model without its level to pick one`);
    if (level) resolved.effort = level;
  }
  // Ultra is not used in fleet (stated by Fitz, 2026-11-12, D80): Codex's "may proactively use multiple agents", which
  // fleet would not see, count or stop; muse's is the same level, behind a closed experiment (it runs xhigh).
  if (resolved.effort === 'ultra' && (kind === 'codex' || kind === 'muse')) {
    throw new Error(`effort "ultra" is not used in fleet: ${kind === 'codex' ? 'Codex\'s ultra may start agents of its own, which fleet cannot see, count or stop' : 'muse\'s ultra is the same level, and runs as xhigh today'}. Use max, or run more agents through parallel()`);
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
  if (kind !== 'codex' && resolved.tier !== undefined) {
    resolved.ignoredTier = resolved.tier;
    resolved.tier = undefined;
  }
  return opts.model === undefined ? toSuccessor(resolved, config, kind) : resolved;
}

// A model fleet chose, a profile's, the lead's or the fallback, replaced by the newest of its line as the run's successor
// map has it (config.successors, read from the catalog at launch, D132), with its effort and tier fitted to what that one
// offers. A model the call names is kept. `successorOf` and `successorNotes` say what changed, for the run's log.
export function toSuccessor(resolved, config, kind) {
  const newer = config.successors?.[kind]?.[resolved.model];
  if (!newer) return resolved;
  const out = { ...resolved, model: newer.model, successorOf: resolved.model };
  const level = AGY_LEVEL.exec(newer.model)?.[1];
  if (kind === 'agy') {
    const notes = level && resolved.effort !== undefined && level !== resolved.effort ? [`effort ${level}, the closest it has to ${resolved.effort}`] : [];
    return { ...out, effort: level ?? resolved.effort, ...(notes.length ? { successorNotes: notes } : {}) };
  }
  // Ultra is never chosen for a step (D80), so it is no closest effort either.
  const fit = fitToSuccessor(newer, { effort: resolved.effort, tier: resolved.tier, allowed: EFFORTS[kind].filter((e) => e !== 'ultra') });
  return { ...out, effort: fit.effort, tier: fit.tier, ...(fit.notes.length ? { successorNotes: fit.notes } : {}) };
}

// What a terminal is called in Herdr's sidebar. hc allows 1-32 of a-z 0-9 - _ and one live terminal
// per name, so "propose:Opus" becomes propose-opus, and a name in use gets -2, -3. Only shown: fleet
// finds its terminals by address and by their fleet.* labels, never by name.
export function terminalName(text, fallback) {
  const clean = (s) => String(s).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/-{2,}/g, '-').slice(0, 32).replace(/^[-_]+|[-_]+$/g, '');
  return clean(text) || clean(fallback);
}
export const nameWithSuffix = (base, n) => (n < 2 ? base : `${base.slice(0, 32 - String(n).length - 1).replace(/[-_]+$/, '')}-${n}`);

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
export function helperSettings(given) {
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
