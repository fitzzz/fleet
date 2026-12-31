import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { accessSync, appendFileSync, constants, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { cpus } from 'node:os';
import { basename, delimiter, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { PROVIDERS, PlanError, checkPlan, defaultPlan, launcherListFailure, parsePlanFlags, qualifyPlan, readCatalog } from './accounts.mjs';
import { AGY_REFUSED, ConfigError, EFFORTS, fleetCommand, PKG_ROOT, configPath, loadConfig, nameWithSuffix, shellWord, terminalName } from './config.mjs';
import { MAX_INVALID, compileSchema, helperId } from './brief.mjs';
import { CONTROL_LIMIT_MS, HcError, coreAnswers, hc, hcJson, socketForbidden, terminalLabel } from './hc.mjs';
import { ScriptError, amendPrefix, checkScript, phaseCalls, renameMeta, scanAgentModels } from './meta.mjs';
import { keptNote, successorMap, successorOf } from './successors.mjs';
import { CATALOG_PATH, RUNNERS, describeModel, discoverAll, mergeCatalog, modelFlag, readCatalog as readModelCatalog, today, vendorOfModel, writeCatalog } from './models.mjs';
import { buildSummary, renderSummary } from './model-summary.mjs';
import { DataError, KINDS, boardsFile, dataState, fullId, index as modelIndex, manifest as dataManifest, measures as readMeasures, modelsDir, picksFile, rowById, shortId, vendorFactRows } from './model-data.mjs';
import { ENGINE_LOST, endStatus, notTypable, sendToLead, sweep } from './notify.mjs';
import { BUILTIN_STEP_DOWN, DEFAULT_EFFORT, FALLBACK_MODELS, codexLeadTerminal, detectLead, leadDefault, leadProgram, terminalVendor, UnseenError } from './lead.mjs';
import { listSaved, readsAsPath, savedName, saveWorkflow } from './registry.mjs';
import { KIND_PAGE_BYTES, currentPicks, kindPage, kindRow } from './model-guide.mjs';
import { ADVICE_BYTES, adviseScript, catalogItems, renderAdvice } from './advice.mjs';
import { readPicks } from './kinds.mjs';
import { PageError, TOPICS, readSegments, renderAll, renderPage } from './skill-pages.mjs';
import { keptWorktrees, pruneAtLaunch, pruneRuns, pruneSummary, RETENTION_DAYS } from './prune.mjs';
import { repoOf, sweepAtLaunch, sweepRuns } from './sweep.mjs';
import { activityRoot, engineHeld, inOwnDir, lockOwner, pidNamespace, processStart, readJson, releaseDeadLock, releaseLock, runsRoot, takeLock, writeJsonAtomic, writeOwn } from './state.mjs';
import { hookAsked, hookFits } from './permissions.mjs';
import { env as fleetEnv } from './env.mjs';
import { TASK_REF, TRACE_MAX, bindTask, emitTurnEvent, turnInboxDir } from './oracle.mjs';

const VERSION = readJson(join(PKG_ROOT, 'package.json')).version;
const PROG = 'fleet';
// Codex lead detection matches the command shown in its pane, including invocations of the old alias.
const leadCommand = basename(process.argv[1] ?? '') === 'swarm' ? 'swarm' : PROG;
const TERMINAL_STATES = ['done', 'failed', 'skipped', 'stopped', 'cached'];

class UsageError extends Error {}

const fail = (message) => {
  throw new UsageError(message);
};

const printJson = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// Every command's arguments and options. args() parses these, and the help prints them, so the two cannot differ.
// positionals: a count, or [least, most]. value: the word the help shows for an option's value.
const JSON_OUT = { type: 'boolean', about: 'print the outcome as JSON' };
const SPECS = {
  run: {
    args: '<name|path|->', positionals: 1, about: 'start a workflow: a saved name, a script path, or - for stdin',
    options: {
      request: { type: 'string', value: 'TEXT', about: "the person's request, in their words (blank space at its ends is trimmed), for the summary at the end and fleet rerun" },
      args: { type: 'string', value: 'JSON', about: "the script's args" },
      cwd: { type: 'string', value: 'D', about: 'the folder the run works in (default: this one)' },
      concurrency: { type: 'string', value: 'N', about: 'agents at once, 1 to 256 (default: the config, else min(16, max(2, cpus-2)))' },
      'keep-agents': { type: 'boolean', about: "leave each agent's terminal open after it returns" },
      accounts: { type: 'string', multiple: true, value: 'P=ID,ID', about: 'with "accounts": "pool" in config.json, as this deployment sets (not the built-in default), ignored with a flagged line: the proxy\'s pool picks the account for each request; with --named-accounts, the accounts this run uses' },
      'named-accounts': { type: 'boolean', about: 'this run uses the accounts named with --accounts (or a plan in config.json) instead of the proxy\'s pool, whatever config.json says, and a resume keeps them. An account named that cannot start, or whose login is rejected, is refused, at launch, at resume and at each start (where only the account it would start is asked), never replaced by another. An agent runs only on the accounts the run names, and never moves outside its list; one whose list is one account waits for each of that account\'s known resets ahead, however many, and fails, never moving, when the reset is more than 24 h away or none is known. A Claude or Codex agent whose provider has none named fails at its start, and one on a custom runner is refused when agent() is called. Each row names its account, and a tier follows that account\'s plan (D119)' },
      task: { type: 'string', value: 'P-N/T-M', about: "the Oracle Task this run works on (default: $ORACLE_TASK_REF): its agents get it as ORACLE_TASK_REF and the label oracle.task, and the Task is marked in progress and bound to the run, never done (D151)" },
      wait: { type: 'boolean', about: 'block until the run ends and print its result' },
      json: { type: 'boolean', about: 'with --wait, print result.json (without --wait the output is JSON anyway)' },
    },
  },
  resume: {
    args: '<runId>', positionals: 1, about: 'carry on a run from its cached results, with the same run id',
    options: {
      script: { type: 'string', value: 'path', about: 'run this script instead; a changed call and what follows it run again' },
      wait: { type: 'boolean', about: 'block until the run ends and print its result' },
      json: { type: 'boolean', about: 'with --wait, print result.json (without --wait the output is JSON anyway)' },
    },
    notes: 'A resume keeps what the first launch was given: --request, --task, --args, --cwd, --concurrency, --keep-agents, and where its accounts come from, whatever config.json says now. It takes none of them.',
  },
  amend: {
    args: '<runId>', positionals: 1, about: "edit a running run's phases that have not started: hold new agents, let running ones finish, then carry on with the new script from the cache (D147)",
    options: {
      script: { type: 'string', value: 'path', about: 'the amended script (fleet script <runId> --edit-copy makes a copy to edit)' },
      at: { type: 'string', value: 'PHASE', about: 'hand over at this phase, not now: agents before it run on as they are, and its first agent waits' },
      force: { type: 'boolean', about: 'accept a change to a phase that has started: its agents whose keys change, and every one after them on their lanes, run again' },
      cancel: { type: 'boolean', about: 'withdraw the amend that is waiting; held agents start' },
      wait: { type: 'boolean', about: 'block until the amend is handed over, refused or dropped' },
      json: JSON_OUT,
    },
    notes: [
      'Nothing running is ended. From the request on (with --at, from that phase on), a script agent that has not started is held',
      'instead of started; once no agent runs, the run is resumed on the new script with the same run id, so every agent before the first',
      'change is taken from the cache. Only the phases not yet started may change: the script up to the first phase(\'...\') whose phase',
      'has no started or cached agent (or up to --at) must read the same, comments and spacing aside, or the amend is refused without',
      '--force. The new meta.phases replace the run\'s. A run that is not running is changed with resume --script instead.',
    ].join('\n'),
  },
  script: {
    args: '<runId>', positionals: 1, about: "the path of the script a run is running",
    options: { 'edit-copy': { type: 'boolean', about: "copy it to the run's amend/draft.js, to edit for fleet amend, and print that path" } },
  },
  ls: { about: 'runs started in this project', options: { all: { type: 'boolean', about: 'runs from every project' }, since: { type: 'string', value: 'MS', about: 'only runs written to since this time (ms since 1970) or still holding their engine lock' }, json: JSON_OUT } },
  clean: {
    args: '[runId]', positionals: [0, 1], about: "remove finished runs' worktrees, with their branches, once their work is on main and nothing in them is uncommitted; print what was removed and what was kept, with why (D137)",
    options: {
      all: { type: 'boolean', about: "every repository's runs, not only the one this folder is in" },
      'dry-run': { type: 'boolean', about: 'change nothing: print what would be removed and what kept' },
      json: JSON_OUT,
    },
    notes: [
      'Without a run id: every finished run whose worktrees are in the git repository this folder is in. A run still running is left alone.',
      "A worktree goes only when every commit on its branch (and on its HEAD) is on main, as an ancestor or, after a rebase, as the same patch",
      '(git cherry); main is the branch origin/HEAD names, else main, else master, locally or on origin. A commit main has only in a changed form keeps it.',
      'It must hold no tracked change, no untracked file and no ignored file, except folders a command makes again (node_modules, .venv, target,',
      'dist, build and the like), which go with it and are named. A live process working in it, a lock (git worktree lock) or its branch checked',
      'out elsewhere also keep it. Only what fleet made for that run is touched (.herdr/worktrees/<runId>-<n>, fleet/<runId>-<n>), never with --force.',
      'fleet run and fleet resume do the same for the repository at each launch, saying one line when they remove something, and a run does it for',
      "its own worktrees when it ends. Each removal, and here each kept worktree, goes into the run's log, and the agent's row stops naming the path.",
    ].join('\n'),
  },
  prune: {
    about: 'remove old finished runs and their activity files on this machine, after sweeping their worktrees',
    options: {
      days: { type: 'string', value: 'N', about: `remove runs that ended more than N days ago (default: ${RETENTION_DAYS})` },
      'dry-run': { type: 'boolean', about: 'show what would be removed and which worktrees would stay, without changing anything' },
      json: JSON_OUT,
    },
  },
  status: { args: '<runId>', positionals: 1, about: 'phases, agents, logs, and whether the end message arrived', options: { json: JSON_OUT } },
  watch: { args: '<runId>', positionals: 1, about: 'live text view, for a plain terminal' },
  result: { args: '<runId>', positionals: 1, about: "the run's value" },
  summary: {
    args: '<runId> <text>', positionals: 2, about: "the lead's plain answer to the request, shown in the panel",
    options: { launch: { type: 'string', value: 'T', about: 'the launch it answers, as the end message names it; refused once the run was resumed after it' }, json: JSON_OUT },
  },
  stop: { args: '<runId>', positionals: 1, about: 'end every agent; the run is killed and can be resumed', options: { json: JSON_OUT } },
  rerun: { args: '<runId>', positionals: 1, about: "type the run's request into its lead again (/fleet or $fleet)", options: { json: JSON_OUT } },
  skip: { args: '<runId> <index>', positionals: 2, about: 'that agent() returns null' },
  retry: { args: '<runId> <index>', positionals: 2, about: 'restart that agent, with the same key' },
  approve: { args: '<runId> <index>', positionals: 2, about: 'answer Yes, once, to the permission prompt that agent waits on', options: { json: JSON_OUT } },
  deny: { args: '<runId> <index> [reason]', positionals: [2, Infinity], about: 'answer No; the reason goes to the agent, which does it another way', options: { json: JSON_OUT } },
  return: {
    about: 'only from a workflow agent: deliver the result, on stdin',
    options: {
      json: { type: 'boolean', about: 'the result is a JSON object (an agent with a schema must use it)' },
      final: { type: 'boolean', about: 'nothing returned after this in the same attempt replaces it; a later return is refused' },
    },
  },
  helper: {
    about: 'only from a workflow agent given helpers: question on stdin, answer on stdout',
    options: { effort: { type: 'string', value: 'E', about: `the helper's effort: ${EFFORTS.claude.join(', ')} (default: the script's, else medium)` } },
  },
  save: {
    args: '<runId>', positionals: 1, about: "keep the run's script as a workflow you can run by name",
    options: {
      name: { type: 'string', value: 'N', about: "the name (default: the script's meta.name)" },
      user: { type: 'boolean', about: 'for every project (the default)' },
      project: { type: 'boolean', about: "for this project only, in .herdr/workflows" },
      force: { type: 'boolean', about: 'overwrite a workflow of that name' },
    },
  },
  saved: { about: 'what can be run by name', options: { json: JSON_OUT } },
  check: {
    args: '<path>', positionals: 1, about: 'meta and determinism scan; runs nothing. Advice on stderr: each kind\'s start and step-up, and the pages for what the script uses',
    options: { all: { type: 'boolean', about: `every line of advice, not only the first ${ADVICE_BYTES.toLocaleString('en')} bytes` } },
  },
  models: {
    args: '[model]', positionals: [0, 1], about: 'the model ids each runner accepts, their efforts, tiers and spoken names; take ids from here. With a model id: its score, dollars and minutes per board and effort, its prices and the picks that name it',
    options: {
      summary: { type: 'boolean', about: 'two tables from the current picks and data: each kind of work\'s picks, and each model\'s score, dollars and minutes on the composite index with the kinds that pick it (D97)' },
      kind: { type: 'string', value: 'K', about: `the picks for a kind of work, then each board's cells with score, dollars and minutes, every effort against its medium: ${KINDS.join(', ')}` },
      scores: { type: 'boolean', about: 'with --kind or a model id: also the 1 to 10 Q E S scores of each cell, and their anchors' },
      row: { type: 'string', value: 'ID', about: 'one row of the model research data, by short (bm-1272) or full (benchmarks-1272) id' },
      gaps: { type: 'boolean', about: 'listed models and efforts with no quality row, price changes due for a re-read, and picked models no longer listed' },
      runner: { type: 'string', value: 'R', about: 'only this runner: claude, codex, agy or muse' },
      all: { type: 'boolean', about: 'also the models fleet does not offer: unlisted ones, removed ones, and agy\'s Claude and GPT models; with --kind, also the models the guide does not name' },
      refresh: { type: 'boolean', about: "refresh this checkout's models/catalog.json from the runner listings (the nightly job commits it)" },
      json: JSON_OUT,
    },
  },
  profiles: { about: 'profiles, the step-down map, the fallbacks and the effort default', options: { json: JSON_OUT } },
  paths: { about: 'where runs and the config live', options: { json: JSON_OUT } },
};

const args = (argv, name) => {
  const { options = {}, positionals = 0 } = SPECS[name];
  const see = ` (see: ${PROG} ${name} --help)`;
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options, allowPositionals: true, strict: true });
  } catch (e) {
    fail(`${e.message}${see}`);
  }
  const [least, most] = Array.isArray(positionals) ? positionals : [positionals, positionals];
  const got = parsed.positionals.length;
  if (got < least || got > most) fail(`expected ${most === Infinity ? `at least ${least}` : least} argument(s), got ${got}${see}`);
  return { ...parsed.values, _: parsed.positionals };
};

// --help or -h where args() would read an option, so not after -- and not as an option's value.
const wantsHelp = (name, argv) => parseArgs({ args: argv, options: { ...SPECS[name].options, help: { type: 'boolean', short: 'h' } }, allowPositionals: true, strict: false }).values.help === true;

const synopsis = (name) => {
  const { args: positional, options = {} } = SPECS[name];
  const flags = Object.entries(options).map(([flag, o]) => `[--${flag}${o.value ? ` ${o.value}` : ''}]${o.multiple ? '...' : ''}`);
  return [PROG, name, positional, ...flags].filter(Boolean).join(' ');
};

