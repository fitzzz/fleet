// npm run site:publish against a copy of the site, a repository on this disk as origin, and a server that stands in for
// GitHub Pages and IndexNow: what it refuses, what it publishes, and what it says when a step fails.
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import { indexNow } from '../site/src/data/search.mjs';
import { tempDir } from './tmp.mjs';

const ROOT = join(import.meta.dirname, '..');
const GUIDE = 'site/src/guides/git-worktrees/page.html';

async function world() {
  const folder = tempDir('publish');
  const [origin, work] = [join(folder, 'origin.git'), join(folder, 'work')];
  const run = (cwd, ...args) => {
    const made = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8', maxBuffer: 1e8 });
    assert.equal(made.status, 0, made.stderr);
    return made.stdout.trim();
  };
  const git = (...args) => run(work, ...args);
  const live = { stuck: false, indexNow: 200, told: [] };

  const show = (path) => spawnSync('git', ['show', `gh-pages:${path}`], { cwd: origin, maxBuffer: 1e8 });
  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    if (pathname === '/indexnow') {
      let body = '';
      for await (const part of request) body += part;
      live.told.push(JSON.parse(body));
      response.writeHead(live.indexNow).end();
      return;
    }
    const path = pathname.slice('/fleet/'.length);
    const found = show(path === '' || path.endsWith('/') ? `${path}index.html` : path);
    if (live.stuck) response.writeHead(200).end('the version before');
    else if (found.status === 0) response.writeHead(200).end(found.stdout);
    else response.writeHead(404).end(show('404.html').stdout);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const host = `http://127.0.0.1:${server.address().port}`;

  cpSync(join(ROOT, 'site'), join(work, 'site'), { recursive: true, filter: (path) => !path.endsWith('/dist') });
  const edit = (path, change) => writeFileSync(join(work, path), change(readFileSync(join(work, path), 'utf8')));
  edit('site/src/data/search.mjs', (text) => text.replace(/address = '[^']+'/, `address = '${host}/fleet/'`).replace(/endpoint: '[^']+'/, `endpoint: '${host}/indexnow'`));
  mkdirSync(join(work, 'test'));
  writeFileSync(join(work, 'test', 'run.mjs'), 'process.exit(0);\n');
  run(folder, 'init', '-q', '--bare', origin);
  git('init', '-q', '-b', 'main');
  git('remote', 'add', 'origin', origin);
  const commit = (message) => {
    git('add', '-A');
    git('commit', '-qm', message);
  };
  commit('the site');
  git('push', '-q', 'origin', 'main');
  // What was published by hand before: no sitemap, and files that are no longer made.
  const old = git('commit-tree', git('mktree', '--missing'), '-m', 'by hand');
  git('push', '-q', 'origin', `${old}:refs/heads/gh-pages`);

  const publish = (...args) => new Promise((done) => {
    const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' };
    execFile(process.execPath, [join(work, 'site', 'publish.mjs'), '--wait', '0', ...args], { cwd: folder, env }, (error, stdout, stderr) => done({ code: error?.code ?? 0, stdout, stderr }));
  });
  const tip = () => run(origin, 'rev-parse', 'gh-pages');
  const files = () => run(origin, 'ls-tree', '-r', '--name-only', 'gh-pages').split('\n');
  return { address: `${host}/fleet/`, live, git, edit, commit, publish, tip, files, old, close: () => server.close() };
}

test('it publishes, checks what is live and names the pages that changed; a second time there is nothing to do', async () => {
  const w = await world();
  try {
    const dry = await w.publish('--dry-run');
    assert.equal(dry.code, 0, dry.stderr);
    assert.match(dry.stdout, /dry run: \w+ would replace what is live/);
    assert.equal(w.tip(), w.old, 'nothing was pushed');

    const first = await w.publish();
    assert.equal(first.code, 0, first.stderr);
    assert.match(first.stdout, /shows the version of/);
    for (const file of ['.nojekyll', 'index.html', '404.html', 'sitemap.xml', 'git-worktrees/index.html']) assert.ok(w.files().includes(file), file);
    assert.equal(w.live.told.length, 1);
    const [{ urlList, key, keyLocation }] = w.live.told;
    assert.deepEqual([key, keyLocation], [indexNow.key, `${w.address}${indexNow.key}.txt`]);
    assert.equal(urlList.length, 7);
    assert.ok(urlList.includes(`${w.address}git-worktrees/`));

    const again = await w.publish();
    assert.equal(again.code, 0, again.stderr);
    assert.match(again.stdout, /already has this version/);
    assert.equal(w.live.told.length, 1);

    // A commit dates to the second, and a page's date has to move.
    await new Promise((done) => setTimeout(done, 1100));
    w.edit(GUIDE, (text) => text.replace('The way to do it by hand', 'How to do it by hand'));
    w.commit('new words');
    w.git('push', '-q', 'origin', 'main');
    const changed = await w.publish();
    assert.equal(changed.code, 0, changed.stderr);
    assert.deepEqual(w.live.told[1].urlList, [`${w.address}git-worktrees/`]);
  } finally {
    w.close();
  }
});

test('it refuses uncommitted changes, a commit that is not on origin/main, and a site that fails its tests or its build', async () => {
  const w = await world();
  const refused = async (reason) => {
    const { code, stderr } = await w.publish();
    assert.equal(code, 1);
    assert.match(stderr, reason);
    assert.match(stderr, /Nothing was published/);
    assert.equal(w.tip(), w.old);
  };
  try {
    w.edit(GUIDE, (text) => `${text}\n`);
    await refused(/commit these changes first:\s+M site\/src\/guides/);
    w.commit('not pushed');
    await refused(/is not on origin\/main yet/);
    writeFileSync(join(w.git('rev-parse', '--show-toplevel'), 'test', 'run.mjs'), 'process.exit(1);\n');
    w.commit('failing tests');
    w.git('push', '-q', 'origin', 'main');
    await refused(/the tests failed/);
    w.edit(GUIDE, (text) => text.replace('<p class="lead">', '<p class="lead">\u2713 '));
    w.commit('a character without a glyph');
    w.git('push', '-q', 'origin', 'main');
    await refused(/the build failed/);
    assert.deepEqual(w.live.told, []);
  } finally {
    w.close();
  }
});

test('when the new version doesn\'t show, or IndexNow says no, it fails and says what is live; --notify makes up for it', async () => {
  const w = await world();
  try {
    w.live.stuck = true;
    const stuck = await w.publish();
    assert.equal(stuck.code, 1);
    assert.match(stuck.stderr, /git-worktrees\/ shows another version/);
    assert.match(stuck.stderr, /no-such-page\/ answers 200, not 404/);
    assert.match(stuck.stderr, /The new version is on gh-pages, but .* doesn't show all of it yet/);
    assert.deepEqual(w.live.told, []);

    w.live.stuck = false;
    w.live.indexNow = 403;
    const silent = await w.publish('--notify');
    assert.equal(silent.code, 1);
    assert.match(silent.stderr, /IndexNow was not told about 7 pages: it answered 403/);

    w.live.indexNow = 202;
    const told = await w.publish('--notify');
    assert.equal(told.code, 0, told.stderr);
    assert.equal(w.live.told.at(-1).urlList.length, 7);
  } finally {
    w.close();
  }
});
