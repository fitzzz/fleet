// The website (site/): it builds from the repository alone into a folder that needs nothing else, everything in that
// folder is used, and what it says about installing Fleet and about the Large build agrees with the rest. No browser.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { test } from 'node:test';
import { installDialog, install } from '../site/src/data/install.mjs';
import { tempDir } from './tmp.mjs';

const ROOT = join(import.meta.dirname, '..');
const read = (path) => readFileSync(join(ROOT, path), 'utf8');

function build(...options) {
  const out = tempDir('site');
  const run = spawnSync(process.execPath, [join(ROOT, 'site', 'build.mjs'), '--out', out, ...options], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  return out;
}

const filesIn = (folder) => readdirSync(folder, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => posix.relative(folder, posix.join(entry.parentPath, entry.name)))
  .sort();

const matches = (text, pattern) => [...text.matchAll(pattern)].map((match) => match[1]);

const out = build();
const page = readFileSync(join(out, 'index.html'), 'utf8');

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
  const found = new Map([['index.html', []]]);
  for (const [file] of found) {
    if (!existsSync(join(out, file))) continue;
    for (const link of loads(file)) {
      const target = posix.join(posix.dirname(file), link);
      found.set(target, [...(found.get(target) ?? []), `${file} loads ${link}`]);
    }
  }
  return found;
}

test('every file the page loads is in the build, by a relative address inside it', () => {
  const problems = [];
  for (const [file, reasons] of everythingLoaded()) {
    if (file.startsWith('..') || reasons.some((reason) => !/ loads \.\.?\//.test(reason))) problems.push(`outside the folder: ${reasons}`);
    else if (!existsSync(join(out, file))) problems.push(`missing: ${reasons}`);
  }
  assert.deepEqual(problems, []);
  const scripts = filesIn(out).filter((file) => file.endsWith('.js')).map((file) => readFileSync(join(out, file), 'utf8')).join('\n');
  assert.doesNotMatch(scripts, /\bfetch\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon/);
});

test('every file in the build is used; the fonts\' licences come with them', () => {
  const loaded = everythingLoaded();
  const unused = filesIn(out).filter((file) => !loaded.has(file));
  assert.deepEqual(unused, ['fonts/Geist-OFL.txt', 'fonts/Inter-OFL.txt']);
});

test('CSS and JavaScript are named after their content', () => {
  const named = filesIn(out).filter((file) => /\.(css|js)$/.test(file));
  assert.ok(named.length > 10);
  assert.deepEqual(named.filter((file) => !/\.[0-9a-f]{10}\.(css|js)$/.test(file)), []);
  assert.deepEqual(filesIn(build()), filesIn(out), 'a second build makes the same names');
});

test('ids are unique, and every icon, link, label and copy button finds what it names', () => {
  const ids = matches(page, /\sid="([^"]+)"/g);
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), []);
  const symbols = matches(page, /<symbol id="([^"]+)"/g);
  const used = matches(page, /<use href="#([^"]+)"/g);
  assert.ok(used.length > 10);
  assert.deepEqual(used.filter((id) => !symbols.includes(id)), []);
  assert.deepEqual(symbols.filter((id) => !used.includes(id)), [], 'every symbol is used');
  const named = matches(page, /\s(?:href="#|aria-controls="|aria-labelledby="|data-copy=")([^"]+)"/g);
  assert.deepEqual(named.filter((id) => !ids.includes(id)), []);
});

test('--url makes the addresses in link previews absolute; without it they are relative and there is no canonical link', () => {
  const tags = (html) => [
    ...matches(html, /<meta property="og:(?:url|image)" content="([^"]+)"/g),
    ...matches(html, /<meta name="twitter:image" content="([^"]+)"/g),
    ...matches(html, /<link rel="canonical" href="([^"]+)"/g),
  ].sort();
  assert.deepEqual(tags(page), ['./', './og-image.png', './og-image.png']);
  const address = 'https://example.org/fleet/';
  for (const url of [address, address.slice(0, -1)]) {
    const published = readFileSync(join(build('--url', url), 'index.html'), 'utf8');
    assert.deepEqual(tags(published), [address, address, `${address}og-image.png`, `${address}og-image.png`]);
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

test('no em dash in the page or its sources', () => {
  const sources = filesIn(join(ROOT, 'site')).filter((file) => !file.startsWith('dist/')).map((file) => join(ROOT, 'site', file));
  const built = filesIn(out).map((file) => join(out, file));
  const text = [...sources, ...built].filter((file) => /\.(html|css|js|mjs|md|svg)$/.test(file));
  assert.ok(text.length > 50);
  assert.deepEqual(text.filter((file) => /\u2014|&mdash;|&#8212;/.test(readFileSync(file, 'utf8'))), []);
});
