// The model catalog (D89): every model id each of the four CLIs accepts, found from the CLI itself and kept in
// models/catalog.json, so a lead takes ids from `swarm models` instead of guessing them. This file reads each CLI's
// own listing, merges it into the catalog, and says which agent() model is not in it. It imports nothing of the
// engine: agents.mjs, cli.mjs and the nightly refresh all use it.
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as acorn from 'acorn';

export const CATALOG_PATH = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'models', 'catalog.json');
export const RUNNERS = ['claude', 'codex', 'agy', 'muse'];
const EFFORT_ORDER = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
// Codex's service tier ids in swarm's words (agents.mjs TIERS, D63).
const TIER_WORDS = { priority: 'fast', ultrafast: 'ultrafast' };
// Said by Fitz on 2026-11-12, with the model each names. Everything else spoken is derived from the model's own name
// (inferred), and a refresh keeps what the catalog already has, so a name added by hand stays.
const SPOKEN_BY_FITZ = { 'gpt-6.1-terra': ['terra 6.1'], 'claude-fable-5-2': ['fable 5.2'], 'muse-wonder-full-1.0': ['full wonder'] };
// Inferred: the bare family name of the model swarm runs by default for it (D19, D72).
const SPOKEN_BARE = { 'claude-opus-5-5': ['opus'], 'claude-sonnet-5-5': ['sonnet'], 'claude-haiku-5-5': ['haiku'], 'claude-fable-5-2': ['fable'], 'gpt-6.1-sol': ['sol'], 'muse-wonder-1.0': ['wonder'] };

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
  }));
}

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

export function parseClaudeBinary(path, helpText = '') {
  const baked = findInFile(path, BAKED_MARK);
  if (!baked) throw new Error(`no model table found in ${path}`);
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

// --- Discovery: runs each CLI's own listing. `run(command, args)` returns {status, stdout, stderr}; tests give their own.
const sh = (command, args) => spawnSync(command, args, { encoding: 'utf8', timeout: 120000, maxBuffer: 64 << 20 });

function must(run, command, args) {
  const out = run(command, args);
  if (out.status !== 0) throw new Error(`${command} ${args.join(' ')} exited ${out.status}: ${(out.stderr || out.stdout || '').trim().slice(0, 300)}`);
  return out.stdout;
}

const firstLine = (text) => text.trim().split('\n')[0].trim();

// Where Claude Code's own program is: the `claude` on PATH is a launcher, so it is the mise install, or SWARM_CLAUDE_BINARY.
export function claudeBinary(run = sh, env = process.env) {
  const asked = [env.SWARM_CLAUDE_BINARY];
  const which = run('mise', ['which', 'claude']);
  if (which.status === 0) asked.push(firstLine(which.stdout));
  asked.push(join(homedir(), '.local', 'share', 'mise', 'installs', 'claude', 'latest', 'claude'));
  return asked.find((p) => p && existsSync(p)) ?? null;
}

export const DISCOVERY = {
  claude: {
    command: 'the model table inside the claude program (claude --help for the efforts)',
    find(run, env) {
      const binary = claudeBinary(run, env);
      if (!binary) throw new Error('the claude program was not found (mise which claude; SWARM_CLAUDE_BINARY)');
      return { version: firstLine(must(run, binary, ['--version'])), models: parseClaudeBinary(binary, must(run, binary, ['--help'])) };
    },
  },
  codex: {
    command: 'codex debug models',
    find: (run) => ({ version: firstLine(must(run, 'codex', ['--version'])), models: parseCodexModels(JSON.parse(must(run, 'codex', ['debug', 'models']))) }),
  },
  agy: {
    command: 'agy models',
    find: (run) => ({ version: `agy ${firstLine(must(run, 'agy', ['--version']))}`, models: parseAgyModels(must(run, 'agy', ['models'])) }),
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
export function discoverAll({ run = sh, env = process.env, only = RUNNERS } = {}) {
  const found = {};
  for (const runner of only) {
    try {
      found[runner] = { command: DISCOVERY[runner].command, ...DISCOVERY[runner].find(run, env) };
    } catch (e) {
      found[runner] = { error: e.message };
    }
  }
  return found;
}

// --- The catalog: {schema, runners: {<runner>: {command, version, models: {<id>: {...}}}}}.
export function readCatalog(path = process.env.SWARM_MODEL_CATALOG || CATALOG_PATH) {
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
  for (const runner of RUNNERS) {
    const before = old?.runners?.[runner];
    const got = found[runner];
    if (!got || got.error) {
      if (before) runners[runner] = before;
      if (got?.error) notes.push(`${runner}: not refreshed: ${got.error}`);
      continue;
    }
    const models = {};
    for (const m of got.models) {
      const prev = before?.models?.[m.id];
      const spoken = [...new Set([...(prev?.spoken ?? []), ...(m.listed ? spokenNames(m.name) : []), ...(SPOKEN_BY_FITZ[m.id] ?? []), ...(SPOKEN_BARE[m.id] ?? [])])];
      const { id, ...rest } = m;
      models[id] = { ...rest, spoken, firstSeen: prev?.firstSeen ?? date };
      if (!rest.accepts?.length) delete models[id].accepts;
    }
    for (const [id, prev] of Object.entries(before?.models ?? {})) {
      if (!models[id]) models[id] = { ...prev, removed: prev.removed ?? date };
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
    }
  }
  const catalog = { schema: 1, runners };
  return { catalog, changed: JSON.stringify(old?.runners ?? null) !== JSON.stringify(runners), notes, added, removed };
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
  return `flagged: model "${model}" is not in the ${runner} model catalog (swarm models); closest: ${near.join(', ')}. It may fail when its agent starts`;
}

// The runner a model name belongs to by its form, as agents.mjs reads an agent() that names a model and no runner.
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
  return `  ${id}  [${bits.join('; ')}]  say: ${m.spoken.join(', ')}`;
}

// The push for models that came or went (D89): what each CLI gained or lost, that nothing is measured for them yet, and,
// for new ones, how to gather that data (D108); nothing starts by itself.
export function newsMessage(added, removed) {
  const count = (by) => Object.values(by).reduce((n, ids) => n + ids.length, 0);
  const lines = RUNNERS.flatMap((runner) => [
    added[runner] && `${runner}: new ${added[runner].join(', ')}`,
    removed[runner] && `${runner}: no longer listed ${removed[runner].join(', ')}`,
  ]).filter(Boolean);
  if (!lines.length) return null;
  const parts = [count(added) && `${count(added)} new`, count(removed) && `${count(removed)} removed`].filter(Boolean);
  return { title: `swarm: ${parts.join(', ')} model${count(added) + count(removed) === 1 ? '' : 's'}`, tags: 'sparkles', body: `${lines.join('\n')}\nNo performance data exists for ${count(added) ? 'the new ones yet. To gather it: /swarm-model-research in a swarm lead; nothing starts by itself.' : 'them yet.'}` };
}
