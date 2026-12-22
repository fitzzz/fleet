// The nightly model refresh (D89): finds each CLI's models again and, only if the catalog changed, commits
// models/catalog.json, and the guide's section when the catalog's successors move it (D132), from its own worktree and brings main up to it. It never edits the main checkout in place
// (AGENTS.md): main moves only by `git merge --ff-only` of a tested commit, and not at all while it has edits.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { loadConfig, PKG_ROOT } from './config.mjs';
import { discoverAll, mergeCatalog, newsMessage, today } from './models.mjs';
import { ntfyUrl, push } from './ntfy.mjs';
import { stateDir } from './state.mjs';
import { bothNames } from './env.mjs';

const CATALOG = 'models/catalog.json';
const BRANCH = 'models-nightly';
const GUIDE_FILES = ['docs/authoring/models.md', 'docs/AUTHORING.md'];

function nightlyWorktree() {
  const root = join(homedir(), '.herdr', 'worktrees');
  const current = join(root, 'fleet', BRANCH);
  const legacy = join(root, 'swarm', BRANCH);
  // An existing checkout can still hold the nightly branch. Reuse it until it is moved or removed.
  return !existsSync(current) && existsSync(legacy) ? legacy : current;
}

const defaults = () => ({
  repo: PKG_ROOT,
  worktree: nightlyWorktree(),
  logFile: join(stateDir(), 'models-refresh.log'),
  discover: () => discoverAll({ commands: { agy: loadConfig().runners.agy?.command?.[0] } }),
  test: (cwd) => spawnSync('npm', ['run', 'verify'], { cwd, encoding: 'utf8', maxBuffer: 64 << 20 }),
  // The guide in the skill prints each pick as the newest model of its line (D132), so a new catalog can change it:
  // the worktree's own model-guide writes it there, when the worktree has one.
  regen: (cwd) => (existsSync(join(cwd, 'src', 'model-guide.mjs'))
    ? spawnSync(process.execPath, ['src/model-guide.mjs', '--write'], { cwd, encoding: 'utf8', env: Object.fromEntries(Object.entries(process.env).filter(([k]) => ![...bothNames('MODELS_DIR'), ...bothNames('MODEL_CATALOG')].includes(k))) })
    : null),
  push: true,
  // Where the news of new models goes: ntfy, which carries critical alerts only (D90).
  ntfy: () => ntfyUrl(loadConfig()),
  notify: push,
});

async function tell(o, news, log) {
  let url = null;
  try {
    url = o.ntfy();
  } catch (e) {
    log(`no ntfy push: ${e.message}`);
    return;
  }
  const why = url ? await o.notify(url, news) : 'no ntfy url (FLEET_NTFY, or ntfy.url in config.json)';
  log(why === null ? `ntfy push sent: ${news.title}: ${news.body.replace(/\n/g, ' | ')}` : `ntfy push not sent: ${why}: ${news.title}`);
}

export async function refresh(options = {}) {
  const o = { ...defaults(), ...options };
  mkdirSync(dirname(o.logFile), { recursive: true });
  const log = (line) => appendFileSync(o.logFile, `${new Date().toISOString()} ${line}\n`);
  const git = (cwd, ...args) => {
    const out = spawnSync('git', args, { cwd, encoding: 'utf8' });
    if (out.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${(out.stderr || out.stdout).trim()}`);
    return out.stdout;
  };
  try {
    let old = null;
    try {
      old = JSON.parse(git(o.repo, 'show', `main:${CATALOG}`));
    } catch {
      log(`no catalog on main yet; making the first one`);
    }
    const found = await o.discover();
    const merged = mergeCatalog(old, found, o.date ?? today());
    for (const note of merged.notes) log(note);
    if (!merged.changed) {
      log('no model changed; nothing written');
      return { outcome: 'unchanged' };
    }
    // Its own worktree, from main as it is now, so the main checkout is never half-written.
    if (existsSync(o.worktree)) git(o.repo, 'worktree', 'remove', '--force', o.worktree);
    git(o.repo, 'worktree', 'prune');
    git(o.repo, 'worktree', 'add', '-B', BRANCH, o.worktree, 'main');
    if (!existsSync(join(o.worktree, 'node_modules')) && existsSync(join(o.repo, 'node_modules'))) symlinkSync(join(o.repo, 'node_modules'), join(o.worktree, 'node_modules'));
    mkdirSync(join(o.worktree, 'models'), { recursive: true });
    writeFileSync(join(o.worktree, CATALOG), `${JSON.stringify(merged.catalog, null, 2)}\n`);
    // Verification checks the regenerated guide alongside the catalog.
    const regen = o.regen(o.worktree);
    if (regen && regen.status !== 0) {
      throw new Error(`node src/model-guide.mjs --write failed in ${o.worktree}:\n${[regen.error?.message, regen.stdout, regen.stderr].filter(Boolean).join('\n').trim()}`);
    }
    const tested = o.test(o.worktree);
    if (tested.status !== 0) {
      const error = `npm run verify failed in ${o.worktree}. See ${o.logFile}`;
      log(`${error}\n${[tested.error?.message, tested.stdout, tested.stderr].filter(Boolean).join('\n').trim()}`);
      return { outcome: 'tests-failed', error };
    }
    log('npm run verify passed');
    const files = [CATALOG, ...GUIDE_FILES.filter((f) => git(o.worktree, 'status', '--porcelain', '--', f).trim())];
    git(o.worktree, 'add', '--', ...files);
    const news = newsMessage(merged.added, merged.removed, merged.switched);
    git(o.worktree, 'commit', '-m', `models: refresh the catalog (${merged.notes.join('; ') || 'changed'})\n\nCo-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`, '--', ...files);
    log(`committed ${git(o.worktree, 'rev-parse', '--short', 'HEAD').trim()}: ${merged.notes.join('; ')}`);
    // Once, and only for models that came or went, and only now that the catalog holds them: a night whose tests failed
    // leaves the news for the night they pass, so it is not told twice.
    if (news) await tell(o, news, log);
    const branch = git(o.repo, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
    if (branch !== 'main') {
      log(`the main checkout is on ${branch}, not main; the commit stays on ${BRANCH}`);
      return { outcome: 'committed' };
    }
    if (git(o.repo, 'status', '--porcelain', '--untracked-files=no').trim()) {
      log(`the main checkout has uncommitted edits; main was not moved, the commit stays on ${BRANCH}`);
      return { outcome: 'committed' };
    }
    if (spawnSync('git', ['merge-base', '--is-ancestor', 'main', BRANCH], { cwd: o.repo }).status !== 0) {
      log(`main moved while this ran, so the commit is not a fast-forward and was not applied; it stays on ${BRANCH}`);
      return { outcome: 'committed' };
    }
    git(o.repo, 'merge', '--ff-only', BRANCH);
    log('main fast-forwarded');
    if (o.push) {
      git(o.repo, 'push', 'origin', 'main');
      log('pushed origin main');
    }
    return { outcome: 'applied' };
  } catch (e) {
    log(`failed: ${e.message}`);
    return { outcome: 'failed', error: e.message };
  }
}
