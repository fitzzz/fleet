// The skill's pages (D118): `fleet --skill <topic>`, `fleet --skill models <kind>` and `fleet --skill all`.
// The authored text is docs/authoring/<segment>.md, one file per segment; SEGMENTS is their order. Each page names its
// segments (ASTRA-REVIEW section 3's map); a segment that two pages need is one file named by both, and `all` prints it
// once. docs/AUTHORING.md is generated: a comment line, then every segment joined in order (`--write` makes it,
// `--check` fails when it differs). Edit docs/authoring/<segment>.md, then run `node src/skill-pages.mjs --write`.
// Every route reads the segment files, never AUTHORING.md. Reading a page needs no herdr-core and no lead.
import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// The segments, in the handbook's order. Each is docs/authoring/<name>.md.
export const SEGMENTS = [
  'core', 'default-model', 'browser', 'models', 'running', 'codex-lead', 'request-and-summary', 'blocked',
  'failed-notice', 'usage-limit-notice', 'script-shape', 'api', 'codex-folders', 'claude-folders', 'readonly',
  'restrictions', 'failures-call', 'end-message', 'script-limits', 'final-return', 'outcomes', 'recovery', 'accounts', 'helpers', 'resume',
  'patterns-setup', 'pipeline', 'classify-and-act', 'fanout-and-synthesize', 'adversarial-verification',
  'generate-and-filter', 'tournament', 'loop-until-done', 'shorter-shapes', 'worktrees', 'profiles',
  'permission-settings', 'agy', 'muse', 'muse-readonly', 'mixed-vendor', 'other-leads', 'saved',
];

const PATTERN_LEAVES = ['classify-and-act', 'fanout-and-synthesize', 'adversarial-verification', 'generate-and-filter', 'tournament', 'loop-until-done'];
const SHAPES = [...PATTERN_LEAVES, 'mixed-vendor'];

