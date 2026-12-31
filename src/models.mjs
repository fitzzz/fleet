// The model catalog (D89): every model id each of the four CLIs accepts, found from the CLI itself and kept in
// models/catalog.json, so a lead takes ids from `fleet models` instead of guessing them. This file reads each CLI's
// own listing (or Claude's local proxy successors), merges it into the catalog, and says which agent() model is not in it. It imports nothing of the
// engine: agents.mjs, cli.mjs and the nightly refresh all use it.
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync, readdirSync, writeFileSync } from 'node:fs';
import { get } from 'node:http';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as acorn from 'acorn';
import { compareVersions, lineOf, newest } from './successors.mjs';
import { env as fleetEnv } from './env.mjs';

export const CATALOG_PATH = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'models', 'catalog.json');
export const RUNNERS = ['claude', 'codex', 'agy', 'muse'];
const EFFORT_ORDER = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
// Codex's service tier ids in fleet's words (config.mjs TIERS, D63).
const TIER_WORDS = { priority: 'fast', ultrafast: 'ultrafast' };
// Said by Fitz on 2026-11-12, with the model each names. Everything else spoken is derived from the model's own name
// (inferred), and a refresh keeps what the catalog already has, so a name added by hand stays.
const SPOKEN_BY_FITZ = { 'gpt-6.1-terra': ['terra 6.1'], 'claude-fable-5-2': ['fable 5.2'], 'muse-wonder-full-1.0': ['full wonder'] };
// Inferred: the bare family name of a line (D19, D72), said for the newest model of that line the CLI lists (D132), and
// for no other.
const SPOKEN_BARE = { 'claude-opus': 'opus', 'claude-sonnet': 'sonnet', 'claude-haiku': 'haiku', 'claude-fable': 'fable', 'gpt-sol': 'sol', 'muse-wonder': 'wonder' };
const BARE_WORDS = new Set(Object.values(SPOKEN_BARE));
// Tiers Fitz has seen a model offer (stated, 2026-11-18: a Codex footer reading "GPT-6.2-Sol xhigh ultrafast", "so does
// astra 6.2"). Codex's own listing names a model's tiers as the account it was fetched with has them, so one listing
// can leave one out (D132).
const TIERS_BY_FITZ = { 'gpt-6.2-sol': ['ultrafast'], 'gpt-6.2-astra': ['ultrafast'] };
const TIER_ORDER = ['fast', 'ultrafast'];

export const today = () => new Date().toISOString().slice(0, 10);

const sortEfforts = (efforts) => [...new Set(efforts)].sort((a, b) => EFFORT_ORDER.indexOf(a) - EFFORT_ORDER.indexOf(b));

// What a person says for a model, from its name: "GPT-6.1-Sol" is "gpt-6.1-sol", "sol 6.1" and "6.1 sol".
export function spokenNames(name) {
  const words = name.toLowerCase().replace(/[()]/g, ' ').split(/[\s-]+/).filter(Boolean);
  const short = words.filter((w) => !['gpt', 'gemini', 'claude', 'muse'].includes(w));
  const out = new Set([words.join(' '), short.join(' ')]);
  const version = short.filter((w) => /^\d+(\.\d+)?$/.test(w));
  const rest = short.filter((w) => !version.includes(w));
  if (version.length === 1 && rest.length === 1) {
    out.add(`${rest.join(' ')} ${version[0]}`);
    out.add(`${version[0]} ${rest.join(' ')}`);
  }
  return [...out].filter(Boolean);
}

// --- agy: `agy models`, one "id<TAB>label" per line. The effort is the last word of the id.
export function parseAgyModels(text) {
  const models = [];
  for (const line of text.split('\n')) {
    const [id, ...label] = line.trim().split('\t');
    if (!/^[a-z0-9][a-z0-9.-]*$/.test(id ?? '') || !label.length) continue;
    const level = /-(low|medium|high|xhigh|max)$/.exec(id)?.[1] ?? null;
    models.push({ id, name: label.join(' ').trim(), efforts: level ? [level] : [], defaultEffort: level, tiers: [], listed: true });
  }
  return models;
}

