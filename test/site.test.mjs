// The website (site/): it builds from the repository alone into a folder that needs nothing else, everything in that
// folder is used, search engines find what docs/rules/search.md promises, and what it says about Fleet agrees with the
// rest of the repository. No browser.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join, posix } from 'node:path';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { examples } from '../site/src/data/examples.mjs';
import { installDialog, install } from '../site/src/data/install.mjs';
import { address, indexNow } from '../site/src/data/search.mjs';
import { guides } from '../site/src/guides/index.mjs';
import { datesOf } from '../site/src/history.mjs';
import * as checks from './site-checks.mjs';
import { tempDir } from './tmp.mjs';

const ROOT = join(import.meta.dirname, '..');
const read = (path) => readFileSync(join(ROOT, path), 'utf8');

function runBuild(site, ...options) {
  const out = tempDir('site');
  const run = spawnSync(process.execPath, [join(site, 'build.mjs'), '--out', out, ...options], { encoding: 'utf8' });
  return { out, status: run.status, output: run.stdout + run.stderr };
}

function build(...options) {
  const { out, status, output } = runBuild(join(ROOT, 'site'), ...options);
  assert.equal(status, 0, output);
  return out;
}

// A copy of the site's sources with one file changed, built.
function buildChanged(file, change) {
  const folder = join(tempDir('site-copy'), 'site');
  cpSync(join(ROOT, 'site'), folder, { recursive: true, filter: (path) => !path.endsWith('/dist') });
  writeFileSync(join(folder, file), change(readFileSync(join(folder, file), 'utf8')));
  return runBuild(folder, '--url', address);
}

const filesIn = (folder) => readdirSync(folder, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => posix.relative(folder, posix.join(entry.parentPath, entry.name)))
  .sort();

const matches = (text, pattern) => [...text.matchAll(pattern)].map((match) => match[1]);

// Built without an address, which works anywhere, and with the one it is published at.
const out = build();
const page = readFileSync(join(out, 'index.html'), 'utf8');
const site = checks.readSite(build('--url', address), address);
const pageFiles = filesIn(out).filter((file) => file.endsWith('.html'));

