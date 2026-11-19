#!/usr/bin/env node
// The model research's preparer (D106): plain code, no agent. It works out what a re-run of model-research.js would
// gather, from the model catalog, the data's MANIFEST.json and index.json, and prints the run's args, frozen so a
// resume replays the same prompts; or it says there is nothing to do and starts nothing.
// Each step's model and effort come from the guide's current picks for that step's kind of work (D138).
//   node models/research/prepare.mjs --work <dir> [--models <id,id>|unmeasured] [--depth data|update|council]
//                                    [--sources <key,key>] [--date YYYY-MM-DD] [--roles <json>] [--own-evals <dir>]
//   node models/research/prepare.mjs brief --args <the args it printed>
//   node models/research/prepare.mjs blind --from <dir> --to <dir> --keys <file> --map <letter>=<key>,...
// The second form writes <work>/BRIEF.md from BRIEF.template.md; the third moves each council member's design folder
// under a letter, for the blind ranking.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import * as acorn from 'acorn';
import { AGY_LEVEL, AGY_REFUSED, EFFORTS } from '../../src/config.mjs';
import { readPicks } from '../../src/kinds.mjs';
import { currentPicks } from '../../src/model-guide.mjs';
import { RUNNERS, readCatalog, today, vendorOfModel } from '../../src/models.mjs';
import { runsRoot } from '../../src/state.mjs';

export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SCRIPT = join(REPO, 'models', 'research', 'model-research.js');
export const TEMPLATE = join(REPO, 'models', 'research', 'BRIEF.template.md');
export const DEPTHS = ['data', 'update', 'council'];
const modelsDir = () => process.env.SWARM_MODELS_DIR || join(REPO, 'models');

// A pure literal (the roles), as a value; anything else is a refusal.
function literal(node) {
  switch (node.type) {
    case 'Literal': return node.value;
    case 'TemplateLiteral': if (!node.expressions.length) return node.quasis[0].value.cooked; break;
    case 'ArrayExpression': return node.elements.map(literal);
    case 'ObjectExpression': return Object.fromEntries(node.properties.map((p) => [p.key.name ?? p.key.value, literal(p.value)]));
    default:
  }
  throw new Error(`model-research.js: DEFAULT_ROLES holds ${node.type} at line ${node.loc.start.line}, not a plain literal`);
}

// The roles and source keys the workflow script declares, read without running it, so they are written once.
export function scriptDefaults(source = readFileSync(SCRIPT, 'utf8')) {
  const ast = acorn.parse(source, { ecmaVersion: 'latest', sourceType: 'module', allowReturnOutsideFunction: true, locations: true });
  const declared = (name) => ast.body.flatMap((n) => (n.type === 'VariableDeclaration' ? n.declarations : [])).find((d) => d.id.name === name);
  const roles = declared('DEFAULT_ROLES');
  const sources = declared('SOURCES');
  if (!roles || !sources) throw new Error('model-research.js declares no DEFAULT_ROLES or SOURCES');
  const field = (el, name) => el.properties.find((p) => (p.key.name ?? p.key.value) === name)?.value;
  const keyOf = (el) => literal(field(el, 'key'));
  // A source marked `optIn: true` is gathered only when --sources names it.
  const optIn = sources.init.elements.filter((el) => field(el, 'optIn') && literal(field(el, 'optIn')) === true).map(keyOf);
  return { roles: literal(roles.init), sources: sources.init.elements.map(keyOf), optIn, rolesRange: [roles.start, roles.end] };
}

// The models swarm offers (as plain `swarm models` lists them), each as {id, runner, name, efforts}.
function offered(catalog) {
  const out = [];
  for (const runner of RUNNERS) {
    for (const [id, m] of Object.entries(catalog?.runners?.[runner]?.models ?? {})) {
      if (m.listed === false || m.removed || (runner === 'agy' && AGY_REFUSED.test(id))) continue;
      out.push({ id, runner, name: m.name ?? id, efforts: m.efforts.filter((e) => EFFORTS[runner].includes(e)), firstSeen: m.firstSeen });
    }
  }
  return out;
}

// A step's model and effort from a pick (D138): the first cell of the kind's column, outside asides, that is the
// runner's (`runner`), or another vendor's than `not` among Claude and Codex, and at `effort` when one is named.
// Agents of other vendors take part only where a step names their runner, as the council's seats do.
function pickCell(picks, { kind, column = 'start', effort }, runner, not) {
  const cells = (picks?.kinds ?? []).filter((k) => k?.kind === kind).flatMap((k) => k[column]?.cells ?? []);
  return cells.find((c) => !c.aside && typeof c.model === 'string'
    && (runner ? vendorOfModel(c.model) === runner : !not || (vendorOfModel(c.model) !== not && ['claude', 'codex'].includes(vendorOfModel(c.model))))
    && (!effort || c.effort === effort)) ?? null;
}

