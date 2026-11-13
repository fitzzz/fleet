// The skill's pages (D118): `swarm --skill <topic>`, `swarm --skill models <kind>` and `swarm --skill all`.
// docs/AUTHORING.md stays the only authored text. It is cut at the line starts in SEGMENTS, in file order, so every
// line belongs to exactly one segment, and each page names its segments (ASTRA-REVIEW section 3's map). A segment
// that two pages need is named by both; `all` prints it once. Reading a page needs no herdr-core and no lead.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// [segment, the line its text starts with]. The first starts at the top of the file. Order is the file's.
export const SEGMENTS = [
  ['intro', null],
  ['default-model', '## Which model your agents get'],
  ['browser', '**Browser work runs at'],
  ['models', '<!-- model-guide:start'],
  ['running', '## Running'],
  ['codex-lead', '**From Codex.**'],
  ['request', '**The request and the summary.**'],
  ['commands', '```sh\nswarm status <id>'],
  ['blocked', 'An agent in state `blocked`'],
  ['failed', '**A failed agent.**'],
  ['agent-cap', '**The `agent()` cap.**'],
  ['usage-limits', '**Usage limits.**'],
  ['script-shape', '## Script shape'],
  ['api', '## API'],
  ['codex-folders', '**Folders Codex has never seen.**'],
  ['claude-folders', '**Folders Claude has never seen.**'],
  ['readonly', '**`readOnly: true`**'],
  ['restrictions', 'Scripts have no `process`'],
  ['failures', '**`failures()`.**'],
  ['end-message', '**The end message**'],
  ['limits', 'Limits: 1000 `agent()` calls'],
  ['final-return', '**A command that delivers for its agent.**'],
  ['outcomes', '## What `agent()` can give you'],
  ['recovery', '## Recovery'],
  ['accounts', '## Accounts'],
  ['helpers', '## Helpers'],
  ['resume', '## Resume'],
  ['patterns-setup', '## Patterns'],
  ['pipeline', '**Pipeline by default.**'],
  ['classify-and-act', '### 1. Classify and act'],
  ['fanout-and-synthesize', '### 2. Fanout and synthesize'],
  ['adversarial-verification', '### 3. Adversarial verification'],
  ['generate-and-filter', '### 4. Generate and filter'],
  ['tournament', '### 5. Tournament'],
  ['loop-until-done', '### 6. Loop until done'],
  ['shorter-shapes', '### Shorter shapes'],
  ['worktrees', '**Work that changes files in parallel**'],
  ['profiles', '## Profiles: mixing vendors'],
  ['permission-settings', 'A Codex agent runs `--sandbox workspace-write`'],
  ['agy', '### agy (Google'],
  ['muse', '### muse (Meta'],
  ['muse-readonly', '**readOnly on muse is by instruction only**'],
  ['mixed-vendor', 'The lead can be any vendor'],
  ['other-leads', 'Then the lead keeps working and reads'],
  ['saved', '## Saved workflows'],
];

const PATTERN_LEAVES = ['classify-and-act', 'fanout-and-synthesize', 'adversarial-verification', 'generate-and-filter', 'tournament', 'loop-until-done'];
const SHAPES = [...PATTERN_LEAVES, 'mixed-vendor'];

