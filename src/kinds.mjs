// The kind of work an agent() step does (D105): one of eleven names, recorded on the agent's row, never part of its
// cache key, and only ever a flagged: line (G48): when models/picks.json measures its model and effort as a weak choice
// for that kind, or when a browser step runs above medium.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const KINDS = ['plan', 'implement', 'large-repo', 'review', 'verify', 'research', 'extract', 'judge', 'synthesize', 'browser', 'general'];

const MODELS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'models');
// Browser work runs at medium effort or lower (Fitz's rule).
const ABOVE_MEDIUM = ['high', 'xhigh', 'max', 'ultra'];

// The measured picks, or null when picks.json is missing or does not parse: a flag source, never a reason to fail.
export function readPicks(dir = process.env.SWARM_MODELS_DIR || MODELS_DIR) {
  try {
    const picks = JSON.parse(readFileSync(join(dir, 'picks.json'), 'utf8'));
    return Array.isArray(picks?.kinds) ? picks : null;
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

// The flagged: line for this step, or null.
export function kindFlag(picks, catalog, kind, model, effort) {
  if (!kind) return null;
  if (kind === 'browser' && ABOVE_MEDIUM.includes(effort)) return `flagged: kind 'browser' at ${effort}: browser work runs at medium or lower`;
  if (!picks?.kinds || typeof model !== 'string') return null;
  const ids = catalogIds(catalog, model, effort);
  for (const row of picks.kinds) {
    if (row?.kind !== kind) continue;
    const cell = (row.weak?.cells ?? []).find((c) => !c.aside && ids.has(c.model) && (c.effort == null || c.effort === effort));
    if (!cell) continue;
    const why = cell.because ?? `Q${cell.q} on ${cell.board}`;
    return `flagged: ${cell.model} at ${effort ?? 'its default effort'} is a measured weak choice for kind '${kind}' (${why}); swarm models --kind ${kind} lists the measured cells`;
  }
  return null;
}