function commandHelp(name) {
  const { about, options = {}, notes } = SPECS[name];
  const rows = [...Object.entries(options).map(([flag, o]) => [`--${flag}${o.value ? ` ${o.value}` : ''}`, o.about]), ['-h, --help', 'show this help']];
  const width = Math.max(...rows.map(([left]) => left.length));
  return [`usage: ${synopsis(name)}`, about, '', 'Options:', ...rows.map(([left, text]) => `  ${left.padEnd(width)}  ${text}`), ...(notes ? ['', notes] : []), ''].join('\n');
}

// The first runnable file of that name on PATH, or null.
function onPath(name) {
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    const path = join(dir, name);
    try {
      accessSync(path, constants.X_OK);
      return path;
    } catch {}
  }
  return null;
}

function findProgram(name, override) {
  return override || onPath(name) || fail(`${name} was not found on PATH`);
}

// The core starts programs with its own environment, so what a launch finds is kept in run.json.
function windowOption(name, timer) {
  const value = fleetEnv(name);
  if (value === undefined || value === '') return null;
  const ms = Number(value);
  // Named as it was set: FLEET_ wins when both are (D146).
  if (!Number.isFinite(ms) || ms < 0) fail(`${process.env[`FLEET_${name}`] !== undefined ? 'FLEET' : 'SWARM'}_${name} must be a number of milliseconds, 0 to switch the ${timer} off`);
  return ms;
}
const stallOption = () => windowOption('STALL_MS', 'stall timer');
const toolStallOption = () => windowOption('TOOL_STALL_MS', 'tool timer');

// The accounts each provider runs on. A provider named with --accounts or in config.json gets those,
// checked before anything starts. Any other gets agent-accounts' own choice, read afresh at every
// launch: its default, then its other accounts that may start, so a limit moves an agent on without
// anyone naming accounts. With no agent-accounts, or nothing usable in it, that provider runs on its
// native login and accountsNote says why. The list read goes to the engine, so one bad read just
// after this one costs nothing. With "accounts": "pool" in config.json, agent-accounts is not called at all: every
// agent runs as the vendor's program run bare, which the proxy's pool serves, and accounts named for the run are
// kept in run.json for a later launch on agent-accounts but flagged and ignored here (D66).
// A run on named accounts (D119, --named-accounts) is the agent-accounts route with strict set: every account named must be
// able to start now, or the run is refused rather than started on another.
async function checkedAccounts(given, known, config, { strict = false } = {}) {
  const named = qualifyPlan(given);
  if (config.accounts === 'pool') {
    const ids = Object.entries(named).map(([provider, list]) => `${provider}=${[list].flat().join(',')}`).join(' ');
    const accountsNote = ids
      ? `accounts: flagged: ${ids} named for this run ignored; on the pool the proxy picks the account for each request and cannot pin one`
      : 'accounts: claude, codex and agy on the pool; the proxy picks the account for each request';
    return { accounts: {}, namedAccounts: named, agentAccountsPath: null, accountsNote, accountList: null, accountSource: 'pool' };
  }
  let agentAccountsPath = null;
  let list = null;
  let why = null;
  try {
    agentAccountsPath = findProgram('agent-accounts', fleetEnv('AGENT_ACCOUNTS') || known);
    // A program named outright that is not there is as missing as one not on PATH; a bare name is looked up on PATH,
    // as running it would (D119).
    if (strict) {
      const given = agentAccountsPath;
      agentAccountsPath = given.includes('/') ? (existsSync(given) ? given : null) : onPath(given);
      if (!agentAccountsPath) fail('the account launcher was not found');
    }
    list = await readCatalog(agentAccountsPath, { limitMs: config.recovery.listLimitMs });
  } catch (e) {
    // A run on named accounts says what failed without the launcher's name or path (D93, D119).
    if (strict && !agentAccountsPath) throw new e.constructor('the account launcher was not found');
    if (strict) throw new e.constructor(launcherListFailure(e.message, agentAccountsPath));
    if (Object.keys(named).length || !(e instanceof PlanError || e instanceof UsageError)) throw e;
    why = e.message;
  }
  if (list) checkPlan(named, list.accounts, { startable: strict });
  const accounts = { ...named };
  // A run on named accounts gives a provider not named nothing: its Claude or Codex agents fail at their start.
  if (strict) return { accounts, namedAccounts: named, agentAccountsPath, accountsNote: null, accountList: list && { accounts: list.accounts, readAt: Date.now() } };
  const native = [];
  for (const provider of PROVIDERS.filter((p) => !named[p])) {
    const ids = list ? defaultPlan(provider, list) : [];
    if (ids.length) accounts[provider] = ids;
    else native.push(provider);
  }
  const accountsNote = native.length ? `accounts: ${native.join(' and ')} on native login: ${why ?? 'agent-accounts lists no account that can start'}` : null;
  return { accounts, namedAccounts: named, agentAccountsPath, accountsNote, accountList: list && { accounts: list.accounts, readAt: Date.now() } };
}

// The call environment setting can be unset by a worker; the call label is held by core.
// Everything below reads its lead from HC_TERMINAL_ID. In a Codex lead's shell it may be missing or another pane's.
async function settleLead(command) {
  if (!process.env.CODEX_THREAD_ID) return;
  const lead = await codexLeadTerminal({ command, config: loadConfig() });
  if (lead) process.env.HC_TERMINAL_ID = lead;
  else delete process.env.HC_TERMINAL_ID;
}

async function refuseFromWorker() {
  const refuse = () => fail('fleet run and resume are not available from a workflow agent. Do the work yourself, or return and let the lead decide.');
  if (fleetEnv('CALL')) refuse();
  const self = process.env.HC_TERMINAL_ID;
  if (!self) return;
  const record = await hcJson(['get', self]).catch(() => null);
  if (terminalLabel(record, 'call') !== undefined) refuse();
}

// The off switch. Reading a run still works, so nothing already started is left unseen.
function refuseIfDisabled() {
  const value = fleetEnv('DISABLE');
  if (value && value !== '0') fail('fleet is switched off here (FLEET_DISABLE or SWARM_DISABLE is set), so no workflow was started.');
}

// What a person should know when a run starts, whoever started it. It needs no answer. The lead can
// relay it, and a mod can show it from run.json.
function launchNotice(run, verb = 'started') {
  const named = run.namedAccounts ?? run.accounts ?? {};
  const pooled = Object.keys(named).length ? 'on the pool, which picks the account for each request; the accounts named are ignored' : 'on the pool, which picks the account for each request';
  // A run on named accounts says "named" only for the providers named (D119).
  const onNamed = (p) => (named[p] ? `${p}=${named[p].join(',')} (named, not the pool)` : `${p} none named, so its agents do not start`);
  const accounts = run.accountSource === 'pool' ? `claude, codex and agy ${pooled}` : run.accountSource === 'named' ? PROVIDERS.map(onNamed).join('; ') : PROVIDERS.map((p) => {
    const ids = run.accounts?.[p] ?? [];
    if (!ids.length) return `${p} native login`;
    if (named[p]) return `${p}=${ids.join(',')}`;
    return `${p} ${ids[0]} (agent-accounts${ids.length > 1 ? `, then ${ids.length - 1} more` : ''})`;
  }).join('; ');
  return [
    `fleet ${verb} workflow "${run.name}": ${run.description}`,
    `  Lead: ${run.lead ?? 'none'}. Folder: ${run.cwd}`,
    `  Accounts: ${accounts}`,
    `  Agents default to: ${run.agentDefaults}`,
    `  Stop it: fleet stop ${run.id}. Follow it: fleet watch ${run.id}`,
  ].join('\n');
}

const concurrencyOption = (value, config) => {
  const chosen = value !== undefined ? Number(value) : config.concurrency;
  if (chosen === null || chosen === undefined) return Math.min(16, Math.max(2, cpus().length - 2));
  if (!Number.isInteger(chosen) || chosen < 1 || chosen > 256) fail('--concurrency must be an integer from 1 to 256');
  return chosen;
};

function readRunSource(target, cwd) {
  if (target === '-') return { source: readFileSync(0, 'utf8') };
  if (readsAsPath(target)) {
    const path = resolve(target);
    if (!existsSync(path)) fail(`no such script: ${path}`);
    return { source: readFileSync(path, 'utf8') };
  }
  const { workflows, broken } = listSaved(cwd);
  const name = savedName(target);
  const saved = workflows.find((w) => w.name === name);
  if (!saved) {
    const hint = broken.find((b) => b.name === name);
    fail(hint ? `saved workflow ${target} is broken: ${hint.error} (${hint.path})` : `no saved workflow named "${target}". See: fleet saved`);
  }
  const source = readFileSync(saved.path, 'utf8');
  return { source: saved.originalName === name ? source : renameMeta(source, name) };
}

const runDirOf = (runId) => {
  if (!/^wf_[a-z0-9-]{6,}$/.test(runId)) fail(`not a run id: ${runId}`);
  const dir = join(runsRoot(), runId);
  if (!existsSync(join(dir, 'run.json'))) fail(`no run ${runId} under ${runsRoot()}`);
  return dir;
};

// A launch that fails leaves a finished run, not one that looks live with nothing behind it. A resume
// passes `undo`, which puts the run back as it was before the resume instead.
async function launchEngine(runDir, run, undo = null) {
  const giveUp = (message) => {
    if (undo) {
      undo();
      fail(`${message}. The run is as it was before this resume`);
    }
    writeJsonAtomic(join(runDir, 'result.json'), { status: 'failed', value: null, error: message, failures: [], usage: null });
    fail(message);
  };
  if (!existsSync(run.cwd)) giveUp(`cannot start the engine: the directory ${run.cwd} does not exist`);
  const engine = join(PKG_ROOT, 'src', 'engine.mjs');
  // Named after the workflow in Herdr's sidebar; fleet itself finds it by its labels.
  const base = terminalName(run.name, 'fleet');
  let name = base;
  let suffix = 1;
  let address;
  for (let tries = 0, waits = 0; !address; tries++) {
    const argv = [
      'run', '--bg', '--no-notify', '--outlive-parent',
      '--name', name,
      '--label', `fleet.run=${run.id}`,
      '--label', 'fleet.role=engine',
      '--cwd', run.cwd,
      // The engine gets this shell's PATH, not herdr-core's, and gives it to its agents (see buildHcRunArgv).
      '--', ...(process.env.PATH ? ['env', `PATH=${process.env.PATH}`] : []), process.execPath, engine, runDir,
    ];
    try {
      address = (await hcJson(argv)).address;
    } catch (e) {
      if (!(e instanceof HcError)) throw e;
      if (e.kind !== 'name_taken' || tries >= 100) giveUp(`cannot start the engine in ${run.cwd}: ${e.message}`);
      // After a stop or a resume, this run's old engine can take a moment to finish, and longer while it ends
      // a send of its end message (hc send waits for a person to pause): then this one takes the next name,
      // as names are only for people (D29). Another run's engine keeps its name.
      const holder = await hcJson(['get', name]).catch(() => null);
      if (holder && (terminalLabel(holder, 'run') !== run.id || waits >= 50)) name = nameWithSuffix(base, ++suffix);
      else {
        waits++;
        await sleep(100);
      }
    }
  }
  // The engine records its terminal in run.json once it holds the lock, and only from then on is a lost
  // engine seen (engineLost) and its watcher running. One that exits before that (the lock refused, its
  // config or a module failing to load, the core stopping) is reported here, or the run looks live for good.
  for (;;) {
    const up = await coreAnswers();
    const record = up ? await hcJson(['get', address]).catch((e) => (e.kind === 'not_found' ? { state: 'gone' } : null)) : { state: 'gone' };
    if (readJson(join(runDir, 'run.json'))?.engineTerminal === address) return address;
    if (record && record.state !== 'live') break;
    await sleep(50);
  }
  const printed = (await hc(['read', address], { limitMs: CONTROL_LIMIT_MS }).catch(() => '')).trim().slice(-2000);
  await hc(['rm', address], { limitMs: CONTROL_LIMIT_MS }).catch(() => {});
  const why = `the engine exited before it started${printed ? `: ${printed}` : ''}`;
  const owner = lockOwner(runDir);
  // Another engine has this run: it is not this launch's to mark as ended.
  if (owner) fail(`run ${run.id} is held by another engine (pid ${owner.pid}); ${why}`);
  // An engine killed before its own exit handler could run (SIGKILL) had no watcher yet to remove its lock.
  const left = readJson(join(runDir, 'lock'));
  if (left) releaseDeadLock(runDir, left.pid);
  giveUp(`cannot start the engine in ${run.cwd}: ${why}`);
}

async function waitAndPrint(runDir, json) {
  for (;;) {
    const result = readJson(join(runDir, 'result.json'));
    if (!result && engineLost(runDir)) fail(`the engine of this run died without a result. Continue with: fleet resume ${basename(runDir)}`);
    if (result && !lockOwner(runDir)) {
      if (json) printJson(result);
      else if (result.value !== null) process.stdout.write(`${typeof result.value === 'string' ? result.value : JSON.stringify(result.value, null, 2)}\n`);
      if (result.status !== 'completed') {
        process.stderr.write(`${result.status}${result.error ? `: ${result.error}` : ''}\n`);
        process.exitCode = 1;
      }
      return;
    }
    await sleep(200);
  }
}

// hc types attention and end messages and presses Enter, so into a shell they would run as commands. Only a
// program that has reported OSC 7501 and is not a shell gets one. A person is told how to follow the run instead.
async function leadWantsNotice(lead, wait, config) {
  if (!lead || wait) return false;
  const record = await hcJson(['get', lead]).catch(() => null);
  try {
    return !record || !notTypable(record, config);
  } catch (e) {
    // Looked at again before each message is sent.
    if (e instanceof UnseenError) return true;
    throw e;
  }
}

// The lead's model, from its vendor's own records, and what agents that name no model get (D19), with the catalog's
// successors as they are now (D132): kept in run.json, so a resume resolves the same models.
async function leadDefaults(lead, config) {
  const record = lead ? await hcJson(['get', lead]).catch(() => null) : null;
  const found = detectLead({ terminalPids: record ? [record.foreground?.pid, record.pid] : [], config });
  const detected = { vendor: found.vendor, model: found.model, source: found.source ?? null, reason: found.model ? null : found.reason };
  const catalog = readModelCatalog();
  return { leadModel: detected, leadDefault: leadDefault(found, config, catalog), successors: successorMap(catalog) };
}

// A vendor's fallback model as this run has it: the newest of its line at launch (D132).
const fallbackOf = (run, vendor) => run.successors?.[vendor]?.[FALLBACK_MODELS[vendor]]?.model ?? FALLBACK_MODELS[vendor];

// One line a lead can act on: what its unnamed agents will run.
function describeDefaults(run) {
  const { model, reason } = run.leadModel ?? {};
  const lead = model ? `the lead ${reason ? `ran ${model} at launch, ${reason}` : `runs ${model}`}` : `lead model not detected: ${reason ?? 'no lead'}`;
  if (run.leadDefault) {
    const other = Object.keys(FALLBACK_MODELS).filter((vendor) => vendor !== run.leadDefault.runner).map((vendor) => `${vendor} ${fallbackOf(run, vendor)}`).join(', ');
    const newer = run.leadDefault.successorOf ? `; ${run.leadDefault.model} is the newer model of ${run.leadDefault.successorOf}'s line (D132)` : '';
    return `${run.leadDefault.runner} ${run.leadDefault.model}, effort ${DEFAULT_EFFORT} (${lead}${newer}; agents of another vendor: ${other})`;
  }
  return `claude ${fallbackOf(run, 'claude')}, or codex ${fallbackOf(run, 'codex')} for a codex runner, effort ${DEFAULT_EFFORT} (${lead})`;
}

