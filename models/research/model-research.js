export const meta = {
  name: 'model-research',
  description: 'Re-runs swarm\'s model research for new or unmeasured models: each source is gathered and checked by another vendor, the new rows are merged and imported into models/data on a branch, and at depth update each kind of work is proposed and verified by another vendor at once and the agreed changes are spliced in by code; depth council adds a four-model council. Ends on a branch and never merges.',
  whenToUse: 'Only through the swarm-model-research skill, with the args that models/research/prepare.mjs prints.',
  phases: [
    { title: 'Gather' }, { title: 'Check' }, { title: 'Merge' }, { title: 'Council 1' }, { title: 'Research 2' },
    { title: 'Import' }, { title: 'Council 2' }, { title: 'Rank' }, { title: 'Decide' }, { title: 'Propose' },
    { title: 'Verify' }, { title: 'Apply' }, { title: 'Review' }, { title: 'Cleanup' },
  ],
};

// The kind of work each step does and which pick of models/picks.json it runs on (D138). prepare.mjs reads this
// declaration, takes each step's model and effort from the guide's current picks (D132's newer models and `keep`
// apply) and puts them into the args, so a resume replays the same prompts; --roles replaces a step's. A step names
// its pick's `column` (start, stepUp, cheaper) and, where it matters, `runner` (whose pick), `otherThan` (the first
// Claude or Codex pick of another vendor than that step's), `each` (one pick per runner), `effort` (the pick at that
// effort) or `coauthor` (the step whose model a commit names). `fallback` runs only when the picks have no such cell,
// and the run flags it. Every step passes its kind to agent(), so swarm's own flags compare it with the guide.
const DEFAULT_ROLES = {
  // Fact-gathering: research's cheaper pick, "For fact-gathering sub-steps".
  gather: { kind: 'research', column: 'cheaper', fallback: { runner: 'codex', model: 'gpt-6.2-sol', effort: 'medium' } },
  // The sources that need more reasoning (benchmarks, vendors, our runs, our quality) and round 2: research's step up.
  gatherDeep: { kind: 'research', column: 'stepUp', fallback: { model: 'claude-opus-5-5', effort: 'high' } },
  browse: { kind: 'browser', column: 'start', fallback: { runner: 'codex', model: 'gpt-6.1-terra', effort: 'medium' } },
  // A checker of another vendor than the gatherer: one verify start per runner, and the script takes the other one.
  check: { kind: 'verify', column: 'start', each: ['claude', 'codex'], fallback: [{ model: 'claude-opus-5-5', effort: 'medium' }, { runner: 'codex', model: 'gpt-6.2-sol', effort: 'medium' }] },
  // One judge: Fitz's "Opus alone always" (D130).
  graders: [{ kind: 'judge', column: 'start', fallback: { model: 'claude-opus-5-5', effort: 'medium' } }],
  merge: { kind: 'synthesize', column: 'start', fallback: { model: 'claude-opus-5-5', effort: 'medium' } },
  // Runs one command: general's pick "for steps with nothing to work out".
  clerk: { kind: 'general', column: 'cheaper', effort: 'low', fallback: { runner: 'codex', model: 'gpt-6.1-terra', effort: 'low' } },
  // One seat per vendor (Fitz's equal-vendors rule), each on its own vendor's plan step up.
  council: [
    { key: 'astra', kind: 'plan', column: 'stepUp', runner: 'codex', fallback: { runner: 'codex', model: 'gpt-6.2-astra', effort: 'xhigh' } },
    { key: 'fable', kind: 'plan', column: 'stepUp', runner: 'claude', fallback: { model: 'claude-fable-5-2', effort: 'high' } },
    { key: 'carbon', kind: 'plan', column: 'stepUp', runner: 'agy', fallback: { runner: 'agy', model: 'gemini-4-carbon-medium' } },
    // No muse model is measured on plan: muse's default model at medium, where every kind starts (D111).
    { key: 'wonder', kind: 'plan', column: 'stepUp', runner: 'muse', fallback: { runner: 'muse', model: 'muse-wonder-1.0', effort: 'medium' } },
  ],
  decide: { kind: 'plan', column: 'stepUp', runner: 'claude', fallback: { model: 'claude-fable-5-2', effort: 'high' } },
  // Fitz's pick for the proposers is Fable 5.2 medium (D136), which is plan's start.
  propose: { kind: 'plan', column: 'start', fallback: { model: 'claude-fable-5-2', effort: 'medium' } },
  verify: { kind: 'verify', column: 'start', otherThan: 'propose', fallback: { runner: 'codex', model: 'gpt-6.2-sol', effort: 'medium' } },
  build: { kind: 'implement', column: 'start', runner: 'claude', coauthor: 'build', fallback: { model: 'claude-opus-5-5', effort: 'medium' } },
  review: { kind: 'review', column: 'start', otherThan: 'build', fallback: { runner: 'codex', model: 'gpt-6.1-terra', effort: 'max' } },
  cleanup: { kind: 'implement', column: 'start', runner: 'claude', coauthor: 'cleanup', fallback: { model: 'claude-opus-5-5', effort: 'medium' } },
  // Runs models/research/splice.mjs and returns what it prints (D135). Its commits hold the proposers' entries,
  // spliced by code, so they name the proposers' model.
  splice: { kind: 'general', column: 'cheaper', effort: 'low', coauthor: 'propose', fallback: { runner: 'codex', model: 'gpt-6.1-terra', effort: 'low' } },
};
// The kinds of work in models/picks.json, one proposer and one verifier each at depth update (D135). A test keeps
// this equal to src/kinds.mjs; args.kinds overrides it.
const KINDS_DEFAULT = ['plan', 'implement', 'large-repo', 'review', 'verify', 'research', 'extract', 'judge', 'synthesize', 'browser', 'general'];

const A = args ?? {};
if (!A.work || !A.repo || !A.date || !Array.isArray(A.models) || !A.models.length) {
  return { failed: 'args missing: run this with the args that models/research/prepare.mjs prints (see the swarm-model-research skill)' };
}
// The models prepare.mjs took from the picks for each step (D138). DEFAULT_ROLES says where they come from and is never
// run as it is.
const R = A.roles ?? {};
const unresolved = Object.keys(DEFAULT_ROLES).filter((k) => !R[k]);
if (unresolved.length) return { failed: `args name no model for ${unresolved.join(', ')}: run this with the args that models/research/prepare.mjs prints` };
const WORK = A.work;
const DEPTH = A.depth ?? 'update';
const STAMP = A.date.replaceAll('-', '');
const SINCE = A.since ?? null;
const BRIEF = `Read ${WORK}/BRIEF.md first, all of it, and ${WORK}/request.md (Fitz's own words). The work folder below is ${WORK}.`;
const IN_SCOPE = A.models.map((m) => `${m.id} (${m.runner}${m.name && m.name !== m.id ? `, shown as "${m.name}"` : ''}${m.efforts?.length ? `; efforts ${m.efforts.join(', ')}` : ''})`).join('; ');
const SCOPE = `Gather only for these models: ${A.models.map((m) => m.id).join(', ')}. In full: ${IN_SCOPE}.`;
const PRIOR = `The data already held is ${WORK}/prior/rows.jsonl (every earlier row, with its check; ${SINCE ? `the newest is of ${SINCE}` : 'its date is unknown'}). Do not record a number again that is already there with the same value and conditions; when a source now shows a different value for the same measurement (the same model, effort, benchmark, metric and test conditions), add a new row with the field "replaces":"<prior id>"; when the conditions differ (another harness, version, sample or date range), add the row without it and say how it differs in note.`;
const REPLACES_CHECK = `For a row with "replaces", read the earlier row it names in ${WORK}/prior/rows.jsonl and say in your verdict ("sameMeasurement": true or false, and why in note) whether it is the same measurement read again (the same model, effort, benchmark, metric and test conditions) or one made under other conditions.`;
const ids = (key) => `Row ids are "${key}.${STAMP}-<n>", n from 1.`;
const flags = [];
const flag = (line) => { flags.push(line); log(`flagged: ${line}`); };
// A step whose agent fails gives null, as parallel() does, instead of stopping the run.
const one = async (label, call) => {
  try {
    return await call();
  } catch (e) {
    flag(`${label}: ${e.message}`);
    return null;
  }
};
// Where each step's model came from; a step that ran its fallback, because the picks have no such cell, is flagged.
for (const [role, from] of Object.entries(A.rolesFrom ?? {})) {
  if (from.startsWith('fallback')) flag(`role ${role}: ${from}`);
  else log(`role ${role}: ${from}`);
}

// Fitz's rule: browser work runs at medium effort or lower.
const ABOVE_MEDIUM = ['high', 'xhigh', 'max', 'ultra'];
function browserOpts(opts, label) {
  if (ABOVE_MEDIUM.includes(opts.effort)) {
    flag(`${label}: role effort ${opts.effort} lowered to medium, as browser work runs at medium or lower`);
    return { ...opts, effort: 'medium' };
  }
  if (/-(high|xhigh|max)$/.test(opts.model ?? '')) flag(`${label}: the model ${opts.model} carries its effort in its id, above medium, and drives a browser`);
  return opts;
}
// A checker, reviewer or verifier of another vendor than the one whose work it checks.
const vendor = (opts) => opts.runner ?? 'claude';
const otherThan = (opts) => R.check.find((c) => vendor(c) !== vendor(opts)) ?? R.check[0];