// name, role (core, topic, index or pattern), the byte cap of the page as printed (its title line included, the
// warnings before it not), its title and its segments. The core is not routed yet: bare `swarm --skill` prints the
// whole handbook until the short core replaces it, so it has no cap here. Caps from ASTRA-REVIEW section 3.
export const PAGES = [
  { name: 'core', role: 'core', cap: null, title: null, segments: ['intro', 'default-model', 'browser', 'running', 'request', 'commands', 'script-shape', 'restrictions'] },
  { name: 'api', role: 'topic', cap: 7000, title: 'the calls, the agent() options, limits, the final return and the end message', segments: ['api', 'agent-cap', 'limits', 'final-return', 'end-message'],
    see: ['"A failed agent" and `failures()`: `swarm --skill outcomes`', '`accounts` is ignored where the config sets the proxy\'s pool, as here: `swarm --skill accounts`', 'Helpers: `swarm --skill helpers`'] },
  { name: 'outcomes', role: 'topic', cap: 6000, title: 'what agent() gives, failed agents and failures()', segments: ['outcomes', 'failed', 'failures'],
    see: ['Helpers: `swarm --skill helpers`'] },
  { name: 'models', role: 'index', cap: 14500, title: 'choosing the model and effort for each step', segments: ['models'],
    see: ['"above" means the default model and the browser rule, at the top of `swarm --skill`'],
    footer: (kinds) => `One kind's picks on one page: \`swarm --skill models <kind>\`, for ${kinds.map((k) => `\`${k}\``).join(', ')}.` },
  { name: 'profiles', role: 'topic', cap: 4500, title: 'profiles, tiers and how an agent\'s runner, model and effort are resolved', segments: ['profiles'],
    see: ['"the default above", the lead\'s step-down and each vendor\'s fallback: "Which model your agents get", at the top of `swarm --skill`'] },
  { name: 'readonly', role: 'topic', cap: 4500, title: 'agents that read and cannot write', segments: ['readonly', 'muse-readonly'] },
  { name: 'worktrees', role: 'topic', cap: 3500, title: 'agents that change files in parallel', segments: ['worktrees'] },
  { name: 'helpers', role: 'topic', cap: 6000, title: 'helpers: cheaper agents that read and search for an agent', segments: ['helpers'] },
  { name: 'resume', role: 'topic', cap: 4500, title: 'resume: running a run again, keys and lanes', segments: ['resume'] },
  { name: 'recovery', role: 'topic', cap: 6000, title: 'stalls, restarts, usage limits and attention messages', segments: ['recovery', 'usage-limits'],
    see: ['Blocked agents and permission prompts: `swarm --skill permissions`', 'Accounts: `swarm --skill accounts`'] },
  { name: 'permissions', role: 'topic', cap: 4000, title: 'blocked agents, permission prompts and permission settings', segments: ['blocked', 'permission-settings'],
    see: ['Recovery: `swarm --skill recovery`'] },
  { name: 'accounts', role: 'topic', cap: 3000, title: 'the proxy\'s pool', segments: ['accounts'],
    see: ['"Usage limits": `swarm --skill recovery`'] },
  { name: 'claude', role: 'topic', cap: 2500, title: 'Claude Code agents: new folders and their MCP servers', segments: ['claude-folders'] },
  { name: 'codex', role: 'topic', cap: 3000, title: 'Codex: running swarm from a Codex lead, and new folders', segments: ['codex-lead', 'codex-folders'] },
  { name: 'agy', role: 'topic', cap: 3500, title: 'agy (Google\'s Antigravity CLI), as a worker and as a lead', segments: ['agy', 'other-leads'],
    see: ['Permission prompts: `swarm --skill permissions`', '"Then the lead keeps working" closes the example in `swarm --skill mixed-vendor`'] },
  { name: 'muse', role: 'topic', cap: 4000, title: 'muse (Meta\'s Muse Code), as a worker and as a lead', segments: ['muse', 'muse-readonly', 'other-leads'],
    see: ['"Then the lead keeps working" closes the example in `swarm --skill mixed-vendor`'] },
  { name: 'saved', role: 'topic', cap: 2000, title: 'saved workflows', segments: ['saved'] },
  { name: 'patterns', role: 'index', cap: 3000, title: 'choosing a shape: pipeline or barrier', segments: ['patterns-setup', 'pipeline', 'shorter-shapes'],
    footer: () => `One page per shape: ${SHAPES.map((n) => `\`swarm --skill ${n}\``).join(', ')}.` },
  ...PATTERN_LEAVES.map((name) => ({ name, role: 'pattern', cap: 3500, title: `the ${name.replaceAll('-', ' ')} pattern`, segments: ['patterns-setup', name] })),
  { name: 'mixed-vendor', role: 'pattern', cap: 3000, title: 'a workflow of more than one vendor, as a whole script', segments: ['mixed-vendor'] },
];

// Pattern caps from section 3: classify 2,500, fanout 3,000, adversarial 3,500, generate 2,500, tournament 3,500, loop 3,000.
for (const [name, cap] of Object.entries({ 'classify-and-act': 2500, 'fanout-and-synthesize': 3000, 'generate-and-filter': 2500, 'loop-until-done': 3000 })) {
  PAGES.find((p) => p.name === name).cap = cap;
}

export const TOPICS = PAGES.filter((p) => p.role !== 'core').map((p) => p.name);
export const SOURCE = (root) => join(root, 'docs', 'AUTHORING.md');

export class PageError extends Error {}

// The handbook cut into its segments: { name: text }. A line start that is missing, or found twice, is an error
// naming it, so a page is never printed with a part left out.
export function segmentsOf(doc) {
  const at = [];
  for (const [name, start] of SEGMENTS) {
    if (start === null) { at.push([name, 0]); continue; }
    const hits = [];
    for (let i = doc.indexOf(`\n${start}`); i !== -1; i = doc.indexOf(`\n${start}`, i + 1)) hits.push(i + 1);
    if (hits.length !== 1) throw new PageError(`docs/AUTHORING.md has ${hits.length ? `${hits.length} lines` : 'no line'} starting "${start.split('\n')[0]}" (segment ${name})`);
    if (hits[0] <= at.at(-1)[1]) throw new PageError(`docs/AUTHORING.md: segment ${name} ("${start.split('\n')[0]}") is out of order`);
    at.push([name, hits[0]]);
  }
  return Object.fromEntries(at.map(([name, from], i) => [name, doc.slice(from, at[i + 1]?.[1] ?? doc.length)]));
}

const pageOf = (name) => PAGES.find((p) => p.name === name);
const body = (texts) => `${texts.map((t) => t.replace(/\n+$/, '')).join('\n\n')}\n`;
const titled = (page, texts, kinds, see = []) => body([...(page.title ? [`# ${page.name}: ${page.title}`] : []), ...texts,
  ...(see.length ? [`**Not on this page:** ${see.join('; ')}.`] : []), ...(page.footer ? [page.footer(kinds)] : [])]);