// name, role (core, topic, index or pattern), the byte cap of the page as printed (its title line included, the
// warnings before it not), its title and its segments. The core is what bare `fleet --skill` prints (merge 5): one
// segment of its own, docs/authoring/core.md, with no title line. Caps from ASTRA-REVIEW section 3, and the core's
// 8,000 bytes from its section 4, raised to 10,000 by D128 and 12,000 by D131; `running` is merge 5's (D118). D132
// raised models to 15,500 and profiles to 6,000 for the newest-of-line text (D128: a cap is raised, never a reason to cut);
// D138 raised api to 8,000 for the two flags every step can get; D139 models to 16,500, for the rows that start every lead on one model.
export const PAGES = [
  { name: 'core', role: 'core', cap: 12000, title: null, segments: ['core'] },
  { name: 'running', role: 'topic', cap: 6500, title: 'launching and following a run, the end message and the summary', segments: ['running', 'request-and-summary', 'end-message'],
    see: ['A Codex lead\'s sandbox and `codex-job`: `fleet --skill codex`', 'Resuming, and the Re-run button: `fleet --skill resume`'] },
  { name: 'api', role: 'topic', cap: 8000, title: 'the script\'s meta and names, the calls, the agent() options, what a script cannot use, limits and the final return', segments: ['script-shape', 'api', 'restrictions', 'script-limits', 'final-return'],
    see: ['Accounts and the proxy\'s pool: `fleet --skill accounts`', 'Helpers: `fleet --skill helpers`'] },
  { name: 'outcomes', role: 'topic', cap: 6000, title: 'what agent() gives, failed agents and failures()', segments: ['outcomes', 'failed-notice', 'failures-call'],
    see: ['Helpers: `fleet --skill helpers`'] },
  { name: 'models', role: 'index', cap: 16500, title: 'choosing the model and effort for each step', segments: ['browser', 'models'],
    footer: (kinds) => `One kind's picks on one page: \`fleet --skill models <kind>\`, for ${kinds.map((k) => `\`${k}\``).join(', ')}.` },
  { name: 'profiles', role: 'topic', cap: 6000, title: 'profiles, tiers and how an agent\'s runner, model and effort are resolved', segments: ['default-model', 'profiles'],
    see: ['A whole script with a Claude implementer and a Codex reviewer: `fleet --skill mixed-vendor`'] },
  { name: 'readonly', role: 'topic', cap: 4500, title: 'agents that read and cannot write', segments: ['readonly', 'muse-readonly'] },
  { name: 'worktrees', role: 'topic', cap: 3500, title: 'agents that change files in parallel', segments: ['worktrees'] },
  { name: 'helpers', role: 'topic', cap: 6000, title: 'cheaper agents that read and search for an agent', segments: ['helpers'] },
  { name: 'resume', role: 'topic', cap: 4500, title: 'running a run again, keys and lanes', segments: ['resume'] },
  { name: 'recovery', role: 'topic', cap: 6000, title: 'stalls, restarts, usage limits and attention messages', segments: ['recovery', 'usage-limit-notice'],
    see: ['Blocked agents and permission prompts: `fleet --skill permissions`'] },
  { name: 'permissions', role: 'topic', cap: 4000, title: 'blocked agents, permission prompts and permission settings', segments: ['blocked', 'permission-settings'] },
  { name: 'accounts', role: 'topic', cap: 3000, title: 'the proxy\'s pool', segments: ['accounts'] },
  { name: 'claude', role: 'topic', cap: 2500, title: 'Claude Code agents: new folders and their MCP servers', segments: ['claude-folders'],
    see: ['The permission mode, `permissions: \'bypass\'` and `AskUserQuestion`: `fleet --skill permissions`', '`CLAUDE.md` in a worktree: `fleet --skill worktrees`', 'Tiers, which Claude has none of: `fleet --skill profiles`'] },
  { name: 'codex', role: 'topic', cap: 3000, title: 'Codex: running fleet from a Codex lead, and new folders', segments: ['codex-lead', 'codex-folders'],
    see: ['The Codex sandbox, `developer_instructions` and `permissions: \'bypass\'`: `fleet --skill permissions`', 'Tiers: `fleet --skill profiles`'] },
  { name: 'agy', role: 'topic', cap: 3500, title: 'agy (Google\'s Antigravity CLI), as a worker and as a lead', segments: ['agy', 'other-leads'] },
  { name: 'muse', role: 'topic', cap: 4500, title: 'muse (Meta\'s Muse Code), as a worker and as a lead', segments: ['muse', 'muse-readonly', 'other-leads'] },
  { name: 'saved', role: 'topic', cap: 2000, title: 'saved workflows', segments: ['saved'] },
  { name: 'patterns', role: 'index', cap: 3000, title: 'choosing a pattern: pipeline or barrier', segments: ['patterns-setup', 'pipeline', 'shorter-shapes'],
    footer: () => `One page per pattern: ${SHAPES.map((n) => `\`fleet --skill ${n}\``).join(', ')}.` },
  ...PATTERN_LEAVES.map((name) => ({ name, role: 'pattern', cap: 3500, title: `the ${name.replaceAll('-', ' ')} pattern`, segments: ['patterns-setup', name] })),
  { name: 'mixed-vendor', role: 'pattern', cap: 3000, title: 'a workflow of more than one vendor, as a whole script', segments: ['mixed-vendor'],
    see: ['Profiles, tiers and how each call\'s runner, model and effort are resolved: `fleet --skill profiles`'] },
];

// Pattern caps from section 3: classify 2,500, fanout 3,000, adversarial 3,500, generate 2,500, tournament 3,500, loop 3,000.
// generate-and-filter is 2,700 since merge 4 (D118): its example defines its three schemas, about 370 bytes, and says which generators gave nothing.
for (const [name, cap] of Object.entries({ 'classify-and-act': 2500, 'fanout-and-synthesize': 3000, 'generate-and-filter': 2700, 'loop-until-done': 3000 })) {
  PAGES.find((p) => p.name === name).cap = cap;
}

export const TOPICS = PAGES.filter((p) => p.role !== 'core').map((p) => p.name);
export const CORPUS = (root) => join(root, 'docs', 'authoring');
export const HANDBOOK = (root) => join(root, 'docs', 'AUTHORING.md');
export const GENERATED_LINE = '<!-- Generated from docs/authoring/*.md by `node src/skill-pages.mjs --write`. Do not edit this file: edit those, then run that. -->';

export class PageError extends Error {}

// Every segment's text: { name: text }. A segment file that is missing or empty is an error naming it, so a page is
// never printed with a part left out.
export function readSegments(root) {
  const segs = {};
  for (const name of SEGMENTS) {
    const path = join(CORPUS(root), `${name}.md`);
    let text;
    try {
      text = readFileSync(path, 'utf8');
    } catch (e) {
      throw new PageError(`cannot read ${path}: ${e.code ?? e.message}`);
    }
    if (!text.trim()) throw new PageError(`${path} is empty (segment ${name})`);
    segs[name] = text;
  }
  return segs;
}

// The whole handbook, as bare `fleet --skill` prints it: every segment in order, nothing between.
export const joinSegments = (segs) => SEGMENTS.map((name) => segs[name]).join('');
// docs/AUTHORING.md as it should be: the generated line, then the join.
export const handbookOf = (segs) => `${GENERATED_LINE}
${joinSegments(segs)}`;

// The files docs/authoring/ holds, without dotfiles (an editor's swap file, say), which are never segments.
export const corpusFiles = (root) => readdirSync(CORPUS(root)).filter((f) => !f.startsWith('.')).sort();

// What --check finds wrong: files in docs/authoring/ that are not segments, and an AUTHORING.md that is not the join.
export function corpusProblems(root) {
  const want = handbookOf(readSegments(root));
  const problems = [];
  const listed = new Set(SEGMENTS.map((n) => `${n}.md`));
  for (const f of corpusFiles(root)) if (!listed.has(f)) problems.push(`docs/authoring/${f} is not a segment in SEGMENTS (src/skill-pages.mjs)`);
  const have = existsSync(HANDBOOK(root)) ? readFileSync(HANDBOOK(root), 'utf8') : null;
  if (have !== want) problems.push(`docs/AUTHORING.md ${have === null ? 'is missing' : 'differs from docs/authoring/*.md joined'}; run node src/skill-pages.mjs --write`);
  return problems;
}

// Writes docs/AUTHORING.md from the segments; returns whether it changed.
export function writeHandbook(root) {
  const want = handbookOf(readSegments(root));
  const have = existsSync(HANDBOOK(root)) ? readFileSync(HANDBOOK(root), 'utf8') : null;
  if (have !== want) writeFileSync(HANDBOOK(root), want);
  return have !== want;
}

const pageOf = (name) => PAGES.find((p) => p.name === name);
const body = (texts) => `${texts.map((t) => t.replace(/\n+$/, '')).join('\n\n')}\n`;
const titled = (page, texts, kinds, see = []) => body([...(page.title ? [`# ${page.name}: ${page.title}`] : []), ...texts,
  ...(see.length ? [`**Not on this page:** ${see.join('; ')}.`] : []), ...(page.footer ? [page.footer(kinds)] : [])]);