// agent()'s options for a cell: no runner for Claude, as the roles always had it; no effort for agy's ids that carry it.
function optsOf(cell, kind) {
  const runner = vendorOfModel(cell.model);
  const carries = runner === 'agy' && AGY_LEVEL.test(cell.model);
  return { ...(runner && runner !== 'claude' ? { runner } : {}), model: cell.model, ...(cell.effort && !carries ? { effort: cell.effort } : {}), kind };
}

const said = (cell) => `${cell.model}${cell.effort && !cell.model.endsWith(`-${cell.effort}`) ? ` ${cell.effort}` : ''}`;
// Where a cell came from, as the READY table and the run's log say it.
function lineOf(spec, cell) {
  const moved = cell.successorOf ? `, the newer model of ${said({ ...cell, model: cell.successorOf, effort: cell.successorEffort ?? cell.effort })} (D132)` : '';
  const kept = cell.keep ? `, kept: ${cell.keep}` : '';
  return `${spec.kind} ${spec.column ?? 'start'}: ${said(cell)}${moved}${kept}`;
}

// The Co-Authored-By name of a Claude model, from its catalog name ("Opus 5.5"). Another vendor's has no address
// written down anywhere, so --roles must give it.
function coauthorOf(opts, catalog, role) {
  const runner = vendorOfModel(opts.model);
  if (runner !== 'claude' || opts.runner) throw new Error(`role ${role}: its commits need a Co-Authored-By line and ${opts.model} is not a Claude model; give its coauthor with --roles`);
  // claude-opus-5-5 is "Opus 5.5" where the catalog has no name for it.
  const name = catalog?.runners?.claude?.models?.[opts.model]?.name ?? opts.model.replace(/^claude-/, '').replace(/^(\w)(\w*)-(.*)$/, (m, a, b, v) => `${a.toUpperCase()}${b} ${v.replaceAll('-', '.')}`);
  return `Claude ${name} <noreply@anthropic.com>`;
}

// Every step's options from the picks as swarm uses them (currentPicks: D132's newer models, `keep` kept), the
// fallback where the picks have no such cell, and --roles where given. { roles, from }: `from` says, per step, the picks
// line, "fallback: ..." or "given with --roles".
export function resolveRoles(spec, picks, catalog, given = {}) {
  const current = picks ? currentPicks(picks, catalog) : null;
  const roles = {};
  const from = {};
  const one = (role, s, runner, not, fallback) => {
    const cell = pickCell(current, s, runner, not);
    if (cell) return { opts: optsOf(cell, s.kind), line: lineOf(s, cell) };
    const where = `${s.kind} ${s.column ?? 'start'}${runner ? ` for ${runner}` : not ? ` for another vendor than ${not}` : ''}${s.effort ? ` at ${s.effort}` : ''}`;
    return { opts: { ...fallback, kind: s.kind }, line: `fallback: models/picks.json has no ${where}; ran ${said(fallback)}` };
  };
  // A step that needs another vendor than another step's is resolved after it.
  const order = Object.keys(spec).sort((a, b) => Number(Boolean(spec[a].otherThan)) - Number(Boolean(spec[b].otherThan)));
  for (const role of order) {
    const s = spec[role];
    if (role in given) {
      roles[role] = withKind(given[role], s);
      from[role] = 'given with --roles';
      continue;
    }
    if (Array.isArray(s)) {
      const got = s.map((seat) => ({ seat, ...one(role, seat, seat.runner, null, seat.fallback) }));
      roles[role] = got.map(({ seat, opts }) => (seat.key ? { key: seat.key, opts } : opts));
      const fell = got.map(({ seat, line }, i) => (line.startsWith('fallback') ? seat.key ?? `#${i + 1}` : null)).filter(Boolean);
      from[role] = `${fell.length ? `fallback for ${fell.join(', ')}; ` : ''}${got.map(({ seat, line }) => (seat.key ? `${seat.key}: ${line}` : line)).join('; ')}`;
    } else if (s.each) {
      const got = s.each.map((runner, i) => one(role, s, runner, null, s.fallback[i]));
      roles[role] = got.map((g) => g.opts);
      const fell = s.each.filter((runner, i) => got[i].line.startsWith('fallback'));
      from[role] = `${fell.length ? `fallback for ${fell.join(', ')}; ` : ''}${got.map((g) => g.line).join('; ')}`;
    } else {
      const other = s.otherThan ? roles[s.otherThan] : null;
      const not = other ? (other.opts ?? other).runner ?? 'claude' : null;
      const got = one(role, s, s.runner, not, s.fallback);
      from[role] = got.line;
      roles[role] = s.coauthor ? { opts: got.opts } : got.opts;
    }
  }
  // A co-author is the model of the step whose work the commit holds, which may be another step (splice: the proposers).
  for (const role of order) {
    const s = spec[role];
    if (!s.coauthor || role in given) continue;
    const of = roles[s.coauthor];
    roles[role].coauthor = coauthorOf(of.opts ?? of, catalog, role);
  }
  return { roles: Object.fromEntries(Object.keys(spec).map((k) => [k, roles[k]])), from: Object.fromEntries(Object.keys(spec).map((k) => [k, from[k]])) };
}

