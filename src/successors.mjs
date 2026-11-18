// A newer model of the same line replaces the old one wherever swarm itself chooses a model (D131): the default agent
// model of each runner, the lead step-down, profiles, and the picks the guide prints. "Line" and "newer" are read from
// the id's form, per vendor, and only the models the installed CLI lists (the catalog, D89) count. A model a script or a
// lead names in an agent() call is kept as named; swarm says that a newer one exists. Imports nothing of the engine.

// The efforts in order, for the closest one a successor has.
const EFFORT_ORDER = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
// Codex's tiers in swarm's words, slowest first; standard is always there.
const TIER_ORDER = ['standard', 'fast', 'ultrafast'];
const AGY_EFFORT = /-(low|medium|high|xhigh|max)$/;
const version = (...parts) => parts.map((p) => Number(p ?? 0));

// Each vendor's id forms: the line is the id with its version taken out; the version is its numbers, major first.
// claude-opus-5-5 (opus 5.5), claude-opus-5 (5.0) and the old claude-3-5-sonnet (sonnet 3.5); gpt-6.1-sol, gpt-6-astra;
// agy's gemini-4-carbon-medium, whose last word is the effort; muse-wonder-1.0, muse-wonder-full-1.0 (a line of its own)
// and muse-spark-1.3-contributor (a variant, its own line). Ids of no such form (gpt-5.5, gemini-pro-orchestrator,
// codex-auto-review, a dated Claude id) have no line, so no successor.
const FORMS = {
  claude: [
    [/^claude-([a-z]+)-(\d+)(?:-(\d+))?$/, (m) => ({ line: `claude-${m[1]}`, version: version(m[2], m[3]) })],
    [/^claude-(\d+)-(\d+)-([a-z]+)$/, (m) => ({ line: `claude-${m[3]}`, version: version(m[1], m[2]) })],
  ],
  codex: [[/^gpt-(\d+)(?:\.(\d+))?-([a-z]+)$/, (m) => ({ line: `gpt-${m[3]}`, version: version(m[1], m[2]) })]],
  agy: [[/^gemini-(\d+)(?:\.(\d+))?-([a-z]+)(?:-(low|medium|high|xhigh|max))?$/, (m) => ({ line: `gemini-${m[3]}`, version: version(m[1], m[2]), effort: m[4] ?? null })]],
  muse: [[/^muse-([a-z]+(?:-[a-z]+)*?)-(\d+)\.(\d+)(-[a-z]+)?$/, (m) => ({ line: `muse-${m[1]}${m[4] ?? ''}`, version: version(m[2], m[3]) })]],
};

// An id's line and version for a runner, or null when its form has none. A Claude "[1m]" form is its model's.
export function lineOf(runner, id) {
  if (typeof id !== 'string') return null;
  const bare = id.replace(/\[1m\]$/i, '');
  for (const [form, read] of FORMS[runner] ?? []) {
    const m = form.exec(bare);
    if (m) return read(m);
  }
  return null;
}

// Positive when version a is newer than b.
export function compareVersions(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

// What counts: a model the CLI lists now, never a hidden or removed one.
const offered = (m) => m.listed !== false && !m.removed;

// The closest of `have` to `want` by the order; a tie goes to the lower one. Null when `have` is empty.
function closest(order, want, have) {
  const at = order.indexOf(want);
  const ranked = have.filter((x) => order.includes(x)).sort((a, b) => Math.abs(order.indexOf(a) - at) - Math.abs(order.indexOf(b) - at) || order.indexOf(a) - order.indexOf(b));
  return ranked[0] ?? null;
}

// The newest listed model of id's line, when it is newer than id: { model, of, effort? } or null. agy's id keeps its
// effort: the successor of gemini-4-carbon-medium is gemini-<newer>-carbon-medium, or its closest effort when that
// version has no medium (`effort` then names the one it had); a bare family name (gemini-4-carbon) gets the bare one.
export function successorOf(catalog, runner, id) {
  const own = lineOf(runner, id);
  const models = catalog?.runners?.[runner]?.models;
  if (!own || !models) return null;
  const newer = Object.entries(models).filter(([, m]) => offered(m))
    .map(([mid]) => ({ id: mid, ...lineOf(runner, mid) }))
    .filter((x) => x.line === own.line && compareVersions(x.version, own.version) > 0);
  if (!newer.length) return null;
  newer.sort((a, b) => compareVersions(b.version, a.version) || a.id.localeCompare(b.id));
  const top = newer.filter((x) => compareVersions(x.version, newer[0].version) === 0);
  if (runner !== 'agy') return { model: top[0].id, of: id };
  const family = top[0].id.replace(AGY_EFFORT, '');
  if (!own.effort) return { model: family, of: id };
  const effort = closest(EFFORT_ORDER, own.effort, top.map((x) => x.effort).filter(Boolean));
  if (!effort) return { model: family, of: id };
  return { model: `${family}-${effort}`, of: id, ...(effort !== own.effort ? { effort: own.effort } : {}) };
}

// The model swarm uses where it chooses: the id's successor, or the id itself.
export const newest = (catalog, runner, id) => successorOf(catalog, runner, id)?.model ?? id;

// Every listed or once-listed id of the catalog that has a successor, with what a run needs to fit its effort and tier
// to it: { <runner>: { <id>: { model, efforts, tiers } } }. Kept in run.json at launch, so a resume resolves the same
// models whatever the catalog says by then (the key of an agent that names no model holds it, D19).
export function successorMap(catalog) {
  const out = {};
  for (const [runner, r] of Object.entries(catalog?.runners ?? {})) {
    for (const id of Object.keys(r.models ?? {})) {
      const s = successorOf(catalog, runner, id);
      if (!s) continue;
      const m = r.models[s.model] ?? r.models[`${s.model}-medium`] ?? {};
      (out[runner] ??= {})[id] = { model: s.model, efforts: m.efforts ?? [], tiers: m.tiers ?? [] };
    }
  }
  return out;
}

// An effort and tier fitted to the successor: each kept when it has it, else its closest, with a note saying so. A
// successor whose catalog entry names no efforts takes any (agy's carry theirs in the id).
export function fitToSuccessor(entry, { effort, tier, allowed = null } = {}) {
  const notes = [];
  let fitted = effort;
  const efforts = (entry.efforts ?? []).filter((e) => !allowed || allowed.includes(e));
  if (effort !== undefined && efforts.length && !efforts.includes(effort)) {
    fitted = closest(EFFORT_ORDER, effort, efforts);
    notes.push(`effort ${fitted}, the closest it has to ${effort}`);
  }
  let fittedTier = tier;
  if (tier !== undefined && tier !== 'standard' && !(entry.tiers ?? []).includes(tier)) {
    fittedTier = closest(TIER_ORDER, tier, ['standard', ...(entry.tiers ?? [])]);
    notes.push(`tier ${fittedTier}, the closest it has to ${tier}`);
  }
  return { effort: fitted, tier: fittedTier, notes };
}

// The advice for a model a script or lead names that has a successor: kept as named, never changed (D131).
export const keptNote = (s) => `model ${s.of} is kept as named; a newer model of its line is listed: ${s.model} (swarm uses ${s.model} wherever it chooses the model)`;
