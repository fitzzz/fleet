// The model effectiveness summary (D97): `fleet models --summary` prints two tables from the current data, never from
// numbers typed by hand. By area: each kind of work's four columns of models/picks.json (start, step up, cheaper, does
// not pay) in the guide's own words, its values filled from the measures and its citations left out. By model: each
// model family fleet offers that has a cell on the composite index (the guide's curve board), with its score, dollars
// and minutes there at medium, or at its lowest measured effort, labelled; its score at every effort; and the kinds
// whose picks name it. Families with no index cell are one last row: unknown, not good. The skill
// skills/fleet-model-effectiveness-summary/ prints these tables and adds a verdict per model written from them.
import { COLUMNS, column, dollars, minutes, num } from './model-guide.mjs';

// Each kind's name in the table (Fitz's table of 2026-11-13); a kind not here shows its id.
export const AREAS = {
  general: 'General', implement: 'Writing code', review: 'Code review', verify: 'Verify', 'large-repo': 'Large codebase',
  plan: 'Planning', research: 'Research', extract: 'Extract facts from files', judge: 'Judge', synthesize: 'Merge reports', browser: 'Browser',
};
const AREA_HEAD = ['Area (strength of evidence; boards)', 'Start', 'When a miss is costly', 'Cheap option', "Doesn't pay"];
export const INDEX_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const EFFORT_ORDER = ['none', 'minimal', ...INDEX_EFFORTS, 'ultra'];
const COLUMN_LABEL = { start: 'start', stepUp: 'step up', cheaper: 'cheaper', avoid: "doesn't pay" };

// A citation in parentheses, `(aa-1880)`, `(r2c-58682, r2c-60942)`, `(vi-81..82)`, `(aa-747; rule 7)`, and the space
// before it. The summary leaves them out: `fleet models --kind <kind>` and the guide keep them.
const CITE = String.raw`(?:[a-z][a-z0-9]*-\d+(?:\.\.\d+)?|rule \d+)`;
const CITATION = new RegExp(String.raw`\s*\(${CITE}(?:[,;]\s*${CITE})*\)`, 'g');
export const withoutCitations = (text) => text.replace(CITATION, '');

// An agy id carries its effort (gemini-4-carbon-medium); its family is the id without it.
export const familyOf = (model, effort) => (effort && model.endsWith(`-${effort}`) ? model.slice(0, -effort.length - 1) : model);

function catalogModels(catalog) {
  const out = new Map();
  for (const [runner, r] of Object.entries(catalog?.runners ?? {})) for (const [id, m] of Object.entries(r.models ?? {})) out.set(id, { runner, entry: m });
  return out;
}

// "Gemini 4 Carbon (Medium)" names the family "Gemini 4 Carbon".
const familyName = (entry, id) => (entry?.name ?? id).replace(/\s*\((minimal|low|medium|high|xhigh|max)\)$/i, '');

/**
 * The summary's data. `offered(runner, id, entry)` says whether fleet offers a catalog model (fleet models without
 * --all); `picksBehind` is the line saying the picks are older than the data, or null.
 */