const defaultsJson = (run) => ({ leadModel: run.leadModel, agents: run.agentDefaults });

// Said to the lead at launch, in the output it reads: Codex's own instructions tell it to set up a watcher otherwise.
function tellEnd(run) {
  const follow = `Follow it with: fleet watch ${run.id} or fleet status ${run.id}, never a new launch (--wait is chosen at a launch).`;
  if (run.notify) process.stderr.write(`fleet: when the run ends, <fleet:end> is typed into this session's terminal (${run.lead}) and starts a new turn. Do not wait for it: no codex-job, no fleet watch, no polling. Carry on, or end your turn.\n`);
  else if (run.lead) process.stderr.write(`fleet: this terminal's program does not report status or is a shell, so nothing will be typed into it when the run ends. ${follow}\n`);
  else if (process.env.CODEX_THREAD_ID) process.stderr.write(`fleet: could not tell which terminal this Codex session is in, so nothing will be typed into it when the run ends. ${follow}\n`);
}

// The engine records its terminal right after taking the lock, so a known terminal with no
// live lock and no outcome means it was lost, not that it has yet to start.
function engineLost(runDir) {
  return Boolean(readJson(join(runDir, 'run.json'))?.engineTerminal) && !engineHeld(runDir) && !existsSync(join(runDir, 'result.json'));
}

// Fitz, 2026-12-07 (D149): advice, never a gate, when one lead starts more than 10 runs of the same workflow in
// 10 minutes (a portal-v2 lead had started 1,000+ runs of r8-unit): one workflow with parallel() is one run. Both
// numbers are his. Only run folders made in the window are read, so a launch stays quick with thousands of runs.
const BURST_RUNS = 10;
const BURST_MS = 10 * 60 * 1000;
function burstAdvice(lead, name) {
  if (!lead || !name || !existsSync(runsRoot())) return null;
  const since = Date.now() - BURST_MS;
  let same = 0;
  for (const id of readdirSync(runsRoot())) {
    const dir = join(runsRoot(), id);
    let made;
    try {
      const st = statSync(dir);
      made = st.birthtimeMs || st.mtimeMs;
    } catch {
      continue;
    }
    if (made < since) continue;
    const r = readJson(join(dir, 'run.json'));
    if (r?.lead === lead && r?.name === name) same++;
  }
  if (same < BURST_RUNS) return null;
  return `⚑ advice: this is run ${same + 1} of workflow "${name}" from ${lead} in 10 minutes. Many small runs of one workflow are clearer as one run with parallel() or pipeline() over the items (fleet --skill api). Nothing is held up.`;
}

async function cmdRun(argv) {
  const o = args(argv, 'run');
  refuseIfDisabled();
  await settleLead(`${leadCommand} run ${o._[0] === '-' ? '' : o._[0]}`);
  await refuseFromWorker();
  const cwd = resolve(o.cwd ?? process.cwd());
  const config = loadConfig();
  const { source } = readRunSource(o._[0], cwd);
  const meta = checkScript(source);
  // Flagged, never refused (D89): the model may be one the catalog has not caught up with. A model named that has a
  // newer one of its line is kept, and said (D132).
  for (const line of [...unknownModels(source), ...keptModels(source)]) process.stderr.write(`${line}\n`);
  // config.accounts is a plan, or the name of where accounts come from (D66). --named-accounts routes this run by the
  // accounts it names, never the pool, and records that in run.json, where a resume reads it (D119).
  const configPlan = typeof config.accounts === 'string' ? {} : config.accounts;
  const plan = { ...configPlan, ...parsePlanFlags(o.accounts) };
  const namedRun = Boolean(o['named-accounts']);
  if (namedRun && !Object.keys(plan).length) fail('--named-accounts: name at least one account with --accounts or a plan in config.json (fleet help run)');
  const checked = await checkedAccounts(plan, undefined, namedRun ? { ...config, accounts: 'named' } : config, { strict: namedRun });
  if (namedRun) checked.accountSource = 'named';
  const stallMs = stallOption();
  const toolStallMs = toolStallOption();
  let scriptArgs = null;
  if (o.args !== undefined) {
    try {
      scriptArgs = JSON.parse(o.args);
    } catch (e) {
      fail(`--args is not JSON: ${e.message}`);
    }
  }
  // A mistyped --task is refused; an ORACLE_TASK_REF this shell inherited never stops a run, only goes unused.
  let taskRef = (o.task ?? process.env.ORACLE_TASK_REF)?.trim() || null;
  if (taskRef && !TASK_REF.test(taskRef)) {
    const shape = 'a Task reference looks like P-14/T-12 or P-14/<slug>';
    if (o.task !== undefined) fail(`--task ${JSON.stringify(taskRef)}: ${shape}`);
    process.stderr.write(`fleet: ORACLE_TASK_REF ${JSON.stringify(taskRef)} is not used: ${shape}\n`);
    taskRef = null;
  }
  // The relay's trace, where turn-event.v1 can carry it (1 to 120 characters); one it cannot is noted and not used.
  let traceId = process.env.ORACLE_TRACE_ID?.trim() || null;
  if (traceId && traceId.length > TRACE_MAX) {
    process.stderr.write(`fleet: ORACLE_TRACE_ID is not used: it is ${traceId.length} characters, and an Oracle trace is at most ${TRACE_MAX}\n`);
    traceId = null;
  }

  // Read before the run folder is made, so a lead that cannot be read leaves no half-made run behind.
  const lead = process.env.HC_TERMINAL_ID ?? null;
  const notify = await leadWantsNotice(lead, o.wait, config);
  const defaults = await leadDefaults(lead, config);

  const burst = burstAdvice(lead, meta.name);
  const id = `wf_${randomBytes(6).toString('hex')}`;
  const runDir = join(runsRoot(), id);
  mkdirSync(join(runDir, 'agents'), { recursive: true, mode: 0o700 });
  const scriptPath = join(runDir, 'script.js');
  writeFileSync(scriptPath, source, { mode: 0o600 });
  const run = {
    id,
    name: meta.name,
    description: meta.description,
    phases: meta.phases ?? [],
    ...(meta.handlesFailures ? { handlesFailures: true } : {}),
    cwd,
    lead,
    // The person's own words, as the lead passed them, for the summary the lead writes at the end.
    request: o.request?.trim() || null,
    // The Oracle Task and relay trace this run belongs to, and where its lifecycle events go (D151).
    taskRef,
    traceId,
    turnInbox: turnInboxDir(),
    notify,
    engineTerminal: null,
    pidNamespace: pidNamespace(),
    scriptSha256: createHash('sha256').update(source).digest('hex'),
    version: VERSION,
    args: scriptArgs,
    concurrency: concurrencyOption(o.concurrency, config),
    keepAgents: Boolean(o['keep-agents']),
    configPath: configPath(),
    hcPath: findProgram('hc', fleetEnv('HC')),
    ...checked,
    stallMs,
    toolStallMs,
    ...defaults,
  };
  run.agentDefaults = describeDefaults(run);
  run.notice = launchNotice(run);
  if (burst) run.notice += `\n${burst}`;
  writeJsonAtomic(join(runDir, 'run.json'), run);
  emitTurnEvent(run.turnInbox, 'fleet_started', { runId: id, traceId: run.traceId, taskRef, cwd, lead, fleet: { name: run.name, description: run.description, request: run.request } });
  bindTask({ taskRef, runId: id, cwd });
  const terminal = await launchEngine(runDir, run);
  process.stderr.write(`${run.notice}\n`);
  await pruneAtLaunch();
  // Finished runs' worktrees whose work a lead merged since (D137): after the launch, so it never holds one up.
  await sweepAtLaunch(cwd);
  if (o.wait) return waitAndPrint(runDir, o.json);
  tellEnd(run);
  printJson({ status: 'async_launched', runId: id, terminal, scriptPath, runDir, notify: run.notify, notice: run.notice, defaults: defaultsJson(run) });
}

async function cmdResume(argv) {
  const o = args(argv, 'resume');
  refuseIfDisabled();
  await settleLead(`${leadCommand} resume ${o._[0]}`);
  await refuseFromWorker();
  const runDir = runDirOf(o._[0]);
  // Held from the check below until the new engine holds the run lock: a second resume in that time
  // (the panel's and a lead's, both prompted by the stop message) would reset the files of a live run.
  try {
    takeLock(runDir, 'resume.lock');
  } catch (e) {
    const other = lockOwner(runDir, 'resume.lock');
    fail(other ? `run ${o._[0]} is being resumed already, by another fleet resume (pid ${other.pid})` : `cannot resume run ${o._[0]}: ${e.message}`);
  }
  let run;
  let terminal;
  try {
    ({ run, terminal } = await relaunch(runDir, o));
  } finally {
    releaseLock(runDir, 'resume.lock');
  }
  const scriptPath = join(runDir, 'script.js');
  process.stderr.write(`${run.notice}\n`);
  await sweepAtLaunch(run.cwd);
  if (o.wait) return waitAndPrint(runDir, o.json);
  tellEnd(run);
  printJson({ status: 'async_launched', runId: run.id, terminal, scriptPath, runDir, notify: run.notify, notice: run.notice, defaults: defaultsJson(run) });
}

// What a resume replaces or removes: one end message per launch, and stale control lines must not replay.
const RESET_ON_RESUME = ['end.sent', 'end.txt', 'result.json', 'summary.json', 'control.jsonl', 'state.json'];
// The files a resume changes, as they were before it, kept on disk until its engine holds the run: a resume
// killed in between (SIGKILL, a crash) cannot put the run back itself, and whoever finds it then can.
// run.json comes last: a resume rewrites it first, naming no engine, and it is put back last, so while it
// names no engine a put-back is still due.
const RESUME_UNDO = 'resume.undo';
const RESUME_KEPT = ['script.js', ...RESET_ON_RESUME, 'run.json'];

function keepForUndo(runDir) {
  const tmp = join(runDir, `${RESUME_UNDO}.tmp`);
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { mode: 0o700 });
  for (const name of RESUME_KEPT) if (existsSync(join(runDir, name))) copyFileSync(join(runDir, name), join(tmp, name));
  rmSync(join(runDir, RESUME_UNDO), { recursive: true, force: true });
  renameSync(tmp, join(runDir, RESUME_UNDO));
}

function putBack(runDir) {
  const kept = join(runDir, RESUME_UNDO);
  for (const name of RESUME_KEPT) {
    const path = join(runDir, name);
    if (!existsSync(join(kept, name))) {
      rmSync(path, { force: true });
      continue;
    }
    copyFileSync(join(kept, name), `${path}.undo.tmp`);
    renameSync(`${path}.undo.tmp`, path);
  }
  rmSync(kept, { recursive: true, force: true });
}

// Only under the resume lock. An engine that has recorded itself, or holds the run, did start: then the
// copy is no longer needed. Otherwise the resume died before its engine started, and the run goes back.
function settleUndo(runDir) {
  if (readJson(join(runDir, 'run.json'))?.engineTerminal || lockOwner(runDir)) rmSync(join(runDir, RESUME_UNDO), { recursive: true, force: true });
  else putBack(runDir);
}

// Left alone while a resume is still going (it holds the resume lock), and from another pid namespace (a
// Codex lead's sandbox), which cannot tell a live resume from a dead one and cannot write here anyway.
function undoLostResume(runDir) {
  if (!existsSync(join(runDir, RESUME_UNDO))) return;
  const launchedIn = readJson(join(runDir, 'run.json'))?.pidNamespace;
  if (launchedIn && launchedIn !== pidNamespace()) return;
  try {
    takeLock(runDir, 'resume.lock');
  } catch {
    return;
  }
  try {
    settleUndo(runDir);
  } catch {
    // Done again by the next reader.
  } finally {
    releaseLock(runDir, 'resume.lock');
  }
}

async function relaunch(runDir, o) {
  const owner = lockOwner(runDir);
  if (owner) fail(`run ${o._[0]} is held by a live engine (pid ${owner.pid}). Stop it first: fleet stop ${o._[0]}`);
  // An earlier resume that died before its engine started: this one starts from the run as it was before it.
  if (existsSync(join(runDir, RESUME_UNDO))) settleUndo(runDir);
  const run = readJson(join(runDir, 'run.json'));
  const scriptPath = join(runDir, 'script.js');
  // Every check comes before anything in the run folder changes, so a refused resume changes nothing.
  let source = null;
  if (o.script && resolve(o.script) !== scriptPath) {
    source = readFileSync(resolve(o.script), 'utf8');
    const meta = checkScript(source);
    Object.assign(run, {
      name: meta.name,
      description: meta.description,
      phases: meta.phases ?? [],
      // Left out of run.json when false, as at a first launch (D84).
      handlesFailures: meta.handlesFailures || undefined,
      scriptSha256: createHash('sha256').update(source).digest('hex'),
    });
  } else {
    checkScript(readFileSync(scriptPath, 'utf8'));
  }
  delete run.configNote;
  const config = loadConfig(run.configPath, (message, path) => {
    // hc starts the engine in its own environment. Carry the CLI's resolved XDG path into it.
    run.configPath = path;
    run.configNote = message;
  });
  // A resume keeps the route its run began on, whatever the config says now: runs begun on agent-accounts stay on
  // it and only new runs take the pool (Fitz, 2026-11-10, D66). A run.json from before the pool has no source. A run on
  // named accounts stays on them, each still one that can start (D119).
  Object.assign(run, await checkedAccounts(run.namedAccounts ?? run.accounts ?? {}, run.agentAccountsPath, { ...config, accounts: run.accountSource ?? 'agent-accounts' }, { strict: run.accountSource === 'named' }));
  run.stallMs = stallOption() ?? run.stallMs;
  run.toolStallMs = toolStallOption() ?? run.toolStallMs;
  run.lead = process.env.HC_TERMINAL_ID ?? run.lead;
  run.notify = await leadWantsNotice(run.lead, o.wait, config);
  // The launch's default stays whatever the lead runs now: it is in the key of every agent that names no
  // model, so a new one would run and pay for the whole fleet again (D19).
  const now = await leadDefaults(run.lead, config);
  if (!run.leadModel) Object.assign(run, now);
  else run.leadModel = { ...run.leadModel, reason: `kept from the earlier launch: ${now.leadModel.model ? `the lead now runs ${now.leadModel.model}` : now.leadModel.reason}` };
  // A run launched before D132 has no successor map: it takes today's.
  run.successors ??= now.successors;
  run.agentDefaults = describeDefaults(run);
  run.engineTerminal = null;
  run.pidNamespace = pidNamespace();
  run.version = VERSION;
  run.notice = launchNotice(run, 'resumed');
  // Kept until the new engine holds the run: one that does not start leaves the run as it was, its outcome,
  // summary and script included, not a completed run turned failed.
  keepForUndo(runDir);
  writeJsonAtomic(join(runDir, 'run.json'), run);
  if (source !== null) writeFileSync(scriptPath, source, { mode: 0o600 });
  for (const name of RESET_ON_RESUME) rmSync(join(runDir, name), { force: true });
  const terminal = await launchEngine(runDir, run, () => putBack(runDir));
  rmSync(join(runDir, RESUME_UNDO), { recursive: true, force: true });
  return { run, terminal };
}

const lastWrite = (path) => {
  try {
    return Math.floor(statSync(path).mtimeMs);
  } catch {
    return null;
  }
};

