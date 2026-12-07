// The research workflow's apply and finish steps in plain code (D135), so no agent edits the picks by hand when the
// verifiers' verdicts already say what goes in. The workflow cannot touch files, so one short agent runs a command
// of this file and returns the JSON it prints; an agent is used only when a check or a test fails after it.
//   node splice.mjs apply  --tree <worktree> --work <work folder> [--take "<kind>=<col>,<col> ..."] [--global "<part>,..."]
//                          --message <subject> --coauthor "<Name <email>>"
//     Puts each named column of each kind's proposal (<work>/propose/kinds/<kind>.json, a whole kind entry) and each
//     named global part (guide: <work>/propose/guide.md; curve, facts: <work>/propose/global.json) into the worktree's
//     models/picks.json and models/guide.md, then `node src/model-guide.mjs --sync` (values, rows and deltas from the
//     measures) and `--check`; with no check failing, `npm test`; with both passing, commits the guide's files.
//     Otherwise the edits stay uncommitted for the agent that settles them.
//   node splice.mjs finish --tree <worktree> --message <subject> --coauthor "<Name <email>>"
//     After the reviewers' cleanups (which edit and do not commit): regenerates the guide, the handbook and the decision
//     index, runs the checks and `npm test`, and with both passing commits the changed files by name.
// Prints one JSON object: taken, skipped, picksFailing, checkOk, tests {ok, summary}, commit, efforts.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const KIND_COLUMNS = ['label', 'start', 'stepUp', 'cheaper', 'avoid', 'evidence'];
export const GLOBAL_PARTS = ['guide', 'curve', 'facts'];
const GUIDE_FILES = ['models/picks.json', 'models/guide.md', 'docs/authoring/models.md', 'docs/AUTHORING.md'];
// What finish may commit: the files a cleanup of the data, the picks or the text can change.
const FINISH_PREFIXES = ['models/', 'docs/', 'test/', 'src/', '.ai/', 'AGENTS.md', 'README.md', 'skill/', 'skill-model-research/'];

// "review=start,stepUp plan=cheaper" -> { review: ['start', 'stepUp'], plan: ['cheaper'] }
export function parseTake(text) {
  const take = {};
  for (const part of (text ?? '').split(/\s+/).filter(Boolean)) {
    const [kind, cols] = part.split('=');
    if (!kind || !cols) throw new Error(`--take: "${part}" is not <kind>=<column>,...`);
    for (const col of cols.split(',')) if (!KIND_COLUMNS.includes(col)) throw new Error(`--take: ${col} is not one of ${KIND_COLUMNS.join(', ')}`);
    take[kind] = cols.split(',');
  }
  return take;
}

const same = (a, b) => a.model === b.model && (a.effort ?? null) === (b.effort ?? null);

// Puts the taken columns of the proposed kind entries and the taken global parts into picks (in place); returns what
// was taken and what was skipped, and why. A cell a pick keeps on Fitz's word (`keep`, D132) is never dropped: a
// proposed column without it is skipped, and its `keep` is carried onto the proposed cell of the same model and effort.
export function splicePicks(picks, proposals, take, global = {}, globalTake = []) {
  const taken = [];
  const skipped = [];
  for (const [kind, cols] of Object.entries(take)) {
    const entry = picks.kinds.find((k) => k.kind === kind);
    const proposed = proposals[kind];
    if (!entry) { skipped.push(`${kind}: no such kind in models/picks.json`); continue; }
    if (!proposed || proposed.kind !== kind) { skipped.push(`${kind}: no proposed entry for it`); continue; }
    for (const col of cols) {
      if (col === 'label') {
        if (typeof proposed.label !== 'string') { skipped.push(`${kind} label: the proposal has none`); continue; }
        entry.label = proposed.label;
        taken.push(`${kind} label`);
        continue;
      }
      const now = proposed[col];
      if (!now || typeof now.text !== 'string') { skipped.push(`${kind} ${col}: the proposal has no ${col}`); continue; }
      const next = structuredClone(now);
      next.cells = next.cells ?? [];
      const dropped = (entry[col]?.cells ?? []).filter((c) => c.keep && !next.cells.some((n) => same(n, c)));
      if (dropped.length) {
        skipped.push(`${kind} ${col}: it drops ${dropped.map((c) => `${c.model} ${c.effort ?? ''}`.trim()).join(', ')}, kept on Fitz's word (keep, D132)`);
        continue;
      }
      for (const c of entry[col]?.cells ?? []) {
        if (!c.keep) continue;
        const n = next.cells.find((x) => same(x, c));
        if (n && !n.keep) n.keep = c.keep;
      }
      entry[col] = next;
      taken.push(`${kind} ${col}`);
    }
  }
  for (const part of globalTake) {
    if (part === 'guide') continue; // a file, written by the caller
    if (global[part] === undefined) { skipped.push(`global ${part}: the proposal has none`); continue; }
    picks[part] = structuredClone(global[part]);
    taken.push(`global ${part}`);
  }
  return { taken, skipped };
}

const run = (cmd, args, cwd) => {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
};

// The guide's check: the failing lines and the effort line it ends with.
function guideCheck(tree) {
  const r = run(process.execPath, ['src/model-guide.mjs', '--check'], tree);
  const lines = r.out.split('\n');
  return { ok: r.status === 0, failing: lines.filter((l) => /^check \d+: /.test(l)), efforts: lines.find((l) => l.startsWith("The table's")) ?? '' };
}