// A role given with --roles, in the shape the script reads, with its step's kind where it names none.
function withKind(value, s) {
  const add = (opts, kind) => (opts && typeof opts === 'object' && !('kind' in opts) ? { ...opts, kind } : opts);
  if (Array.isArray(value)) return value.map((v, i) => (v?.opts ? { ...v, opts: add(v.opts, (Array.isArray(s) ? s[i] ?? s[0] : s).kind) } : add(v, (Array.isArray(s) ? s[i] ?? s[0] : s).kind)));
  if (value?.opts) return { ...value, opts: add(value.opts, s.kind) };
  return add(value, s.kind);
}

const measured = (index, id) => Object.values(index?.models?.[id] ?? {}).some((cell) => (cell?.family?.quality ?? 0) > 0);
const list = (value) => value.split(',').map((s) => s.trim()).filter(Boolean);
// Where our own eval keeps its rows (the own-evals source), unless --own-evals names another folder.
export const OWN_EVALS = join(homedir(), '.local', 'share', 'agent-work', 'swarm-model-evals', 'eval');

// { run: false, why } or { run: true, args }. Throws on an option it cannot use.
export function prepare({ catalog, manifest, index, picks = readPicks(modelsDir()), argv, today: date = today(), defaults = scriptDefaults(), repo = REPO, runs = runsRoot() }) {
  const { values: o } = parseArgs({
    args: argv,
    options: { work: { type: 'string' }, models: { type: 'string' }, depth: { type: 'string' }, sources: { type: 'string' }, date: { type: 'string' }, roles: { type: 'string' }, 'own-evals': { type: 'string' } },
    allowPositionals: false,
  });
  if (!o.work) throw new Error('--work <dir> is required: the research folder (agent-work own swarm-model-research-<date>)');
  const depth = o.depth ?? 'update';
  if (!DEPTHS.includes(depth)) throw new Error(`unknown depth "${depth}". Known: ${DEPTHS.join(', ')}`);
  const sources = o.sources ? list(o.sources) : defaults.sources.filter((s) => !(defaults.optIn ?? []).includes(s));
  const unknownSource = sources.filter((s) => !defaults.sources.includes(s));
  if (unknownSource.length || !sources.length) throw new Error(`unknown source "${unknownSource.join(', ')}". Known: ${defaults.sources.join(', ')}`);
  const runDate = o.date ?? date;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(runDate)) throw new Error(`--date must be YYYY-MM-DD, not "${runDate}"`);
  if (!catalog) throw new Error('no model catalog (models/catalog.json, or SWARM_MODEL_CATALOG)');
  const given = o.roles ? JSON.parse(o.roles) : {};
  const unknownRole = Object.keys(given).filter((k) => !(k in defaults.roles));
  if (unknownRole.length) throw new Error(`unknown role "${unknownRole.join(', ')}". Known: ${Object.keys(defaults.roles).join(', ')}`);
  const { roles, from: rolesFrom } = resolveRoles(defaults.roles, picks, catalog, given);
  const since = manifest?.asOf ?? null;
  const all = offered(catalog);
  let models;
  if (o.models === 'unmeasured') {
    if (!index) throw new Error('--models unmeasured needs models/data/index.json (node src/model-data.mjs build makes it)');
    models = all.filter((m) => !measured(index, m.id));
    if (!models.length) return { run: false, why: `every listed model has a quality row in the data of ${since}` };
  } else if (o.models) {
    const asked = list(o.models);
    const known = Object.fromEntries(RUNNERS.flatMap((runner) => Object.entries(catalog.runners?.[runner]?.models ?? {}).map(([id, m]) => [id, { id, runner, name: m.name ?? id, efforts: m.efforts.filter((e) => EFFORTS[runner].includes(e)) }])));
    const unknown = asked.filter((id) => !known[id]);
    if (unknown.length) throw new Error(`not in the model catalog: ${unknown.join(', ')} (swarm models --all lists every id)`);
    models = asked.map((id) => known[id]);
  } else {
    if (!manifest) throw new Error('no models/data/MANIFEST.json, so nothing says how new the data is; name the models with --models');
    models = all.filter((m) => m.firstSeen > since);
    if (!models.length) return { run: false, why: `no listed model is newer than the data of ${since}` };
  }
  models = models.map(({ id, runner, name, efforts }) => ({ id, runner, name, efforts }));
  const args = { work: resolve(o.work), repo, runs, date: runDate, since, depth, models, sources, roles, rolesFrom };
  if (sources.includes('own-evals')) args.ownEvals = resolve(o['own-evals'] ?? OWN_EVALS);
  return { run: true, args };
}