export function buildSummary(picks, measures, catalog, { offered = () => true, picksBehind = null } = {}) {
  const models = catalogModels(catalog);
  const families = new Map();
  for (const [id, { runner, entry }] of models) {
    if (!offered(runner, id, entry)) continue;
    const family = familyOf(id, entry.efforts?.length === 1 ? entry.efforts[0] : null);
    if (!families.has(family)) families.set(family, { family, name: familyName(entry, id), runner });
  }
  const nameOf = (model, effort) => {
    const found = models.get(model);
    const family = familyOf(model, effort);
    const name = found ? familyName(found.entry, family) : family;
    return effort ? `${name} ${effort}` : name;
  };
  const cellName = (c) => nameOf(c.model, c.effort);

  const boardId = picks.curve?.board ?? 'aa-index';
  const board = measures.boards?.[boardId] ?? null;

  const areas = (picks.kinds ?? []).map((k) => {
    const boards = [...new Set(COLUMNS.flatMap((col) => (k[col]?.cells ?? []).filter((c) => c.board && !c.aside).map((c) => c.board)))];
    const text = (col) => withoutCitations(column(k[col] ?? {}, cellName)).trim() || '-';
    return {
      kind: k.kind,
      area: AREAS[k.kind] ?? k.kind,
      strength: k.evidence?.strength ?? null,
      evidence: k.evidence ? withoutCitations(column(k.evidence, cellName)).trim() : null,
      boards: boards.map((id) => ({ id, name: measures.boards?.[id]?.name ?? id })),
      columns: Object.fromEntries(COLUMNS.map((col) => [col, text(col)])),
    };
  });

  // Every place the picks name a model: {kind, column, effort, board}.
  const named = new Map();
  for (const k of picks.kinds ?? []) {
    for (const col of COLUMNS) {
      for (const c of k[col]?.cells ?? []) {
        if (c.aside) continue;
        const family = familyOf(c.model, c.effort);
        if (!named.has(family)) named.set(family, []);
        named.get(family).push({ kind: k.kind, column: col, effort: c.effort ?? null, board: c.board ?? null });
      }
    }
  }

  const rows = [];
  const unknown = [];
  for (const f of families.values()) {
    const cells = (board?.cells ?? []).filter((c) => (c.family ?? familyOf(c.model, c.effort)) === f.family);
    const at = Object.fromEntries(cells.map((c) => [c.effort ?? 'none', c]));
    const efforts = Object.fromEntries(INDEX_EFFORTS.map((e) => [e, at[e] ? { quality: at[e].quality, cost: at[e].cost ?? null, minutes: at[e].minutes ?? null } : null]));
    const lowest = EFFORT_ORDER.find((e) => at[e]) ?? Object.keys(at)[0];
    const head = at.medium ? 'medium' : lowest;
    const picked = named.get(f.family) ?? [];
    if (!head) {
      unknown.push({ ...f, picked });
      continue;
    }
    const c = at[head];
    rows.push({ ...f, headline: { effort: head, quality: c.quality, cost: c.cost ?? null, minutes: c.minutes ?? null }, efforts, picked });
  }
  rows.sort((a, b) => b.headline.quality - a.headline.quality || a.family.localeCompare(b.family));
  return {
    picksAsOf: picks.asOf ?? null,
    asOf: measures.asOf ?? null,
    picksBehind,
    board: { id: boardId, name: board?.name ?? boardId, decimals: board?.decimals ?? 1 },
    areas,
    models: rows,
    unknown,
  };
}

const cell = (text) => String(text).replace(/\|/g, '\\|').replace(/\n/g, ' ');
const tableLines = (head, body) => [`| ${head.join(' | ')} |`, `|${'---|'.repeat(head.length)}`, ...body.map((r) => `| ${r.map(cell).join(' | ')} |`)];

// "start: general medium, implement medium; step up: general high".
const pickedText = (picked, columns) => columns.map((col) => {
  const here = picked.filter((p) => p.column === col);
  return here.length ? `${COLUMN_LABEL[col]}: ${here.map((p) => `${p.kind}${p.effort ? ` ${p.effort}` : ''}`).join(', ')}` : null;
}).filter(Boolean).join('; ') || '-';

export function renderSummary(s) {
  const d = s.board.decimals;
  const withD = (c) => ({ ...c, decimals: d });
  const lines = [
    `Model effectiveness summary: picks of ${s.picksAsOf ?? 'unknown'}, model data of ${s.asOf ?? 'unknown'}.`,
    ...(s.picksBehind ? [s.picksBehind] : []),
    'A value reads score · dollars · minutes for one task of a board; compare within a board, never across boards. A step up reads the points gained for the multiple of dollars and minutes.',
    '',
    '**By area:**',
    '',
    ...tableLines(AREA_HEAD, s.areas.map((a) => [
      `${a.area} (${[a.strength, a.boards.map((b) => b.name).join(', ')].filter(Boolean).join('; ')})`,
      ...COLUMNS.map((col) => a.columns[col]),
    ])),
    '',
    `**By model.** Quality, speed and price are one task of the ${s.board.name} (${s.board.id}) at medium, or at the lowest effort measured where it says so.`,
    '',
    ...tableLines(['Model', 'Runner', 'Quality', 'Speed', 'Price', `${s.board.name}: ${INDEX_EFFORTS.join(' / ')}`, 'Picked for', "Doesn't pay for"], [
      ...s.models.map((m) => {
        const h = withD(m.headline);
        return [
          m.name,
          m.runner,
          `${num(h.quality, d)}${h.effort === 'medium' ? '' : ` at ${h.effort}`}`,
          h.minutes === null ? 'unknown' : minutes(h),
          h.cost === null ? 'unknown' : dollars(h),
          INDEX_EFFORTS.map((e) => (m.efforts[e] ? num(m.efforts[e].quality, d) : '-')).join(' / '),
          pickedText(m.picked, ['start', 'stepUp', 'cheaper']),
          pickedText(m.picked, ['avoid']).replace(/^doesn't pay: /, ''),
        ];
      }),
      ...(s.unknown.length ? [[s.unknown.map((m) => m.name).join(', '), [...new Set(s.unknown.map((m) => m.runner))].join(', '), 'unknown, not good: no score on this board', 'unknown', 'unknown', '-', pickedText(s.unknown.flatMap((m) => m.picked), ['start', 'stepUp', 'cheaper']), '-']] : []),
    ]),
  ];
  return `${lines.join('\n')}\n`;
}