const str = { type: 'string' };
const GATHERED = {
  type: 'object',
  properties: {
    rowsFile: str,
    rows: { type: 'integer' },
    models: { type: 'array', items: str, description: 'The in-scope models (as named) you have rows for.' },
    summary: str,
    gaps: { type: 'string', description: 'What you could not get, and why.' },
    needsBrowser: { type: 'array', items: { type: 'object', properties: { url: str, what: str }, required: ['url', 'what'] } },
  },
  required: ['rowsFile', 'rows', 'models', 'summary', 'gaps', 'needsBrowser'],
};
const CHECKED = {
  type: 'object',
  properties: {
    checked: { type: 'integer' }, ok: { type: 'integer' }, wrong: { type: 'integer' }, unverifiable: { type: 'integer' },
    verdictsFile: str, summary: { type: 'string', description: 'Systematic problems, and anything the gatherer missed in its own evidence.' },
  },
  required: ['checked', 'ok', 'wrong', 'unverifiable', 'verdictsFile', 'summary'],
};
const DONE = { type: 'object', properties: { files: { type: 'array', items: str }, summary: str }, required: ['files', 'summary'] };
const MERGED = { type: 'object', properties: { files: { type: 'array', items: str }, rows: { type: 'integer' }, summary: str }, required: ['files', 'rows', 'summary'] };
const ANALYSIS = {
  type: 'object',
  properties: {
    file: str,
    headline: { type: 'string', description: 'The most important findings, each citing row ids.' },
    requests: { type: 'array', maxItems: 5, items: { type: 'object', properties: { what: str, why: str, where: str }, required: ['what', 'why', 'where'] } },
  },
  required: ['file', 'headline', 'requests'],
};
const TASKS = {
  type: 'object',
  properties: {
    tasks: {
      type: 'array', maxItems: 8,
      items: { type: 'object', properties: { key: { type: 'string', pattern: '^[a-z0-9-]+$' }, task: str, browser: { type: 'boolean' } }, required: ['key', 'task', 'browser'] },
    },
    dropped: { type: 'string', description: 'Requests merged or left out, and why.' },
  },
  required: ['tasks', 'dropped'],
};
const LETTERS = ['W', 'X', 'Y', 'Z'];
const BLINDED = {
  type: 'object',
  properties: { moved: { type: 'array', items: str }, missing: { type: 'array', items: str } },
  required: ['moved', 'missing'],
};
const RANKING = {
  type: 'object',
  properties: {
    ranking: { type: 'array', items: { type: 'string', enum: LETTERS }, description: 'Every design present, best first.' },
    entries: { type: 'array', items: { type: 'object', properties: { letter: { type: 'string', enum: LETTERS }, best: str, flaws: str, citationsChecked: str }, required: ['letter', 'best', 'flaws', 'citationsChecked'] } },
  },
  required: ['ranking', 'entries'],
};
const PLAN = {
  type: 'object',
  properties: {
    basis: { type: 'string', enum: LETTERS },
    why: str,
    taken: { type: 'array', items: { type: 'object', properties: { from: { type: 'string', enum: LETTERS }, what: str }, required: ['from', 'what'] } },
    items: {
      type: 'array', minItems: 1, maxItems: 6,
      items: { type: 'object', properties: { id: { type: 'string', pattern: '^[a-z0-9-]+$' }, title: str, files: { type: 'array', items: str }, brief: str }, required: ['id', 'title', 'files', 'brief'] },
    },
    questions: { type: 'array', items: str, description: 'Choices left to Fitz, each with a recommendation.' },
    notes: str,
  },
  required: ['basis', 'why', 'taken', 'items', 'questions', 'notes'],
};
// The line `node src/model-guide.mjs --check` ends with, counting the guide's picks per effort, as printed.
const EFFORTS = { type: 'string', description: 'The line `node src/model-guide.mjs --check` printed that starts "The table\'s", exactly as printed; empty when it printed none.' };
const IMPORTED = {
  type: 'object',
  properties: {
    commits: str, rowsImported: { type: 'integer' }, batches: { type: 'array', items: str },
    superseded: { type: 'array', items: str, description: 'The "superseded" lines the import printed: earlier rows a new row replaced; empty when none.' },
    scoresMoved: { type: 'array', items: str, description: 'The "moved:" lines of model-guide: picks, curve cells and facts whose values the new rows move; empty when none.' },
    picksFailing: { type: 'array', items: str, description: 'The guide checks that fail with the moved scores ("check N: ..." lines); empty when none.' },
    effortsBefore: EFFORTS,
    tests: str, notes: str,
  },
  required: ['commits', 'rowsImported', 'batches', 'superseded', 'scoresMoved', 'picksFailing', 'effortsBefore', 'tests', 'notes'],
};
const CHANGE = {
  type: 'object',
  properties: {
    id: { type: 'string', pattern: '^c[0-9]+$' }, kind: str, column: { type: 'string', enum: ['start', 'stepUp', 'cheaper', 'avoid', 'evidence', 'prose'] },
    was: str, now: str, rows: { type: 'array', items: str }, why: str,
  },
  required: ['id', 'kind', 'column', 'was', 'now', 'rows', 'why'],
};
const PROPOSAL = {
  type: 'object',
  properties: { changes: { type: 'array', items: CHANGE }, files: { type: 'array', items: str }, summary: str },
  required: ['changes', 'files', 'summary'],
};
const VERDICTS = {
  type: 'object',
  properties: {
    verdicts: { type: 'array', items: { type: 'object', properties: { id: str, agree: { type: 'boolean' }, why: str }, required: ['id', 'agree', 'why'] } },
    citations: { type: 'object', properties: { checked: { type: 'integer' }, problems: { type: 'array', items: str } }, required: ['checked', 'problems'] },
    summary: str,
  },
  required: ['verdicts', 'citations', 'summary'],
};
// Depth update proposes per kind and, beside them, for what no one kind owns (D135).
const KIND_COLUMNS = ['label', 'start', 'stepUp', 'cheaper', 'avoid', 'evidence'];
const GLOBAL_PARTS = ['guide', 'curve', 'facts'];
const proposalOf = (columns) => ({
  type: 'object',
  properties: {
    changes: {
      type: 'array',
      items: {
        type: 'object',
        properties: { id: { type: 'string', pattern: '^c[0-9]+$' }, column: { type: 'string', enum: columns }, was: str, now: str, rows: { type: 'array', items: str }, why: str },
        required: ['id', 'column', 'was', 'now', 'rows', 'why'],
      },
    },
    crossKind: { type: 'array', items: str, description: 'Changes this data calls for outside your part, for Fitz; empty when none.' },
    summary: str,
  },
  required: ['changes', 'crossKind', 'summary'],
});
const KIND_PROPOSAL = proposalOf(KIND_COLUMNS);
const GLOBAL_PROPOSAL = proposalOf(GLOBAL_PARTS);
const TESTED = { type: 'object', properties: { ok: { type: 'boolean' }, summary: str }, required: ['ok', 'summary'] };
const SPLICED = {
  type: 'object',
  properties: {
    taken: { type: 'array', items: str }, skipped: { type: 'array', items: str }, picksFailing: { type: 'array', items: str },
    checkOk: { type: 'boolean' }, tests: TESTED, commit: str, efforts: str, error: str,
  },
  required: ['taken', 'skipped', 'picksFailing', 'checkOk', 'tests', 'commit', 'efforts'],
};
const CLEANED_AREA = {
  type: 'object',
  properties: { outcomes: { type: 'array', items: { type: 'object', properties: { finding: str, outcome: { type: 'string', enum: ['fixed', 'not fixed'] }, why: str }, required: ['finding', 'outcome', 'why'] } }, files: { type: 'array', items: str } },
  required: ['outcomes', 'files'],
};
const BUILT = { type: 'object', properties: { commits: str, tests: str, notes: str }, required: ['commits', 'tests', 'notes'] };
const APPLIED = {
  type: 'object',
  properties: {
    commits: str, applied: { type: 'array', items: str },
    kept: { type: 'array', items: str, description: 'Picks kept with a despite note, as no agreed change settled their failing check 8; empty when none.' },
    deferred: { type: 'array', items: str, description: 'The "check N: ..." lines that no agreed change and no written reason settles, for which the guide was put back as it was before this run; empty when the update was applied.' },
    tests: str, notes: str,
  },
  required: ['commits', 'applied', 'kept', 'deferred', 'tests', 'notes'],
};
const REVIEW = {
  type: 'object',
  properties: {
    tests: str,
    efforts: EFFORTS,
    findings: { type: 'array', items: { type: 'object', properties: { severity: { type: 'string', enum: ['P1', 'P2', 'P3', 'P4'] }, where: str, problem: str, fix: str }, required: ['severity', 'where', 'problem', 'fix'] } },
    summary: str,
  },
  required: ['tests', 'efforts', 'findings', 'summary'],
};
const CLEANED = {
  type: 'object',
  properties: {
    outcomes: { type: 'array', items: { type: 'object', properties: { finding: str, outcome: { type: 'string', enum: ['fixed', 'not fixed'] }, why: str }, required: ['finding', 'outcome', 'why'] } },
    tests: str, commits: str, efforts: EFFORTS,
  },
  required: ['outcomes', 'tests', 'commits', 'efforts'],
};

const RUNS_SCOPE = SINCE ? `Only runs started on or after ${SINCE}, and only agents of the in-scope models.` : 'Only agents of the in-scope models.';
const RUN_LAYOUT = `Each run folder holds run.json (the request, meta, lead, defaults), script.js, state.json (one row per agent: label, phase, runner, model, effort, tier, state, attempts, tokens, times, account), journal.jsonl, events.jsonl, and agents/<index>/ with brief.md (the agent's prompt), result.json (what it returned) and screen.txt. Read only.`;
const where = (key) => `Rows to ${WORK}/rows/${key}.jsonl, evidence in ${WORK}/raw/${key}/. ${ids(key)}`;