// The brief every agent of the run reads first, with the run's folder, checkout and date in place.
export function fillBrief(template, { work, repo, date }) {
  const values = { work, repo, date, stamp: date.replaceAll('-', '') };
  return template.replace(/\{\{(\w+)\}\}/g, (whole, name) => {
    if (!(name in values)) throw new Error(`BRIEF.template.md: unknown placeholder ${whole}`);
    return values[name];
  });
}

// Moves <from>/<key>/ to <to>/<letter>/ for each letter=key, and writes the key to <keys>. A folder already moved
// (a resume) counts as moved; a member that wrote nothing is missing.
export function blind({ from, to, keys, map }) {
  const pairs = list(map).map((pair) => pair.split('='));
  if (!pairs.length || pairs.some(([letter, key]) => !/^[A-Z]$/.test(letter ?? '') || !/^[a-z0-9-]+$/.test(key ?? ''))) {
    throw new Error('--map must be <letter>=<key>,..., such as W=astra,X=fable');
  }
  const moved = [];
  const missing = [];
  for (const [letter, key] of pairs) {
    const source = join(from, key);
    const target = join(to, letter);
    if (existsSync(source)) {
      mkdirSync(to, { recursive: true });
      cpSync(source, target, { recursive: true });
      rmSync(source, { recursive: true });
      moved.push(letter);
    } else if (existsSync(target)) moved.push(letter);
    else missing.push(letter);
  }
  mkdirSync(dirname(keys), { recursive: true });
  writeFileSync(keys, `${JSON.stringify(Object.fromEntries(pairs), null, 2)}\n`);
  return { moved, missing };
}

const readJson = (path) => (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null);

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  try {
    if (argv[0] === 'brief') {
      const { values } = parseArgs({ args: argv.slice(1), options: { args: { type: 'string' } } });
      if (!values.args) throw new Error('brief needs --args, the JSON the preparer printed');
      const runArgs = JSON.parse(values.args);
      mkdirSync(runArgs.work, { recursive: true });
      writeFileSync(join(runArgs.work, 'BRIEF.md'), fillBrief(readFileSync(TEMPLATE, 'utf8'), runArgs));
      process.stdout.write(`wrote ${join(runArgs.work, 'BRIEF.md')}\n`);
    } else if (argv[0] === 'blind') {
      const { values } = parseArgs({ args: argv.slice(1), options: { from: { type: 'string' }, to: { type: 'string' }, keys: { type: 'string' }, map: { type: 'string' } } });
      if (!values.from || !values.to || !values.keys || !values.map) throw new Error('blind needs --from, --to, --keys and --map');
      process.stdout.write(`${JSON.stringify(blind(values))}\n`);
    } else {
      const dir = modelsDir();
      const out = prepare({ catalog: readCatalog(), manifest: readJson(join(dir, 'data', 'MANIFEST.json')), index: readJson(join(dir, 'data', 'index.json')), argv });
      if (!out.run) {
        process.stderr.write(`nothing to do: ${out.why}\n`);
        process.exit(3);
      }
      for (const [role, from] of Object.entries(out.args.rolesFrom)) process.stderr.write(`${from.startsWith('fallback') ? 'flagged: ' : ''}role ${role}: ${from}\n`);
      process.stdout.write(`${JSON.stringify(out.args)}\n`);
    }
  } catch (e) {
    process.stderr.write(`prepare: ${e.message}\n`);
    process.exit(2);
  }
}