// What a run looks like now, including a dead engine that never wrote its end.
function describe(runDir) {
  undoLostResume(runDir);
  const run = readJson(join(runDir, 'run.json'));
  const summary = readJson(join(runDir, 'summary.json'));
  const outcome = readJson(join(runDir, 'result.json'));
  const state = readJson(join(runDir, 'state.json')) ?? {
    v: 1, runId: run.id, name: run.name, description: run.description, status: outcome?.status ?? 'running', startedAt: null, endedAt: null,
    cwd: run.cwd, lead: run.lead, engineTerminal: run.engineTerminal, scriptPath: join(runDir, 'script.js'),
    error: outcome?.error ?? null, resultPreview: null, counts: {}, phases: [], agents: [], logs: [],
  };
  const lost = engineLost(runDir);
  return {
    ...state,
    // result.json is written before state.json, so it wins in the moment between the two.
    ...(outcome ? { status: outcome.status } : {}),
    // A lost engine never wrote its end: the run ended no later than its last state.json, not now.
    ...(lost ? { status: 'killed', error: ENGINE_LOST, endedAt: state.endedAt ?? lastWrite(join(runDir, 'state.json')) } : {}),
    notice: run.notice ?? null,
    request: run.request ?? null,
    // One written for an earlier launch is not this launch's answer. One from before summaries named their launch has no launch field.
    summary: summary && (!('launch' in summary) || summary.launch === run.engineTerminal) ? summary.text : null,
    engineAlive: engineHeld(runDir),
    runDir,
    end: endStatus(runDir, run),
  };
}

const age = (at) => {
  if (!at) return '-';
  const seconds = Math.round((Date.now() - at) / 1000);
  if (seconds < 90) return `${seconds}s`;
  if (seconds < 5400) return `${Math.round(seconds / 60)}m`;
  return `${Math.round(seconds / 3600)}h`;
};

// Each agent followed by its helpers, indented under it (D51). A helper whose agent's row was trimmed stands alone.
function nested(rows) {
  const shown = new Set(rows.map((a) => a.index));
  const under = (parent) => rows.filter((a) => (shown.has(a.parent) ? a.parent : null) === parent).flatMap((a) => [a, ...under(a.index)]);
  return under(null);
}

function renderRun(view) {
  const lines = [`${view.runId}  ${view.name}  ${view.status}`];
  if (view.error) lines.push(`error: ${view.error}`);
  for (const p of view.phases) lines.push(`phase ${p.state.padEnd(7)} ${p.title}`);
  if (view.amend) {
    const { id, at, latched, running, held } = view.amend;
    const gate = latched ? `${running} running to finish, ${held} held` : `waiting for phase "${at}"`;
    lines.push(`amend ${id}: ${gate}; then it carries on with ${view.amend.script}`);
  }
  for (const a of nested(view.agents)) {
    const moves = a.moves?.length ? `moved ${a.moves.length}x: ${a.moves.map((m) => m.from).join(', ')}` : null;
    // The model that ran, else the one asked for, and its tokens as D51 counts them: as the panel shows them.
    const extra = [a.ranModel ?? a.model, a.tokens != null && `${a.tokens} tokens`, a.account, moves, a.blockedKind && `blocked:${a.blockedKind}`, a.permission || (a.statusMsg && a.error?.startsWith(a.statusMsg)) ? null : a.statusMsg, a.worktree, a.error].filter(Boolean).join('  ');
    const indent = '  '.repeat(Math.max(0, (a.depth ?? 1) - 1));
    lines.push(`${String(a.index).padStart(4)} ${indent}${a.state.padEnd(9)} ${a.runner.padEnd(7)} #${a.attempt} ${a.label}${extra ? `  ${extra}` : ''}`);
    // A permission prompt it waits on (D56): what it asks to run and why, so the lead can judge without its screen.
    if (a.permission) {
      const p = a.permission;
      lines.push(`     ${indent}  asks to run${p.tool ? ` (${p.tool})` : ''}: ${p.command.split('\n').join('\n     ' + indent + '    ')}`);
      if (p.reason) lines.push(`     ${indent}  reason: ${p.reason}`);
      lines.push(`     ${indent}  answer: fleet approve ${view.runId} ${a.index}  |  fleet deny ${view.runId} ${a.index} "<what to do instead>"`);
    }
  }
  for (const l of view.logs.slice(-10)) lines.push(`log: ${l.message}`);
  if (view.resultPreview) lines.push(`result: ${view.resultPreview}`);
  if (view.end.state !== 'pending') lines.push(`end: ${view.end.state}${view.end.reason ? ` (${view.end.reason})` : ''}`);
  lines.push(`run dir: ${view.runDir}`);
  return lines.join('\n');
}

// A summary a person reads in a few seconds. Longer is kept, with a note to the lead that wrote it.
const SUMMARY_SOFT = 400;

// The lead's plain answer to the person's request, which the panel shows as the run's result.
// The end message names its launch (--launch, its engine's terminal): a lead still answering the end of
// an earlier launch after a resume would otherwise put that launch's answer on the resumed run.
async function cmdSummary(argv) {
  const o = args(argv, 'summary');
  const runDir = runDirOf(o._[0]);
  const text = o._[1].trim();
  if (!text) fail('fleet summary: the summary is empty');
  const launch = readJson(join(runDir, 'run.json')).engineTerminal ?? null;
  if (o.launch !== undefined && o.launch !== launch) fail(`fleet summary: run ${o._[0]} was resumed after the launch this summary answers (${o.launch}), so it was not kept. Write one when the resumed run's <fleet:end> arrives.`);
  writeJsonAtomic(join(runDir, 'summary.json'), { text, at: Date.now(), by: process.env.HC_TERMINAL_ID ?? null, launch });
  const sentences = text.split(/[.!?](\s|$)/).filter((s) => s.trim()).length;
  const long = text.length > SUMMARY_SOFT || sentences > 4;
  if (long) process.stderr.write(`fleet summary: kept, but it is ${text.length} characters and ${sentences} sentences. The panel summary should be a few short sentences: the answer to the request and the details that matter.\n`);
  if (o.json) printJson({ ok: true, runId: o._[0], length: text.length, long });
}

function cmdStatus(argv) {
  const o = args(argv, 'status');
  const view = describe(runDirOf(o._[0]));
  if (o.json) printJson(view);
  else process.stdout.write(`${renderRun(view)}\n`);
}

function projectRoot(cwd) {
  try {
    return execFileSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return cwd;
  }
}

function cmdLs(argv) {
  const o = args(argv, 'ls');
  const root = projectRoot(process.cwd());
  const runs = existsSync(runsRoot()) ? readdirSync(runsRoot()) : [];
  const since = o.since === undefined ? null : Number(o.since);
  if (since !== null && !Number.isFinite(since)) fail('fleet ls: --since takes a time in ms since 1970');
  const rows = [];
  for (const id of runs) {
    const dir = join(runsRoot(), id);
    // --since (2026-12-14, for the panel): a run's folder changes when its state is written, so an older folder with no
    // engine lock is a run that has not changed since; only a stat, so thousands of old runs cost little.
    if (since !== null && !existsSync(join(dir, 'lock')) && (statSync(dir, { throwIfNoEntry: false })?.mtimeMs ?? 0) < since) continue;
    if (!existsSync(join(dir, 'run.json'))) continue;
    const view = describe(dir);
    if (!o.all && view.cwd !== root && !view.cwd.startsWith(`${root}/`)) continue;
    rows.push({
      runId: id, name: view.name, status: view.status, engineAlive: view.engineAlive, startedAt: view.startedAt,
      endedAt: view.endedAt, cwd: view.cwd, agents: view.agents.length, end: view.end.state,
    });
  }
  rows.sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0));
  if (o.json) return printJson(rows);
  for (const r of rows) process.stdout.write(`${r.runId}  ${r.status.padEnd(9)} ${String(r.agents).padStart(4)} agents  ${age(r.startedAt).padStart(4)} ago  ${r.name}  ${r.cwd}\n`);
}

async function cmdClean(argv) {
  const o = args(argv, 'clean');
  const runIds = o._[0] ? [basename(runDirOf(o._[0]))] : null;
  let repo = null;
  if (!runIds && !o.all) {
    repo = await repoOf(process.cwd());
    if (!repo) fail('fleet clean: this folder is not in a git repository; name a run, or use --all');
  }
  for (const id of runIds ?? []) undoLostResume(join(runsRoot(), id));
  const results = await sweepRuns({ repo, runIds, dryRun: Boolean(o['dry-run']), logKept: true });
  const rows = results.flatMap((r) => r.outcomes.filter((x) => x.action !== 'gone').map((x) => ({ runId: r.runId, index: x.index, label: x.label, worktree: x.worktree, branch: x.branch, action: x.action, reason: x.reason })));
  const skipped = results.filter((r) => r.skipped).map((r) => ({ runId: r.runId, reason: r.skipped }));
  if (o.json) return printJson({ dryRun: Boolean(o['dry-run']), removed: rows.filter((x) => x.action !== 'kept'), kept: rows.filter((x) => x.action === 'kept'), skipped });
  if (!rows.length && !skipped.length) return process.stdout.write('nothing to clean: no finished run here names a worktree\n');
  for (const x of rows) process.stdout.write(`${x.action.padEnd(12)} ${x.runId} ${x.label}  ${x.worktree} (${x.branch}): ${x.reason}\n`);
  for (const x of skipped) process.stdout.write(`${'skipped'.padEnd(12)} ${x.runId}: ${x.reason}\n`);
}

async function cmdPrune(argv) {
  const o = args(argv, 'prune');
  const days = o.days === undefined ? RETENTION_DAYS : Number(o.days);
  if ((o.days !== undefined && !/^\d+$/.test(o.days)) || !Number.isSafeInteger(days)) fail('--days must be a non-negative whole number');
  const result = await pruneRuns({ days, dryRun: Boolean(o['dry-run']) });
  if (o.json) printJson(result);
  else {
    process.stdout.write(`${pruneSummary(result)}\n`);
    for (const line of keptWorktrees(result.runs)) process.stdout.write(`${line}\n`);
    for (const { runId, reason } of result.errors) process.stderr.write(`fleet prune: ${runId}: ${reason}\n`);
  }
  if (result.errors.length) process.exitCode = 1;
}

async function cmdWatch(argv) {
  const o = args(argv, 'watch');
  const runDir = runDirOf(o._[0]);
  let last = '';
  for (;;) {
    const view = describe(runDir);
    const text = renderRun(view);
    if (text !== last) {
      last = text;
      process.stdout.write(process.stdout.isTTY ? `\x1b[H\x1b[2J${text}\n` : `${text}\n\n`);
    }
    if (view.status !== 'running') return;
    await sleep(500);
  }
}

function cmdResult(argv) {
  const o = args(argv, 'result');
  const runDir = runDirOf(o._[0]);
  undoLostResume(runDir);
  const result = readJson(join(runDir, 'result.json'));
  if (!result) fail(`run ${o._[0]} has no result yet. See: fleet status ${o._[0]}`);
  if (result.value !== null) process.stdout.write(`${typeof result.value === 'string' ? result.value : JSON.stringify(result.value, null, 2)}\n`);
  if (result.status !== 'completed') {
    process.stderr.write(`${result.status}${result.error ? `: ${result.error}` : ''}\n`);
    process.exitCode = 1;
  }
}

const appendControl = (runDir, op) => appendFileSync(join(runDir, 'control.jsonl'), `${JSON.stringify(op)}\n`);

async function cmdStop(argv) {
  const o = args(argv, 'stop');
  const runDir = runDirOf(o._[0]);
  // Once the outcome is written there is nothing left to stop: the engine is only telling the lead, and
  // killing it then can make the watcher type the same end message again.
  // A resume that died before its engine started is put back first: its run.json names no engine to wait for.
  const ended = () => {
    undoLostResume(runDir);
    return engineLost(runDir) || existsSync(join(runDir, 'result.json'));
  };
  // The watcher normally has this done already. With --keep-agents nothing else ends these.
  if (engineLost(runDir)) await sweep(runDir, readJson(join(runDir, 'run.json')).engineTerminal);
  if (!ended()) {
    // Also covers a stop right after launch: the engine reads this file before it runs the script.
    appendControl(runDir, { op: 'stop' });
    // The engine ends agents itself. If its loop does not answer (a script spinning) hc kill reaches it
    // with signals, then SIGKILL, every 5 s of waiting, since a wedged hc is given up on after a while.
    for (let waited = 0; !ended(); waited += 100) {
      const engine = readJson(join(runDir, 'run.json')).engineTerminal;
      // Null only while a launch is still waiting for its engine, which then reads the stop or is reported.
      if (waited > 0 && waited % 5000 === 0 && engine) await hc(['kill', engine], { limitMs: CONTROL_LIMIT_MS }).catch(() => {});
      await sleep(100);
    }
  }
  const { status } = describe(runDir);
  if (o.json) printJson({ runId: o._[0], status });
  else process.stdout.write(`${o._[0]} ${status}\n`);
}

// The person's request sent again, as the lead first got it: `/fleet <request>` to a Claude Code lead,
// `$fleet <request>` to a Codex one, submitted. The lead writes and runs a fresh workflow; the old script
// is not run again. Nothing is typed into a terminal that may be a shell (notTypable).
async function cmdRerun(argv) {
  const o = args(argv, 'rerun');
  const id = o._[0];
  const run = readJson(join(runDirOf(id), 'run.json'));
  const refuse = (why) => fail(`cannot re-run ${id}: ${why}`);
  if (!run.request) refuse('it has no recorded request (it was started without --request)');
  if (!run.lead) refuse('it has no lead terminal to type into');
  const record = await hcJson(['get', run.lead]).catch((e) => {
    if (e.kind === 'not_found') refuse(`its lead terminal ${run.lead} is gone`);
    throw e;
  });
  if (record.state !== 'live') refuse(`its lead terminal ${run.lead} has finished`);
  const config = loadConfig(run.configPath, (message) => console.error(message));
  const why = notTypable(record, config);
  if (why) refuse(why);
  const vendor = terminalVendor(record, config);
  if (!vendor) refuse(`the lead terminal ${run.lead} runs ${record.foreground?.name ?? 'a program'}, not Claude Code, Codex, agy or muse, so nothing was typed into it`);
  const waiting = () => refuse(`its lead ${run.lead} is waiting for an answer. Answer it, then re-run`);
  // hc send refuses a blocked program, but hc keys does not, and a key could answer its dialog.
  if (record.status?.state === 'blocked') waiting();
  // agy and muse take a skill as /<name> in their input box, which loads its text into that message; named in words
  // it is not loaded. Using /fleet keeps agy's native /swarm available.
  const prefix = vendor === 'codex' ? '$fleet ' : '/fleet ';
  // muse, like Claude Code, reads a pasted request of many lines as plain text even with /fleet first (measured, 1.4.15).
  const typed = vendor === 'claude' || vendor === 'muse';
  // Sent as from no terminal: run from another agent's terminal (one that reports status), hc wraps a send
  // in its <hc from=...> tag (measured, hc 0.1.19), and the lead would no longer see /fleet or $fleet first.
  delete process.env.HC_TERMINAL_ID;
  if (typed) {
    // Claude Code folds a long paste (10 lines, 1,566 characters) into "[Pasted text]" and submits it as plain
    // text, so /fleet at its start is not a command and the skill does not load (measured, 2.1.318). Typed as
    // keys, the command stays a command and the pasted request becomes its arguments, whole.
    await hc(['keys', run.lead, ...'/fleet'.split(''), 'space']);
    // From here `/fleet ` sits in the input box, where it would start the skill with the person's next
    // message. So its request goes after it whatever happens meanwhile: a lead that has turned blocked is
    // waited out, as for the end message, and only a lead that can take no text at all ends it.
    const outcome = await sendToLead(run.lead, () => run.request, () => true, { config });
    if (outcome.state !== 'delivered') fail(`cannot re-run ${id}: the request was not sent (${outcome.reason}), but "/fleet " was typed into ${run.lead} and is still in its input box: clear it before typing there`);
  } else {
    // hc pastes the text in one bracketed paste and then presses Enter once, so a request of several lines is one message.
    await hc(['send', run.lead, `${prefix}${run.request}`]).catch((e) => {
      if (e.kind === 'blocked') waiting();
      throw e;
    });
  }
  const text = `${prefix}${run.request}`;
  if (o.json) printJson({ runId: id, lead: run.lead, vendor, text });
  else process.stdout.write(`${id}: sent to ${run.lead} (${{ codex: 'Codex', claude: 'Claude Code' }[vendor] ?? vendor})\n`);
}