// --- codex: `codex debug models`, {models: [{slug, display_name, visibility, supported_reasoning_levels, ...}]}.
export function parseCodexModels(doc) {
  if (!Array.isArray(doc?.models)) throw new Error('codex debug models: no models array');
  return doc.models.map((m) => ({
    id: m.slug,
    name: m.display_name ?? m.slug,
    efforts: sortEfforts((m.supported_reasoning_levels ?? []).map((l) => l.effort)),
    defaultEffort: m.default_reasoning_level ?? null,
    tiers: (m.service_tiers ?? []).map((t) => TIER_WORDS[t.id] ?? t.id),
    listed: m.visibility === 'list',
    // The model Codex itself tells a person to move to, where it names one (D132's tests compare it with the rule).
    ...(m.upgrade?.model ? { upgrade: m.upgrade.model } : {}),
  }));
}

// Codex's own cache of the listing, ~/.codex/models_cache.json, written when a session fetches it: the same server's
// answer, fetched with another account at another time. Its tiers are added to the listing's (D132); unreadable, none.
export function codexCacheTiers(env = process.env) {
  try {
    const doc = JSON.parse(readFileSync(join(env.CODEX_HOME || join(homedir(), '.codex'), 'models_cache.json'), 'utf8'));
    return Object.fromEntries((doc.models ?? []).map((m) => [m.slug, (m.service_tiers ?? []).map((t) => TIER_WORDS[t.id] ?? t.id)]));
  } catch {
    return {};
  }
}

const sortTiers = (tiers) => [...new Set(tiers)].sort((a, b) => TIER_ORDER.indexOf(a) - TIER_ORDER.indexOf(b));

// --- muse: its provider catalog, the cache it keeps in its data home, {rows: [{model_id, visibility, ...}]}.
export function parseMuseCatalog(doc) {
  if (!Array.isArray(doc?.rows)) throw new Error('muse model catalog: no rows array');
  return doc.rows.map((r) => ({
    id: r.model_id,
    name: r.model_id,
    efforts: sortEfforts((r.reasoning_effort_variants ?? []).map((v) => v.tier)),
    defaultEffort: null,
    tiers: [],
    listed: r.visibility === 'visible',
    ...(r.release_date ? { released: r.release_date } : {}),
  }));
}

// --- claude: Claude Code has no listing command. Its binary carries a model table (a JS object literal, EOo in 2.1.322,
// "Hand-maintained baked-in model catalog") and the model picker's list with each model's efforts. Both are read as
// literals with acorn; nothing is run.
const BAKED_MARK = Buffer.from('{"//":"Hand-maintained baked-in model catalog');
const PICKER_MARK = Buffer.from('model_selector_config:[');

function findInFile(path, mark) {
  const fd = openSync(path, 'r');
  try {
    const size = fstatSync(fd).size;
    const chunk = 64 << 20;
    for (let at = 0; at < size; at += chunk - mark.length) {
      const buffer = Buffer.alloc(Math.min(chunk, size - at));
      readSync(fd, buffer, 0, buffer.length, at);
      const i = buffer.indexOf(mark);
      if (i >= 0) {
        const piece = Buffer.alloc(Math.min(1 << 20, size - at - i));
        readSync(fd, piece, 0, piece.length, at + i);
        return piece.toString('latin1');
      }
    }
  } finally {
    closeSync(fd);
  }
  return null;
}

// A JS literal (objects, arrays, strings, numbers, !0/!1) as a value; anything else is a refusal.
function literalValue(node) {
  switch (node.type) {
    case 'ObjectExpression': return Object.fromEntries(node.properties.map((p) => [p.key.name ?? p.key.value, literalValue(p.value)]));
    case 'ArrayExpression': return node.elements.map(literalValue);
    case 'Literal': return node.value;
    case 'UnaryExpression':
      if (node.operator === '!' && node.argument.type === 'Literal') return !node.argument.value;
      if (node.operator === '-' && node.argument.type === 'Literal') return -node.argument.value;
      break;
    default:
  }
  throw new Error(`the Claude Code model table holds ${node.type}, not a plain literal`);
}

const literalAt = (text, start) => literalValue(acorn.parseExpressionAt(text, start, { ecmaVersion: 'latest' }));