// A schema an example passes (`schema: FINDINGS`) that the page does not define: the reader writes it (merge 3 gives
// each example its own, D118).
export function undefinedSchemas(text) {
  const named = [...text.matchAll(/schema: ([A-Z][A-Z_]*)\b/g)].map((m) => m[1]);
  return [...new Set(named)].filter((n) => !new RegExp(`\\bconst ${n}\\b`).test(text));
}

// One page as printed, without the warnings before it. `kinds` are the kinds of work the models page names. A page
// ends with where the things it names but does not hold are: a reference to text "above" or "below" that is on
// another page, and the schemas its examples use without defining.
export function renderPage(doc, name, kinds = []) {
  const page = pageOf(name);
  if (!page) throw new PageError(`no page "${name}"`);
  const segs = segmentsOf(doc);
  const texts = page.segments.map((s) => segs[s]);
  const loose = undefinedSchemas(texts.join(''));
  const schemas = loose.length ? [`${loose.map((n) => `\`${n}\``).join(', ')} ${loose.length > 1 ? 'are JSON schemas' : 'is a JSON schema'} the step needs, which you write (\`schema\` in \`swarm --skill api\`)`] : [];
  return titled(page, texts, kinds, [...(page.see ?? []), ...schemas]);
}

// Everything: the core, then each page in PAGES's order under its title, each segment once.
export function renderAll(doc, kinds = []) {
  const segs = segmentsOf(doc);
  const seen = new Set();
  const parts = [];
  for (const page of PAGES) {
    const fresh = page.segments.filter((s) => !seen.has(s));
    fresh.forEach((s) => seen.add(s));
    parts.push(titled(page, fresh.map((s) => segs[s]), kinds).replace(/\n$/, ''));
  }
  return `${parts.join('\n\n')}\n`;
}

export const readSource = (root) => {
  try {
    return readFileSync(SOURCE(root), 'utf8');
  } catch (e) {
    throw new PageError(`cannot read ${SOURCE(root)}: ${e.code ?? e.message}`);
  }
};