function cmdAgentOp(op, argv) {
  const o = args(argv, op);
  const runDir = runDirOf(o._[0]);
  const index = Number(o._[1]);
  if (!Number.isInteger(index) || index < 0) fail(`not an agent index: ${o._[1]}`);
  const view = describe(runDir);
  if (!view.engineAlive) fail(`run ${o._[0]} is not running`);
  const row = view.agents.find((a) => a.index === index);
  if (!row) fail(`run ${o._[0]} has no agent ${index}`);
  if (TERMINAL_STATES.includes(row.state)) fail(`agent ${index} is already ${row.state}`);
  if (op === 'retry' && row.state === 'queued') fail(`agent ${index} is queued and has not started; nothing to retry`);
  appendControl(runDir, { op, index });
  printJson({ runId: o._[0], index, op });
}

// The lead's answer to a permission prompt an agent is waiting on (D56): `fleet approve <run> <index>` picks Yes
// once, `fleet deny <run> <index> [reason]` picks No and passes the reason to the agent, which carries on. Only a
// prompt fleet recognised on that agent's screen is answered; the engine checks again that it is still the same
// prompt before any key, and says what happened when it is not. Names and arguments are kept stable, since a
// person may allow these two commands by rule.
const ANSWER_WAIT_MS = 30000;
async function cmdAnswer(op, argv) {
  const o = args(argv, op);
  const [id, given, ...words] = o._;
  const runDir = runDirOf(id);
  const index = Number(given);
  if (!Number.isInteger(index) || index < 0) fail(`not an agent index: ${given}`);
  const view = describe(runDir);
  if (!view.engineAlive) fail(`run ${id} is not running, so nothing was ${op === 'approve' ? 'approved' : 'refused'}`);
  const row = view.agents.find((a) => a.index === index);
  if (!row) fail(`run ${id} has no agent ${index}`);
  const pending = row.permission;
  if (!pending) {
    const last = row.lastPermission;
    fail(last ? `agent ${index} is not waiting on a permission prompt any more: ${last.outcome} (${last.command.split('\n')[0].slice(0, 120)})`
      : row.state === 'blocked' ? `agent ${index} is blocked on something fleet does not recognise as a permission prompt, so it answers nothing there. Look at it: hc read ${row.terminal}`
        : `agent ${index} is not waiting on a permission prompt (it is ${row.state})`);
  }
  const reply = randomBytes(8).toString('hex');
  const answers = join(runDir, 'answers');
  mkdirSync(answers, { recursive: true });
  appendControl(runDir, { op, index, id: pending.id, reply, ...(op === 'deny' ? { reason: words.join(' ').trim() || null } : {}) });
  const file = join(answers, `${reply}.json`);
  for (let waited = 0; waited < ANSWER_WAIT_MS; waited += 100) {
    const answer = readJson(file);
    if (answer) {
      rmSync(file, { force: true });
      if (!answer.ok) fail(answer.error);
      if (o.json) printJson({ runId: id, index, op, command: pending.command });
      else process.stdout.write(`${answer.message}\n`);
      return;
    }
    if (!engineHeld(runDir)) fail(`run ${id} ended before it answered; nothing was ${op === 'approve' ? 'approved' : 'refused'}`);
    await sleep(100);
  }
  fail(`the engine of run ${id} has not answered in ${ANSWER_WAIT_MS / 1000} s; see fleet status ${id}`);
}

// fleet amend (D147): checked here against what the run has started, then handed to the engine, which holds new
// agents, waits for the running ones and resumes the run on the new script. The engine checks it again at the hand-over.
const AMEND_WAIT_MS = 30000;
const amendStatusOf = (runDir, id) => readJson(join(runDir, 'amend', `${id}.status.json`));
// The script phases a run has acted on, as the engine counts them: an agent of it started, or taken from the cache.
const startedPhasesOf = (view) => [...new Set(view.agents.filter((a) => a.parent === undefined && a.state !== 'queued' && a.phase).map((a) => a.phase))];

async function cmdAmend(argv) {
  const o = args(argv, 'amend');
  const id = o._[0];
  const runDir = runDirOf(id);
  const view = describe(runDir);
  if (o.cancel) {
    if (o.script || o.at || o.force) fail('--cancel takes no other option');
    if (!view.engineAlive) fail(`run ${id} is not running`);
    if (!view.amend) fail(`run ${id} has no amend waiting`);
    appendControl(runDir, { op: 'amend-cancel', id: view.amend.id });
    for (let waited = 0; waited < AMEND_WAIT_MS; waited += 100) {
      const status = amendStatusOf(runDir, view.amend.id);
      if (status && status.state !== 'waiting') {
        if (o.json) printJson({ runId: id, amend: view.amend.id, ...status });
        else process.stdout.write(`${id}: amend ${view.amend.id} ${status.state}${status.reason ? `: ${status.reason}` : ''}\n`);
        return;
      }
      await sleep(100);
    }
    fail(`the engine of run ${id} has not answered in ${AMEND_WAIT_MS / 1000} s; see ${PROG} status ${id}`);
  }
  if (!o.script) fail(`--script is required (${PROG} script ${id} --edit-copy makes a copy of the running script to edit)`);
  if (!view.engineAlive) fail(`run ${id} is not running, so there is nothing to hand over. Change it with: ${PROG} resume ${id} --script ${o.script}`);
  if (view.amend) fail(`run ${id} already has amend ${view.amend.id} waiting. Withdraw it first: ${PROG} amend ${id} --cancel`);
  const path = resolve(o.script);
  if (!existsSync(path)) fail(`no such script: ${path}`);
  const source = readFileSync(path, 'utf8');
  const meta = checkScript(source);
  const oldSource = readFileSync(join(runDir, 'script.js'), 'utf8');
  const started = startedPhasesOf(view);
  const at = o.at ?? null;
  if (at !== null) {
    if (started.includes(at)) fail(`phase "${at}" has already started, so it cannot be the hand-over point. Leave out --at to hand over as soon as the running agents finish`);
    if (!phaseCalls(oldSource).includes(at)) fail(`the running script never calls phase('${at}'), so it cannot hand over there; its phases: ${phaseCalls(oldSource).join(', ') || 'none'}`);
  }
  const prefix = amendPrefix(oldSource, source, { started, at });
  const doneAgents = view.agents.filter((a) => a.parent === undefined && (a.state === 'done' || a.state === 'cached')).length;
  if (!prefix.ok && !o.force) {
    fail([
      `amend refused: ${prefix.why}${prefix.line ? ` (line ${prefix.line} of ${path})` : ''}.`,
      `Started phases: ${started.join(', ') || 'none'}. With --force it runs anyway, and an agent whose key the change reaches runs again, with every one after it on its lane (up to ${doneAgents} finished agent${doneAgents === 1 ? '' : 's'}).`,
    ].join('\n'));
  }
  const sha = createHash('sha256').update(source).digest('hex');
  const amendId = `${sha.slice(0, 12)}${randomBytes(4).toString('hex')}`;
  const dir = join(runDir, 'amend');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const copy = join(dir, `${amendId}.js`);
  writeFileSync(copy, source, { mode: 0o600 });
  appendControl(runDir, { op: 'amend', id: amendId, script: copy, sha, at, force: Boolean(o.force) });
  // The engine answers at once with waiting or refused; with --wait, also with how it ended.
  let status = null;
  const settled = (s) => s && !['waiting', 'handing-over'].includes(s.state);
  for (let waited = 0; ; waited += 100) {
    status = amendStatusOf(runDir, amendId);
    if (o.wait ? settled(status) : status) break;
    if (!o.wait && waited >= AMEND_WAIT_MS) fail(`the engine of run ${id} has not taken amend ${amendId} in ${AMEND_WAIT_MS / 1000} s; see ${PROG} status ${id}`);
    // With --wait, a run that ended (and no engine took it over) has nothing left to hand over.
    if (o.wait && !engineHeld(runDir) && !status?.state?.startsWith('hand') && existsSync(join(runDir, 'result.json'))) {
      status = amendStatusOf(runDir, amendId) ?? { state: 'dropped', reason: 'the run ended first' };
      break;
    }
    await sleep(100);
  }
  const out = { runId: id, amend: amendId, script: copy, name: meta.name, boundary: prefix.boundary, forced: !prefix.ok, at, ...status };
  if (o.json) printJson(out);
  else {
    const where = prefix.boundary ? `from phase "${prefix.boundary}"` : 'with no phase left unstarted';
    process.stdout.write(`${id}: amend ${amendId} ${status.state}${status.reason ? `: ${status.reason}` : ''} (${where}${!prefix.ok ? ', forced' : ''})\n`);
  }
  if (['refused', 'failed', 'dropped'].includes(status.state)) process.exitCode = 1;
}

function cmdScript(argv) {
  const o = args(argv, 'script');
  const runDir = runDirOf(o._[0]);
  const path = join(runDir, 'script.js');
  if (!o['edit-copy']) return process.stdout.write(`${path}\n`);
  const dir = join(runDir, 'amend');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const draft = join(dir, 'draft.js');
  if (existsSync(draft)) fail(`${draft} exists: edit it, or remove it for a fresh copy`);
  copyFileSync(path, draft);
  process.stdout.write(`${draft}\n`);
}

// Worker side: deliver the result. Everything it prints is read by the agent that called it.
function cmdReturn(argv) {
  const o = args(argv, 'return');
  const [runDir, call, attempt] = ['RUN_DIR', 'CALL', 'ATTEMPT'].map((name) => fleetEnv(name));
  if (!runDir || !call || !attempt) fail('fleet return works only from inside a workflow agent (FLEET_RUN_DIR, FLEET_CALL and FLEET_ATTEMPT are required)');
  const dir = join(runDir, 'agents', call);
  const schema = readJson(join(dir, 'schema.json'));
  // A final return stands for its attempt (D67): a command that delivers for the agent can mark its result so the agent's own
  // later return, by mistake or by hand, cannot replace it. Without --final a later valid return still replaces an earlier one.
  const resultPath = join(dir, 'result.json');
  const prior = readJson(resultPath);
  if (prior?.final && prior.attempt === Number(attempt)) {
    fail('A final result is already recorded for this attempt, and it stands. This return was not recorded. Stop now.');
  }
  const input = readFileSync(0, 'utf8');
  const write = (kind, value) => {
    // A readOnly agent's commands run in the lock (D168). Should a Claude Code stop using it, the run says so.
    const unlocked = process.env.FLEET_READ_ONLY_DIR && !process.env.FLEET_READ_ONLY_LOCK;
    writeJsonAtomic(resultPath, { attempt: Number(attempt), kind, value, ...(o.final ? { final: true } : {}), ...(unlocked ? { unlocked: true } : {}) });
    process.stdout.write('Result recorded. You can stop now.\n');
  };

  if (!schema) {
    const text = input.replace(/\n+$/, '');
    if (!text) fail('stdin was empty. Pipe your result into this command.');
    return write('text', text);
  }

  const invalidPath = join(dir, 'invalid');
  const failures = existsSync(invalidPath) ? readFileSync(invalidPath, 'utf8').split('\n').filter(Boolean).length : 0;
  if (failures >= MAX_INVALID) fail(`${MAX_INVALID} invalid returns: this agent has been failed. Stop.`);
  const reject = (why) => {
    appendFileSync(invalidPath, `${JSON.stringify(why)}\n`);
    // Keep the executable the worker was allowed to call, including Node's path for agy (D83).
    fail(`${why}\nInvalid return ${failures + 1} of ${MAX_INVALID}. Fix it and call: ${fleetCommand(process.argv0.includes('/') ? 'agy' : '', process.argv[1])} return --json`);
  };
  if (!o.json) reject('this agent must return JSON: call with --json and the object on stdin');
  let value;
  try {
    value = JSON.parse(input);
  } catch (e) {
    reject(`stdin is not JSON: ${e.message}`);
  }
  const validate = compileSchema(schema);
  if (!validate(value)) {
    reject(`the object does not match the schema:\n${validate.errors.map((e) => `  ${e.instancePath || '/'} ${e.message}`).join('\n')}`);
  }
  write('json', value);
}

// Worker side: ask a helper and wait for its answer (D51). Like `fleet return` it only writes in the agent's
// own folder, so it works inside Codex's sandbox and a read-only agent's; the engine watches that folder,
// decides whether a helper may start, and writes the answer beside the request. Asking the same question
// again finds the same helper, so a command cut off by a shell's time limit loses nothing.
async function cmdHelper(argv) {
  const o = args(argv, 'helper');
  const [runDir, call, attempt] = ['RUN_DIR', 'CALL', 'ATTEMPT'].map((name) => fleetEnv(name));
  if (!runDir || !call || !attempt) fail('fleet helper works only from inside a workflow agent (FLEET_RUN_DIR, FLEET_CALL and FLEET_ATTEMPT are required)');
  if (o.effort !== undefined && !EFFORTS.claude.includes(o.effort)) fail(`unknown effort "${o.effort}". Use one of ${EFFORTS.claude.join(', ')}, or leave it out.`);
  const prompt = readFileSync(0, 'utf8').trim();
  if (!prompt) fail('stdin was empty. Put your question on stdin.');
  const effort = o.effort ?? null;
  const id = helperId(prompt, effort);
  const dir = join(runDir, 'agents', call);
  const answerPath = join(dir, `helper-${id}.answer.json`);
  if (!readJson(answerPath)) writeJsonAtomic(join(dir, `helper-${id}.json`), { prompt, effort, attempt: Number(attempt), at: Date.now() });
  // Touched every second while this waits: the engine pauses the agent's stall timers only while it is fresh (D54).
  const waitPath = join(dir, `helper-${id}.wait`);
  let answer;
  for (let beat = 0; !(answer = readJson(answerPath)); beat++) {
    if (beat % 4 === 0) {
      try {
        writeFileSync(waitPath, '');
      } catch {}
    }
    await sleep(250);
  }
  rmSync(waitPath, { force: true });
  if (answer.status === 'done') {
    if (answer.flagged) process.stderr.write(`fleet helper: flagged: ${answer.flagged}\n`);
    process.stdout.write(`${typeof answer.value === 'string' ? answer.value : JSON.stringify(answer.value)}\n`);
    return;
  }
  if (answer.status === 'refused') fail(`no helper started: ${answer.error}`);
  fail(`no answer, because the helper ${answer.status === 'skipped' ? 'was skipped' : 'failed'}: ${answer.error}. Do that part yourself.`);
}