class NoClaudeModelTable extends Error {}

export function parseClaudeBinary(path, helpText = '') {
  const baked = findInFile(path, BAKED_MARK);
  if (!baked) throw new NoClaudeModelTable(`no model table found in ${path}`);
  const table = literalAt(baked, 0);
  const picker = findInFile(path, PICKER_MARK);
  const pickerModels = picker ? literalAt(picker, PICKER_MARK.length - 1)?.[0]?.models ?? [] : [];
  const pickerEfforts = (id, firstParty) => pickerModels.find((m) => m.id === id || m.id === firstParty)?.runtime?.effort_levels ?? null;
  // The efforts the CLI's own --help names, for a model the picker does not list.
  const helpEfforts = /--effort <level>[^(]*\(([^)]+)\)/.exec(helpText.replace(/\s+/g, ' '))?.[1].split(',').map((s) => s.trim()) ?? [];
  const alias = {};
  for (const [name, entry] of Object.entries(table.aliases ?? {})) (alias[entry.default] ??= []).push(name);
  return table.models.map((m) => {
    const firstParty = m.provider_ids?.first_party ?? null;
    const inPicker = pickerEfforts(m.id, firstParty) !== null;
    const efforts = pickerEfforts(m.id, firstParty) ?? (m.default_effort ? helpEfforts : []);
    return {
      id: m.id,
      name: m.display_name ?? m.id,
      efforts: sortEfforts(efforts),
      defaultEffort: m.default_effort ?? null,
      tiers: [],
      listed: inPicker || Boolean(alias[m.id]) || Boolean(m.default_effort),
      accepts: [...new Set([...(alias[m.id] ?? []), ...(firstParty && firstParty !== m.id ? [firstParty] : [])])],
    };
  });
}

const CLAUDE_PROXY_SOURCE = 'CLIProxyAPI /v1/models';

async function claudeProxyIds({ port = 8317, keyFile = join(homedir(), '.local', 'share', 'cliproxyapi', 'keys.json') } = {}) {
  let key;
  try {
    key = JSON.parse(readFileSync(keyFile, 'utf8'))?.client;
  } catch {
    throw new Error('CLIProxyAPI client key file is missing or unreadable');
  }
  if (typeof key !== 'string' || !key.trim()) throw new Error('CLIProxyAPI client key is missing');

  let status, body;
  try {
    // Connect directly to loopback and keep the bearer key out of subprocess arguments, redirects and diagnostics.
    const response = await new Promise((resolve, reject) => {
      get({ hostname: '127.0.0.1', port, path: '/v1/models', agent: false, signal: AbortSignal.timeout(5000),
        headers: { Authorization: `Bearer ${key}` } }, resolve).on('error', reject);
    });
    status = response.statusCode;
    response.setEncoding('utf8');
    body = '';
    for await (const chunk of response) body += chunk;
  } catch {
    throw new Error('CLIProxyAPI model list is unreachable');
  }
  if (status !== 200) throw new Error(`CLIProxyAPI model list returned HTTP ${status}`);
  let doc;
  try {
    doc = JSON.parse(body);
  } catch {
    throw new Error('CLIProxyAPI returned an unreadable model list');
  }
  if (!Array.isArray(doc?.data)) throw new Error('CLIProxyAPI response has no model list');
  return doc.data.map((m) => m?.id);
}

function claudeProxySuccessors(before, ids) {
  const predecessors = new Map();
  for (const [id, model] of Object.entries(before)) {
    const own = lineOf('claude', id);
    if (!own) continue;
    const current = predecessors.get(own.line);
    if (!current || compareVersions(own.version, current.version) > 0) predecessors.set(own.line, { ...own, model });
  }
  const models = [];
  for (const id of [...new Set(ids)].filter((id) => typeof id === 'string').sort()) {
    // Dated variants and context-window aliases are not new versions.
    if (!id.startsWith('claude-') || /[^a-z0-9-]|-\d{8}(?:-|$)/.test(id) || Object.hasOwn(before, id)) continue;
    const own = lineOf('claude', id);
    const prev = predecessors.get(own?.line);
    if (!prev || compareVersions(own.version, prev.version) <= 0) continue;
    const family = own.line.slice('claude-'.length);
    const name = `${family[0].toUpperCase()}${family.slice(1)} ${own.version.join('.')}`;
    const { efforts, defaultEffort, tiers } = prev.model;
    models.push({ id, name, efforts, defaultEffort, tiers, listed: true, source: CLAUDE_PROXY_SOURCE });
  }
  return models;
}

