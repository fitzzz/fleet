// Publishes the website: npm run site:publish
//   --dry-run         everything up to the push, and what it would change
//   --wait <minutes>  how long to wait until the new version shows (15)
//   --notify          only tell IndexNow about every page of the live site, when that failed before
// It builds the last commit with the real address, tests it, replaces the files on the gh-pages branch, which GitHub
// Pages serves, waits until every page shows, and tells IndexNow which ones changed. The first failure stops it, and it
// says what is live then.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { address, indexNow } from './src/data/search.mjs';

const ROOT = join(import.meta.dirname, '..');
const BRANCH = 'gh-pages';
const PAUSE = 5000;
const LONGEST_REQUEST = 20_000;
const NOTIFY = 'npm run site:publish -- --notify';

const { values: options } = parseArgs({
  options: { 'dry-run': { type: 'boolean' }, wait: { type: 'string', default: '15' }, notify: { type: 'boolean' } },
});

const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const gitPasses = (...args) => spawnSync('git', args, { cwd: ROOT, stdio: 'ignore' }).status === 0;

// What a failure leaves behind. Each step that changes something outside this machine says so here first.
let state = 'Nothing was published. The live site is as it was.';

async function publish() {
  const commit = findCommit();
  const folder = mkdtempSync(join(tmpdir(), 'fleet-site-'));
  try {
    run('build', join(ROOT, 'site', 'build.mjs'), '--url', address, '--out', folder);
    run('tests', join(ROOT, 'test', 'run.mjs'), 'site.test');
    const before = `origin/${BRANCH}`;
    const made = commitFolder(folder, before, commit);
    const news = changedPages(gitPasses('cat-file', '-e', `${before}:sitemap.xml`) ? git('show', `${before}:sitemap.xml`) : '', read(folder, 'sitemap.xml'));
    if (made) console.log(git('diff', '--stat', before, made));
    console.log(news.length ? `pages with new words:\n${news.join('\n')}` : 'no page has new words');
    if (options['dry-run']) {
      console.log(made ? `dry run: ${commit} would replace what is live` : `dry run: ${BRANCH} already has this version`);
      return;
    }
    if (made) push(made);
    else console.log(`${BRANCH} already has this version`);
    await waitUntilLive(folder, commit);
    state = `${address} shows the version of ${commit}.`;
    if (news.length) await notify(news);
    console.log(state);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

// Only what everybody can see on main is published.
function findCommit() {
  git('fetch', '--quiet', 'origin', 'main', BRANCH);
  const changes = git('status', '--porcelain');
  if (changes) throw new Error(`commit these changes first:\n${changes}`);
  const commit = git('rev-parse', '--short', 'HEAD');
  if (!gitPasses('merge-base', '--is-ancestor', 'HEAD', 'origin/main')) throw new Error(`${commit} is not on origin/main yet`);
  return commit;
}

function run(what, ...command) {
  if (spawnSync(process.execPath, command, { cwd: ROOT, stdio: 'inherit' }).status !== 0) throw new Error(`the ${what} failed`);
}

// Makes a commit of exactly the built files on top of the branch, without touching this checkout. Returns nothing when
// the branch has them already.
function commitFolder(folder, parent, source) {
  writeFileSync(join(folder, '.nojekyll'), '');
  const index = mkdtempSync(join(tmpdir(), 'fleet-index-'));
  try {
    const env = { ...process.env, GIT_INDEX_FILE: join(index, 'index') };
    const inFolder = (...args) => execFileSync('git', [`--git-dir=${git('rev-parse', '--absolute-git-dir')}`, `--work-tree=${folder}`, ...args], { cwd: folder, env, encoding: 'utf8' }).trim();
    inFolder('add', '--all', '--force', '.');
    const tree = inFolder('write-tree');
    if (tree === git('rev-parse', `${parent}^{tree}`)) return null;
    return git('commit-tree', tree, '-p', parent, '-m', `Publish the website from ${source}`);
  } finally {
    rmSync(index, { recursive: true, force: true });
  }
}

// Refused when someone else has published since the fetch.
function push(commit) {
  git('push', '--quiet', 'origin', `${commit}:refs/heads/${BRANCH}`);
  state = `The new version is on ${BRANCH}, but ${address} doesn't show all of it yet. Run this again later to check.
IndexNow has not been told. Once the pages show: ${NOTIFY}`;
  console.log(`pushed to ${BRANCH}; waiting until ${address} shows it`);
}

const read = (folder, file) => readFileSync(join(folder, file), 'utf8');
const entries = (sitemap) => new Map([...sitemap.matchAll(/<loc>([^<]*)<\/loc>\s*<lastmod>([^<]*)</g)].map(([, page, changed]) => [page, changed]));

// The addresses that are new, changed or gone.
function changedPages(before, after) {
  const [old, current] = [before, after].map(entries);
  return [...new Set([...current.keys(), ...old.keys()])].filter((page) => old.get(page) !== current.get(page));
}

// Every address in the sitemap has to answer with the page that was built, and one that doesn't exist with the page for that.
async function waitUntilLive(folder, commit) {
  const sitemap = read(folder, 'sitemap.xml');
  const expected = [
    { url: `${address}sitemap.xml`, status: 200, text: sitemap },
    ...[...entries(sitemap).keys()].map((url) => ({ url, status: 200, text: read(folder, `${url.slice(address.length)}index.html`) })),
    { url: `${address}no-such-page/`, status: 404, text: read(folder, '404.html') },
  ];
  const end = Date.now() + Number(options.wait) * 60_000;
  for (;;) {
    const problems = (await Promise.all(expected.map((page) => compare(page, commit)))).filter(Boolean);
    if (!problems.length) return;
    if (Date.now() >= end) throw new Error(problems.join('\n'));
    await new Promise((done) => setTimeout(done, PAUSE));
  }
}

async function compare({ url, status, text }, commit) {
  try {
    // The question mark gets past copies that GitHub's servers keep for ten minutes.
    const answer = await fetch(`${url}?version=${commit}`, { cache: 'no-store', signal: AbortSignal.timeout(LONGEST_REQUEST) });
    if (answer.status !== status) return `${url} answers ${answer.status}, not ${status}`;
    return await answer.text() === text ? null : `${url} shows another version`;
  } catch (error) {
    return `${url}: ${error.cause?.message ?? error.message}`;
  }
}

async function notify(pages) {
  try {
    const answer = await fetch(indexNow.endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ host: new URL(address).host, key: indexNow.key, keyLocation: `${address}${indexNow.key}.txt`, urlList: pages }),
      signal: AbortSignal.timeout(LONGEST_REQUEST),
    });
    if (!answer.ok) throw new Error(`it answered ${answer.status} ${await answer.text()}`.trim());
  } catch (error) {
    throw new Error(`IndexNow was not told about ${pages.length} pages: ${error.cause?.message ?? error.message}\nTry again with: ${NOTIFY}`);
  }
  console.log(`told IndexNow about ${pages.length} pages`);
}

async function notifyAboutAll() {
  state = 'The live site was not touched.';
  const answer = await fetch(`${address}sitemap.xml`, { cache: 'no-store', signal: AbortSignal.timeout(LONGEST_REQUEST) });
  if (!answer.ok) throw new Error(`${address}sitemap.xml answers ${answer.status}`);
  await notify([...entries(await answer.text()).keys()]);
}

try {
  if (!(Number(options.wait) >= 0)) throw new Error('--wait takes a number of minutes');
  await (options.notify ? notifyAboutAll() : publish());
} catch (error) {
  console.error(`${String(error.stderr ?? '').trim() || error.message}\n\n${state}`);
  process.exitCode = 1;
}