// Worker side, run by a Claude agent's PermissionRequest hook (D127; only with runners.<name>.permissionHook), as
// `fleet permission-hook <permissionWaitMs>`, the run's own wait as its launch was given it. It hands the request to the
// engine and prints the lead's answer in the hook's shape. The request goes in the agent's own folder, which the engine
// watches, written new and renamed in without following a link; it names this process (pid and start), so the engine
// knows while the hook lives. The engine joins it to the prompt it read off the screen, and the lead's answer comes back
// in the run folder, bound to this request's id, its launch and the exact command the lead saw, which is checked against
// this hook's own event before it says anything. The decision is written to stdout, synchronously, before the ack
// (`<call>-<id>.done`), so the engine counts an answer as given only once Claude Code has it. That guards against
// mistakes, not a hostile agent: one with no sandbox runs as the same user and can write there too (D127). Anything
// else (no run, input it cannot read, no answer in time, an answer not for this request, a retirement, a signal) prints
// nothing, writes no ack and exits 0: the vendor's own dialog stays, and fleet answers it with keys as before.
async function cmdPermissionHook(argv = []) {
  const [runDir, call, attempt] = ['RUN_DIR', 'CALL', 'ATTEMPT'].map((name) => fleetEnv(name));
  if (!runDir || !call || !attempt) return;
  const id = randomBytes(16).toString('hex');
  const dir = join(runDir, 'agents', call);
  const answerPath = join(runDir, 'permission-answers', `${call}-${id}.json`);
  const takenPath = `${answerPath}.taken`;
  const end = () => {
    try {
      inOwnDir(dir, (at) => rmSync(join(at, `permission-${id}.json`), { force: true }));
    } catch {}
    rmSync(answerPath, { force: true });
    rmSync(takenPath, { force: true });
  };
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
    process.on(signal, () => {
      end();
      process.exit(0);
    });
  }
  try {
    const event = JSON.parse(readFileSync(0, 'utf8'));
    const asked = hookAsked(event);
    if (!asked) return;
    const waitMs = Number(argv[0]) > 0 ? Number(argv[0]) : loadConfig().recovery.permissionWaitMs;
    const until = Date.now() + waitMs + 30000;
    const terminal = process.env.HC_TERMINAL_ID ?? null;
    writeOwn(dir, `permission-${id}.json`, JSON.stringify({ attempt: Number(attempt), terminal, at: Date.now(), pid: process.pid, start: processStart(process.pid), event }));
    while (Date.now() < until) {
      // Taken by moving it away, so the engine, which takes back an answer the same way, never has it too.
      let answer = null;
      try {
        renameSync(answerPath, takenPath);
        answer = readJson(takenPath);
        rmSync(takenPath, { force: true });
      } catch {}
      if (answer) {
        const ours = answer.id === id && answer.attempt === Number(attempt) && answer.terminal === terminal && typeof answer.command === 'string' && hookFits({ tool: answer.tool, exact: answer.command }, asked);
        if (ours && (answer.behavior === 'allow' || answer.behavior === 'deny')) {
          const decision = answer.behavior === 'allow' ? { behavior: 'allow' } : { behavior: 'deny', message: String(answer.message ?? '') };
          writeSync(1, `${JSON.stringify({ hookSpecificOutput: { hookEventName: event.hook_event_name ?? 'PermissionRequest', decision } })}\n`);
          writeJsonAtomic(join(runDir, 'permission-answers', `${call}-${id}.done`), { id, behavior: answer.behavior });
        }
        return;
      }
      await sleep(250);
    }
  } catch {
    // Silent by design: the vendor's dialog takes over.
  } finally {
    end();
  }
}

function cmdSave(argv) {
  const o = args(argv, 'save');
  if (o.user && o.project) fail('pass --user or --project, not both');
  const runDir = runDirOf(o._[0]);
  const saved = saveWorkflow(readFileSync(join(runDir, 'script.js'), 'utf8'), {
    name: o.name,
    project: Boolean(o.project),
    cwd: process.cwd(),
    force: Boolean(o.force),
  });
  printJson(saved);
}

function cmdSaved(argv) {
  const o = args(argv, 'saved');
  const listing = listSaved(process.cwd());
  if (o.json) {
    const workflows = listing.workflows.map(({ originalName, ...workflow }) => workflow);
    return printJson({ workflows, broken: listing.broken });
  }
  for (const w of listing.workflows) {
    const flag = w.stemDiffers ? `  (file stem: ${w.stemDiffers})` : '';
    process.stdout.write(`${w.name}  [${w.source}]  ${w.description}${flag}\n    ${w.path}\n`);
  }
  for (const b of listing.broken) process.stdout.write(`${b.name}  [${b.source}]  BROKEN: ${b.error}\n    ${b.path}\n`);
}

function cmdCheck(argv) {
  const o = args(argv, 'check');
  const path = resolve(o._[0]);
  if (!existsSync(path)) fail(`no such script: ${path}`);
  const source = readFileSync(path, 'utf8');
  const meta = checkScript(source);
  const flagged = unknownModels(source);
  // The catalog's flags, one line per message, first, and the models named that have a newer one of their line (D132);
  // then pointers to the picks and pages this script needs (D118).
  // All of it is advice on stderr, after the script passed, in one bound; never a refusal. stdout keeps every flag.
  let items = [...catalogItems(flagged), ...catalogItems(keptModels(source))];
  let failed = null;
  try {
    const catalog = readModelCatalog();
    items = [...items, ...adviseScript(source, { lead: leadProgram(), picks: shownPicks(readPicks(), catalog), catalog })];
  } catch (e) {
    failed = e.message;
  }
  process.stderr.write(renderAdvice(items, { limit: o.all ? null : ADVICE_BYTES, path: o._[0] }));
  if (failed) process.stderr.write(`fleet check: no advice this time (${failed})\n`);
  printJson({ ok: true, name: meta.name, description: meta.description, whenToUse: meta.whenToUse ?? null, phases: meta.phases ?? [], ...(flagged.length ? { flagged } : {}) });
}

// The flagged: lines for the literal agent() models in a script that its runner's catalog does not have (D89).
export function unknownModels(source) {
  const catalog = readModelCatalog();
  if (!catalog) return [];
  return scanAgentModels(source).flatMap(({ line, runner, model }) => {
    const flag = modelFlag(catalog, runner ?? vendorOfModel(model), model);
    return flag ? `line ${line}: ${flag}` : [];
  });
}

// The literal agent() models that have a newer model of their line: kept as named, and said (D132).
export function keptModels(source) {
  const catalog = readModelCatalog();
  if (!catalog) return [];
  return scanAgentModels(source).flatMap(({ line, runner, model }) => {
    const newer = successorOf(catalog, runner ?? vendorOfModel(model), model);
    return newer ? `line ${line}: ${keptNote(newer)}` : [];
  });
}

// Where fleet keeps things, so a UI never has to guess XDG_STATE_HOME or the config path.
function cmdPaths(argv) {
  const o = args(argv, 'paths');
  const paths = { runs: runsRoot(), activity: activityRoot(), config: configPath(), version: VERSION };
  if (o.json) return printJson(paths);
  process.stdout.write(`runs    ${paths.runs}\nconfig  ${paths.config}\n`);
}

// What fleet offers by default: unlisted and removed models, and agy's Claude and GPT models, are for --all.
const offeredModel = (runner, id, m) => m.listed !== false && !m.removed && !(runner === 'agy' && AGY_REFUSED.test(id));

// A model id or a name a CLI accepts for it (opus, a dated id) as {runner, id, entry}, or null.
function catalogEntry(catalog, name) {
  for (const runner of RUNNERS) {
    const models = catalog?.runners?.[runner]?.models ?? {};
    if (models[name]) return { runner, id: name, entry: models[name] };
    const found = Object.entries(models).find(([, m]) => m.accepts?.includes(name));
    if (found) return { runner, id: found[0], entry: found[1] };
  }
  return null;
}

// A model research file a lookup needs, or a failure that says how to make it (D104).
function needData(value, path, how) {
  if (!value) fail(`${path} is missing; ${how}`);
  return value;
}
const MAKE_DATA = 'node src/model-data.mjs import (or build) in the fleet checkout makes it';
// The picks as fleet prints and uses them: each moved to the newest model of its line, with that model's own cell where
// the data has one (D132). Without the measures, every moved pick reads unmeasured.
function shownPicks(picks, catalog = readModelCatalog()) {
  let doc = null;
  try {
    doc = readMeasures();
  } catch {}
  return currentPicks(picks, catalog, doc);
}
const measuresNeeded = () => needData(readMeasures(), join(modelsDir(), 'measures.json'), MAKE_DATA);
const boardsNeeded = () => needData(boardsFile(), join(modelsDir(), 'boards.json'), 'it is committed with the model data (models/boards.json)');

const num = (v) => (v === null || v === undefined ? '-' : typeof v !== 'number' ? String(v) : Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(4))));
const table = (lines) => {
  const widths = lines[0].map((_, i) => Math.max(...lines.map((l) => String(l[i]).length)));
  return lines.map((l) => `  ${l.map((cell, i) => (i === l.length - 1 ? String(cell) : String(cell).padEnd(widths[i]))).join('  ')}`.trimEnd()).join('\n');
};

// A measured value as the guide prints it (src/model-guide.mjs, PLAN section 4): half up on the absolute value; a
// score with its board's decimals, dollars with two (none from $100), minutes with one under 10 (none from 10).
const fixed = (x, d) => {
  const v = Math.floor(Math.abs(x) * 10 ** d + 0.5 + 1e-9) / 10 ** d;
  return `${x < 0 && v > 0 ? '-' : ''}${v.toFixed(d)}`;
};
const dollars = (c) => `$${fixed(c.cost, c.cost >= 100 ? 0 : 2)}`;
const minutes = (c) => `${fixed(c.minutes, c.minutes >= 10 ? 0 : 1)}m`;
const has = (v) => v !== null && v !== undefined;
// score · dollars · minutes, leaving out an axis the cell does not have.
const values = (c, d = c.decimals ?? 1) => [fixed(c.quality, d), has(c.cost) && dollars(c), has(c.minutes) && minutes(c)].filter(Boolean).join(' · ');
// A step against another cell: "+3.6 for 1.4x $, 1.3x min".
const delta = (step, d = 1) => {
  const points = fixed(step.points, d);
  const times = [['cost', '$'], ['time', 'min']].filter(([k]) => has(step[k])).map(([k, unit]) => `${fixed(step[k], 1)}x ${unit}`);
  return `${points.startsWith('-') ? points : `+${points}`}${times.length ? ` for ${times.join(', ')}` : ''}`;
};
const scores = (c) => `${num(c.q)} ${num(c.e)} ${num(c.s)}`;

// The columns of models/picks.json (PLAN section 4): a cell of the first three without `aside` is a pick.
const PICK_COLUMNS = [['start', 'Start here'], ['stepUp', 'Step up'], ['cheaper', 'Cheaper']];
const picksOf = (kindPicks, col) => (kindPicks?.[col]?.cells ?? []).filter((c) => !c.aside);
const modelFamily = (c) => (c.effort && c.model.endsWith(`-${c.effort}`) ? c.model.slice(0, -c.effort.length - 1) : c.model);
// A pick with its values, its delta over the cell it steps from, and its board, then its reason on the next line.
// A pick moved to a newer model of its line (D132) says whose numbers these are while it has none of its own.
const successorText = (c) => (!c.successorOf ? '' : c.measured ? ` (successor of ${c.successorOf})` : `, unmeasured successor of ${c.successorOf}${c.successorEffort ? ` ${c.successorEffort}` : ''}, its numbers:`);
const pickLines = (c, indent) => [
  `${c.model}${c.effort ? ` ${c.effort}` : ''}${successorText(c)} ${c.board ? `${values(c)}${c.delta && c.vs ? `, ${delta(c.delta, c.decimals ?? 1)} over ${c.vs.model} ${c.vs.effort}` : ''} (${c.board})` : '(no board: not measured on this kind)'}`,
  ...['because', 'despite'].filter((note) => c[note]).map((note) => `${indent}   ${note}: ${c[note]}`),
];
const BOARD_ROLES = ['ladder', 'near', 'spot'];
const ROLE_TEXT = {
  ladder: 'Every effort: this board decides effort.',
  near: 'Not this kind of work: shown for reference, decides nothing.',
  spot: 'Top efforts only: cross-checks the model, says nothing about effort.',
};
const CELLS_NOTE = "score · dollars · minutes are for one benchmark task or run: compare within a board. 'against its medium' is the score gained and the multiple of dollars and minutes. beaten by: that cell is at least as good on every axis and better on one.";

// Rows imported since the picks were last reviewed (picks.json `data`): the picks keep the values they were made with.
function picksBehindData(picks, doc, rest) {
  const now = picks?.data && dataManifest() ? dataState() : null;
  return now && (picks.data.batches < now.batches || picks.data.amendments < now.amendments)
    ? `The picks are of ${picks.asOf}, before the newest rows (data of ${doc.asOf}): their values are as measured then, and ${rest}. /fleet-model-research at depth update reviews them.`
    : null;
}

// fleet models --summary (D97): the two tables of skills/fleet-model-effectiveness-summary/, from the picks, the measures and the catalog.
function modelsSummary(o, catalog) {
  const doc = measuresNeeded();
  const picks = needData(picksFile(), join(modelsDir(), 'picks.json'), 'it is committed with the model data (models/picks.json)');
  const summary = buildSummary(shownPicks(picks, catalog), doc, catalog, { offered: offeredModel, picksBehind: picksBehindData(picks, doc, 'the by-model table is current') });
  if (o.json) return printJson(summary);
  process.stdout.write(renderSummary(summary));
}