// --- Discovery: runs each CLI's own listing. `run(command, args)` returns {status, stdout, stderr}; tests give their own.
const sh = (command, args) => spawnSync(command, args, { encoding: 'utf8', timeout: 120000, maxBuffer: 64 << 20 });

function must(run, command, args) {
  const out = run(command, args);
  if (out.status !== 0) throw new Error(`${command} ${args.join(' ')} exited ${out.status}: ${(out.stderr || out.stdout || '').trim().slice(0, 300)}`);
  return out.stdout;
}

const firstLine = (text) => text.trim().split('\n')[0].trim();

// Where the claude program can be, best first. One on PATH is often a launcher script, so the places the program itself
// is installed come before it: the one FLEET_CLAUDE_BINARY names (legacy SWARM_CLAUDE_BINARY), mise's, the system
// package's, Claude Code's own. A change of installer must not stop the refresh, as it did on 2026-12-26.
export function claudeBinary(run = sh, env = process.env, home = homedir(), system = '/usr/lib/claude-code/claude') {
  const which = run('mise', ['which', 'claude']);
  return [
    fleetEnv('CLAUDE_BINARY', env),
    which.status === 0 ? firstLine(which.stdout) : null,
    join(home, '.local', 'share', 'mise', 'installs', 'claude', 'latest', 'claude'),
    system,
    ...claudeVersions(join(home, '.local', 'share', 'claude', 'versions')),
    ...[join(home, '.local', 'bin', 'claude')].filter(isProgram),
  ].find((path) => path && existsSync(path)) ?? null;
}

// The first bytes of a program for Linux (ELF) or macOS (Mach-O, for one processor or several): a script there is a launcher.
const PROGRAM_STARTS = ['7f454c46', 'cffaedfe', 'cafebabe'];
function isProgram(path) {
  try {
    const fd = openSync(path, 'r');
    try {
      const start = Buffer.alloc(4);
      readSync(fd, start, 0, 4, 0);
      return PROGRAM_STARTS.includes(start.toString('hex'));
    } finally {
      closeSync(fd);
    }
  } catch {
    return false;
  }
}

// Newest first.
function claudeVersions(folder) {
  if (!existsSync(folder)) return [];
  return readdirSync(folder).sort((a, b) => b.localeCompare(a, 'en', { numeric: true })).map((name) => join(folder, name));
}

export const DISCOVERY = {
  claude: {
    command: 'the model table inside the claude program (claude --help for the efforts)',
    async find(run, env, _command, proxy) {
      const binary = claudeBinary(run, env);
      if (!binary) throw new Error('the claude program was not found (FLEET_CLAUDE_BINARY, mise, /usr/lib/claude-code, ~/.local/share/claude, ~/.local/bin)');
      const version = firstLine(must(run, binary, ['--version']));
      try {
        return { version, models: parseClaudeBinary(binary, must(run, binary, ['--help'])) };
      } catch (e) {
        if (!(e instanceof NoClaudeModelTable)) throw e;
        try {
          return { command: CLAUDE_PROXY_SOURCE, version, proxyIds: await claudeProxyIds(proxy), note: e.message };
        } catch (proxyError) {
          throw new Error(`${e.message}; ${proxyError.message}`);
        }
      }
    },
  },
  codex: {
    command: 'codex debug models, with the tiers of ~/.codex/models_cache.json',
    find(run, env) {
      const cached = codexCacheTiers(env);
      const models = parseCodexModels(JSON.parse(must(run, 'codex', ['debug', 'models']))).map((m) => ({ ...m, tiers: sortTiers([...m.tiers, ...(cached[m.id] ?? [])]) }));
      return { version: firstLine(must(run, 'codex', ['--version'])), models };
    },
  },
  agy: {
    command: 'agy models',
    // The configured program (2026-12-11): on the main workstation it is ~/.local/bin/agy, the account bridge to the proxy's pool;
    // a bare agy found first on a lead's PATH is mise's own binary and bypasses it.
    find: (run, env, bin = 'agy') => ({ version: `agy ${firstLine(must(run, bin, ['--version']))}`, models: parseAgyModels(must(run, bin, ['models'])) }),
  },
  muse: {
    command: "muse's model catalog cache, ~/.local/share/muse/model-catalog/*.json (muse rewrites it when it starts a session)",
    find(run, env) {
      const dir = join(env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'muse', 'model-catalog');
      const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')) : [];
      if (!files.length) throw new Error(`no muse model catalog in ${dir}; muse writes one when a session starts`);
      // One file per provider and profile; the one with the most models is the whole list.
      const docs = files.map((f) => parseMuseCatalog(JSON.parse(readFileSync(join(dir, f), 'utf8')))).sort((a, b) => b.length - a.length);
      return { version: firstLine(must(run, 'muse', ['--version'])), models: docs[0] };
    },
  },
};