const SOURCES = [
  {
    key: 'slopalytics', who: 'gather', browser: true,
    task: `Source: https://slopalytics.com/ (Theo's site): analytics on how each agent performs, each model at each reasoning level, on cost, tokens, usage, time, and effectiveness on kinds of tasks. The page is built by JavaScript (a plain fetch returns only its title). Get its data: first look for the JSON it loads (its script bundles, or the network requests of a headless Chromium or Playwright) and save those responses; else render it headless and save the DOM and full-page screenshots of every view, tab and filter. Capture every metric for every in-scope model and reasoning level, plus how the site measures (method, task set, dates). ${where('slopalytics')}`,
  },
  {
    key: 'video', who: 'gather', browser: false,
    task: `Source: videos that show models' results. First every video named in ${WORK}/request.md (a local file: read it in place, never copy the whole file). Then search Theo's (t3.gg) YouTube channel, and any channel request.md names, for videos ${SINCE ? `published since ${SINCE}` : 'recent enough to cover the in-scope models'} that compare in-scope models (large repositories such as T3 Rust and T3 Code, cost, time, tokens, success, quality).
1. Transcript: the public YouTube captions (\`yt-dlp --skip-download --write-auto-subs --write-subs --sub-langs 'en.*' --sub-format vtt -o '${WORK}/raw/video/%(id)s' <url>\`). If there are none, install faster-whisper into a virtualenv inside ${WORK}/raw/video/ (nothing system-wide), extract the audio with ffmpeg and transcribe it. Say which you did.
2. From the transcript, find every part that shows results, extract frames at those moments (\`ffmpeg -ss <t> -i <file> -frames:v 1 ...\`, several around each moment; for a video with no local file, download only those stretches with yt-dlp --download-sections) and read them.
3. Record every number as a row, the frame as its evidence and the timestamp in note, plus what is said about how it was run (harness, tasks, effort levels).
4. Search whether the data was published anywhere (a repository, a page, a post). If so, save it and add its rows to ${WORK}/rows/video-published.jsonl (${ids('video-published')}).
${where('video')}`,
  },
  {
    key: 'artificialanalysis', who: 'gather', browser: true,
    task: `Source: https://artificialanalysis.ai. For every in-scope model and effort variant it lists (variants have pages of their own, /models/<slug>; find them from its models list), capture: the Intelligence Index and every benchmark score shown (per-benchmark values are rendered by JavaScript: get the JSON the page loads, or render it headless and read the charts' data), any coding or agentic index, output speed, time to first token, time per task, tokens used (answer and reasoning), price per 1M tokens (input, output, cache), cost per task, context window, release date. Do not use its API (it needs a key). ${where('artificialanalysis')}`,
  },
  {
    key: 'benchmarks', who: 'gatherDeep', browser: false,
    task: `Public benchmark results that bear on swarm's kinds of work, for every in-scope model and effort. Agentic coding and terminal work first: Terminal-Bench (every current version) and SWE-bench (Verified, Pro and others). Then whatever else covers our task kinds: tool use and long-horizon agents, code review and bug finding, research and browsing, instruction following, large-codebase work; and every board already in ${WORK}/prior/rows.jsonl (its "benchmark" field), so the new models land on the same boards. Prefer each benchmark's own leaderboard and the vendors' model or system cards. Record the version, date, harness or scaffold and effort setting of each score, since scores from different harnesses do not compare. Do not drive a browser: use curl and web search, and list pages that need a browser in needsBrowser. ${where('benchmarks')}`,
  },
  {
    key: 'vendors', who: 'gatherDeep', browser: false,
    task: `The vendors' own facts for every in-scope model: API price per 1M tokens (input, output, cached input, any long-context price, and any price change announced with its date), context window and maximum output, what each effort level does (documented thinking budgets or behaviour), speed tiers (such as Codex's fast and ultrafast) and their cost, release date; and the subscription plans Fitz's agents run on (Claude's Max plans, ChatGPT Pro, Google's plan for Antigravity, Muse's plan): their 5-hour and weekly limits and how fast a model or effort uses them, as far as published. Sources: the vendors' pricing and docs pages, and the CLIs' own help (\`claude --help\`, \`codex --help\`, \`agy --help\`, \`muse --help\`; never start a session). No browser: list pages that need one in needsBrowser. ${where('vendors')}`,
  },
  {
    key: 'our-runs', who: 'gatherDeep', browser: false,
    task: `swarm's own run records on this machine: ${A.runs}/. ${RUN_LAYOUT} ${RUNS_SCOPE} Write a script in ${WORK}/raw/our-runs/ that extracts one row per agent to ${WORK}/raw/our-runs/agents.jsonl: run id, date, request, label, phase, task_kind (classify from the label, phase and brief with rules you write down; null when unclear), runner, the model that ran (the vendor's records, as the run's Models line counts it) and the one asked, effort, tier, outcome, attempts and restarts, continues, wall time, tokens, helpers. Then aggregate per model x effort x task_kind: count, median and p90 wall time, median tokens, failure and restart rates. Write the aggregates as rows (source "our-runs", e.g. metric "median wall time per agent", unit "s", n and the date range in note), and ${WORK}/raw/our-runs/README.md on the method and caveats (task sizes differ between models, so time and tokens are not like for like). Cost and time only: say nothing about quality; another agent gathers quality signals. ${where('our-runs')}`,
  },
  {
    key: 'our-quality', who: 'gatherDeep', browser: false,
    task: `Quality signals already inside swarm's own runs: ${A.runs}/. ${RUN_LAYOUT} ${RUNS_SCOPE} Fitz: "i dont want to judge our history on (wow sol medium was so cheap and fast, it must be perfect) ... quality of output is important". With a script in ${WORK}/raw/our-quality/, find:
1. Head-to-head results: runs where several models did the same task and a judge or a person ranked them (tournaments; "judge", "verdict", "winner", "place" in results). Map each entry to the model and effort that made it. One row per entry per comparison (metric "head-to-head place", the run id, the task and the field in note).
2. Finders' precision: find-then-verify runs (findings, then verifiers or a triage marking each real or not). Per finder model and effort: findings, confirmed, refuted.
3. Problems found in implementers' work: reviews of an implementer's commits; confirmed findings by severity per implementer model.
4. Any other outcome a run records: a result flagged, a result the lead or a later agent found wrong, agents re-run.
Then pick a stratified sample of up to 20 agents of the in-scope models (across efforts and task kinds; skip trivial ones) whose brief and result can be judged on their own. Write each to ${WORK}/raw/our-quality/sample/<n>/ as brief.md and result.json, with every model, vendor and run name removed from both, and the key (n to model, effort, run, label) to ${WORK}/keys/sample-key.json. ${R.graders.length === 1 ? 'A grader' : `${R.graders.length} graders`} will grade them blind. ${WORK}/raw/our-quality/README.md with the method and caveats. ${where('our-quality')}`,
  },
  {
    // Our own eval (BUILD item 16 of swarm-model-evals): rows.mjs has already scored the results, so the gatherer only
    // copies its rows under this run's date, and the checker, of another vendor, re-runs the scorers on the raw returns.
    // Opt-in: a run gathers it only when --sources names it.
    key: 'own-evals', who: 'gather', browser: false, optIn: true,
    task: `Our own eval's results, scored by plain code: ${A.ownEvals}/out/rows.jsonl (one row per cell, test and metric, on the boards whose benchmark starts "swarm eval v1: ") and ${A.ownEvals}/out/r2-quota-units.jsonl (gauge points per $100 of list-price work per model and account, and per good result per cell and test), written by ${A.ownEvals}/rows.mjs from the eval's result store. Copy every row, whatever models this run is scoped to: the eval's cells are its own scope. Do not write or edit rows yourself, and read nothing under ${A.ownEvals}/keys. Run \`node ${A.ownEvals}/rows.mjs copy --stamp ${STAMP} --to ${WORK}/rows --prior ${WORK}/prior/rows.jsonl\` and save what it prints to ${WORK}/raw/own-evals/copy.txt. It writes ${WORK}/rows/own-evals.jsonl (ids "own-evals.${STAMP}-<n>") and ${WORK}/rows/own-evals-quota.jsonl (ids "r2-quota-units.${STAMP}-<n>", so \`swarm models <id>\` lists them with the vendors' quota facts). A row's <n> is fixed by its cell, test and metric, and a row whose number the data already holds names that row in "replaces": the same measurement, scored again over more items after a fill run. Each row's evidence is a file under ${A.ownEvals}/runs/. If ${A.ownEvals}/out/rows.jsonl is missing, write nothing and say so in gaps. Return rowsFile ${WORK}/rows/own-evals.jsonl, rows as the count of both files, the models (model_id) they hold, and in summary what copy printed.`,
    check: `You check the rows of our own eval for source "own-evals": ${WORK}/rows/own-evals.jsonl and ${WORK}/rows/own-evals-quota.jsonl, copied from ${A.ownEvals}/out/ by ${A.ownEvals}/rows.mjs. Re-run the scoring on the raw returns: \`node ${A.ownEvals}/rows.mjs check --rows ${WORK}/rows/own-evals.jsonl --rows ${WORK}/rows/own-evals-quota.jsonl --out ${WORK}/checks/own-evals.jsonl\`. It scores every cell again from the agents' stored returns with ${A.ownEvals}/score.mjs, works each row out again, and writes one verdict line per row in the checks format ("ok", or "wrong" with the value it got in "correct", and "sameMeasurement" for a row with "replaces"). The scorers read the answer keys, so it runs only while no eval agent is running: if it refuses because the keys are locked or a run is live, write no verdicts, and say so in summary. Then open the evidence file of at least 20 rows across the boards and the quota file (${A.ownEvals}/runs/rows/<test>/<cell>.json, ${A.ownEvals}/runs/blocks.jsonl) and confirm the note's item count, the cost, minutes and tokens against the stored results it lists; a row you find wrong there is "wrong" in ${WORK}/checks/own-evals.jsonl whatever the script said, with why in note. Do not edit the rows. Write ${WORK}/checks/own-evals.md with your summary.`,
  },
];