// fleet models --kind K (PLAN section 7): the kind's picks, then each board in the order ladder, near, spot, its cells
// grouped by model with efforts in order, each effort against the same model's medium on a ladder board.
function modelsByKind(o, catalog) {
  if (!KINDS.includes(o.kind)) fail(`unknown kind "${o.kind}". Known: ${KINDS.join(', ')}`);
  const doc = measuresNeeded();
  const boardsDoc = boardsNeeded();
  const roles = boardsDoc.kinds?.[o.kind] ?? {};
  const measured = picksFile();
  const measuredPicks = measured?.kinds?.find((k) => k.kind === o.kind) ?? null;
  const picks = measured && shownPicks(measured, catalog);
  const kindPicks = picks?.kinds?.find((k) => k.kind === o.kind) ?? null;
  // By default only the families the guide names (the curve's rows and every pick's) that fleet offers; --all shows the rest.
  const named = picks ? new Set([...(picks.curve?.rows ?? []).map((r) => r.family), ...[...picks.kinds, ...measured.kinds].flatMap((k) => PICK_COLUMNS.flatMap(([col]) => picksOf(k, col).map(modelFamily)))]) : null;
  const shown = (c) => {
    if (o.all) return true;
    const found = catalogEntry(catalog, c.model);
    return (!catalog || Boolean(found && offeredModel(found.runner, found.id, found.entry))) && (!named || named.has(c.family ?? modelFamily(c)));
  };
  const pickKey = (c) => `${c.board}|${c.model}|${c.effort}`;
  // A board cell is a pick as measured: the model the pick was measured on, and its successor's own cell (D132).
  const picked = new Set(PICK_COLUMNS.flatMap(([col]) => [...picksOf(measuredPicks, col), ...picksOf(kindPicks, col)].filter((c) => c.board).map(pickKey)));
  const boards = BOARD_ROLES.flatMap((role) => (roles[role] ?? []).filter((id) => doc.boards[id]).map((id) => {
    const { cells: all, ...board } = doc.boards[id];
    const cells = all.filter(shown).map((c) => ({ ...c, pick: picked.has(pickKey({ ...c, board: id })) }));
    return { id, role, ...board, metrics: boardsDoc.boards?.find((b) => b.id === id) ?? {}, cellCount: all.length, hidden: all.length - cells.length, cells };
  }));
  const fallback = roles.ladder?.length ? null : boardsDoc.fallbackLadder ?? null;
  const picksBehind = picksBehindData(picks, doc, 'the boards below are current');
  // The JSON keeps the picks as measured, picks.json's record; the text shows them as fleet uses them (D132).
  if (o.json) return printJson({ kind: o.kind, asOf: doc.asOf, picksAsOf: picks?.asOf ?? null, picksBehind, picks: measuredPicks, fallback, boards: boards.map(({ metrics, ...b }) => b) });
  const lines = [];
  if (picksBehind) lines.push(picksBehind, '');
  if (kindPicks) {
    // The row as the guide words it, from the renderer `fleet --skill models <kind>` and `fleet check` use (D118), so
    // the roles and their order read the same everywhere; then each pick's cell, as before.
    const row = kindRow(picks, o.kind);
    lines.push(`Picks for ${o.kind} (${join(modelsDir(), 'picks.json')}, data of ${picks.asOf}):`);
    for (const c of row.columns) lines.push(`  ${c.title}: ${c.text ?? `not shown (${c.problem})`}`);
    lines.push(`  Evidence${row.evidence.strength ? `, ${row.evidence.strength}` : ''}: ${row.evidence.text ?? `not shown (${row.evidence.problem})`}`);
    lines.push('Each pick\'s cell:');
    for (const [col, label] of PICK_COLUMNS) {
      const cells = picksOf(kindPicks, col);
      if (!cells.length) lines.push(`  ${label}: none`);
      const indent = ' '.repeat(label.length + 1);
      cells.forEach((c, i) => {
        const [first, ...notes] = pickLines(c, indent);
        lines.push(`  ${i ? indent : `${label}:`} ${first}`, ...notes.map((n) => `  ${n}`));
      });
    }
    const avoid = picksOf(kindPicks, 'avoid');
    lines.push(`  Does not pay: ${avoid.length ? avoid.map((c) => `${c.model} ${c.effort}`).join('; ') : 'none listed'}`);
    lines.push('');
  }
  if (fallback) lines.push(`No board measures ${o.kind} at every effort. Effort is decided on the composite index: fleet models --kind general.`, '');
  for (const b of boards) {
    const per = b.axes.includes('cost') && b.axes.includes('minutes') ? `, dollars and minutes per ${b.per}` : b.axes.includes('cost') ? `, dollars per ${b.per}` : '';
    lines.push(`${b.name} (${b.id}): ${b.what}. ${ROLE_TEXT[b.role]} Score in ${b.unit}${per}. ${b.cellCount} cells.`);
    if (b.caveat) lines.push(`  ${b.caveat}`);
    if (o.scores) {
      const anchors = [
        `Q is tenths of the best ${b.metrics.quality ?? 'score'} (${fixed(b.best, b.decimals)})`,
        has(b.medianCost) ? `E is 5 at the median ${b.metrics.cost ?? 'cost'} ($${fixed(b.medianCost, 2)})` : 'E: no cost measured',
        has(b.medianMinutes) ? `S is 5 at the median ${b.metrics.time ?? 'time'} (${fixed(b.medianMinutes, 1)} min)` : 'S: no time measured',
      ];
      lines.push(`  ${anchors.join('; ')}. One point per doubling.`);
    }
    const ladder = b.role === 'ladder';
    const head = ['model', 'effort', 'score', 'dollars', 'minutes', ...(o.scores ? ['Q E S'] : []), ...(ladder ? ['against its medium'] : []), 'rows (score cost time)', ''];
    const rowsOut = b.cells.map((c) => {
      const vs = c.effort === 'medium' ? '.' : c.step ? delta(c.step, b.decimals) : '-';
      const mark = `${c.pick ? 'pick' : ''}${c.dominatedBy ? ` beaten by ${[c.dominatedBy.model, c.dominatedBy.effort].filter(Boolean).join(' ')}` : ''}`.trim();
      return [c.model, c.effort ?? '-', fixed(c.quality, b.decimals), has(c.cost) ? dollars(c) : '-', has(c.minutes) ? minutes(c) : '-', ...(o.scores ? [scores(c)] : []), ...(ladder ? [vs] : []),
        ['quality', 'cost', 'time'].map((r) => (c.rows[r] ? shortId(c.rows[r]) : '-')).join(' '), mark];
    });
    if (rowsOut.length) lines.push(table([head, ...rowsOut]));
    if (b.hidden) lines.push(`  ${b.hidden} more cell(s), of models the guide does not name or fleet does not offer: --all shows them.`);
    for (const x of b.conflicts) lines.push(`  conflict: ${x.model} ${x.effort ?? '-'} ${x.metric}: ${shortId(x.used)} used, ${shortId(x.other)} differs`);
    lines.push('');
  }
  lines.push(`${CELLS_NOTE} ${o.scores ? 'Q, E and S are 1 to 10 on that board only and choose nothing: compare them within a board, never across boards.' : '--scores adds the 1 to 10 Q E S columns.'}`);
  process.stdout.write(`${lines.join('\n')}\n`);
}

const EFFORT_COLUMNS = ['low', 'medium', 'high', 'xhigh', 'max'];
const LOOKUP_COLUMNS = [['start', 'Start pick for'], ['stepUp', 'Step up for'], ['cheaper', 'Cheaper for'], ['avoid', 'Does not pay for']];

// fleet models <id>: the model's catalog entry, score · $ · min per board and effort with each board's role for each
// kind that lists it, its prices and quota, and the kinds whose picks name it.
function modelLookup(o, catalog) {
  const asked = o._[0];
  const found = catalogEntry(catalog, asked);
  const id = found?.id ?? asked;
  const doc = readMeasures();
  const boardDoc = boardsFile();
  const names = Object.fromEntries((boardDoc?.boards ?? []).map((b) => [b.id, b.name]));
  const boardRoles = (boardId) => Object.entries(boardDoc?.kinds ?? {}).flatMap(([kind, r]) => BOARD_ROLES.filter((role) => r[role]?.includes(boardId)).map((role) => ({ kind, role })));
  const boards = [];
  for (const [boardId, m] of Object.entries(doc?.boards ?? {})) {
    const cells = m.cells.filter((c) => c.model === id);
    if (!cells.length) continue;
    const at = (effort) => cells.find((c) => (c.effort ?? null) === effort) ?? null;
    const other = cells.filter((c) => c.effort && !EFFORT_COLUMNS.includes(c.effort));
    boards.push({ id: boardId, name: m.name ?? names[boardId] ?? boardId, decimals: m.decimals ?? 1, roles: boardRoles(boardId), efforts: Object.fromEntries(EFFORT_COLUMNS.map((e) => [e, at(e)])), noEffort: at(null), other });
  }
  const prices = [];
  if (dataManifest()) {
    for (const r of vendorFactRows()) {
      if (r.model_id === id) prices.push({ id: r.id, short: shortId(r.id), family: r.family, metric: r.metric, value: r.value, unit: r.unit, effort: r.effort ?? null, check: r.check, superseded: Boolean(r.superseded) });
    }
  }
  prices.sort((a, b) => (a.family === 'price' ? 0 : 1) - (b.family === 'price' ? 0 : 1));
  const priceIds = new Set(prices.map((p) => p.id));
  const scheduled = (boardDoc?.scheduled ?? []).filter((s) => s.rows.some((r) => priceIds.has(fullId(r) ?? r)));
  const picks = picksFile();
  const named = Object.fromEntries(LOOKUP_COLUMNS.map(([col]) => [col, (picks?.kinds ?? []).flatMap((k) => picksOf(k, col).filter((c) => c.model === id).map((c) => ({ kind: k.kind, ...c })))]));
  if (!found && !boards.length && !prices.length) fail(`unknown model "${asked}": not in the model catalog and not in the model data. fleet models lists the ids`);
  const entry = found?.entry ?? null;
  if (o.json) return printJson({ model: id, runner: found?.runner ?? null, catalog: entry, asOf: doc?.asOf ?? null, boards, prices, scheduled, picks: picks ? named : null });
  const lines = [];
  lines.push(found ? `${id}  (${found.runner})${found.id !== asked ? `, asked as ${asked}` : ''}` : `${id}  (not in the model catalog)`);
  if (entry) lines.push(describeModel(id, entry, EFFORTS[found.runner]).replace(/^\s+\S+\s+/, '  '));
  if (!doc) lines.push(`  No measured values: ${join(modelsDir(), 'measures.json')} is missing; ${MAKE_DATA}.`);
  else if (!boards.length) lines.push('  No board has a cell of this model: its quality is unmeasured, not good.');
  else {
    const cellText = (b, c) => (c ? `${values(c, b.decimals)}${o.scores ? `  Q${num(c.q)} E${num(c.e)} S${num(c.s)}` : ''}` : '');
    const noEffort = boards.some((b) => b.noEffort);
    const head = ['board', 'kinds', ...EFFORT_COLUMNS, ...(noEffort ? ['no effort'] : [])];
    const body = boards.map((b) => [`${b.name} (${b.id})`, b.roles.length ? b.roles.map((r) => `${r.kind} ${r.role}`).join(', ') : '-', ...EFFORT_COLUMNS.map((e) => cellText(b, b.efforts[e])), ...(noEffort ? [cellText(b, b.noEffort)] : [])]);
    lines.push('', `score · dollars · minutes per board and effort, for one task or run of that board: compare within a board. kinds: ladder decides effort, near is for reference, spot cross-checks the model.${o.scores ? ' Q E S are 1 to 10 on that board only.' : ''} fleet models --kind <kind> sets each effort against its medium.`, table([head, ...body]));
    for (const b of boards.filter((x) => x.other.length)) lines.push(`  ${b.id}: also ${b.other.map((c) => `${c.effort} ${cellText(b, c)}`).join(', ')}`);
  }
  if (prices.length) {
    lines.push('', 'Prices and quota:');
    for (const p of prices) lines.push(`  ${p.metric}${p.effort ? ` (${p.effort})` : ''}: ${num(p.value)}${p.unit ? ` ${p.unit}` : ''}  ${p.short}${p.check !== 'ok' ? `  check: ${p.check}` : ''}${p.superseded ? '  superseded' : ''}`);
  }
  for (const s of scheduled) lines.push(`  scheduled ${s.date}: ${s.what} (${s.rows.map((r) => shortId(fullId(r) ?? r)).join(', ')})`);
  if (picks) {
    lines.push('');
    for (const [col, label] of LOOKUP_COLUMNS) {
      lines.push(named[col].length ? `${label}:` : `${label}: no kind`);
      for (const c of named[col]) {
        const [first, ...notes] = pickLines(c, '  ');
        lines.push(`  ${c.kind}: ${first}`, ...notes.map((n) => `  ${n}`));
      }
    }
  }
  process.stdout.write(`${lines.join('\n')}\n`);
}

// fleet models --row ID: one row, amendments applied.
function rowLookup(o) {
  needData(dataManifest(), join(modelsDir(), 'data', 'MANIFEST.json'), MAKE_DATA);
  const row = rowById(o.row);
  if (!row) fail(`no row "${o.row}" in the model data. Ids are <cite>-<n> or <source>-<n>; the cite codes are in ${join(modelsDir(), 'data', 'MANIFEST.json')}`);
  if (o.json) return printJson(row);
  process.stdout.write(`${JSON.stringify(row, null, 2)}\n`);
}

const qualityRows = (idx, id, effort) => {
  const at = idx.models[id];
  if (!at) return 0;
  return effort === undefined ? Object.values(at).reduce((n, e) => n + (e.family?.quality ?? 0), 0) : at[effort]?.family?.quality ?? 0;
};

// fleet models --gaps: what the data does not cover.
function modelGaps(o, catalog, runners) {
  const idx = needData(modelIndex(), join(modelsDir(), 'data', 'index.json'), MAKE_DATA);
  const none = [];
  const efforts = [];
  for (const r of runners) {
    for (const [id, m] of Object.entries(catalog.runners[r].models)) {
      if (!o.all && !offeredModel(r, id, m)) continue;
      if (!qualityRows(idx, id)) {
        none.push({ runner: r, model: id });
        continue;
      }
      const missing = m.efforts.filter((e) => EFFORTS[r].includes(e) && !qualityRows(idx, id, e));
      if (missing.length) efforts.push({ runner: r, model: id, efforts: missing });
    }
  }
  const now = today();
  const due = (boardsFile()?.scheduled ?? []).filter((s) => s.date <= now);
  const picked = new Set();
  for (const k of picksFile()?.kinds ?? []) for (const [col] of PICK_COLUMNS) for (const c of k[col]?.cells ?? []) if (!c.aside) picked.add(c.model);
  const removed = [...picked].filter((id) => catalogEntry(catalog, id)?.entry.removed).sort();
  if (o.json) return printJson({ asOf: idx.asOf, unmeasured: none, effortsUnmeasured: efforts, due, removedPicks: removed });
  const lines = [`Model data of ${idx.asOf}.`, '', none.length ? 'No quality row at any effort (unmeasured, not good):' : 'Every listed model has a quality row.'];
  for (const n of none) lines.push(`  ${n.runner}  ${n.model}`);
  lines.push('', efforts.length ? 'Efforts with no quality row:' : 'Every effort of every measured model has a quality row.');
  for (const e of efforts) lines.push(`  ${e.runner}  ${e.model}: ${e.efforts.join(', ')}`);
  lines.push('', due.length ? 'Price changes due for a re-read (their date has come):' : 'No scheduled price change is due.');
  for (const s of due) lines.push(`  ${s.date}: ${s.what} (${s.rows.map((r) => shortId(fullId(r) ?? r)).join(', ')})`);
  lines.push('', removed.length ? `Picked models the catalog marks removed: ${removed.join(', ')}` : 'No picked model is removed from the catalog.');
  process.stdout.write(`${lines.join('\n')}\n`);
}

async function cmdModels(argv) {
  const o = args(argv, 'models');
  if (o.runner !== undefined && !RUNNERS.includes(o.runner)) fail(`unknown runner "${o.runner}". Known: ${RUNNERS.join(', ')}`);
  const lookups = [o.summary && '--summary', o.kind !== undefined && '--kind', o.row !== undefined && '--row', o.gaps && '--gaps', o._.length && 'a model id'].filter(Boolean);
  if (lookups.length > 1) fail(`give one of --summary, --kind, --row, --gaps or a model id, not ${lookups.join(' and ')}`);
  if (lookups.length && o.refresh) fail('--refresh rewrites the catalog; run it on its own');
  if (o.row !== undefined) return rowLookup(o);
  if (o.refresh) {
    const found = await discoverAll({ commands: { agy: loadConfig().runners.agy?.command?.[0] } });
    const merged = mergeCatalog(readModelCatalog(), found);
    for (const note of merged.notes) process.stderr.write(`${note}\n`);
    if (merged.changed) writeCatalog(merged.catalog);
    process.stderr.write(merged.changed ? `wrote ${CATALOG_PATH}\n` : 'no model changed\n');
  }
  const catalog = readModelCatalog();
  if (o.summary) return modelsSummary(o, catalog);
  if (o.kind !== undefined) return modelsByKind(o, catalog);
  if (o._.length) return modelLookup(o, catalog);
  if (!catalog) fail(`no model catalog at ${CATALOG_PATH} (or FLEET_MODEL_CATALOG); fleet models --refresh makes one`);
  const runners = RUNNERS.filter((r) => !o.runner || r === o.runner);
  if (o.gaps) return modelGaps(o, catalog, runners);
  const offered = (runner, id, m) => o.all || offeredModel(runner, id, m);
  // With the model data present, a model with no quality row at any effort is marked unmeasured (D104).
  let idx = null;
  try {
    idx = modelIndex();
  } catch {}
  const unmeasured = (id) => Boolean(idx) && !qualityRows(idx, id);
  if (o.json) {
    const out = {};
    for (const r of runners) {
      const { models, ...rest } = catalog.runners[r];
      out[r] = { ...rest, fleetEfforts: EFFORTS[r], swarmEfforts: EFFORTS[r], models: Object.fromEntries(Object.entries(models).filter(([id, m]) => offered(r, id, m)).map(([id, m]) => [id, unmeasured(id) ? { ...m, unmeasured: true } : m])) };
    }
    return printJson({ schema: catalog.schema, runners: out });
  }
  for (const r of runners) {
    const { models, version, command } = catalog.runners[r];
    process.stdout.write(`${r}  (${version}; from ${command})\n`);
    for (const [id, m] of Object.entries(models).filter(([model, entry]) => offered(r, model, entry))) {
      process.stdout.write(`${describeModel(id, m, EFFORTS[r])}${m.removed ? `  REMOVED ${m.removed}` : m.listed === false ? '  unlisted' : ''}${unmeasured(id) ? '  unmeasured' : ''}\n`);
    }
  }
  process.stdout.write(`The default of each runner is in fleet profiles. An agy model's effort is in its name. Not seen here is not refused: fleet flags an unknown model, never blocks it.${idx ? ' unmeasured: no quality row in the model data, so its quality is unknown, not good. fleet models --kind <kind> shows the measured scores.' : ''}\n`);
}