// Every runner's listing, or its error: one CLI failing must not hide the others, nor remove its models from the catalog.
export async function discoverAll({ run = sh, env = process.env, only = RUNNERS, commands = {}, claudeProxy } = {}) {
  const found = {};
  for (const runner of only) {
    try {
      found[runner] = { command: DISCOVERY[runner].command, ...await DISCOVERY[runner].find(run, env, commands[runner], claudeProxy) };
    } catch (e) {
      found[runner] = { error: e.message };
    }
  }
  return found;
}

// --- The catalog: {schema, runners: {<runner>: {command, version, models: {<id>: {...}}}}}.
export function readCatalog(path = fleetEnv('MODEL_CATALOG') || CATALOG_PATH) {
  try {
    const doc = JSON.parse(readFileSync(path, 'utf8'));
    return doc?.schema === 1 && doc.runners ? doc : null;
  } catch {
    return null;
  }
}

// Merges what was found into the catalog. A runner whose listing failed keeps its entries. A model the CLI no longer
// lists is kept, marked removed (its id may carry performance data), and unmarked if it comes back. The runner's
// version is written only when its models changed, so a CLI update alone is not a catalog change.
export function mergeCatalog(old, found, date = today()) {
  const runners = {};
  const notes = [];
  // Ids that came or went, per runner, for the person to be told (D89).
  const added = {};
  const removed = {};
  // New models that are now their line's newest, with the model fleet used before them (D132).
  const switched = {};
  for (const runner of RUNNERS) {
    const before = old?.runners?.[runner];
    const got = found[runner];
    if (!got || got.error) {
      if (before) runners[runner] = before;
      if (got?.error) notes.push(`${runner}: not refreshed: ${got.error}`);
      continue;
    }
    const priorModels = before?.models ?? {};
    const fromProxy = Boolean(got.proxyIds);
    const listed = fromProxy ? claudeProxySuccessors(priorModels, got.proxyIds) : got.models;
    if (fromProxy) {
      notes.push(`${runner}: ${got.note}; ${CLAUDE_PROXY_SOURCE}${listed.length ? '' : ' has no new same-line successors'}`);
      if (!listed.length) {
        if (before) runners[runner] = before;
        continue;
      }
    }
    const models = fromProxy ? Object.fromEntries(Object.entries(priorModels).map(([id, m]) =>
      [id, { ...m, spoken: (m.spoken ?? []).filter((w) => !BARE_WORDS.has(w)) }])) : {};
    for (const m of listed) {
      const prev = before?.models?.[m.id];
      const spoken = [...new Set([...(prev?.spoken ?? []).filter((w) => !BARE_WORDS.has(w)), ...(m.listed ? spokenNames(m.name) : []), ...(SPOKEN_BY_FITZ[m.id] ?? [])])];
      const { id, ...rest } = m;
      // A tier once listed stays: a listing has the tiers of the account it was fetched with, and two fetches an hour
      // apart differed (measured 2026-11-18, D132). Fitz's own sightings are added.
      if (rest.tiers?.length || prev?.tiers?.length || TIERS_BY_FITZ[id]) rest.tiers = sortTiers([...(prev?.tiers ?? []), ...(rest.tiers ?? []), ...(TIERS_BY_FITZ[id] ?? [])]);
      models[id] = { ...rest, spoken, firstSeen: prev?.firstSeen ?? date };
      if (!rest.accepts?.length) delete models[id].accepts;
    }
    for (const [id, prev] of Object.entries(before?.models ?? {})) {
      if (!models[id]) models[id] = { ...prev, spoken: (prev.spoken ?? []).filter((w) => !BARE_WORDS.has(w)), removed: prev.removed ?? date };
    }
    // Each bare name goes to its line's newest listed model.
    const lines = { runners: { [runner]: { models } } };
    for (const [id, m] of Object.entries(models)) {
      const word = SPOKEN_BARE[lineOf(runner, id)?.line];
      if (word && m.listed !== false && !m.removed && newest(lines, runner, id) === id) m.spoken = [...m.spoken, word];
    }
    const changed = JSON.stringify(before?.models ?? null) !== JSON.stringify(models);
    runners[runner] = changed || !before ? { command: got.command, version: got.version, models } : before;
    if (changed) notes.push(`${runner}: ${describeChange(before?.models ?? {}, models)}`);
    // The first catalog is everything new, not news: only a catalog that already had the runner has changes to tell.
    if (before) {
      const fresh = Object.keys(models).filter((id) => !before.models[id]);
      const gone = Object.keys(models).filter((id) => models[id].removed && !before.models[id]?.removed);
      if (fresh.length) added[runner] = fresh;
      if (gone.length) removed[runner] = gone;
      const moves = fresh.flatMap((id) => {
        const own = lineOf(runner, id);
        if (!own || models[id].listed === false || newest(lines, runner, id) !== id) return [];
        const older = Object.entries(before.models).filter(([, m]) => m.listed !== false && !m.removed)
          .map(([old]) => ({ old, ...lineOf(runner, old) })).filter((x) => x.line === own.line && compareVersions(x.version, own.version) < 0)
          .sort((a, b) => compareVersions(b.version, a.version) || a.old.localeCompare(b.old));
        // agy's ids carry an effort: the one it replaces is the same effort of the version before.
        const same = older.filter((x) => compareVersions(x.version, older[0]?.version ?? []) === 0);
        const was = same.find((x) => runner !== 'agy' || x.effort === own.effort) ?? same[0];
        return was ? [{ model: id, of: was.old }] : [];
      });
      if (moves.length) switched[runner] = moves;
    }
  }
  const catalog = { schema: 1, runners };
  return { catalog, changed: JSON.stringify(old?.runners ?? null) !== JSON.stringify(runners), notes, added, removed, switched };
}