const chosen = SOURCES.filter((s) => !A.sources || A.sources.includes(s.key));
log(`depth ${DEPTH}; ${A.models.length} model(s): ${A.models.map((m) => m.id).join(', ')}; sources: ${chosen.map((s) => s.key).join(', ')}`);

// ---- Gather and check: each source goes on to its check as soon as it is gathered.
phase('Gather');
const sources = await pipeline(
  chosen,
  (src) => {
    const who = src.browser ? browserOpts(R.browse, `gather:${src.key}`) : R[src.who];
    return agent(`${BRIEF}\n\nYou gather the data for source "${src.key}".\n\n${src.task}\n\n${SCOPE}\n${PRIOR}\n\nReturn your result in the schema given.`,
      { label: `gather:${src.key}`, phase: 'Gather', cwd: WORK, schema: GATHERED, ...who });
  },
  async (gathered, src) => {
    let browsed = null;
    if (gathered.needsBrowser.length) {
      browsed = await one(`browse:${src.key}`, () => agent(`${BRIEF}\n\nThe gatherer for source "${src.key}" drove no browser and listed pages that need one:\n${JSON.stringify(gathered.needsBrowser, null, 1)}\nGet the data from those pages headless, as BRIEF says, and add rows to ${WORK}/rows/${src.key}-b.jsonl. ${ids(`${src.key}-b`)} Evidence in ${WORK}/raw/${src.key}/. ${SCOPE} Return your result in the schema given (needsBrowser: what still failed).`,
        { label: `browse:${src.key}`, phase: 'Gather', cwd: WORK, schema: GATHERED, ...browserOpts(R.browse, `browse:${src.key}`) }));
    }
    let grades = null;
    if (src.key === 'our-quality') {
      grades = await parallel(R.graders.map((g, i) => () => agent(`${BRIEF}\n\nGrade, blind, each sample agent in ${WORK}/raw/our-quality/sample/<n>/: brief.md is what the agent was asked, result.json is what it returned. Never read ${WORK}/keys/ or try to find which run or model a sample came from. For each sample give 1 to 5, each with a one-line reason, for: did what was asked; correctness, as far as the result itself or the repository files it names (read only) let you check; completeness; precision (no padding, no invented claims). Write ${WORK}/raw/our-quality/grades-${i + 1}.jsonl, one line per sample: {"sample":<n>,"asked":..,"correct":..,"complete":..,"precise":..,"reasons":{..}}. Return the file and a short summary of how you graded.`,
        { label: `grade:${i + 1}`, phase: 'Gather', cwd: WORK, schema: DONE, ...g })));
    }
    return { gathered, browsed, grades };
  },
  async (got, src) => {
    const checked = await agent(src.check ? `${BRIEF}\n\n${src.check} Return your result in the schema given.` : `${BRIEF}\n\nYou check the data gathered for source "${src.key}". Its rows: ${WORK}/rows/${src.key}.jsonl${got.browsed ? ` and ${WORK}/rows/${src.key}-b.jsonl` : ''}; its evidence: ${WORK}/raw/${src.key}/. The gatherers' own reports:\n${JSON.stringify({ gathered: got.gathered, browsed: got.browsed }, null, 1)}\n\nFor every row (if there are over 400, every row of the newest models first, then at least 150 others chosen across the file; say which), open its evidence and confirm the value, unit, model, effort, metric and test conditions match what the evidence shows; check computed rows' arithmetic, and for scripts, re-run them or spot-check their output against the raw files. ${REPLACES_CHECK} Also look for what the gatherer missed in its own saved evidence (in-scope models, metrics). Do not drive a browser; you may curl a URL to re-read it. Do not edit the rows. Write ${WORK}/checks/${src.key}.jsonl, one line per row checked: {"id":..,"verdict":"ok"|"wrong"|"unverifiable","correct":<the right value when wrong>,"sameMeasurement":<true or false, only for a row with "replaces">,"note":..}, and ${WORK}/checks/${src.key}.md with your summary. Return your result in the schema given.`,
      { label: `check:${src.key}`, phase: 'Check', cwd: WORK, schema: CHECKED, ...otherThan(src.browser ? R.browse : R[src.who]) });
    return { key: src.key, ...got, checked };
  },
);
for (const f of failures()) flag(`${f.label}: ${f.reason}`);
const gatheredKeys = sources.filter(Boolean).map((s) => s.key);
log(`gathered and checked: ${gatheredKeys.join(', ') || 'none'}; missing: ${chosen.map((s) => s.key).filter((k) => !gatheredKeys.includes(k)).join(', ') || 'none'}`);
if (gatheredKeys.length === 0) {
  report('No source was gathered, so nothing was imported.');
  return { branch: null, rowsAdded: 0, picksChanged: [], questions: [], flagged: flags, failed: 'no source was gathered' };
}

phase('Merge');
const MERGE_RULES = `Keep every row; join each with its check verdict (fields check and check_note; a row no checker reached is "unchecked") and keep a wrong row's value with the checker's correction beside it in "corrected"; never overwrite a value. Set model_id from ${WORK}/catalog.json only where the mapping is certain. Set "family" on every row by the rule in BRIEF ("The family of a row"; swarm's own lookups read it, so a row without the right family is invisible to them): \`node ${A.repo}/src/model-data.mjs family --rows <file>\` prints the rule's family for each row id; use it, check each against the row's meaning, and where the rule is wrong for a row set the right family and say so in note; where no family fits, set "family": null, say why in note and list the row in COVERAGE.md. Keep "replaces" on a row only when its check is ok and the checker found it the same measurement as the earlier row (sameMeasurement true): the import then supersedes the earlier row, and both rows are kept. Otherwise remove the field, write "differs from <prior id>: <how>" in note and list the pair in CONFLICTS.md. A row whose id is already in ${WORK}/prior/rows.jsonl is a mistake: keep it, and list it in CONFLICTS.md.`;
const merged = await one('merge', () => agent(`${BRIEF}\n\nBuild the merged dataset of this run in ${WORK}/data/ from ${WORK}/rows/*.jsonl and ${WORK}/checks/*. ${MERGE_RULES}
- ${WORK}/data/rows.jsonl: this run's rows only (the earlier rows stay in the repository), in the order of the source files, each file's lines in order.
- ${WORK}/data/COVERAGE.md: a matrix of the in-scope models x efforts against metric families (dollar cost, quota/tokens, time, quality per task_kind), with row counts and sources, so gaps are plain to see.
- ${WORK}/data/CONFLICTS.md: where sources disagree beyond their stated test conditions, this run's rows against each other and against ${WORK}/prior/rows.jsonl.
- ${WORK}/data/OURS.md, when our-runs or our-quality was gathered: our own runs in brief, and the blind ${R.graders.length === 1 ? "grader's" : "graders'"} grades (${WORK}/raw/our-quality/grades-*.jsonl) joined with ${WORK}/keys/sample-key.json per model and effort${R.graders.length === 1 ? '' : ', with how far the graders agree'}.
Return the files, the number of rows in rows.jsonl, and a short summary.`,
  { label: 'merge', phase: 'Merge', cwd: WORK, schema: MERGED, ...R.merge }));
if (!merged) return { branch: null, rowsAdded: 0, picksChanged: [], questions: [], flagged: flags, failed: 'the merge failed' };

