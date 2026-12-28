// Builds Fleet's website into site/dist, or into another folder with --out.
//   node site/build.mjs [--url https://example.org/fleet/] [--out folder]
// --url is the address the site will have. Link previews need it: without it they point at files beside the page.
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, posix, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { theme } from './src/data/site.mjs';
import { pageValues } from './src/page.mjs';
import { showTheme } from './src/scripts/theme.mjs';
import { renderTemplate } from './src/template.mjs';

const SITE = import.meta.dirname;
const SOURCE = join(SITE, 'src');
const DIST = join(SITE, 'dist');

// In the order they apply: tokens, what the sections share, then the sections from top to bottom. They become one file in
// dist/styles/, so a url() in them starts from there.
const STYLES = [
  'tokens', 'base', 'header', 'hero', 'ensemble', 'how-it-works',
  'examples', 'example-handoff', 'example-timeline', 'example-cards', 'install', 'faq', 'footer', 'install-dialog',
];
const IMPORT = /^(import\s[^;]*?from\s+')(\.{1,2}\/[^']+)(';)$/gm;

function build({ url, out = DIST }) {
  prepare(out);
  cpSync(join(SITE, 'public'), out, { recursive: true });
  const stylesheet = writeStyles(out);
  const modules = writeScripts(out);
  const main = modules.at(-1);
  const assets = { stylesheet, main, modules: modules.slice(0, -1), themeScript: themeScript() };
  const page = renderTemplate('page', readTemplates(), { ...pageValues, assets, address: addresses(url) });
  writeFileSync(join(out, 'index.html'), page);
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

function writeStyles(out) {
  const files = readdirSync(join(SOURCE, 'styles')).map((file) => basename(file, '.css'));
  const unlisted = files.filter((name) => !STYLES.includes(name));
  if (unlisted.length) throw new Error(`add ${unlisted.join(', ')} to STYLES in site/build.mjs`);
  const css = STYLES.map((name) => readFileSync(join(SOURCE, 'styles', `${name}.css`), 'utf8')).join('\n');
  return writeHashed(out, 'styles/fleet.css', css);
}

// Writes main.mjs and every module it imports, each after the ones it imports, because their hashed names are part of
// its text and so of its own hash. main.mjs comes last.
function writeScripts(out) {
  const written = new Map();
  function write(file) {
    if (written.has(file)) return written.get(file);
    const text = readFileSync(file, 'utf8').replace(IMPORT, (_, before, path, after) => {
      const target = write(join(dirname(file), path));
      return `${before}${relativeLink(address(file), target)}${after}`;
    });
    const link = writeHashed(out, address(file), text);
    written.set(file, link);
    return link;
  }
  write(join(SOURCE, 'scripts', 'main.mjs'));
  return [...written.values()];
}

const address = (file) => relative(SOURCE, file).replace(/\.mjs$/, '.js');

function relativeLink(from, to) {
  const path = posix.relative(posix.dirname(from), to);
  return path.startsWith('.') ? path : `./${path}`;
}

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

function addresses(url) {
  const { image } = pageValues.site.preview;
  if (!url) return { page: './', previewImage: image, canonical: [] };
  const page = new URL(url.endsWith('/') ? url : `${url}/`).href;
  return { page, previewImage: new URL(image, page).href, canonical: [page] };
}

const { values } = parseArgs({ options: { url: { type: 'string' }, out: { type: 'string' } } });
const out = build({ url: values.url, out: values.out && resolve(values.out) });
console.log(`built ${relative(process.cwd(), out) || '.'}`);
