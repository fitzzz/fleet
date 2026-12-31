// What the cases in cases.mjs give, from the functions as src/ exports them now. The test compares this with
// expected.json, which holds what the code before item 1 gave. Machine paths become <NODE>, <NODE_DIR>, <PKG_ROOT> and <HOME>.
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { canonicalOpts, agentKey, helperKey } from '../../../src/keys.mjs';
import * as config from '../../../src/config.mjs';
import * as brief from '../../../src/brief.mjs';
import { programFolders } from '../../../src/platform/index.mjs';
import * as runners from '../../../src/runners/index.mjs';
import { ARGV_CASES, CUSTOM_RUNNERS, FRAME_CASES, HC_CASES, HELPER_KEY_CASES, KEY_CASES, NAME_CASES, PROFILE_CASES, SUFFIX_CASES, WORDS } from './cases.mjs';

const PKG_ROOT = join(import.meta.dirname, '..', '..', '..');

// Where each function lives since item 1 (steps 1.2 to 1.4); before, all of them were agents.mjs's.
const SRC = { ...config, ...brief, ...runners };

export function compute(mod = SRC) {
  // A Claude worker's settings name the person's CLAUDE.md (D145): pinned under a fixed config folder.
  const configDir = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = '/claude-config';
  try {
    return computeAll(mod);
  } finally {
    if (configDir === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = configDir;
  }
}

function computeAll(mod) {
  const { HELPER, buildHcRunArgv, buildRunnerArgv, framePrompt, loadConfig, nameWithSuffix, resolveProfile, shellWord, fleetCommand, terminalName } = mod;
  const config = loadConfig(join(PKG_ROOT, 'test', 'fixtures', 'launch-contract', 'no-config.json'));
  config.runners = { ...config.runners, ...CUSTOM_RUNNERS };
  const attempt = (fn) => {
    try {
      return { value: fn() };
    } catch (e) {
      return { error: e.message };
    }
  };
  const resolve = (opts, lead) => resolveProfile(opts, { ...config, leadDefault: lead });
  const out = {
    argv: Object.fromEntries(ARGV_CASES.map((c) => [c.name, buildRunnerArgv(c.resolved, c.opts, config, c.context)])),
    // The agent's PATH is the engine's (2026-11-30), so it is machine-dependent: pinned as <PATH>.
    hcRun: Object.fromEntries(HC_CASES.map(([name, input]) => [name, buildHcRunArgv(input).map((w) => (w === `PATH=${process.env.PATH}` ? 'PATH=<PATH>' : w))])),
    profiles: Object.fromEntries(PROFILE_CASES.map((c) => [c.name, attempt(() => resolve(c.opts, c.lead))])),
    keys: Object.fromEntries(KEY_CASES.map((c) => {
      const resolved = resolve(c.opts, null);
      const canonical = canonicalOpts(c.opts, resolved);
      return [c.name, { canonical, key: agentKey(c.prev, c.prompt, canonical) }];
    })),
    helperKeys: Object.fromEntries(HELPER_KEY_CASES.map((c) => [c.name, helperKey(c.askerKey, c.question, c.askerCwd, { ...HELPER, effort: c.effort ?? HELPER.effort })])),
    frames: Object.fromEntries(FRAME_CASES.map((c) => [c.name, framePrompt(c.prompt, { fleet: '/opt/fleet tools/bin/fleet', ...c.options })])),
    names: NAME_CASES.map((text) => terminalName(text, 'agent-0')),
    suffixes: SUFFIX_CASES.map(([base, n]) => nameWithSuffix(base, n)),
    words: WORDS.map(shellWord),
    fleetCommands: ['claude', 'codex', 'agy', 'muse'].map((kind) => fleetCommand(kind, '/opt/fleet tools/bin/fleet')),
    fleetBin: mod.FLEET_BIN,
  };
  // Longest first: node's own path holds its folder.
  let text = JSON.stringify(out);
  // Homebrew's node brings a second folder, which other installs do not.
  for (const folder of programFolders(dirname(dirname(process.execPath))).slice(1)) text = text.split(`\\",\\"read_file(${folder})`).join('');
  for (const [path, word] of [[process.execPath, '<NODE>'], [dirname(dirname(process.execPath)), '<NODE_DIR>'], [PKG_ROOT, '<PKG_ROOT>'], [join(homedir(), '.gemini'), '<HOME>/.gemini']]) text = text.split(path).join(word);
  return JSON.parse(text);
}

if (import.meta.main) process.stdout.write(JSON.stringify(compute()));
