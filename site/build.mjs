// Builds Fleet's website into site/dist, or into another folder with --out.
//   node site/build.mjs [--url https://example.org/fleet/] [--out folder]
// --url is the address the site will have. Search engines and link previews need it: without it there is no sitemap, no
// canonical link and no structured data, and previews point at files beside the page.
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { hero } from './src/data/hero.mjs';
import { indexNow } from './src/data/search.mjs';
import { theme } from './src/data/site.mjs';
import { charactersOf } from './src/font-characters.mjs';
import { imageSize } from './src/image-size.mjs';
import { joinModules } from './src/join-modules.mjs';
import { pageValues } from './src/page.mjs';
import { allPages } from './src/pages.mjs';
import { showTheme } from './src/scripts/theme.mjs';
import { sitemap } from './src/search-data.mjs';
import { renderTemplate } from './src/template.mjs';

const SITE = import.meta.dirname;
const SOURCE = join(SITE, 'src');
const DIST = join(SITE, 'dist');

// In the order they apply: tokens, what the sections share, then the sections from top to bottom. Each list becomes one
// file in dist/styles/, so a url() in them starts from there.
const STYLES = {
  fleet: [
    'tokens', 'base', 'header', 'hero', 'ensemble', 'how-it-works',
    'examples', 'example-handoff', 'example-timeline', 'example-cards', 'install', 'faq', 'footer', 'install-dialog',
  ],
  guide: ['tokens', 'base', 'header', 'guide', 'footer'],
};

function build({ url, out = DIST }) {
  prepare(out);
  cpSync(join(SITE, 'public'), out, { recursive: true });
  const templates = readTemplates();
  const styles = writeStyles(out);
  const assets = {
    themeScript: themeScript(),
    home: { stylesheet: styles.fleet, script: writeScript(out, 'main') },
    guide: { stylesheet: styles.guide, script: writeScript(out, 'guide') },
  };
  const address = url && new URL(url.endsWith('/') ? url : `${url}/`).href;
  const pages = allPages(address, assets, templates);
  for (const page of pages) writePage(out, page, templates, assets);
  if (address) {
    const listed = pages.filter((page) => page.listed);
    writeFileSync(join(out, 'sitemap.xml'), sitemap(listed.map((page) => ({ address: page.address, changed: page.dates.changed }))));
    writeFileSync(join(out, `${indexNow.key}.txt`), indexNow.key);
  }
  checkCharacters(out);
  return out;
}

// Only the usual folder is emptied; another one has to be new or empty already.
function prepare(out) {
  if (out === DIST) rmSync(out, { recursive: true, force: true });
  else if (existsSync(out) && readdirSync(out).length) throw new Error(`${out} is not empty`);
  mkdirSync(out, { recursive: true });
}

function readTemplates() {
  const folder = join(SOURCE, 'sections');
  return Object.fromEntries(readdirSync(folder).map((file) => [basename(file, '.html'), readFileSync(join(folder, file), 'utf8')]));
}

function writePage(out, page, templates, assets) {
  const values = { ...pageValues, ...page.values, assets, page };
  const html = renderTemplate(page.template, { ...templates, ...page.templates }, values);
  const root = page.root ?? (page.path ? '../' : './');
  const file = join(out, page.file);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, startPathsAt(root, sizeImages(keepUsedIcons(html))));
}

// A page carries only the icons it shows. The copy buttons turn into a check once they have copied.
function keepUsedIcons(html) {
  const used = new Set([...html.matchAll(/<use href="#([\w-]+)"/g)].map((match) => match[1]));
  if (used.has('copy')) used.add('check');
  return html.replace(/^ *<symbol id="([\w-]+)"[\s\S]*?<\/symbol>\n/gm, (symbol, id) => (used.has(id) ? symbol : ''));
}

const sizeImages = (html) => html.replace(/<img [^>]*?src="(\.\/[^"]+)"/g, (tag, path) => {
  const { width, height } = imageSize(join(SITE, 'public', path));
  return `${tag} width="${width}" height="${height}"`;
});

const startPathsAt = (root, html) => html.replace(/(\s(?:href|src|content)=")\.\//g, `$1${root}`);

function writeStyles(out) {
  const files = readdirSync(join(SOURCE, 'styles')).map((file) => basename(file, '.css'));
  const unlisted = files.filter((name) => !Object.values(STYLES).flat().includes(name));
  if (unlisted.length) throw new Error(`add ${unlisted.join(', ')} to STYLES in site/build.mjs`);
  return Object.fromEntries(Object.entries(STYLES).map(([name, parts]) => {
    const css = parts.map((part) => readFileSync(join(SOURCE, 'styles', `${part}.css`), 'utf8')).join('\n');
    return [name, writeHashed(out, `styles/${name}.css`, css)];
  }));
}

const writeScript = (out, name) => writeHashed(out, `scripts/${name}.js`, joinModules(join(SOURCE, 'scripts', `${name}.mjs`)));

// A name that changes with the content, so browsers can keep the file for good.
function writeHashed(out, name, text) {
  const hash = createHash('sha256').update(text).digest('hex').slice(0, 10);
  const link = `./${name.replace(/(\.\w+)$/, `.${hash}$1`)}`;
  mkdirSync(dirname(join(out, link)), { recursive: true });
  writeFileSync(join(out, link), text);
  return link;
}

// showTheme as it stands in theme.mjs, called at once and indented like the rest of the page's head.
function themeScript() {
  const { storageKey, background } = theme;
  return `(${showTheme})(${JSON.stringify({ storageKey, background })});`.replace(/\n(?=.)/g, '\n    ');
}

// The fonts hold only some characters. Any text may be set in Inter or in Geist Mono, so both must have what the pages
// and their scripts contain. Geist is for the words on the chip.
function checkCharacters(out) {
  const font = (name) => charactersOf(join(SITE, 'public', 'fonts', `${name}.woff2`));
  const texts = readdirSync(out, { recursive: true }).filter((file) => /\.(html|js)$/.test(file))
    .map((file) => [file, readFileSync(join(out, file), 'utf8').replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(code))]);
  const problems = [
    ...['Inter', 'GeistMono'].flatMap((name) => missingFrom(font(name), texts).map((problem) => `${name} has no ${problem}`)),
    ...missingFrom(font('Geist'), [['the chip', `${hero.chip.via} ${hero.chip.host}`]]).map((problem) => `Geist has no ${problem}`),
  ];
  if (problems.length) throw new Error(`${problems.join('\n')}\nsite/README.md says how to add a character to a font`);
}

const missingFrom = (characters, texts) => texts.flatMap(([file, text]) =>
  [...new Set(text)].filter((character) => character !== '\n' && !characters.has(character)).map((character) => `"${character}", which is in ${file}`));

const { values } = parseArgs({ options: { url: { type: 'string' }, out: { type: 'string' } } });
const out = build({ url: values.url, out: values.out && resolve(values.out) });
console.log(`built ${relative(process.cwd(), out) || '.'}`);
