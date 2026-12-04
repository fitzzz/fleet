// The kind of work an agent() step does (D105): one of eleven names, recorded on the agent's row, never part of its
// cache key, and only ever a flagged: line (G48, D114): when a browser step runs above medium, when models/picks.json
// lists the model and effort as one that does not pay for that kind, or when a step at xhigh, max or ultra names a model
// and effort no pick of that kind names. A top-effort step with no kind, and many at once, are flagged too (D138).
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { env as fleetEnv } from './env.mjs';

export const KINDS = ['plan', 'implement', 'large-repo', 'review', 'verify', 'research', 'extract', 'judge', 'synthesize', 'browser', 'general'];

const MODELS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'models');
// Browser work runs at medium effort or lower (Fitz's rule).
const ABOVE_MEDIUM = ['high', 'xhigh', 'max', 'ultra'];
// Efforts no kind starts at: a step there needs a pick that names it (D112).
export const TOP_EFFORTS = ['xhigh', 'max', 'ultra'];
// How many agents on one model at a top effort, started by one parallel() or pipeline(), are flagged (D138).
export const FAN_OUT = 4;

// A step's effort when it is a top one, also where agy's model id carries it (gemini-4-hydrogen-xhigh); else null.
export function topEffort(model, effort) {
  const level = effort ?? /-(xhigh|max)$/.exec(model ?? '')?.[1];
  return TOP_EFFORTS.includes(level) ? level : null;
}

// The two flags of D138, for every workflow, worded once for the run's log and for swarm check: a step at a top effort
// that names no kind, which no pick can be checked against; and many agents at a top effort at once (D136).
export const noKindFlag = (model, effort) => `flagged: ${model ? `${model} at ` : ''}${effort} with no kind; the guide cannot check it (name the step's kind: swarm --skill models)`;
export const fanOutFlag = (n, effort, model, form) => `flagged: ${n} agents at ${effort} at once on ${model ?? 'the default model'} in one ${form}(): re-pick for the smaller job (D136)`;
// A cell in these columns without `aside` is a pick (picks.json schema 2).
const PICK_COLUMNS = ['start', 'stepUp', 'cheaper'];

// The measured picks, or null when picks.json is missing, does not parse or is not schema 2 (version 1's columns are
// not these): a flag source, never a reason to fail.
export function readPicks(dir = fleetEnv('MODELS_DIR') || MODELS_DIR) {
  try {
    const picks = JSON.parse(readFileSync(join(dir, 'picks.json'), 'utf8'));
    return picks?.schema === 2 && Array.isArray(picks.kinds) ? picks : null;
  } catch {
    return null;
  }
}

// The catalog ids a model name may stand for: itself, the id that accepts it as another name (haiku, a dated id), and
// for agy's bare family name the id with the effort as its level (gemini-4-carbon at high is gemini-4-carbon-high).
function catalogIds(catalog, model, effort) {
  const name = model.replace(/\[1m\]$/i, '');
  const ids = new Set([name]);
  for (const runner of Object.values(catalog?.runners ?? {})) {
    for (const [id, m] of Object.entries(runner.models ?? {})) {
      if (m.accepts?.includes(name) || (effort && id === `${name}-${effort}`)) ids.add(id);
    }
  }
  return ids;
}

// The guide's number format (src/model-guide.mjs): half up on the absolute value, the sign kept.
function num(x, d) {
  const v = Math.floor(Math.abs(x) * 10 ** d + 0.5 + 1e-9) / 10 ** d;
  return `${x < 0 && v > 0 ? '-' : ''}${v.toFixed(d)}`;
}

// A cell's model and effort as a log line says them: agy's ids that carry the effort are said once.
const named = (c) => (!c.effort || c.model.endsWith(`-${c.effort}`) ? c.model : `${c.model} ${c.effort}`);

// What a cell of the avoid column measured: its gain over the cell it is set against, else its author's reason, else
// its own values.
function measured(c) {
  const on = c.board ? ` on ${c.board}` : '';
  const d = c.decimals ?? 1;
  if (c.delta && typeof c.delta.points === 'number') {
    const points = num(c.delta.points, d);
    const prices = [['cost', '$'], ['time', 'min']].filter(([k]) => typeof c.delta[k] === 'number').map(([k, unit]) => `${num(c.delta[k], 1)}x ${unit}`);
    return `${points.startsWith('-') ? points : `+${points}`}${prices.length ? ` for ${prices.join(', ')}` : ''}${c.vs ? ` over ${named(c.vs)}` : ''}${on}`;
  }
  if (c.because) return c.because;
  if (typeof c.quality !== 'number') return `listed${on}`;
  const values = [num(c.quality, d)];
  if (typeof c.cost === 'number') values.push(`$${num(c.cost, c.cost >= 100 ? 0 : 2)}`);
  if (typeof c.minutes === 'number') values.push(`${num(c.minutes, c.minutes >= 10 ? 0 : 1)}m`);
  return `${values.join(' · ')}${on}`;
}

// The flagged: line for this step, or null. One line at most, in this order: browser above medium; a cell of the
// kind's "does not pay" column; xhigh, max or ultra that no pick of the kind names. A pick is never flagged.
export function kindFlag(picks, catalog, kind, model, effort) {
  if (!kind) return null;
  if (kind === 'browser' && ABOVE_MEDIUM.includes(effort)) return `flagged: kind 'browser' at ${effort}: browser work runs at medium or lower`;
  if (!picks?.kinds || typeof model !== 'string') return null;
  const rows = picks.kinds.filter((row) => row?.kind === kind);
  if (!rows.length) return null;
  const ids = catalogIds(catalog, model, effort);
  // A pick moved to a newer model of its line (D132) still names the model it was measured on: a step on either is no flag.
  const matches = (c) => !c.aside && (ids.has(c.model) || ids.has(c.successorOf)) && (c.effort == null || c.effort === effort || (c.successorEffort != null && c.successorEffort === effort));
  const picked = rows.flatMap((row) => PICK_COLUMNS.flatMap((col) => (row[col]?.cells ?? []).filter((c) => !c.aside)));
  if (picked.some(matches)) return null;
  const avoid = rows.flatMap((row) => row.avoid?.cells ?? []).find(matches);
  if (avoid) {
    return `flagged: ${avoid.model} at ${effort ?? 'its default effort'} does not pay for kind '${kind}' (${measured(avoid)}); swarm models --kind ${kind} shows what each effort buys`;
  }
  if (!TOP_EFFORTS.includes(effort)) return null;
  const starts = [...new Set(rows.flatMap((row) => (row.start?.cells ?? []).filter((c) => !c.aside).map(named)))];
  const start = starts.length > 1 ? `${starts.slice(0, -1).join(', ')} and ${starts.at(-1)}` : (starts[0] ?? 'no measured cell');
  return `flagged: kind '${kind}' at ${effort}: no measured pick names ${model} at ${effort}; the picks start at ${start}; swarm models --kind ${kind} shows what the step up buys and costs`;
}