// What a file makes the browser load, or names as the page's own picture. Links that a visitor follows are not loaded.
function loads(file) {
  const text = readFileSync(join(out, file), 'utf8');
  if (file.endsWith('.html')) {
    return [
      ...matches(text, /\ssrc="([^"]+)"/g),
      ...matches(text, /<link\s[^>]*href="([^"]+)"/g),
      ...matches(text, /<meta (?:property="og:image"|name="twitter:image") content="([^"]+)"/g),
    ];
  }
  if (file.endsWith('.css')) return matches(text, /(?:url\(|@import\s)\s*['"]?([^'")]+)/g);
  if (file.endsWith('.js')) return matches(text, /(?:from|import)\s*\(?\s*'([^']+)'/g);
  return [];
}

function everythingLoaded() {
  const found = new Map(pageFiles.map((file) => [file, []]));
  for (const [file] of found) {
    if (!existsSync(join(out, file))) continue;
    for (const link of loads(file)) {
      // The page for a missing address is shown at any depth, so its files are named from the top of the host.
      const place = file === '404.html' && link.startsWith('/') ? link.slice(1) : posix.join(posix.dirname(file), link);
      found.set(place, [...(found.get(place) ?? []), `${file} loads ${link}`]);
    }
  }
  return found;
}

test('every file the pages load is in the build, by an address inside it', () => {
  const problems = [];
  for (const [file, reasons] of everythingLoaded()) {
    if (file.startsWith('..') || reasons.some((reason) => !/ loads \.\.?\/|^404\.html loads \/(?!\/)/.test(reason))) problems.push(`outside the folder: ${reasons}`);
    else if (!existsSync(join(out, file))) problems.push(`missing: ${reasons}`);
  }
  assert.deepEqual(problems, []);
  const scripts = filesIn(out).filter((file) => file.endsWith('.js')).map((file) => readFileSync(join(out, file), 'utf8')).join('\n');
  assert.doesNotMatch(scripts, /\bfetch\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon/);
});

test('every file in the build is used; the fonts\' licences come with them, and search engines get their two files', () => {
  const loaded = everythingLoaded();
  assert.deepEqual(filesIn(out).filter((file) => !loaded.has(file)), ['fonts/Geist-OFL.txt', 'fonts/Inter-OFL.txt']);
  assert.deepEqual(site.files.filter((file) => !filesIn(out).includes(file)), [`${indexNow.key}.txt`, 'sitemap.xml'].sort());
  assert.match(indexNow.key, /^[0-9a-f]{32}$/);
  assert.equal(site.texts.get(`${indexNow.key}.txt`), indexNow.key);
});

test('CSS and JavaScript are named after their content, and a page needs one file of each', () => {
  const named = filesIn(out).filter((file) => /\.(css|js)$/.test(file));
  assert.deepEqual(named.map((file) => file.replace(/\.[0-9a-f]{10}\./, '.')).sort(), ['scripts/guide.js', 'scripts/main.js', 'styles/fleet.css', 'styles/guide.css']);
  assert.deepEqual(filesIn(build()), filesIn(out), 'a second build makes the same names');
});

test('what a page needs before its first paint stays small', () => {
  const packed = (file) => (file.endsWith('.woff2') ? readFileSync(join(out, file)) : gzipSync(readFileSync(join(out, file)))).length;
  for (const file of pageFiles) {
    const html = readFileSync(join(out, file), 'utf8');
    const first = matches(html, /<link rel="(?:preload|stylesheet)"[^>]*href="([^"]+)"/g)
      .map((link) => (link.startsWith('/') ? link.slice(1) : posix.join(posix.dirname(file), link)));
    const size = [file, ...first].reduce((sum, name) => sum + packed(name), 0);
    assert.ok(size < 125_000, `${file} needs ${size} bytes`);
    assert.doesNotMatch(html, /modulepreload/);
  }
});

test('ids are unique, and every icon, label and copy button finds what it names', () => {
  for (const file of pageFiles) {
    const html = readFileSync(join(out, file), 'utf8');
    const ids = matches(html, /\sid="([^"]+)"/g);
    assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [], file);
    const symbols = matches(html, /<symbol id="([^"]+)"/g);
    const used = matches(html, /<use href="#([^"]+)"/g);
    assert.deepEqual(used.filter((id) => !symbols.includes(id)), [], file);
    // The check takes the copy icon's place once something is copied.
    assert.deepEqual(symbols.filter((id) => !used.includes(id) && !(id === 'check' && used.includes('copy'))), [], `${file}: every symbol is used`);
    const named = matches(html, /\s(?:aria-controls="|aria-labelledby="|data-copy=")([^"]+)"/g);
    assert.deepEqual(named.filter((id) => !ids.includes(id)), [], file);
  }
});

test('--url makes the addresses in link previews absolute; without it they are relative and nothing claims an address', () => {
  const tags = (html) => [
    ...matches(html, /<meta property="og:(?:url|image)" content="([^"]+)"/g),
    ...matches(html, /<meta name="twitter:image" content="([^"]+)"/g),
    ...matches(html, /<link rel="canonical" href="([^"]+)"/g),
  ].sort();
  assert.deepEqual(tags(page), ['./', './og-image.png', './og-image.png']);
  assert.doesNotMatch(page, /ld\+json/);
  const other = 'https://example.org/fleet/';
  for (const url of [other, other.slice(0, -1)]) {
    const folder = build('--url', url);
    assert.deepEqual(tags(readFileSync(join(folder, 'index.html'), 'utf8')), [other, other, `${other}og-image.png`, `${other}og-image.png`]);
    assert.match(readFileSync(join(folder, '404.html'), 'utf8'), /<link rel="stylesheet" href="\/fleet\/styles\/guide\./);
  }
});