// ---- Council depth: each member analyses the data alone, then a second research round from their requests.
let c1 = [];
let analyses = [];
let round2 = null;
if (DEPTH === 'council') {
  phase('Council 1');
  c1 = shuffle(R.council, `council-1-${A.date}`).map((m, i) => ({ ...m, letter: 'ABCD'[i] }));
  analyses = await parallel(c1.map((m) => () => agent(`${BRIEF}\n\nYou are one of a council of models analysing this data, each alone. This run's data is in ${WORK}/data/ (rows.jsonl, COVERAGE.md, CONFLICTS.md, OURS.md); the earlier rows are ${WORK}/prior/rows.jsonl; the checkers' notes are ${WORK}/checks/*.md; the raw evidence is in ${WORK}/raw/. The guide leads read today is the section between the model-guide markers in ${A.repo}/docs/authoring/models.md (printed by \`swarm --skill models\` and copied into the generated ${A.repo}/docs/AUTHORING.md), made from ${A.repo}/models/guide.md and ${A.repo}/models/picks.json; \`swarm models --kind <kind> --all\` shows each board's cells, each effort against the same model's medium (without \`--all\`, only the models the guide already names). BRIEF, "What swarm computes", has the method the guide is made by.
Write your analysis to ${WORK}/council1/${m.letter}.md:
- per kind of work, which models and efforts the data supports, and how strongly, new models against the current picks; effort only from boards that measured every effort;
- where more effort stops paying (diminishing returns), with numbers: what each step above medium gains and what it multiplies the dollars and minutes by;
- the trade-offs between dollar cost, subscription quota, time and quality;
- where sources disagree, which to trust and why;
- what the data cannot tell yet.
Cite row ids for every claim; cheap and fast with no quality evidence is unknown quality, never good. Then list up to 5 research requests for the next round: data that would change a recommendation, and where to get it. Return your result in the schema given.`,
    { label: `council1:${m.key}`, phase: 'Council 1', cwd: WORK, schema: ANALYSIS, ...m.opts })));
  const requests = c1.map((m, i) => (analyses[i] ? { member: m.letter, requests: analyses[i].requests } : null)).filter(Boolean);
  log(`council 1: ${requests.length} of ${c1.length} analyses; ${requests.reduce((n, r) => n + r.requests.length, 0)} research requests`);

  phase('Research 2');
  if (requests.some((r) => r.requests.length)) {
    const plan2 = await one('research2:plan', () => agent(`${BRIEF}\n\nThe council asked for more data:\n${JSON.stringify(requests, null, 1)}\nMerge these into at most 8 research tasks: drop duplicates and anything the data already answers (check ${WORK}/data/COVERAGE.md, ${WORK}/data/rows.jsonl and ${WORK}/prior/rows.jsonl). Each task says what to get, for which models and efforts, where, and why it matters (the requesters' reasons), and whether it needs a browser. Do not do the research. Return your result in the schema given.`,
      { label: 'research2:plan', phase: 'Research 2', cwd: WORK, schema: TASKS, ...R.merge }));
    if (plan2?.tasks.length) {
      const done2 = await pipeline(
        plan2.tasks,
        (t) => agent(`${BRIEF}\n\nResearch round 2, task "${t.key}": ${t.task}\nRows to ${WORK}/rows/r2-${t.key}.jsonl, evidence in ${WORK}/raw/r2-${t.key}/. ${ids(`r2-${t.key}`)} Set model_id from ${WORK}/catalog.json where the mapping is certain. ${PRIOR} Return your result in the schema given.`,
          { label: `research2:${t.key}`, phase: 'Research 2', cwd: WORK, schema: GATHERED, ...(t.browser ? browserOpts(R.browse, `research2:${t.key}`) : R.gatherDeep) }),
        (g, t) => agent(`${BRIEF}\n\nYou check the round-2 data for task "${t.key}" (${t.task}). Rows: ${WORK}/rows/r2-${t.key}.jsonl; evidence: ${WORK}/raw/r2-${t.key}/. The gatherer's report:\n${JSON.stringify(g, null, 1)}\nCheck every row against its evidence as a checker does (BRIEF): value, unit, model, effort, metric, conditions. ${REPLACES_CHECK} Do not drive a browser; do not edit the rows. Write ${WORK}/checks/r2-${t.key}.jsonl and ${WORK}/checks/r2-${t.key}.md. Return your result in the schema given.`,
          { label: `check2:${t.key}`, phase: 'Research 2', cwd: WORK, schema: CHECKED, ...otherThan(t.browser ? R.browse : R.gatherDeep) }),
      );
      const merged2 = await one('merge2', () => agent(`${BRIEF}\n\nAdd the round-2 rows (${WORK}/rows/r2-*.jsonl, checked in ${WORK}/checks/r2-*) into ${WORK}/data/ as the first merge did. ${MERGE_RULES} Update rows.jsonl, COVERAGE.md and CONFLICTS.md, and write ${WORK}/data/ROUND2.md: what the new data changed or settled, per council request (${JSON.stringify(requests)}). Return the files, the number of rows now in rows.jsonl, and a short summary.`,
        { label: 'merge2', phase: 'Research 2', cwd: WORK, schema: MERGED, ...R.merge }));
      round2 = { tasks: plan2.tasks.map((t) => t.key), done: done2.filter(Boolean).length, merged: merged2 };
    }
  }
}

// ---- Import: one builder in its own worktree of swarm adds this run's rows as new batches.
phase('Import');
const B = R.build;
const COMMITS = (who) => `Commit, naming files (never \`git add -A\`), each message ending with "Co-Authored-By: ${who.coauthor}". Do not merge into main, push or install`;
const TESTS = 'Run `npm ci` first. `npm test` runs on an isolated core; never `node --test`';
// At depth data the picks and the guide stay byte for byte as they are: the guide's checks then run against the data
// as it was when the picks were made (picks.json `data`), and what the new rows would move is reported, not applied.
const AFTER_IMPORT = DEPTH === 'data'
  ? `3. This run is at depth data: the rows only. Do not change models/picks.json, models/guide.md, docs/authoring/models.md or docs/AUTHORING.md, and do not run \`node src/model-guide.mjs --sync\` or \`--write\`. The picks keep the scores they were made with, and the guide's checks run against the data as it was then (\`data\` in models/picks.json). Run \`node src/model-guide.mjs --drift\`, which writes nothing: put each "moved:" line it prints in scoresMoved and each "would fail:" line in picksFailing, as printed.
4. \`npm test\` must pass. If it does not, change nothing in models/picks.json, models/guide.md, docs/authoring/models.md, docs/AUTHORING.md or a test's expected values: say in tests and notes exactly what fails.`
  : `3. \`node src/model-guide.mjs --sync\`: it copies into models/picks.json every value, row and delta of a pick, the curve and the facts the data now measures, and renders the guide again; it adds, drops and moves no pick, and no score is ever typed by hand. Put each "moved:" line it prints in scoresMoved. Then \`node src/model-guide.mjs --check\`: put each "check N: ..." line it prints in picksFailing. Those are picks the new rows made unacceptable (a step up that no longer gains over the cell it steps from, a cheaper pick that is no longer cheaper or faster, or a pick another cell of its runner now beats on every axis). Leave them: a later step of this run settles each one, and until then \`npm test\` fails in the guide's checks, and only there.
4. \`npm test\`. A failure that is not one of the picksFailing checks is yours to fix, never by dropping a row or a check or by editing a test's expected values. Say in tests exactly what still fails; this commit is the rows and the synced scores, not the finished change.`;
// Version 2 of the guide (D111, D112): effort is decided only on boards that measured every effort, every kind starts
// at the default model at medium, and xhigh or max needs a written reason. A re-run proposes by the same method.
const METHOD = 'Effort is decided only on a kind\'s ladder boards (`ladder` in models/boards.json: boards that measured every effort, with dollars and minutes; a kind with none uses `fallbackLadder`); a board that ran top efforts only (`spot`) may change which model, never which effort, and a `near` board is another kind of work, shown for reference. Each kind starts at the default model at medium unless its ladder board shows otherwise; a step up is one level, with what it gains over the cell it steps from and what it multiplies the dollars and minutes by; a cheaper pick must be cheaper or faster than the cell it stands in for. A pick at xhigh or max needs `because` with its price.';
const imported = await one('import', () => agentDetail(`${BRIEF}\n\nYou add this run's checked rows to swarm's model data. Your working folder is your own git worktree of swarm, on main: read its AGENTS.md first and follow it. ${TESTS}.
1. Before you change anything, \`node src/model-guide.mjs --check\`: put the line it ends with, the one that starts "The table's" and counts the picks per effort, in effortsBefore, as printed. Then read models/data/MANIFEST.json. Choose a cite code for each new prefix (a row's prefix is its id without the last "-<n>"; this run's prefixes end in ".${STAMP}"): short, lowercase, unique against the manifest's codes, close to the source's own.
2. \`node src/model-data.mjs import --from ${WORK}/data/rows.jsonl --date ${A.date} --notes ${WORK}/data --cite <prefix>=<code> ...\`. It refuses an id or a prefix that is already there; if it does, say which in notes and stop, without changing anything. A checked row with "replaces" supersedes the earlier row it names (an amendment in models/data/amendments.jsonl; both rows are kept): put each "superseded" line it prints in superseded, and each "flagged:" line in notes.
${AFTER_IMPORT}
5. ${COMMITS(B)}.
Return your result in the schema given (rowsImported: the rows the import wrote).`,
  { label: 'import', phase: 'Import', cwd: A.repo, isolation: 'worktree', schema: IMPORTED, ...B.opts }));
if (!imported?.worktree || !imported.result) {
  flag(imported?.worktree ? `import: no result; its worktree is ${imported.worktree} (branch ${imported.branch})` : 'import: left no worktree');
  report(`The rows were gathered and merged in ${WORK}/data/, but the import did not finish${imported?.worktree ? `; its worktree is ${imported.worktree}` : ''}.`);
  return { branch: imported?.branch ?? null, worktree: imported?.worktree ?? null, rowsAdded: 0, picksChanged: [], questions: [], flagged: flags, merged: merged.summary };
}
const { worktree: TREE, branch: BRANCH } = imported;
const SWARM = `${TREE}/bin/swarm`;
// The research reads a kind's boards with --all: without it `swarm models --kind` shows only the models the guide
// already names, so the cells of a new model, the reason for the run, are not in it.
const KIND_VIEW = `\`${SWARM} models --kind <kind> --all --json\``;
const ALL_NOTE = '`--all` matters: without it the view holds only the models the guide already names, so a new model is missing. With it there are also cells of models swarm does not offer, which no pick may name: `swarm models` lists the ones it offers.';
// The checks a written reason cannot settle (D116).
const NO_NOTE = 'No written reason settles a step up that no longer gains (check 6) or a cheaper pick that is no longer cheaper or faster (check 7).';
const moved = imported.result.scoresMoved;
const failing = imported.result.picksFailing;
if (DEPTH === 'data' && (moved.length || failing.length)) flag(`depth data applied no pick change: the new rows move ${moved.length} score(s) of the picks, and ${failing.length} guide check(s) would then fail (${failing.join('; ') || 'none'}); depth update reviews them`);
const FAILING = failing.length ? `\nThe new rows moved the picks' scores (already copied into models/picks.json), and these guide checks now fail:\n${failing.map((line) => `- ${line}`).join('\n')}\n` : '';
let picksChanged = [];
let questions = [];
let built = null;
let deferred = [];