function cmdProfiles(argv) {
  const o = args(argv, 'profiles');
  const config = loadConfig();
  const { profiles, runners } = config;
  const stepDown = { ...BUILTIN_STEP_DOWN, ...config.stepDown };
  // What fleet runs for each: the newest model of the line the catalog lists (D132).
  const catalog = readModelCatalog();
  const kindOf = (runner) => (runners[runner] ? runners[runner].kind ?? runner : runner);
  const newer = (runner, model) => successorOf(catalog, kindOf(runner), model)?.model ?? null;
  const fallback = Object.fromEntries(Object.entries(FALLBACK_MODELS).map(([vendor, model]) => [vendor, newer(vendor, model) ?? model]));
  const defaults = { effort: DEFAULT_EFFORT, stepDown, fallback, noLead: { runner: 'claude', model: fallback.claude, effort: DEFAULT_EFFORT } };
  if (o.json) return printJson({ profiles, runners, defaults, successors: successorMap(catalog) });
  for (const [name, p] of Object.entries(profiles)) {
    const fields = Object.entries(p).map(([k, v]) => `${k}=${v}`).join(' ');
    const runs = p.model && newer(p.runner, p.model);
    process.stdout.write(`  ${name}  ${fields}${runs ? `  (runs ${runs}, the newer model of its line)` : ''}\n`);
  }
  process.stdout.write(`\nAn agent() with no profile or model runs the lead's model at effort ${DEFAULT_EFFORT}, stepped down:\n`);
  for (const [from, to] of Object.entries(stepDown)) process.stdout.write(`  lead ${from}, or another version of its line -> agents ${to}${newer(vendorOfModel(to) ?? 'claude', to) ? ` (runs ${newer(vendorOfModel(to) ?? 'claude', to)}, the newer model of its line)` : ''}\n`);
  process.stdout.write('  an agy lead -> agents on its model at medium (gemini-4-carbon-high -> gemini-4-carbon-medium); on agy\'s Claude or GPT models, the fallback\n');
  process.stdout.write(`With no lead model known, or for an agent of another vendor: ${Object.entries(fallback).map(([vendor, model]) => `${vendor} ${model}`).join(', ')}, effort ${DEFAULT_EFFORT} (an agy model's effort is in its name); an agent that names no vendor is claude.\n`);
  process.stdout.write(`Wherever fleet chooses the model (these defaults, the step-down, a profile, the picks), a newer model of the same line the catalog lists replaces it; a model an agent() names is kept. Any effort left unset is ${DEFAULT_EFFORT}. Change the step-down map with "stepDown" in ${configPath()}.\n`);
}

// Each command on one line, its summary beside it, or under it when the line is long.
const USAGE = [
  `${PROG} ${VERSION}: dynamic workflows for herdr-core, any agent`,
  '',
  ...[...Object.keys(SPECS).map((name) => [synopsis(name), SPECS[name].about]), ['fleet --skill [<topic> | models <kind> | all | --help]', 'authoring reference for agents: the short core, one page of it, one kind\'s model picks, or the full text (all); --help lists the topics and kinds'], ['fleet --version', "fleet's version"]]
    .map(([line, about]) => (line.length < 40 ? `  ${line.padEnd(40)}${about}` : `  ${line}\n  ${' '.repeat(40)}${about}`)),
  '',
  "fleet <command> --help, or fleet help <command>: that command's options.",
  SPECS.resume.notes,
  '',
].join('\n');

// Codex's sandbox lets none of this work: no socket to the core, the run folders read-only. Said first and
// plainly, because the raw error (ENOENT on a mkdir, "cannot start core") tells a lead nothing.
const outsideSandbox = (name, command) => async (argv) => {
  const writable = () => {
    try {
      mkdirSync(runsRoot(), { recursive: true });
      accessSync(runsRoot(), constants.W_OK);
      return true;
    } catch {
      return false;
    }
  };
  const blocked = (await socketForbidden()) ? "the connection to Herdr's core" : writable() ? null : `writing to ${runsRoot()}`;
  if (blocked) fail(`fleet ${name} cannot work inside this sandbox: it blocks ${blocked}. Nothing was changed. Run the same command again outside it: from Codex or muse, with sandbox_permissions: "require_escalated"; from agy, with BypassSandbox set to true. Do not wrap it in codex-job or systemd.`);
  return command(argv);
};

const COMMANDS = {
  run: outsideSandbox('run', cmdRun),
  resume: outsideSandbox('resume', cmdResume),
  ls: cmdLs,
  clean: cmdClean,
  prune: cmdPrune,
  status: cmdStatus,
  watch: cmdWatch,
  result: cmdResult,
  summary: outsideSandbox('summary', cmdSummary),
  stop: outsideSandbox('stop', cmdStop),
  rerun: outsideSandbox('rerun', cmdRerun),
  amend: outsideSandbox('amend', cmdAmend),
  script: cmdScript,
  skip: outsideSandbox('skip', (argv) => cmdAgentOp('skip', argv)),
  retry: outsideSandbox('retry', (argv) => cmdAgentOp('retry', argv)),
  approve: outsideSandbox('approve', (argv) => cmdAnswer('approve', argv)),
  deny: outsideSandbox('deny', (argv) => cmdAnswer('deny', argv)),
  return: cmdReturn,
  helper: cmdHelper,
  // Not in the usage: only a vendor's hook runs it (step 2.4).
  'permission-hook': cmdPermissionHook,
  save: cmdSave,
  saved: cmdSaved,
  check: cmdCheck,
  models: cmdModels,
  profiles: cmdProfiles,
  paths: cmdPaths,
};

// A muse lead (its shell sets MUSE_SESSION_ID, measured): muse asks the person before every fleet command, since each
// runs outside its sandbox, until they pick "Always allow outside the sandbox in this workspace" for it. muse keeps
// that in its approval-policy.json, as sandbox_escalation_prefixes of {argv_prefix, workspace_root} (read from muse
// 1.4.15's binary, not seen written, D82). The alert stays unless fleet run and fleet summary are both allowed here.
function museAlert(cwd) {
  if (!process.env.MUSE_SESSION_ID) return '';
  let rules = [];
  try {
    const home = process.env.XDG_CONFIG_HOME || join(process.env.HOME ?? '', '.config');
    rules = JSON.parse(readFileSync(join(home, 'muse', 'approval-policy.json'), 'utf8')).sandbox_escalation_prefixes ?? [];
  } catch {}
  const allowed = (sub) => rules.some(({ argv_prefix: argv = [], workspace_root: root = '' }) => basename(String(argv[0] ?? '')) === PROG
    && (argv.length === 1 || argv[1] === sub) && (cwd === root || cwd.startsWith(`${root}/`)));
  if (allowed('run') && allowed('summary')) return '';
  const text = '⚠️  muse lead: each fleet command runs outside muse\'s sandbox, so muse asks you to approve it every time. When it asks, choose "Always allow outside the sandbox in this workspace" (p), once for fleet run and once for fleet summary, and it stops asking in this folder.';
  return `${text}\n\n`;
}

// Lines before the skill when the model data may mislead (D104): a listed model newer than the data, or data over 45 days
// old. A broken or missing data folder prints nothing: the skill must always print. With a `budget` in bytes (a page,
// D118; every route that prints them, the bare core too since merge 5) at most five newer models are named, passing
// over an id too long to fit, and the rest counted. With no budget, all are named.
const ALERT_MODELS = 5;
function dataAlert(now = today(), budget = Infinity) {
  try {
    const asOf = dataManifest()?.asOf;
    if (!asOf) return '';
    const catalog = readModelCatalog();
    const newer = [];
    for (const runner of RUNNERS) {
      for (const [id, m] of Object.entries(catalog?.runners?.[runner]?.models ?? {})) if (offeredModel(runner, id, m) && m.firstSeen > asOf) newer.push(id);
    }
    const days = Math.round((Date.parse(now) - Date.parse(asOf)) / 86400000);
    const age = days > 45 ? `Model data is ${days} days old (${asOf}); the picks below may be stale. /fleet-model-research refreshes it.` : null;
    const naming = (shown) => {
      const more = newer.length - shown.length;
      const list = !shown.length ? `${newer.length} newer models` : more ? `${shown.join(', ')} and ${more} more` : shown.join(', ');
      return `Model data of ${asOf} has nothing on: ${list}. They are unmeasured, not better; see fleet models --gaps.`;
    };
    const text = (shown) => {
      const lines = [...(newer.length ? [naming(shown)] : []), ...(age ? [age] : [])];
      return lines.length ? `${lines.join('\n')}\n\n` : '';
    };
    if (budget === Infinity) return text(newer);
    const shown = [];
    for (const id of newer) {
      if (shown.length === ALERT_MODELS) break;
      if (Buffer.byteLength(text([...shown, id])) <= budget) shown.push(id);
    }
    return text(shown);
  } catch {
    return '';
  }
}

// fleet --skill (D118). Bare: the core, the short guide a lead reads first (merge 5), from docs/authoring/core.md.
// <topic>: one page; models <kind>: that kind's picks; all: every page once. Each reads files only: no herdr-core, no
// lead detection. Every page printed starts with the muse lead's warning when it applies (D82), then the model-data
// lines (D104) on the core, on all and on the model pages, never on another topic; the lines before a page, the core's
// too, are held to ENVELOPE_BYTES. A failure prints a short error, never a page.
const ENVELOPE_BYTES = 1200;
const SKILL_USAGE = `usage: fleet --skill [<topic> | models <kind> | all]\nTopics: ${TOPICS.join(', ')}\nKinds: ${KINDS.join(', ')}`;
function cmdSkill(rest) {
  const muse = museAlert(process.cwd());
  const page = (text) => {
    try {
      return text();
    } catch (e) {
      if (e instanceof PageError) fail(`fleet --skill${rest.length ? ` ${rest.join(' ')}` : ''}: its text is missing, so nothing was printed: ${e.message}`);
      throw e;
    }
  };
  const room = (...before) => ENVELOPE_BYTES - Buffer.byteLength(before.join(''));
  if (!rest.length) {
    const text = page(() => renderPage(readSegments(PKG_ROOT), 'core', KINDS));
    return process.stdout.write(muse + dataAlert(today(), room(muse)) + text);
  }
  const [topic, ...more] = rest;
  if (topic === '--help' || topic === '-h') return process.stdout.write(`${SKILL_USAGE}\n`);
  if (topic === 'models' && more.length) {
    if (more.length > 1) fail(`fleet --skill models takes one kind, not ${more.length} words.\n${SKILL_USAGE}`);
    const [kind] = more;
    if (!KINDS.includes(kind)) fail(`unknown kind "${kind}".\nKinds: ${KINDS.join(', ')}`);
    const picks = picksFile();
    const elsewhere = `\`fleet --skill models\` has every kind's picks with their roles, and \`fleet models --kind ${kind}\` its boards.`;
    let text = null;
    try {
      text = picks && kindPage(shownPicks(picks), kind);
    } catch (e) {
      fail(`fleet --skill models ${kind}: nothing was printed: ${e.message}. ${elsewhere}`);
    }
    if (!text) fail(`no picks for ${kind}: ${join(modelsDir(), 'picks.json')} is missing or has no row for it. ${elsewhere}`);
    let behind = null;
    try {
      const doc = readMeasures();
      behind = doc && picksBehindData(picks, doc, `fleet models --kind ${kind} shows the boards as they are now`);
    } catch {}
    const behindLines = behind ? `${behind}\n\n` : '';
    // A page that cannot fit says so and where the whole row is, with its roles, rather than lose a pick or its role.
    const out = Buffer.byteLength(text) <= KIND_PAGE_BYTES ? text
      : `# models ${kind}\n\nThis kind's picks do not fit on a short page. Read its row, with every pick and its role, in \`fleet --skill models\`; \`fleet models --kind ${kind}\` has its boards.\n`;
    return process.stdout.write(muse + dataAlert(today(), room(muse, behindLines)) + behindLines + out);
  }
  if (more.length) fail(`fleet --skill takes one topic, or models and a kind.\n${SKILL_USAGE}`);
  if (topic === 'all') {
    const text = page(() => renderAll(readSegments(PKG_ROOT), KINDS));
    return process.stdout.write(muse + dataAlert(today(), room(muse)) + text);
  }
  if (!TOPICS.includes(topic)) fail(`unknown topic "${topic}".\n${SKILL_USAGE}`);
  const text = page(() => renderPage(readSegments(PKG_ROOT), topic, KINDS));
  process.stdout.write(muse + (topic === 'models' ? dataAlert(today(), room(muse)) : '') + text);
}

// `fleet --skill | head` is a normal way to read: a reader that stops early is not an error.
process.stdout.on('error', (e) => process.exit(e.code === 'EPIPE' ? 0 : 1));

const [command, ...rest] = process.argv.slice(2);
try {
  if (command === '--skill') cmdSkill(rest);
  else if (command === '--version' || command === '-V') process.stdout.write(`${VERSION}\n`);
  else if (!command || command === '--help' || command === '-h' || (command === 'help' && !rest.length)) process.stdout.write(USAGE);
  else if (command === 'help') {
    if (rest.length > 1 || !SPECS[rest[0]]) fail(`${rest.length > 1 ? 'usage: fleet help <command>' : `unknown command "${rest[0]}"`}\n\n${USAGE}`);
    process.stdout.write(commandHelp(rest[0]));
  }
  // Before the command runs, so help works in Codex's sandbox and with fleet switched off.
  else if (COMMANDS[command] && SPECS[command] && wantsHelp(command, rest)) process.stdout.write(commandHelp(command));
  else if (COMMANDS[command]) await COMMANDS[command](rest);
  else fail(`unknown command "${command}"\n\n${USAGE}`);
} catch (e) {
  if (!(e instanceof UsageError || e instanceof DataError || e instanceof ScriptError || e instanceof HcError || e instanceof ConfigError || e instanceof PlanError || e.code === 'ENOENT')) throw e;
  process.stderr.write(`${PROG}: ${e.message}\n`);
  process.exitCode = 1;
}
