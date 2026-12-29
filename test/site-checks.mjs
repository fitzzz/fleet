// What has to be true of the built website for search engines, link previews and readers. Every check takes the site as
// readSite() gives it and returns a list of problems, empty when all is well. test/site.test.mjs runs each one on the
// real site and on copies that are broken on purpose. docs/rules/search.md explains the rules.
import { readFileSync, readdirSync } from 'node:fs';
import { join, posix } from 'node:path';
import { imageSize } from '../site/src/image-size.mjs';

const TITLE = [25, 60];
const DESCRIPTION = [90, 158];
const HEADING = [15, 85];
const GUIDE_WORDS = [500, 900];

// Fitz's own words, which a link preview of the home page and the top of that page show. Nothing else is let through.
const APPROVED = [
  'Fleet | Command a Fleet of agents.',
  'Unleash multiple models across reasoning levels. It\'s Claude Ultracode across harnesses in Herdr.',
];

const FILLER = [
  /\b(unlock|unleash|seamless|seamlessly|powerful|revolutionize|revolutionary|game-changer|game-changing|supercharge|supercharged|next-generation|next-gen|cutting-edge|effortless|effortlessly|elevate|reimagine|world-class|best-in-class|all-in-one|synergy|disrupt|skyrocket|delve|ai-powered|magic|magical|10x)\b/i,
  /\bin today's world\b/i,
  /\btransform your\b/i,
  /\bharness the power\b/i,
  /\btake\b.{1,30}\bto the next level\b/i,
  /\bblazing(ly)? fast\b/i,
];
const CAPITALS = new Set(['API', 'CLI', 'CPU', 'CSS', 'DOM', 'FAQ', 'HTML', 'HTTP', 'HTTPS', 'IDE', 'ISO', 'JSON', 'MCP', 'MIT', 'SSH', 'SVG', 'TUI', 'URL', 'XML']);
const WRONG_NAMES = /\b(agy|MuseCode|muse-code|ClaudeCode|fleet-cli|swarm)\b/i;
const PRIVATE = [/\bD\d{2,3}\b/, /bahamut|oracle|agent-accounts|cliproxy|\/home\//i, /\bFitz\b(?! Blaku)/];

// Reading a page

const all = (text, pattern) => [...text.matchAll(pattern)].map((match) => match[1]);
const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': '\'' };
const decode = (text) => text.replace(/&(?:amp|lt|gt|quot|#39);/g, (entity) => ENTITIES[entity]);
const plain = (html) => decode(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const without = (html, ...tags) => tags.reduce((text, tag) => text.replace(new RegExp(`<${tag}\\b[\\s\\S]*?</${tag}>`, 'g'), ' '), html);
const attribute = (tag, name) => {
  const found = tag.match(new RegExp(`\\s${name}="([^"]*)"`));
  return found && decode(found[1]);
};
const meta = (html, name) => all(html, new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)"`, 'g')).map(decode);
const titles = (html) => all(html, /<title>([^<]*)<\/title>/g).map(decode);
const headings = (html) => [...without(html, 'dialog').matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/g)].map(([, level, text]) => ({ level: Number(level), text: plain(text) }));
const topHeadings = (html) => headings(html).filter(({ level }) => level === 1).map(({ text }) => text);
const bodyText = (html) => plain(without(html.slice(html.indexOf('<body')), 'script', 'style'));
const proseText = (html) => plain(without(html.slice(html.indexOf('<body')), 'script', 'style', 'pre', 'code'));
const structuredData = (html) => all(html, /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g);
const canonicals = (html) => all(html, /<link rel="canonical" href="([^"]+)"/g);

const count = (text) => text.split(' ').filter((word) => /\w/.test(word)).length;
const outside = (value, [least, most]) => value < least || value > most;

export function readSite(folder, address) {
  const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
    .map((entry) => posix.relative(folder, posix.join(entry.parentPath, entry.name))).sort();
  const texts = new Map(files.filter((file) => /\.(html|css|js|xml|txt|svg)$/.test(file)).map((file) => [file, readFileSync(join(folder, file), 'utf8')]));
  return { folder, address, files, texts };
}

// The pages a search engine may list: all but the one for a missing address.
const pages = ({ texts }) => [...texts].filter(([file]) => file.endsWith('.html') && file !== '404.html');
const everyPage = ({ texts }) => [...texts].filter(([file]) => file.endsWith('.html'));
const guidePages = (site) => pages(site).filter(([file]) => file !== 'index.html');
const addressOf = ({ address }, file) => new URL(file.replace(/index\.html$/, ''), address).href;

const onEach = (list, look) => list.flatMap(([file, html]) => look(html, file).filter(Boolean).map((problem) => `${file}: ${problem}`));
const repeated = (list, read) => {
  const values = list.map(([file, html]) => [file, read(html)[0]]);
  return values.filter(([, value], i) => value && values.findIndex(([, other]) => other === value) !== i).map(([file, value]) => `${file}: repeats "${value}"`);
};

// The checks

export function titlesAreGood(site) {
  return [...onEach(pages(site), (html) => {
    const found = titles(html);
    if (found.length !== 1 || !found[0]) return [`has ${found.length} titles`];
    const [title] = found;
    const words = title.toLowerCase().match(/[a-z]{5,}/g) ?? [];
    return [
      outside(title.length, TITLE) && `title of ${title.length} characters: ${title}`,
      !title.includes('Fleet') && `title without Fleet: ${title}`,
      title.endsWith('.') && `title ends in a period: ${title}`,
      words.some((word, i) => words.indexOf(word) !== i) && `title says a word twice: ${title}`,
    ];
  }), ...repeated(pages(site), titles)];
}

export function descriptionsAreGood(site) {
  return [...onEach(pages(site), (html) => {
    const found = meta(html, 'description');
    if (found.length !== 1 || !found[0]) return [`has ${found.length} descriptions`];
    return [
      outside(found[0].length, DESCRIPTION) && `description of ${found[0].length} characters: ${found[0]}`,
      !found[0].endsWith('.') && `description is not a sentence: ${found[0]}`,
    ];
  }), ...repeated(pages(site), (html) => meta(html, 'description'))];
}

export function previewsRepeatThePage(site) {
  return onEach(pages(site), (html, file) => {
    const home = file === 'index.html';
    const [title, description] = home ? APPROVED : [titles(html)[0], meta(html, 'description')[0]];
    return [
      ...['og:title', 'twitter:title'].map((name) => meta(html, name).join() !== title && `${name} is not "${title}"`),
      ...['og:description', 'twitter:description'].map((name) => meta(html, name).join() !== description && `${name} is not "${description}"`),
    ];
  });
}

export function nothingIsFiller(site) {
  return onEach(everyPage(site), (html, file) => {
    const allow = (text) => (file === 'index.html' ? APPROVED.reduce((rest, words) => rest.replaceAll(words, ''), text) : text);
    const short = [
      ...titles(html), ...topHeadings(html),
      ...['description', 'og:title', 'og:description', 'twitter:title', 'twitter:description'].flatMap((name) => meta(html, name)),
    ].map(allow);
    return [
      ...[...short, allow(bodyText(html))].flatMap((text) => FILLER.map((pattern) => text.match(pattern)).filter(Boolean).map(([word]) => `filler "${word}"`)),
      ...short.filter((text) => text.includes('!')).map((text) => `exclamation mark in "${text}"`),
      ...short.flatMap((text) => (text.match(/\b[A-Z]{3,}\b/g) ?? []).filter((word) => !CAPITALS.has(word)).map((word) => `"${word}" in capitals`)),
    ];
  });
}

export function namesAreRight(site) {
  return onEach(everyPage(site), (html) => {
    const short = [...titles(html), ...meta(html, 'description'), ...headings(html).map(({ text }) => text)];
    return [
      ...[...short, proseText(html)].map((text) => text.match(WRONG_NAMES)).filter(Boolean).map(([name]) => `says "${name}"`),
      ...short.filter((text) => /Antigravity(?! CLI)/.test(text)).map((text) => `Antigravity without CLI: ${text}`),
      ...PRIVATE.map((pattern) => bodyText(html).match(pattern)).filter(Boolean).map(([word]) => `"${word}" is not for readers`),
    ];
  });
}

export function canonicalsAreRight(site) {
  const missing = site.texts.get('404.html') ?? '';
  return [
    ...onEach(pages(site), (html, file) => {
      const expected = addressOf(site, file);
      return [
        canonicals(html).join() !== expected && `canonical is "${canonicals(html)}", not ${expected}`,
        meta(html, 'og:url').join() !== expected && `og:url is not ${expected}`,
        !/^https:.*\/$/.test(expected) && `${expected} must start with https and end in a slash`,
        meta(html, 'robots').some((value) => value.includes('noindex')) && 'is kept out of search',
      ];
    }),
    meta(missing, 'robots').join() !== 'noindex' && '404.html: must say noindex',
    canonicals(missing).length && '404.html: must have no canonical link',
  ].filter(Boolean);
}

export function sitemapIsComplete(site, now = Date.now()) {
  const map = site.texts.get('sitemap.xml');
  if (!map) return ['there is no sitemap.xml'];
  const listed = [...map.matchAll(/<url>([\s\S]*?)<\/url>/g)].map(([, entry]) => ({ address: all(entry, /<loc>([^<]*)<\/loc>/g)[0], changed: all(entry, /<lastmod>([^<]*)<\/lastmod>/g)[0] }));
  const expected = pages(site).map(([file]) => addressOf(site, file));
  const addresses = listed.map(({ address }) => address);
  return [
    ...expected.filter((address) => !addresses.includes(address)).map((address) => `${address} is not in the sitemap`),
    ...addresses.filter((address, i) => !expected.includes(address) || addresses.indexOf(address) !== i).map((address) => `the sitemap has ${address}, which is no page or is there twice`),
    ...listed.filter(({ changed }) => !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(changed) || Date.parse(changed) > now).map(({ address, changed }) => `${address} changed at "${changed}", which is no date or still to come`),
    /<(priority|changefreq)>/.test(map) && 'priority and changefreq do nothing',
  ].filter(Boolean);
}

// Where a link goes: a file of the site and an id in it, or nothing for another site.
function target(site, file, href) {
  const url = new URL(decode(href), addressOf(site, file));
  if (!url.href.startsWith(site.address)) return null;
  const path = decodeURIComponent(url.pathname.slice(new URL(site.address).pathname.length));
  return { path, file: path === '' || path.endsWith('/') ? `${path}index.html` : path, id: url.hash.slice(1) };
}

const links = (html) => all(html, /<a\s[^>]*?href="([^"]*)"/g);

