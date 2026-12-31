// Codex's launch: its readOnly profile, the features and MCP servers it switches off, trusting the working folder,
// the git grant on the pool, its instructions, the hook review it may answer, and its argv. Moved verbatim from
// agents.mjs (Astra council plan, step 1.4).
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { TIERS } from '../config.mjs';
import { CONTROL_LIMIT_MS } from '../hc.mjs';
import { environOf } from '../platform/index.mjs';

// A workflow agent's turn is its whole life. Settings that send long commands to a job runner which
// reports back later would end it early: seen with a real Codex agent, whose developer instructions
// outranked the task's words. So the agent gets these instead, for this session only.
// What a readOnly agent runs with, all of it measured against real agents (see `fleet --skill readonly`, from
// docs/authoring/readonly.md):
// - Codex: a permissions profile, because --sandbox read-only ignores --add-dir and the agent could
//   not deliver. Approval is off, since an approved command leaves the sandbox.
const CODEX_READ_ONLY_PROFILE = 'fleet-read-only';
// D144 keeps Apps enabled for read-only agents. Normal agents inherit the person's Apps setting.
// On pooled Codex 0.176.0, Apps exposes connected services but lacks D144's search tool (D153).
const CODEX_READ_ONLY_OFF = ['computer_use', 'browser_use'].flatMap((feature) => ['--disable', feature]);
export const CODEX_NO_PLUGINS = ['--disable', 'plugins'];
// Codex Apps off for every worker (Fitz, 2026-12-11, "1a"): its 14 connected-service groups (GitHub, Gmail, Drive and
// more) gave no web search on the pool (measured on Codex 0.176.0), only access to the person's accounts. Replaces D144.
const CODEX_NO_APPS = ['--disable', 'apps'];
export const CODEX_NO_BUNDLED_SKILLS = ['-c', 'skills.bundled.enabled=false'];
const CODEX_NO_SKILL_CATALOGS = ['-c', 'skills.include_instructions=false', '-c', 'cloud.skills.enabled=false'];
// No hooks for any Codex worker (Fitz, 2026-12-10, D152): the person's hooks are for their own sessions. Measured: five
// runs whose workers skipped every hook (Herdr's included) finished normally, as fleet tracks them through herdr-core.
const CODEX_NO_HOOKS = ['--disable', 'hooks'];
// Codex's own subagents, for every Codex agent: an agent's helpers are fleet agents in terminals of their own (D51).
// multi_agent is on by default in Codex 0.167; multi_agent_v2 is off by default and a person's config can turn it on.
const CODEX_NO_SUBAGENTS = ['multi_agent', 'multi_agent_v2'].flatMap((feature) => ['--disable', feature]);
// Codex's memories (D69): with the feature on, a session loads and writes memories under its Codex home that sessions
// before it left, as Claude's auto-memory does. Off by default in Codex 0.167 and a person's config can turn it on; the
// flag wins over that config (measured).
const CODEX_NO_MEMORIES = ['--disable', 'memories'];
// An empty table merges with inherited servers. A bare enabled=false for a project server fails
// config validation, so override the entire entry with a disabled stand-in of the same transport.
const serverOff = ({ name, transport }) => `${JSON.stringify(name)}=${transport === 'stdio' ? '{command="true",enabled=false}' : '{url="http://127.0.0.1:9",enabled=false}'}`;
export const serverName = (server) => ({ name: server.name, transport: server.transport?.type ?? 'stdio' });

// Codex has no CLI skills list. Its stdio app-server returns the actual skill paths for this
// working directory and login, including symlinks, configured roots and trusted project skills.
export function requestCodexSkills(child, cwd) {
  const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);
  child.stdin.on('error', () => {}); // The process exit reports launcher failures and early exits.
  createInterface({ input: child.stdout }).on('line', (line) => {
    const message = rpcMessage(line);
    if (message?.id === 0 && message.result) {
      send({ method: 'initialized' });
      send({ id: 1, method: 'skills/list', params: { cwds: [cwd] } });
    } else if (message?.id === 0 || message?.id === 1) {
      child.stdin.end();
    }
  });
  send({ id: 0, method: 'initialize', params: { clientInfo: { name: 'fleet', version: '1' } } });
}