function describeChange(before, after) {
  const added = Object.keys(after).filter((id) => !before[id]);
  const gone = Object.keys(after).filter((id) => after[id].removed && !before[id]?.removed);
  const other = Object.keys(after).filter((id) => before[id] && JSON.stringify(before[id]) !== JSON.stringify(after[id]) && !after[id].removed);
  return [added.length && `new ${added.join(', ')}`, gone.length && `no longer listed ${gone.join(', ')}`, other.length && `changed ${other.join(', ')}`].filter(Boolean).join('; ');
}

export const writeCatalog = (catalog, path = CATALOG_PATH) => writeFileSync(path, `${JSON.stringify(catalog, null, 2)}\n`);

// --- Using it.
const distance = (a, b) => {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = above;
    }
  }
  return row[b.length];
};

// Whether the runner's CLI takes this model name: an id, another name it accepts for one (opus, a dated id), a Claude
// "[1m]" form, or agy's bare family name (gemini-4-carbon, asked with --effort).
export function knownModel(catalog, runner, model) {
  const models = catalog?.runners?.[runner]?.models;
  if (!models) return true;
  const name = model.replace(/\[1m\]$/i, '');
  const live = Object.entries(models).filter(([, m]) => !m.removed);
  if (live.some(([id, m]) => id === name || m.accepts?.includes(name))) return true;
  return runner === 'agy' && live.some(([id]) => id.replace(/-(low|medium|high|xhigh|max)$/, '') === name);
}