test('--out never writes over a folder that has something in it', () => {
  const folder = tempDir('site');
  writeFileSync(join(folder, 'notes.txt'), 'mine');
  const run = spawnSync(process.execPath, [join(ROOT, 'site', 'build.mjs'), '--out', folder], { encoding: 'utf8' });
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /is not empty/);
  assert.deepEqual(filesIn(folder), ['notes.txt']);
});

// The checks of docs/rules/search.md. Each passes on the site, and finds the problem in every broken copy of it.

const HOME = 'index.html';
const GUIDE = 'git-worktrees/index.html';
const change = (file, from, to) => (texts) => {
  const before = texts.get(file);
  const after = before.replace(from, to);
  assert.notEqual(after, before, `nothing to change in ${file}: ${from}`);
  texts.set(file, after);
};
const titled = (title) => change(GUIDE, /<title>[^<]*/, `<title>${title}`);
const described = (text) => change(GUIDE, /(<meta name="description" content=")[^"]*/, `$1${text}`);

function rule(name, check, broken) {
  test(name, () => {
    assert.deepEqual(check(site), []);
    for (const [breakIt, problem] of broken) {
      const texts = new Map(site.texts);
      breakIt(texts);
      const files = [...new Set([...site.files.filter((file) => texts.has(file) || !site.texts.has(file)), ...texts.keys()])];
      assert.match(check({ ...site, files, texts }).join('\n'), problem);
    }
  });
}

rule('titles: one per page, of a length that shows, with Fleet in it, none twice', checks.titlesAreGood, [
  [change(GUIDE, /<title>[^<]*<\/title>/, ''), /has 0 titles/],
  [titled('Worktrees | Fleet'), /title of 17 characters/],
  [titled('Git worktrees for parallel AI coding agents, all in isolated folders | Fleet'), /title of 76 characters/],
  [titled('Run parallel coding agents in Git worktrees'), /without Fleet/],
  [titled('Run parallel coding agents with Fleet.'), /ends in a period/],
  [titled('Worktrees and more worktrees for agents | Fleet'), /says a word twice/],
  [titled('Use Claude Code and Codex together in one workflow | Fleet'), /repeats "Use Claude/],
]);

rule('descriptions: one per page, whole sentences of a length that shows, none twice', checks.descriptionsAreGood, [
  [change(GUIDE, /<meta name="description"[^>]*>/, ''), /has 0 descriptions/],
  [described('Give each agent a worktree.'), /description of 27 characters/],
  [described(`${'Give each agent a worktree. '.repeat(6)}Done.`), /description of 173 characters/],
  [described('Two agents in one checkout overwrite each other. Give each its own Git worktree and merge the branches in one'), /not a sentence/],
  [(texts) => described(site.texts.get(HOME).match(/<meta name="description" content="([^"]*)/)[1])(texts), /repeats "Give your agent/],
]);