// A schema an example passes (`schema: FINDINGS`) that the text does not define. Every example defines its own (merge 4,
// D118), so this finds none on any page; the tests hold it there.
export function undefinedSchemas(text) {
  const named = [...text.matchAll(/schema: ([A-Z][A-Z_]*)\b/g)].map((m) => m[1]);
  return [...new Set(named)].filter((n) => !new RegExp(`\\bconst ${n}\\b`).test(text));
}

// One page as printed, without the warnings before it. `kinds` are the kinds of work the models page names. A page
// ends with where the things it names but does not hold are (its `see`): a topic that a reader of this page looks
// for next. Text that names another page's text says its route itself, never "above" or "below" (merge 5, D118).
export function renderPage(segs, name, kinds = []) {
  const page = pageOf(name);
  if (!page) throw new PageError(`no page "${name}"`);
  return titled(page, page.segments.map((s) => segs[s]), kinds, page.see ?? []);
}

// Everything: the core, then each page in PAGES's order under its title, each segment once.
export function renderAll(segs, kinds = []) {
  const seen = new Set();
  const parts = [];
  for (const page of PAGES) {
    const fresh = page.segments.filter((s) => !seen.has(s));
    fresh.forEach((s) => seen.add(s));
    parts.push(titled(page, fresh.map((s) => segs[s]), kinds).replace(/\n$/, ''));
  }
  return `${parts.join('\n\n')}\n`;
}

// node src/skill-pages.mjs --write | --check
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const mode = process.argv[2];
  try {
    if (mode === '--write' && process.argv.length === 3) {
      process.stdout.write(`${HANDBOOK(ROOT)}: ${writeHandbook(ROOT) ? 'rewritten' : 'already current'}\n`);
      const problems = corpusProblems(ROOT);
      for (const p of problems) process.stdout.write(`${p}\n`);
      process.exitCode = problems.length ? 1 : 0;
    } else if (mode === '--check' && process.argv.length === 3) {
      const problems = corpusProblems(ROOT);
      for (const p of problems) process.stdout.write(`${p}\n`);
      if (!problems.length) process.stdout.write(`ok: docs/AUTHORING.md is docs/authoring/*.md joined (${SEGMENTS.length} segments)\n`);
      process.exitCode = problems.length ? 1 : 0;
    } else {
      process.stderr.write('usage: node src/skill-pages.mjs --write|--check\n');
      process.exitCode = 2;
    }
  } catch (e) {
    if (!(e instanceof PageError)) throw e;
    process.stderr.write(`${e.message}\n`);
    process.exitCode = 1;
  }
}