export function closestModels(catalog, runner, model, count = 3) {
  const ids = Object.entries(catalog?.runners?.[runner]?.models ?? {}).filter(([, m]) => !m.removed && m.listed !== false).map(([id]) => id);
  return ids.sort((a, b) => distance(a, model) - distance(b, model) || a.localeCompare(b)).slice(0, count);
}

// The flagged: line for a model the runner's catalog does not have, or null. Never an error (G48).
export function modelFlag(catalog, runner, model) {
  if (typeof model !== 'string' || !catalog?.runners?.[runner] || knownModel(catalog, runner, model)) return null;
  const near = closestModels(catalog, runner, model);
  return `flagged: model "${model}" is not in the ${runner} model catalog (fleet models); closest: ${near.join(', ')}. It may fail when its agent starts`;
}

// The runner a model name belongs to by its form, as config.mjs reads an agent() that names a model and no runner.
export const vendorOfModel = (model) => (/^(opus|sonnet|haiku|fable)$|^claude-/.test(model) ? 'claude' : /^gpt-/.test(model) ? 'codex' : /^gemini-/.test(model) ? 'agy' : /^muse-/.test(model) ? 'muse' : null);

// One runner's models for a person, one line each.
const range = (efforts) => {
  const at = efforts.map((e) => EFFORT_ORDER.indexOf(e));
  const run = at.length >= 3 && at.every((v, i) => i === 0 || v === at[i - 1] + 1);
  return run ? `${efforts[0]}-${efforts.at(-1)}` : efforts.join(',') || 'none';
};

export function describeModel(id, m, usableEfforts) {
  const efforts = m.efforts.filter((e) => !usableEfforts || usableEfforts.includes(e));
  const bits = [`efforts ${range(efforts)}`];
  if (m.defaultEffort && efforts.includes(m.defaultEffort)) bits.push(`default ${m.defaultEffort}`);
  if (m.tiers.length) bits.push(`tiers ${m.tiers.join(',')}`);
  if (m.accepts?.length) bits.push(`also ${m.accepts.join(', ')}`);
  if (m.source) bits.push(`source ${m.source}`);
  return `  ${id}  [${bits.join('; ')}]  say: ${m.spoken.join(', ')}`;
}

// The push for models that came or went (D89): what each CLI gained or lost, that nothing is measured for them yet, and,
// for new ones, how to gather that data (D108); nothing starts by itself. A new model that is its line's newest says
// that fleet has switched to it from the one before (D132).
export function newsMessage(added, removed, switched = {}) {
  const count = (by) => Object.values(by).reduce((n, ids) => n + ids.length, 0);
  const lines = RUNNERS.flatMap((runner) => [
    added[runner] && `${runner}: new ${added[runner].join(', ')}`,
    removed[runner] && `${runner}: no longer listed ${removed[runner].join(', ')}`,
  ]).filter(Boolean);
  if (!lines.length) return null;
  const moves = RUNNERS.flatMap((runner) => switched[runner] ?? []);
  const said = (list) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0]);
  if (moves.length) {
    lines.push(`fleet has switched to ${said(moves.map((m) => `${m.model} (from ${m.of})`))} wherever it chooses a model: the default agent models, the lead step-down, profiles and the picks. A model a script names is kept.`);
  }
  const parts = [count(added) && `${count(added)} new`, count(removed) && `${count(removed)} removed`].filter(Boolean);
  const gather = moves.length ? 'the new ones yet, so the picks show their predecessors\' numbers as unmeasured. To gather it: /fleet-model-research in a fleet lead; nothing starts by itself.'
    : count(added) ? 'the new ones yet. To gather it: /fleet-model-research in a fleet lead; nothing starts by itself.' : 'them yet.';
  return { title: `fleet: ${parts.join(', ')} model${count(added) + count(removed) === 1 ? '' : 's'}${moves.length ? `, switched to ${moves.map((m) => m.model).join(', ')}` : ''}`, body: `${lines.join('\n')}\nNo performance data exists for ${gather}` };
}