if (DEPTH === 'update') {
  // ---- One proposer per kind and one for what no kind owns, each going on to its own verifier of another vendor as
  // soon as it is done (D135); only the columns whose every change a verifier agrees with are spliced in, by code.
  phase('Propose');
  const KINDS = A.kinds ?? KINDS_DEFAULT;
  const kindOf = (line) => {
    const word = /^check \d+: ([a-z-]+) /.exec(line)?.[1];
    return KINDS.includes(word) ? word : 'global';
  };
  const failingFor = (part) => failing.filter((line) => kindOf(line) === part);
  const SETTLE = (lines) => (lines.length ? `\nThe new rows moved the picks' scores (already copied into models/picks.json), and these guide checks now fail in your part:\n${lines.map((line) => `- ${line}`).join('\n')}\nYour proposal must settle each of them with a change of its own: another cell that passes takes the pick's place, or the pick is taken out, or, only where the check takes a written reason (check 8, a pick another cell of its runner beats: "despite"), the pick stays with one that says why, citing rows. ${NO_NOTE}\n` : ' ');
  const READ = `This run's rows are imported on branch ${BRANCH}, in the worktree ${TREE} (read only for you). The picks per kind of work are ${TREE}/models/picks.json and the guide's prose ${TREE}/models/guide.md; the rendered guide is between the model-guide markers in ${TREE}/docs/authoring/models.md, and ${TREE}/docs/DESIGN.md (section "Model research") explains the method and the checks a pick must pass. Take every value from ${KIND_VIEW} and every row from \`${SWARM} models --row <id>\`; never type a number by hand. ${ALL_NOTE}`;
  const KEEP = 'A cell with `keep` stays as it is: its reason is Fitz\'s (D132). Write model ids as models/picks.json has them; the successor rule (D132) moves a pick to a newer model of its line when the guide is read, so do not rename one to its successor without a measured reason.';
  const parts = [...KINDS, 'global'];
  log(`propose: ${parts.length} proposers (${KINDS.length} kinds and the global part), each going on to its own verifier; past the run's concurrency cap they queue in order`);
  const proposePrompt = (part) => (part === 'global'
    ? `${BRIEF}\n\n${READ}\nYou propose the part of the change no one kind of work owns; other agents propose each kind's entry at the same time. Yours: the guide's prose (${TREE}/models/guide.md: its rules, the curve's words, "Not in the data"), and in ${TREE}/models/picks.json the curve and the facts the prose quotes. Draft what the new data supports, for the in-scope models (${A.models.map((m) => m.id).join(', ')}): which of the rules, the facts and the "Not in the data" line no longer hold, and what the data now measures that the prose says it does not. ${METHOD} Change nothing the new rows do not bear on.${SETTLE(failingFor('global'))}Write the whole proposed ${WORK}/propose/guide.md when you change the prose (column guide), and ${WORK}/propose/global.json, {"curve": ..., "facts": ...} in models/picks.json's shape, when you change the curve or the facts. A column is taken whole, and only when the verifier agrees with every change in it. One entry per change (ids c1, c2, ...) in the schema given, each with its rows and why. Changes a kind's entry needs go in crossKind, for Fitz.`
    : `${BRIEF}\n\n${READ}\nYou propose the change for one kind of work only: "${part}", its entry in ${TREE}/models/picks.json (kinds[] where kind is "${part}": label, start, stepUp, cheaper, avoid, evidence). Other agents propose the other kinds and the guide's prose at the same time. Draft the change the new data supports for the in-scope models (${A.models.map((m) => m.id).join(', ')}): whether the start pick still holds (the default model at medium unless the ladder board shows otherwise), whether a step up now shows a gain over the cell it steps from, whether a cheaper cell exists, and what no longer pays, and what in the kind's label and evidence no longer holds. ${METHOD} ${KEEP} If the entry asks for a measurement and the data now has it, drop the request and propose from the rows. Change nothing the new rows do not bear on. Every changed pick cites the rows of its score in its text.${SETTLE(failingFor(part))}When you change anything, write the whole proposed entry, in models/picks.json's shape, to ${WORK}/propose/kinds/${part}.json. A column is taken whole, and only when the verifier agrees with every change in it. One entry per change (ids c1, c2, ...) in the schema given, each with its rows and why. Changes outside this kind (another kind, the guide's rules or facts) go in crossKind, for Fitz.`);
  const verifyPrompt = (part, proposal) => `${BRIEF}\n\nA proposal changes ${part === 'global' ? `the part of swarm's model guide no one kind owns: ${WORK}/propose/guide.md against ${TREE}/models/guide.md, and ${WORK}/propose/global.json against the curve and the facts in ${TREE}/models/picks.json` : `the entry of the kind of work "${part}" in swarm's model picks: ${WORK}/propose/kinds/${part}.json against that kind's entry in ${TREE}/models/picks.json`}. Its changes:\n${JSON.stringify(proposal.changes, null, 1)}\nCheck every row it cites (\`${SWARM} models --row <id>\`: it exists, its check is ok, it is not superseded, and it says what the change says) and every score against ${KIND_VIEW}. ${ALL_NOTE} Then argue against each change: is there a cell that is better on the board, does another board disagree, is the evidence one source where the guide asks for more? ${METHOD} Refuse a change that raises a pick's effort without a gain measured on a ladder board, and one that drops a cell with \`keep\` (D132). Agree only with a change the data carries. Do not edit any file. Return one verdict per change id in the schema given.`;
  const proposals = await pipeline(
    parts,
    (part) => agent(proposePrompt(part), { label: `propose:${part}`, phase: 'Propose', cwd: WORK, schema: part === 'global' ? GLOBAL_PROPOSAL : KIND_PROPOSAL, ...R.propose }),
    async (proposal, part) => {
      if (!proposal.changes.length) return { part, proposal, verdicts: null };
      const verdicts = await one(`verify:${part}`, () => agent(verifyPrompt(part, proposal), { label: `verify:${part}`, phase: 'Verify', cwd: WORK, schema: VERDICTS, ...R.verify }));
      if (!verdicts) flag(`verify:${part}: no verdicts, so none of its changes is applied`);
      return { part, proposal, verdicts };
    },
  );
  // A column goes in whole, and only when the verifier agreed with every change in it.
  const take = {};
  const globalTake = [];
  const takenChanges = [];
  for (const [i, r] of proposals.entries()) {
    if (!r) { flag(`propose:${parts[i]}: no proposal, so that part stays as it is`); continue; }
    const verdictOf = (c) => r.verdicts?.verdicts.find((v) => v.id === c.id);
    const cols = [...new Set(r.proposal.changes.map((c) => c.column))];
    const ok = cols.filter((col) => r.proposal.changes.filter((c) => c.column === col).every((c) => verdictOf(c)?.agree === true));
    if (r.part === 'global') globalTake.push(...ok); else if (ok.length) take[r.part] = ok;
    for (const c of r.proposal.changes) {
      const name = `${r.part} ${c.column}`;
      if (ok.includes(c.column)) takenChanges.push({ ...c, part: r.part, name });
      else if (verdictOf(c)?.agree === true) questions.push(`${name}: agreed, but not applied, as another change in the same column was not agreed: "${c.was}" -> "${c.now}" (${c.why})`);
      else questions.push(`${name}: "${c.was}" -> "${c.now}" (${c.why}); the verifier: ${verdictOf(c)?.why ?? 'no verdict'}`);
    }
    for (const x of r.proposal.crossKind) questions.push(`${r.part}, outside its part: ${x}`);
  }
  log(`agreed columns: ${[...Object.entries(take).map(([k, cols]) => `${k}=${cols.join(',')}`), ...globalTake.map((g) => `global=${g}`)].join(' ') || 'none'}`);
  // Apply also runs with nothing agreed when the moved scores left a check failing: the branch must end passing.
  if (takenChanges.length || failing.length) {
    phase('Apply');
    const takeArg = Object.entries(take).map(([k, cols]) => `${k}=${cols.join(',')}`).join(' ');
    const S = R.splice;
    const spliced = await one('splice', () => agent(`Run exactly this one command and return what it prints, in the schema given: \`node ${A.repo}/models/research/splice.mjs apply --tree ${TREE} --work ${WORK} --take "${takeArg}" --global "${globalTake.join(',')}" --message "model picks: the research run's agreed changes, spliced (${A.date})" --coauthor "${S.coauthor}"\`. It takes a while: it runs npm test. Do not read, open or change any other file.`,
      { label: 'splice', phase: 'Apply', cwd: TREE, schema: SPLICED, ...S.opts }));
    for (const x of spliced?.skipped ?? []) questions.push(`not spliced: ${x}`);
    const settled = spliced && !spliced.error && spliced.checkOk && spliced.tests.ok;
    if (settled) {
      built = { commits: spliced.commit, applied: spliced.taken, kept: [], deferred: [], tests: spliced.tests.summary, notes: 'spliced in code; no agent edited the picks' };
    } else {
      // Only a failing check or test brings an agent in: it settles what no single kind's change settles (D116).
      const now = spliced ? `The splice put these columns in: ${JSON.stringify(spliced.taken)}${spliced.skipped.length ? ` (skipped: ${JSON.stringify(spliced.skipped)})` : ''}, ran \`node src/model-guide.mjs --sync\` and \`--check\`${spliced.checkOk ? ' and `npm test`' : ''}, and left its edits uncommitted. ${spliced.error ? `It stopped: ${spliced.error}. ` : ''}The checks that fail now:\n${spliced.picksFailing.map((line) => `- ${line}`).join('\n') || '- none'}\nnpm test: ${spliced.tests.summary}` : 'The splice step gave no result: apply the agreed columns yourself, from the proposed entries.';
      built = await one('apply', () => agent(`${BRIEF}\n\nThis worktree's models/picks.json and models/guide.md take the changes the verifiers agreed with, column by column: ${JSON.stringify(takenChanges.map((c) => ({ part: c.part, column: c.column, now: c.now, rows: c.rows })), null, 1)}\nThe proposed entries are ${WORK}/propose/kinds/<kind>.json, ${WORK}/propose/guide.md and ${WORK}/propose/global.json. ${now}\nFix what the check or the tests name in the spliced edits (a citation, a score, the size cap: a cap is raised to fit, D128), never by dropping a row or a check, and never by dropping a cell with \`keep\` (D132). Then \`node src/model-guide.mjs --write\` and \`npm test\`.${FAILING ? `${FAILING}Where one of these still fails (no agreed change settles it):
- Check 8 (another cell of its runner beats the pick) takes a written reason: keep the pick as it is and give its cell a "despite" that states the measured fact and its row, such as "beaten by <model> <effort> since <row id>; kept until Fitz decides", and list it in kept; Fitz is asked about each.
- Any other check takes none. ${NO_NOTE} Do not write around such a check: add no note, take no pick out and drop no vs for it. Put the guide's update off instead: undo the spliced edits and bring the guide's files back as they were before this run, \`git checkout $(git merge-base main HEAD) -- models/picks.json models/guide.md docs/authoring/models.md docs/AUTHORING.md\`. The new rows stay imported, and the guide's checks then run against the data its picks were made from. Return applied and kept empty and each check line that forced this in deferred; Fitz is asked.
Take every value from ${KIND_VIEW}. \`npm test\` must pass when you are done.` : ''} ${COMMITS(B)}. Return your result in the schema given (applied: the "<part> <column>" names applied; kept: the picks kept with such a note; deferred: the check lines that put the update off, empty when it was not).`,
        { label: 'apply', phase: 'Apply', cwd: TREE, schema: APPLIED, ...B.opts }));
    }
    deferred = built?.deferred ?? [];
    picksChanged = built && !deferred.length ? takenChanges.filter((c) => built.applied.includes(c.name) || built.applied.includes(c.id)).map((c) => `${c.name}: ${c.now}`) : [];
    for (const c of takenChanges) if (built && !picksChanged.some((p) => p.startsWith(`${c.name}: `))) questions.push(`${c.name}: agreed but not applied: "${c.now}"`);
    for (const k of built?.kept ?? []) questions.push(`kept with a note, though the new rows made it fail a guide check: ${k}`);
    // A failing check that neither an agreed change nor a written reason settles puts the whole update off (D116):
    // the branch keeps the rows, and the guide stays as it was, checked against the data its picks were made from.
    for (const d of deferred) questions.push(`the guide's update is put off: the new rows make a pick fail a check no written reason settles, and no change for it was agreed: ${d}`);
    if (deferred.length) flag(`the guide was not updated: ${deferred.length} guide check(s) fail with the new rows and no agreed change settles them; the rows are imported, and the picks stay as they were, of the earlier data`);
    if (!built && failing.length) flag(`apply: no result, so these guide checks still fail on the branch: ${failing.join('; ')}`);
  }
}

if (DEPTH === 'council') {
  // ---- Each member designs the change; the designs are moved under letters before anyone ranks them.
  phase('Council 2');
  const c2 = shuffle(R.council, `council-2-${A.date}`).map((m, i) => ({ ...m, letter: LETTERS[i] }));
  const designs = await parallel(c2.map((m) => () => agent(`${BRIEF}\n\nRound 2 of the council. This run's rows are imported on branch ${BRANCH}, in the worktree ${TREE} (read only for you): \`${SWARM} models --kind <kind> --all\` shows every board's scores with them (without \`--all\`, only the models the guide already names). The round-1 analyses are ${WORK}/council1/*.md (read all of them); ${WORK}/data/ROUND2.md says what the second round added, if present.
Design how swarm's model guide should change with this data: the picks per kind (models/picks.json), the prose (models/guide.md), new boards (models/boards.json), and anything else in swarm the data says should change, put as a question for Fitz when it changes a default. ${METHOD} Write ${WORK}/council2/${m.key}/DESIGN.md and, separately, ${WORK}/council2/${m.key}/GUIDE.md: the exact guide text you propose. Every model recommendation cites row ids. Do not name your own model or vendor. Return the two files and a short summary in the schema given.`,
    { label: `council2:${m.key}`, phase: 'Council 2', cwd: WORK, schema: DONE, ...m.opts })));
  const blind = await one('blind', () => agent(`Run exactly this one command and return what it prints, in the schema given: \`node ${A.repo}/models/research/prepare.mjs blind --from ${WORK}/council2 --to ${WORK}/blind --keys ${WORK}/keys/council2.json --map ${c2.map((m) => `${m.letter}=${m.key}`).join(',')}\`. Do not read or open any other file.`,
    { label: 'blind', phase: 'Council 2', cwd: WORK, schema: BLINDED, ...R.clerk }));
  const present = c2.filter((m, i) => designs[i] && blind?.moved.includes(m.letter)).map((m) => m.letter);
  log(`council 2: ${present.length} of ${c2.length} designs present`);
  if (!present.length) {
    report(`The rows are imported on branch ${BRANCH}; no council design arrived.`);
    return { branch: BRANCH, worktree: TREE, rowsAdded: imported.result.rowsImported, picksChanged, questions, flagged: flags, efforts: { before: imported.result.effortsBefore || null, after: null }, designs: 0, failures: failures() };
  }

  phase('Rank');
  const rankings = await parallel(c2.map((m) => () => agent(`${BRIEF}\n\nThe council's designs are in ${WORK}/blind/<letter>/ (DESIGN.md and GUIDE.md) for the letters ${present.join(', ')}. Never read ${WORK}/keys/, ${WORK}/council2/ or any run folder, and do not try to find out who wrote which. The data is ${WORK}/data/ and \`${SWARM} models\` (\`--kind <kind> --all\` for a kind's boards with every measured model). Rank all of them, best first, on: is every recommendation backed by the rows it cites (check a sample of citations with \`${SWARM} models --row <id>\`), how well a lead would pick models with it, how little every lead has to read, and the risk of building it. For each design, its best ideas and its flaws. Return your result in the schema given.`,
    { label: `rank:${m.key}`, phase: 'Rank', cwd: WORK, schema: RANKING, ...m.opts, kind: 'judge' })));
  // Each member's vote for its own design is set aside; a missing ranking is reported, not filled in.
  const points = Object.fromEntries(present.map((l) => [l, 0]));
  c2.forEach((m, i) => {
    const others = (rankings[i]?.ranking ?? []).filter((l) => l !== m.letter && l in points);
    others.forEach((l, place) => { points[l] += others.length - 1 - place; });
  });
  const ranked = rankings.filter(Boolean).length;
  const comments = c2.map((m, i) => rankings[i]?.entries.filter((e) => e.letter !== m.letter && e.letter in points)).filter(Boolean).flat();
  log(`ranking points from ${ranked} of ${c2.length} rankings, own votes set aside: ${JSON.stringify(points)}`);

  phase('Decide');
  const plan = await one('decide', () => agent(`${BRIEF}\n\nYou make the final call. The council's designs: ${WORK}/blind/<letter>/ for ${present.join(', ')} (you are not told which model wrote which, and must not try to find out: never read ${WORK}/keys/ or ${WORK}/council2/). ${present.length} of ${c2.length} designs arrived and ${ranked} of ${c2.length} members ranked them, each one's vote for its own set aside. Points: ${JSON.stringify(points)} (higher is better). Their comments:\n${JSON.stringify(comments, null, 1)}\nThe data: this run's rows are imported on branch ${BRANCH} in ${TREE} (\`${SWARM} models --kind <kind> --all\`, \`--row <id>\`; without \`--all\` a kind's view holds only the models the guide already names); the round-1 analyses ${WORK}/council1/.
Choose the design to build on, take what is better from the others, and fix what the comments show is wrong. Write ${WORK}/final/PLAN.md: your decisions, each labelled stated (Fitz's words) or inferred, what you took from which design and why, and the work items. Work items: at most 6, built one after another in that worktree, each exact (files, data, tests, what \`npm test\` must show). The guide changes through models/picks.json and models/guide.md, rendered by \`node src/model-guide.mjs --write\`; every value comes from models/measures.json. ${METHOD} A change to a default is a question for Fitz, not an item.${FAILING ? `${FAILING}The plan's items must settle each of them (another cell takes the pick's place, or the pick is taken out, or, only for check 8, a pick another cell of its runner beats, the pick stays with a "despite" that says why and cites rows), so that \`npm test\` passes after the last item. ${NO_NOTE}` : ''} Return the plan in the schema given.`,
    { label: 'decide', phase: 'Decide', cwd: WORK, schema: PLAN, ...R.decide }));
  if (!plan) {
    report(`The rows are imported on branch ${BRANCH}; no decision was made.`);
    return { branch: BRANCH, worktree: TREE, rowsAdded: imported.result.rowsImported, picksChanged, questions, flagged: flags, efforts: { before: imported.result.effortsBefore || null, after: null }, points, failures: failures() };
  }
  questions = plan.questions;

  phase('Apply');
  built = [];
  for (const [i, it] of plan.items.entries()) {
    const last = i === plan.items.length - 1;
    const mustPass = !FAILING ? '`npm test` must pass.' : last
      ? `${FAILING}Yours is the last item: when you are done \`npm test\` must pass in full, so settle any of these that still fails as the plan says. Where the plan is silent: for check 8 (another cell of its runner beats the pick), keep the pick with a "despite" that states the measured fact and its row. ${NO_NOTE} Take such a pick out of its column, its cell and the words that show it, and leave the rest as it is. Say each one in notes; Fitz is asked.`
      : `${FAILING}The item that settles them may come after yours: when you are done \`npm test\` may fail in those guide checks and nowhere else.`;
    built.push(await one(`build:${it.id}`, () => agent(`${BRIEF}\n\nYou implement one work item of the plan ${WORK}/final/PLAN.md: item "${it.id}" (${it.title}); its files: ${it.files.join(', ')}. ${it.brief}\nYour working folder is the worktree ${TREE} (branch ${BRANCH}), where earlier items may already be committed: read its AGENTS.md first and follow it. ${TESTS}. Change only your item's files. ${mustPass} ${COMMITS(B)}. Return your result in the schema given.`,
      { label: `build:${it.id}`, phase: 'Apply', cwd: TREE, schema: BUILT, ...B.opts })));
  }
  picksChanged = plan.items.filter((it, i) => built[i]).map((it) => it.title);
  if (FAILING && built.at(-1)?.notes) questions.push(`the last item, on the guide checks the new rows made fail: ${built.at(-1).notes}`);
}

// ---- Another vendor reviews the branch, one reviewer per area at once (D135); each area with findings gets its own
// cleanup, all at once, editing only that area's files; then one step regenerates, tests and commits. No further round.
phase('Review');
const WHAT = `It imports this research run's rows (${WORK}/data/)${DEPTH === 'update' ? ` and applies the agreed changes of ${WORK}/propose/` : DEPTH === 'council' ? ` and builds ${WORK}/final/PLAN.md` : ', and at this depth must leave models/picks.json, models/guide.md, docs/authoring/models.md and docs/AUTHORING.md unchanged'}.`;
const AREAS = [
  { key: 'data', files: 'models/data/, models/measures.json and models/boards.json', look: `rows that differ from ${WORK}/data/rows.jsonl (ids, values, units, models, families, "replaces" and the amendments it made), a cite code that clashes, a board or measure that misreads its rows` },
  { key: 'picks', files: 'models/picks.json', look: `a pick whose effort rose without a gain measured on a ladder board (\`models/boards.json\`), a cited row that does not say what the pick says (\`${SWARM} models --row <id>\`), a number typed by hand, a cell with \`keep\` dropped or changed (D132), a pick at xhigh or max without its reason` },
  { key: 'text', files: 'models/guide.md, docs/ (the rendered guide in docs/authoring/models.md and docs/AUTHORING.md, DESIGN, decisions), test/ and src/', look: `guide text that misstates the data (check its row citations with \`${SWARM} models --row <id>\`), a number typed by hand, missing tests, the repository's AGENTS.md rules broken` },
];
const reviews = await parallel(AREAS.map((a) => () => agent(`${BRIEF}\n\nReview one area of the branch in this worktree (${BRANCH}): \`git log --oneline main..HEAD\` and \`git diff main...HEAD\`. ${WHAT} Your area: ${a.files}; two other reviewers take the other areas at the same time. Find the real problems in your area: ${a.look}. ${a.key === 'data' ? `${TESTS}.` : 'Do not run `npm test`: the data reviewer runs it; put "not run" in tests.'} ${a.key === 'picks' ? 'Also run `node src/model-guide.mjs --check` and put the line it ends with, the one that starts "The table\'s", in efforts, as printed.' : 'Put an empty string in efforts.'} Do not change any file. Return your findings in the schema given, each with its severity (P1 worst) and the fix you suggest.`,
  { label: `review:${a.key}`, phase: 'Review', cwd: TREE, schema: REVIEW, ...R.review })));
const review = reviews.some(Boolean) ? {
  tests: reviews[0]?.tests ?? 'not run: the data review gave no result',
  efforts: reviews[1]?.efforts ?? '',
  findings: AREAS.flatMap((a, i) => (reviews[i]?.findings ?? []).map((f) => ({ ...f, area: a.key }))),
  summary: AREAS.map((a, i) => `${a.key}: ${reviews[i]?.summary ?? 'no review'}`).join(' | '),
} : null;
for (const [i, a] of AREAS.entries()) if (!reviews[i]) flag(`review:${a.key}: no review, so that area was not reviewed`);

phase('Cleanup');
let cleanup = null;
const withFindings = AREAS.filter((a) => review?.findings.some((f) => f.area === a.key));
if (withFindings.length) {
  const fixes = await parallel(withFindings.map((a) => () => agent(`${BRIEF}\n\nA reviewer checked one area of this branch (${BRANCH}): ${a.files}. Its findings:\n${JSON.stringify(review.findings.filter((f) => f.area === a.key), null, 1)}\nDeal with them in one pass: fix each one you agree with; for one you do not, say why. Change only files of your area: other agents fix the other areas at the same time, in this same worktree. Do not commit, do not run \`npm test\`, and do not run \`node src/model-guide.mjs --write\` or \`--sync\`: one step after you regenerates the guide, runs the checks and the tests, and commits everyone's fixes. There is no further review round. Return your result in the schema given (files: the files you changed).`,
    { label: `cleanup:${a.key}`, phase: 'Cleanup', cwd: TREE, schema: CLEANED_AREA, ...R.cleanup.opts })));
  const S = R.splice;
  const finished = await one('finish', () => agent(`Run exactly this one command and return what it prints, in the schema given: \`node ${A.repo}/models/research/splice.mjs finish --tree ${TREE} --message "model research: the reviewers' findings fixed (${A.date})" --coauthor "${R.cleanup.coauthor}"\`. It takes a while: it runs npm test. Do not read, open or change any other file.`,
    { label: 'finish', phase: 'Cleanup', cwd: TREE, schema: SPLICED, ...S.opts }));
  let fixed = finished && !finished.error && finished.checkOk && finished.tests.ok ? finished : null;
  if (!fixed) {
    // Only a failing check or test after the fixes brings an agent in to finish the branch.
    const after = await one('cleanup:fix', () => agent(`${BRIEF}\n\nThe reviewers' findings on this branch (${BRANCH}) were fixed by area, uncommitted, in this worktree: ${JSON.stringify(withFindings.map((a, i) => ({ area: a.key, outcomes: fixes[i]?.outcomes ?? null, files: fixes[i]?.files ?? [] })), null, 1)}\nThe step that regenerates, checks and tests them ${finished ? `reported: the failing guide checks ${JSON.stringify(finished.picksFailing)}; npm test: ${finished.tests.summary}${finished.error ? `; it stopped: ${finished.error}` : ''}` : 'gave no result'}. Make the branch pass: fix what fails in those edits, never by dropping a row, a check or a cell with \`keep\`, or by editing a test's expected values to fit; a cap is raised to fit (D128). Leave the branch finished: ${TESTS}, and it must pass. Then \`node src/model-guide.mjs --check\`: put the line it ends with, the one that starts "The table's", in efforts, as printed. ${COMMITS(R.cleanup)}. Return your result in the schema given.`,
      { label: 'cleanup:fix', phase: 'Cleanup', cwd: TREE, schema: CLEANED, ...R.cleanup.opts }));
    fixed = after ? { commit: after.commits, efforts: after.efforts, tests: { summary: after.tests } } : null;
    for (const o of after?.outcomes ?? []) if (o.outcome === 'not fixed') questions.push(`after the fixes, not settled: ${o.finding} (${o.why})`);
  }
  const outcomes = fixes.flatMap((f) => f?.outcomes ?? []);
  cleanup = { outcomes, tests: fixed?.tests.summary ?? 'not passing', commits: fixed?.commit ?? '', efforts: fixed?.efforts ?? '' };
  for (const o of outcomes) if (o.outcome === 'not fixed') questions.push(`review finding not fixed: ${o.finding} (${o.why})`);
  for (const [i, a] of withFindings.entries()) if (!fixes[i]) flag(`cleanup:${a.key}: no result, so that area's findings were not dealt with`);
  if (!fixed) flag('cleanup: the fixed branch did not pass its checks and tests, and no agent finished it');
}
for (const f of failures()) if (!flags.some((line) => line.startsWith(`${f.label}: `))) flag(`${f.label}: ${f.reason}`);

// The picks per effort before this run and on the finished branch (D115). A rise in xhigh or max is reported and
// flagged, never blocked (G48).
const effortCounts = (line) => Object.fromEntries([...(line ?? '').matchAll(/\b(none|minimal|low|medium|high|xhigh|max|ultra) (\d+)/g)].map(([, e, n]) => [e, Number(n)]));
const efforts = { before: imported.result.effortsBefore || null, after: cleanup?.efforts || review?.efforts || null };
if (efforts.before && efforts.after) {
  const was = effortCounts(efforts.before);
  const now = effortCounts(efforts.after);
  const rose = ['xhigh', 'max'].filter((e) => (now[e] ?? 0) > (was[e] ?? 0)).map((e) => `at ${e} from ${was[e] ?? 0} to ${now[e] ?? 0}`);
  if (rose.length) flag(`picks rose ${rose.join(' and ')}; each needs its "because" (swarm models --kind <kind> prints it)`);
}

const rowsAdded = imported.result.rowsImported;
report([
  `Model research (${DEPTH}) for ${A.models.map((m) => m.id).join(', ')}: ${rowsAdded} rows imported on branch ${BRANCH} (${TREE}).`,
  picksChanged.length ? `Changed: ${picksChanged.join('; ')}.` : 'No pick changed.',
  imported.result.superseded.length ? `Earlier rows replaced: ${imported.result.superseded.join('; ')}.` : '',
  moved.length ? `Scores the new rows ${DEPTH === 'data' ? 'would move (not applied at depth data)' : deferred.length ? 'would move (not applied: the guide\'s update is put off)' : 'moved'}: ${moved.join('; ')}.` : '',
  `Picks by effort, before: ${efforts.before ?? 'not reported'}; after: ${efforts.after ?? 'not reported'}`,
  questions.length ? `For Fitz: ${questions.join(' | ')}` : '',
  flags.length ? `Flagged: ${flags.join(' | ')}` : '',
  'Nothing is merged; the branch waits for Fitz.',
].filter(Boolean).join('\n'));

return {
  branch: BRANCH,
  worktree: TREE,
  rowsAdded,
  picksChanged,
  questions,
  flagged: flags,
  efforts,
  sources: sources.filter(Boolean).map((s) => ({ key: s.key, rows: s.gathered.rows, gaps: s.gathered.gaps, checked: s.checked })),
  merged: merged.summary,
  imported: imported.result,
  council1: c1.map((m, i) => ({ letter: m.letter, headline: analyses[i]?.headline ?? null })),
  round2,
  built,
  review,
  cleanup,
};