function rpcMessage(line) {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

export function codexSkillPaths(stdout, cwd) {
  const response = stdout.split('\n').map(rpcMessage).find((message) => message?.id === 1);
  const entry = response?.result?.data?.[0];
  // Config load failures are returned as an entry with an error at cwd. Invalid individual skill
  // files are also reported, but cannot enter Codex's catalog.
  if (!Array.isArray(entry?.skills) || entry.errors?.some(({ path }) => path === cwd)) {
    throw new Error(response?.error?.message ?? 'no skill inventory from Codex');
  }
  return [...new Set(entry.skills.map(({ path }) => {
    if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('invalid skill path from Codex');
    // Include entries already disabled in the user config, so the worker launch owns every override.
    return path;
  }))];
}
const codexReadOnlyArgs = (agentDir) => [
  '--ask-for-approval', 'never',
  ...CODEX_READ_ONLY_OFF,
  '-c', `default_permissions="${CODEX_READ_ONLY_PROFILE}"`,
  '-c', `permissions.${CODEX_READ_ONLY_PROFILE}.filesystem={":root"="read",${JSON.stringify(agentDir)}="write"}`,
  // Read-only is about writes: its shell reaches the network (Fitz, 2026-11-30: "why is swarm running codex in sandboxed /
  // no internet"). Measured: curl from a read-only Codex agent's shell got HTTP 200 (wf_d36b5c404941).
  '-c', `permissions.${CODEX_READ_ONLY_PROFILE}.network={enabled=true}`,
];

// A Codex agent that may write reaches the network too, a local database included, as every other vendor's shell can on a
// new install (Fitz, 2026-12-29, D168). Codex leaves it off by default. A person whose own config turns it off keeps that.
export function codexNetworkArgs(home = process.env.CODEX_HOME || join(homedir(), '.codex')) {
  let config = '';
  try {
    config = readFileSync(join(home, 'config.toml'), 'utf8');
  } catch {} // No config.toml: a new install.
  let section = '';
  const off = config.split('\n').some((line) => {
    section = /^\s*\[+\s*([^\]]+?)\s*\]+\s*(#.*)?$/.exec(line)?.[1] ?? section;
    const key = /^\s*([\w.]+)\s*=\s*false\b/.exec(line)?.[1];
    return key && [section, key].filter(Boolean).join('.') === 'sandbox_workspace_write.network_access';
  });
  return off ? [] : ['-c', 'sandbox_workspace_write.network_access=true'];
}

// Nobody is watching an agent, so it must never stop at "Trust this folder?". This trusts its working
// folder for this session and writes nothing. The inline table matters: Codex splits a dotted -c key
// at every dot, so projects."/a/.local/b".trust_level does nothing. It must name the folder itself:
// naming a linked worktree's root from a folder under it makes Codex save the main repository as
// trusted in the person's config.toml (measured).
export const codexTrustArgs = (cwd) => (cwd ? ['-c', `projects={${JSON.stringify(cwd)}={trust_level="trusted"}}`] : []);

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

// The prompt's own line, as far as it is known: the real prompt has not been captured, and this text
// comes from the note on it. A phrase anywhere on the screen would also match a task or a resumed
// history, where typing t and Esc lands in a live agent.
const HOOK_REVIEW_LINE = /^\W*(\d+\s+)?hooks?\b.*\bneeds?\s+review\b/i;
export const atHookReview = (screen, prompt) => screen.split('\n').some((line) => HOOK_REVIEW_LINE.test(line) && !prompt.includes(line.trim()));

// A folder's own .codex can bring hooks, from the working folder up to its repository's root.
// Trusting the folder (see codexTrustArgs) is what lets Codex see them.
export function folderHooks(cwd) {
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
// The Codex home a process uses: its CODEX_HOME, else ~/.codex under its HOME. On the pool CODEX_HOME is unset, and reading
// only it made every review look like one of other hooks, Herdr's own included (found 2026-12-10).
export function codexHomeOf(environ) {
  const vars = new Map(environ.split('\0').filter(Boolean).map((e) => [e.slice(0, e.indexOf('=')), e.slice(e.indexOf('=') + 1)]));
  return vars.get('CODEX_HOME') || join(vars.get('HOME') || homedir(), '.codex');
}

export function onlyHerdrHooks(pid) {
  const environ = environOf(pid);
  if (environ === null) return false;
  try {
    const home = codexHomeOf(environ);
    const { hooks } = JSON.parse(readFileSync(join(home, 'hooks.json'), 'utf8'));
    const commands = Object.values(hooks).flat().flatMap((group) => group.hooks.map((h) => h.command));
    return commands.length > 0 && commands.every((c) => /^bash '[^']*\/herdr-agent-state\.sh' session$/.test(c));
  } catch {
    return false;
  }
}

// Codex's part of buildRunnerArgv (see runners/index.mjs).
export function codexArgv({ codexStart, resolved, opts, bypass, codexThread, cwd, agentDir, mcpServers, codexSkills, gitGrant, prompt }) {
  return [
    ...codexStart,
    ...(resolved.model ? ['-m', resolved.model] : []),
    ...(resolved.effort ? ['-c', `model_reasoning_effort=${resolved.effort}`] : []),
    ...(resolved.tier ? ['-c', `service_tier=${TIERS[resolved.tier]}`] : []),
    '-c', `developer_instructions=${JSON.stringify(CODEX_AGENT_INSTRUCTIONS)}`,
    ...CODEX_NO_SUBAGENTS,
    ...CODEX_NO_MEMORIES,
    ...CODEX_NO_HOOKS,
    ...CODEX_NO_PLUGINS,
    ...CODEX_NO_APPS,
    ...CODEX_NO_BUNDLED_SKILLS,
    ...CODEX_NO_SKILL_CATALOGS,
    ...codexTrustArgs(cwd),
    ...(codexSkills.length ? ['-c', `skills.config=[${codexSkills.map((path) => `{path=${JSON.stringify(path)},enabled=false}`).join(',')}]`] : []),
    ...(mcpServers.length ? ['-c', `mcp_servers={${mcpServers.map(serverOff).join(',')}}`] : []),
    ...(opts.readOnly ? codexReadOnlyArgs(agentDir) : bypass ? ['--dangerously-bypass-approvals-and-sandbox'] : [
      '--sandbox', opts.sandbox ?? 'workspace-write',
      ...((opts.sandbox ?? 'workspace-write') === 'workspace-write' ? codexNetworkArgs() : []),
      // Its own folder only: the rest of the run folder holds its siblings' results, the journal and the controls.
      // Not on a resume (D162): Codex 0.180.0 refuses --add-dir there ("Cannot confirm --add-dir in the current workspace
      // before resuming") and exits, and the resumed session keeps the folders it was first given (measured).
      ...(codexThread.length ? [] : ['--add-dir', agentDir, ...(gitGrant ? ['--add-dir', gitGrant] : [])]),
    ]),
    ...codexThread,
    prompt,
  ];
}