export function linksWork(site) {
  const ids = new Map(everyPage(site).map(([file, html]) => [file, new Set(all(html, /\sid="([^"]+)"/g))]));
  return onEach(everyPage(site), (html, file) => links(html).map((href) => {
    if (/^[\w+.-]+:/.test(href) && !href.startsWith('https://')) return `link to ${href} is not https`;
    const to = target(site, file, href);
    if (!to) return null;
    if (!ids.has(to.file)) return ids.has(`${to.path}/index.html`) ? `link to ${href} needs a slash at its end` : `link to ${href} goes nowhere`;
    return to.id && !ids.get(to.file).has(to.id) && `link to ${href}: that page has no #${to.id}`;
  }));
}

export function everyPageIsLinked(site) {
  const reached = new Set(['index.html']);
  for (const file of reached) {
    for (const href of links(site.texts.get(file) ?? '')) {
      const to = target(site, file, href);
      if (to && site.texts.has(to.file)) reached.add(to.file);
    }
  }
  return pages(site).filter(([file]) => !reached.has(file)).map(([file]) => `${file}: no page links to it`);
}

export function examplesAreInTheHtml(site, examples) {
  const text = bodyText(site.texts.get('index.html'));
  return examples.flatMap(({ title, intro, prompt }) => [title, intro, prompt]).filter((words) => !text.includes(words)).map((words) => `index.html does not have: ${words}`);
}

export function structuredDataIsRight(site) {
  const dates = new Map([...(site.texts.get('sitemap.xml') ?? '').matchAll(/<loc>([^<]*)<\/loc>\s*<lastmod>([^<]*)</g)].map(([, address, changed]) => [address, changed]));
  return onEach(pages(site), (html, file) => {
    const blocks = structuredData(html);
    if (blocks.length !== 1) return [`has ${blocks.length} blocks of structured data`];
    let data;
    try {
      data = JSON.parse(blocks[0]);
    } catch (error) {
      return [`structured data is not JSON: ${error.message}`];
    }
    const items = data['@graph'] ?? [];
    const one = (type) => items.find((item) => item['@type'] === type);
    const main = one(file === 'index.html' ? 'SoftwareApplication' : 'TechArticle');
    const trail = one('BreadcrumbList');
    const fields = [...blocks[0].matchAll(/"([^"]+)":/g)].map((match) => match[1]);
    const addresses = [...blocks[0].matchAll(/"(https?:[^"]*)"/g)].map((match) => match[1]);
    return [
      data['@context'] !== 'https://schema.org' && 'structured data has the wrong @context',
      fields.some((field) => /^(aggregateRating|review|ratingValue)$/.test(field)) && 'structured data claims a rating or review',
      ...addresses.filter((address) => !address.startsWith('https://')).map((address) => `structured data has ${address}, which is not https`),
      ...addresses.map((address) => target(site, file, address)).filter((to) => to && !site.files.includes(to.file)).map((to) => `structured data names ${to.path}, which is not there`),
      !main && 'structured data does not say what the page is about',
      main && main.url !== addressOf(site, file) && 'structured data has another address',
      main && main.description !== meta(html, 'description')[0] && 'structured data has another description',
      file !== 'index.html' && main && main.headline !== topHeadings(html)[0] && 'structured data has another heading',
      file !== 'index.html' && main && main.dateModified !== dates.get(addressOf(site, file)) && 'structured data has another date than the sitemap',
      file !== 'index.html' && trail?.itemListElement?.at(-1)?.item !== addressOf(site, file) && 'the breadcrumb does not end at the page',
    ];
  });
}

export function headingsAreInOrder(site) {
  return onEach(everyPage(site), (html) => {
    const found = headings(html);
    const tops = topHeadings(html);
    return [
      tops.length !== 1 && `has ${tops.length} h1 headings`,
      tops.length === 1 && outside(tops[0].length, HEADING) && `h1 of ${tops[0].length} characters: ${tops[0]}`,
      ...found.map(({ level, text }, i) => level > (found[i - 1]?.level ?? 0) + 1 && `h${level} "${text}" skips a level`),
    ];
  });
}

export function everythingHasAName(site) {
  return onEach(everyPage(site), (html, file) => {
    const pictures = html.match(/<img\b[^>]*>/g) ?? [];
    const root = site.address ? new URL(site.address).pathname : '/';
    const sizeOf = (tag) => {
      const src = attribute(tag, 'src');
      return imageSize(join(site.folder, src.startsWith('/') ? src.slice(root.length) : posix.join(posix.dirname(file), src)));
    };
    return [
      ...pictures.filter((tag) => attribute(tag, 'alt') === null).map((tag) => `picture without alt: ${tag}`),
      ...pictures.filter((tag) => {
        const { width, height } = sizeOf(tag);
        return attribute(tag, 'width') !== String(width) || attribute(tag, 'height') !== String(height);
      }).map((tag) => `picture without its size: ${tag}`),
      ...(html.match(/<[^>]*role="img"[^>]*>/g) ?? []).filter((tag) => !attribute(tag, 'aria-label') && !attribute(tag, 'aria-labelledby')).map((tag) => `drawing without a name: ${tag}`),
      ...(html.match(/<svg class="icon[^>]*>/g) ?? []).filter((tag) => attribute(tag, 'aria-hidden') !== 'true').map((tag) => `icon that is read out: ${tag}`),
      ...[...html.matchAll(/<(a|button)\b([^>]*)>([\s\S]*?)<\/\1>/g)].filter(([, , tag, inside]) =>
        !attribute(` ${tag}`, 'aria-label') && !plain(inside) && !all(inside, /\salt="([^"]+)"/g).length).map(([whole]) => `link or button without a name: ${whole.slice(0, 80)}`),
    ];
  });
}

export function guidesAreWorthReading(site) {
  return onEach(guidePages(site), (html) => {
    const words = count(plain(without(html.match(/<main[\s\S]*<\/main>/)[0].split('<section class="wrap block split next"')[0], 'pre')));
    return [outside(words, GUIDE_WORDS) && `has ${words} words, not ${GUIDE_WORDS.join(' to ')}`];
  });
}