function npmTest(tree) {
  const r = run('npm', ['test'], tree);
  const lines = r.out.split('\n');
  const counts = lines.filter((l) => /^ℹ (tests|pass|fail) /.test(l)).join('; ');
  const failed = [...new Set(lines.filter((l) => /^✖ /.test(l) && !/^✖ failing tests:/.test(l)).map((l) => l.replace(/ \(\d+(\.\d+)?ms\)$/, '')))];
  return { ok: r.status === 0, summary: [counts || `npm test exited ${r.status}`, ...failed].join('; ') };
}

function commit(tree, files, message, coauthor) {
  const changed = files.filter((f) => run('git', ['diff', '--quiet', 'HEAD', '--', f], tree).status === 1 || run('git', ['ls-files', '--error-unmatch', f], tree).status !== 0);
  if (!changed.length) return '';
  const add = run('git', ['add', '--', ...changed], tree);
  if (add.status !== 0) throw new Error(`git add: ${add.out}`);
  const c = run('git', ['commit', '-q', '-m', `${message}\n\nCo-Authored-By: ${coauthor}`], tree);
  if (c.status !== 0) throw new Error(`git commit: ${c.out}`);
  return run('git', ['rev-parse', '--short', 'HEAD'], tree).out.trim();
}

function option(argv, name) {
  const i = argv.indexOf(name);
  return i < 0 ? undefined : argv[i + 1];
}

export function apply(argv) {
  const tree = option(argv, '--tree');
  const work = option(argv, '--work');
  const take = parseTake(option(argv, '--take'));
  const globalTake = (option(argv, '--global') ?? '').split(',').filter(Boolean);
  for (const p of globalTake) if (!GLOBAL_PARTS.includes(p)) throw new Error(`--global: ${p} is not one of ${GLOBAL_PARTS.join(', ')}`);
  const picksPath = join(tree, 'models', 'picks.json');
  const picks = JSON.parse(readFileSync(picksPath, 'utf8'));
  const proposals = {};
  for (const kind of Object.keys(take)) {
    const f = join(work, 'propose', 'kinds', `${kind}.json`);
    if (existsSync(f)) proposals[kind] = JSON.parse(readFileSync(f, 'utf8'));
  }
  const globalFile = join(work, 'propose', 'global.json');
  const global = existsSync(globalFile) ? JSON.parse(readFileSync(globalFile, 'utf8')) : {};
  const { taken, skipped } = splicePicks(picks, proposals, take, global, globalTake);
  if (globalTake.includes('guide')) {
    const g = join(work, 'propose', 'guide.md');
    if (existsSync(g)) { writeFileSync(join(tree, 'models', 'guide.md'), readFileSync(g, 'utf8')); taken.push('global guide'); } else skipped.push('global guide: no proposed guide.md');
  }
  writeFileSync(picksPath, `${JSON.stringify(picks, null, 1)}\n`);
  run(process.execPath, ['src/model-guide.mjs', '--sync'], tree);
  const check = guideCheck(tree);
  const tests = check.ok ? npmTest(tree) : { ok: false, summary: 'not run: the guide\'s check fails' };
  const done = check.ok && tests.ok ? commit(tree, GUIDE_FILES, option(argv, '--message'), option(argv, '--coauthor')) : '';
  return { taken, skipped, picksFailing: check.failing, checkOk: check.ok, tests, commit: done, efforts: check.efforts };
}

export function finish(argv) {
  const tree = option(argv, '--tree');
  run(process.execPath, ['src/model-guide.mjs', '--sync'], tree);
  run(process.execPath, ['src/skill-pages.mjs', '--write'], tree);
  if (existsSync(join(tree, 'src', 'decisions.mjs'))) run(process.execPath, ['src/decisions.mjs', '--write'], tree);
  if (existsSync(join(tree, 'src', 'docs.mjs'))) run(process.execPath, ['src/docs.mjs', 'build'], tree);
  const check = guideCheck(tree);
  const tests = check.ok ? npmTest(tree) : { ok: false, summary: 'not run: the guide\'s check fails' };
  let done = '';
  if (check.ok && tests.ok) {
    const files = run('git', ['status', '--porcelain', '--untracked-files=all'], tree).out.split('\n').filter(Boolean)
      .map((l) => l.slice(3).replace(/^.* -> /, ''))
      .filter((f) => FINISH_PREFIXES.some((p) => f === p || f.startsWith(p)));
    done = commit(tree, files, option(argv, '--message'), option(argv, '--coauthor'));
  }
  return { taken: [], skipped: [], picksFailing: check.failing, checkOk: check.ok, tests, commit: done, efforts: check.efforts };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [cmd, ...argv] = process.argv.slice(2);
  const fn = { apply, finish }[cmd];
  if (!fn || !option(argv, '--tree') || (cmd === 'apply' && !option(argv, '--work')) || !option(argv, '--message') || !option(argv, '--coauthor')) {
    process.stderr.write('usage: node splice.mjs apply --tree <worktree> --work <folder> [--take "<kind>=<col>,..."] [--global "<part>,..."] --message <subject> --coauthor "<who>"\n       node splice.mjs finish --tree <worktree> --message <subject> --coauthor "<who>"\n');
    process.exit(2);
  }
  try {
    process.stdout.write(`${JSON.stringify(fn(argv))}\n`);
  } catch (e) {
    process.stdout.write(`${JSON.stringify({ taken: [], skipped: [], picksFailing: [], checkOk: false, tests: { ok: false, summary: 'not run' }, commit: '', efforts: '', error: e.message })}\n`);
    process.exit(1);
  }
}