rule('link previews say what the page\'s title and description say; the home page\'s show the approved words', checks.previewsRepeatThePage, [
  [change(GUIDE, /(property="og:title" content=")[^"]*/, '$1Worktrees'), /git-worktrees.*og:title is not/],
  [change(GUIDE, /(name="twitter:description" content=")[^"]*/, '$1Worktrees'), /twitter:description is not/],
  [change(HOME, /(property="og:description" content=")[^"]*/, '$1Agents'), /index\.html: og:description is not "Unleash/],
]);

rule('no filler, no exclamation marks and no shouting, but for the approved headline and tagline', checks.nothingIsFiller, [
  [titled('Unleash parallel coding agents in Git worktrees | Fleet'), /filler "Unleash"/],
  [change(GUIDE, '<p class="lead">', '<p class="lead">Take your code to the next level. '), /filler "Take your code/],
  [change(GUIDE, '<p class="lead">', '<p class="lead">A seamless start. '), /filler "seamless"/],
  [change(HOME, 'Unleash multiple models', 'Unleash many models'), /index\.html: filler "Unleash"/],
  [change(GUIDE, '<h1>', '<h1>Unleash multiple models: '), /git-worktrees.*filler "Unleash"/],
  [described('Two agents overwrite each other! Give each its own Git worktree and merge the branches in one step at the end.'), /exclamation mark/],
  [titled('Run MANY coding agents in Git worktrees | Fleet'), /"MANY" in capitals/],
]);

rule('names are written in full, and nothing internal is on a page', checks.namesAreRight, [
  [described('Give agy and Codex their own Git worktrees, then merge the branches in one step when all the agents are done.'), /says "agy"/],
  [change(GUIDE, '<p class="lead">', '<p class="lead">Try swarm. '), /says "swarm"/],
  [titled('Run Antigravity agents in Git worktrees | Fleet'), /Antigravity without CLI/],
  [change(GUIDE, '<p class="lead">', '<p class="lead">See D137. '), /"D137" is not for readers/],
]);

rule('every page names its own address; the page for a missing one stays out of search', checks.canonicalsAreRight, [
  [change(GUIDE, /<link rel="canonical"[^>]*>/, ''), /canonical is ""/],
  [change(GUIDE, /(rel="canonical" href=")[^"]*/, `$1${address}`), /canonical is "https:.*fleet\/", not/],
  [change(GUIDE, /(property="og:url" content=")[^"]*/, `$1${address}git-worktrees`), /og:url is not/],
  [change(GUIDE, '<title>', '<meta name="robots" content="noindex"><title>'), /kept out of search/],
  [change('404.html', /<meta name="robots"[^>]*>/, ''), /must say noindex/],
  [change('404.html', '<title>', `<link rel="canonical" href="${address}"><title>`), /must have no canonical/],
]);

rule('the sitemap has every page once, with the time it last changed', checks.sitemapIsComplete, [
  [(texts) => texts.delete('sitemap.xml'), /there is no sitemap/],
  [change('sitemap.xml', /<url>\s*<loc>[^<]*git-worktrees[\s\S]*?<\/url>/, ''), /git-worktrees\/ is not in the sitemap/],
  [change('sitemap.xml', 'git-worktrees/', '404.html'), /404\.html, which is no page/],
  [change('sitemap.xml', /<lastmod>[^<]*/, '<lastmod>yesterday'), /changed at "yesterday"/],
  [change('sitemap.xml', /<lastmod>[^<]*/, '<lastmod>2999-01-01T00:00:00Z'), /still to come/],
  [change('sitemap.xml', '</url>', '<priority>1.0</priority></url>'), /priority and changefreq/],
]);

rule('every link inside the site arrives, without a detour', checks.linksWork, [
  [change(GUIDE, '../recovery-and-resume/#resume', '../recovery/#resume'), /goes nowhere/],
  [change(GUIDE, '../recovery-and-resume/#resume', '../recovery-and-resume/#restart'), /has no #restart/],
  [change(GUIDE, 'href="../workflow-patterns/"', 'href="../workflow-patterns"'), /needs a slash/],
  [change(GUIDE, 'href="../workflow-patterns/"', 'href="http://example.org/"'), /is not https/],
]);

rule('every page can be reached from the home page', checks.everyPageIsLinked, [
  [(texts) => texts.set('lost/index.html', texts.get(GUIDE)), /lost\/index\.html: no page links to it/],
]);

rule('all five examples are in the HTML', (made) => checks.examplesAreInTheHtml(made, examples), [
  [change(HOME, 'Which signup flow is easiest on a phone?', ''), /does not have: Which signup flow/],
  [change(HOME, 'Find out why one order triggered', 'Find out why an order triggered'), /does not have: Find out why one/],
]);

rule('structured data can be read, agrees with the page and claims no ratings', checks.structuredDataIsRight, [
  [change(GUIDE, /<script type="application\/ld\+json">[\s\S]*?<\/script>/, ''), /has 0 blocks/],
  [change(GUIDE, '{"@context"', '{"@context'), /is not JSON/],
  [change(GUIDE, '"https://schema.org"', '"https://example.org"'), /wrong @context/],
  [change(HOME, '"offers":', '"aggregateRating":{"ratingValue":"5"},"offers":'), /claims a rating/],
  [change(HOME, `"url":"${address}"`, `"url":"${address.replace('https', 'http')}"`), /is not https/],
  [change(GUIDE, '"headline":"', '"headline":"Best: '), /another heading/],
  [change(GUIDE, '"dateModified":"2', '"dateModified":"1'), /another date/],
  [change(GUIDE, 'fleet/og-image.png","datePublished', 'fleet/lost.png","datePublished'), /names lost\.png, which is not there/],
]);

rule('one h1 per page and no skipped levels', checks.headingsAreInOrder, [
  [change(GUIDE, /<h1>[\s\S]*?<\/h1>/, ''), /has 0 h1/],
  [change(GUIDE, '<h2>', '<h1>Another heading for the page</h1><h2>'), /has 2 h1/],
  [change(GUIDE, /<h1>[^<]*/, '<h1>Worktrees'), /h1 of 9 characters/],
  [change(GUIDE, /<h2>([^<]*)<\/h2>/, '<h3>$1</h3>'), /skips a level/],
]);

rule('pictures, links and buttons have names, and pictures their size', checks.everythingHasAName, [
  [change(HOME, / alt="Fleet"/, ''), /picture without alt/],
  [change(HOME, / width="301"/, ''), /picture without its size/],
  [change(HOME, / height="64"/, ' height="99"'), /picture without its size/],
  [change(HOME, /(id="handoff" role="img") aria-label="[^"]*"/, '$1'), /drawing without a name/],
  [change(HOME, '<svg class="icon" aria-hidden="true">', '<svg class="icon">'), /icon that is read out/],
  [change(HOME, 'aria-label="Omarchy"', ''), /without a name/],
]);

rule('a guide has 500 to 900 words beside its code', checks.guidesAreWorthReading, [
  [change(GUIDE, /<section class="wrap block split">[\s\S]*(?=<section class="wrap block split next")/, ''), /has \d+ words, not 500/],
  [change(GUIDE, '<p class="lead">', `<p class="lead">${'more words '.repeat(300)}`), /has \d+ words, not 500/],
]);

test('no em dash in the site or its sources', () => {
  const sources = filesIn(join(ROOT, 'site')).filter((file) => !file.startsWith('dist/')).map((file) => join(ROOT, 'site', file));
  const built = filesIn(out).map((file) => join(out, file));
  const text = [...sources, ...built].filter((file) => /\.(html|css|js|mjs|md|svg|sh|txt)$/.test(file));
  assert.ok(text.length > 50);
  const hasOne = (words) => /\u2014|&mdash;|&#8212;/.test(words);
  assert.deepEqual(text.filter((file) => hasOne(readFileSync(file, 'utf8'))), []);
  assert.ok(hasOne('a \u2014 b') && hasOne('a &mdash; b'));
});

test('the build stops at a character that a font does not have', () => {
  const added = (words) => (text) => text.replace('<p class="lead">', `<p class="lead">${words} `);
  const guide = 'src/guides/git-worktrees/page.html';
  for (const character of ['\u2713', '\u4e2d', '&#10003;']) {
    const { status, output } = buildChanged(guide, added(character));
    assert.notEqual(status, 0, character);
    assert.match(output, /Inter has no ".", which is in git-worktrees\/index\.html/u);
  }
  assert.match(buildChanged('src/data/hero.mjs', (text) => text.replace('host: \'Herdr\'', 'host: \'Herdr 2\'')).output, /Geist has no "2", which is in the chip/);
  const fine = buildChanged(guide, added('caf\u00e9'));
  assert.equal(fine.status, 0, fine.output);
});

test('the codes for Search Console and Bing are printed on the home page once they are filled in', () => {
  assert.doesNotMatch(page, /google-site-verification|msvalidate/);
  const { out: folder, output } = buildChanged('src/data/search.mjs', (text) => text.replace('google: \'\', bing: \'\'', 'google: \'g-1\', bing: \'b-1\''));
  const home = readFileSync(join(folder, HOME), 'utf8');
  assert.match(home, /<meta name="google-site-verification" content="g-1">/, output);
  assert.match(home, /<meta name="msvalidate\.01" content="b-1">/);
  assert.doesNotMatch(readFileSync(join(folder, GUIDE), 'utf8'), /g-1|b-1/);
});

test('a page\'s dates are those of the commits that touched its own files', () => {
  const folder = tempDir('history');
  const git = (when, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: folder, stdio: 'ignore', env: { ...process.env, GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when } });
  const commit = (when, path) => {
    mkdirSync(join(folder, path, '..'), { recursive: true });
    writeFileSync(join(folder, path), when);
    git(when, 'add', '-A');
    git(when, 'commit', '-qm', path);
  };
  git('2026-01-01T00:00:00Z', 'init', '-q');
  commit('2026-01-02T00:00:00Z', 'one/page.html');
  commit('2026-01-03T00:00:00+02:00', 'one/page.html');
  commit('2026-01-04T00:00:00Z', 'two/page.html');
  assert.deepEqual(datesOf(folder, ['one']), { changed: '2026-01-02T22:00:00Z', published: '2026-01-02T00:00:00Z' });
  assert.deepEqual(datesOf(folder, ['two']), { changed: '2026-01-04T00:00:00Z', published: '2026-01-04T00:00:00Z' });
  writeFileSync(join(folder, 'new.html'), '');
  assert.match(datesOf(folder, ['new.html']).changed, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/, 'not committed yet');
});

test('the address is in one place, and package.json and the README name the same one', () => {
  const sources = filesIn(join(ROOT, 'site')).filter((file) => !file.startsWith('dist/') && /\.(mjs|html)$/.test(file));
  const { host } = new URL(address);
  assert.deepEqual(sources.filter((file) => read(join('site', file)).includes(host)), ['src/data/search.mjs']);
  assert.equal(JSON.parse(read('package.json')).homepage, address);
  assert.ok(read('README.md').includes(address));
});

test('the install commands are the README\'s, and install.sh takes the option the page adds', () => {
  const readme = read('README.md');
  const shown = page.match(/<pre id="commands">([^<]+)<\/pre>/)[1];
  assert.ok(readme.includes(`\`\`\`sh\n${shown}\n\`\`\``), `README.md does not have:\n${shown}`);
  assert.ok(readme.includes(`${install.command.usual} ${install.firstPrompt.replace(/<[^>]+>/g, '')}`), 'the first prompt is the README\'s');
  assert.match(read('install.sh'), new RegExp(`^\\s*${install.withoutApp.trim()}\\)`, 'm'));

  const [clone, folder, script] = shown.split('\n');
  const oneLine = `${clone} && ${folder.replace('cd ', '')}/${script.replace('./', '')}`;
  assert.equal(installDialog.terminal.command, oneLine);
  assert.ok(installDialog.agent.command.endsWith(oneLine));
  assert.ok(page.includes(`<pre id="install-command">${oneLine.replaceAll('&', '&amp;')}</pre>`));
});

test('the hero and the Large build show the same agents', () => {
  const agents = (pattern) => [...page.matchAll(pattern)].map(([, role, model]) => `${role}: ${model}`);
  const inHero = agents(/<span class="role">([^<]+)<small>([^<]+)<\/small>/g);
  const inTimeline = agents(/<i><\/i><b>([^<]+)<\/b><span>([^<]+)<\/span><time>/g);
  assert.equal(inHero.length, 8);
  assert.deepEqual(inTimeline, inHero);
  assert.match(page, new RegExp(`<div class="lineup-note">.*${inHero.length} agents`));
});

// The code in the guides

const guideFolder = join(ROOT, 'site', 'src', 'guides');
const samples = readdirSync(guideFolder, { withFileTypes: true }).filter((entry) => entry.isDirectory())
  .flatMap(({ name }) => readdirSync(join(guideFolder, name)).filter((file) => !file.startsWith('page.')).map((file) => join(guideFolder, name, file)));
const fleet = (...args) => spawnSync(join(ROOT, 'bin', 'fleet'), args, { encoding: 'utf8' });

test('every guide\'s folder is listed, and each piece of code in it is shown', () => {
  assert.deepEqual(Object.keys(guides).sort(), readdirSync(guideFolder, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map(({ name }) => name).sort());
  for (const path of samples) {
    const [guide, file] = path.split('/').slice(-2);
    assert.match(readFileSync(join(out, guide, HOME), 'utf8'), new RegExp(`<pre id="code-${file.split('.')[0]}"`), path);
  }
});

test('every workflow in a guide passes fleet check, and a piece of one does once it has a meta', () => {
  const workflows = samples.filter((path) => path.endsWith('.js'));
  assert.ok(workflows.filter((path) => !path.endsWith('.part.js')).length >= 7);
  const folder = tempDir('pieces');
  for (const path of workflows) {
    let file = path;
    if (path.endsWith('.part.js')) {
      file = join(folder, basename(path));
      writeFileSync(file, `export const meta = { name: 'piece', description: 'a piece of a workflow' };\n${readFileSync(path, 'utf8')}`);
    }
    const { status, stdout, stderr } = fleet('check', file);
    assert.equal(status, 0, `${path}\n${stderr}`);
    const { ok, name } = JSON.parse(stdout);
    assert.ok(ok, stdout);
    if (file === path) assert.equal(`${name}.js`, basename(path), 'the file has the workflow\'s name');
  }
  const broken = join(folder, 'broken.js');
  writeFileSync(broken, 'export const meta = { name: \'broken\', description: \'uses the time\' };\nreturn agent(`It is ${Date.now()}`);\n');
  assert.notEqual(fleet('check', broken).status, 0);
});

// The commands and options in a text that Fleet does not have. A workflow's name ends a command's own options.
function unknownCommands(text) {
  const problems = [];
  for (const [, command, rest] of text.replace(/\\\n\s*/g, '').matchAll(/(?:^|[`>\s])fleet ([a-z]+)([^\n<`]*(?:<[a-z]+>[^\n<`]*)*)/gm)) {
    const help = fleet(command, '--help');
    if (help.status !== 0) problems.push(`fleet ${command}`);
    else for (const [option] of rest.replace(/'[^']*'|"[^"]*"/g, '').matchAll(/--[a-z-]+/g)) if (!new RegExp(`^  ${option}\\b`, 'm').test(help.stdout)) problems.push(`fleet ${command} ${option}`);
  }
  return problems;
}

test('every fleet command and option in a guide exists', () => {
  const code = samples.filter((path) => path.endsWith('.sh')).map((path) => readFileSync(path, 'utf8')).join('\n');
  assert.ok(code.match(/^fleet /gm).length >= 12);
  assert.deepEqual(unknownCommands(code), []);
  const inText = Object.keys(guides).flatMap((name) => matches(read(`site/src/guides/${name}/page.html`), /<code>(fleet [^<]+)<\/code>/g));
  assert.deepEqual(unknownCommands(inText.join('\n')), []);
  assert.deepEqual(unknownCommands('fleet launch x.js\nfleet clean --force\nfleet resume <run> --args \'{}\''), ['fleet launch', 'fleet clean --force', 'fleet resume --args']);
});
