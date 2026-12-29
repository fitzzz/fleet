// Every page of the site: its address, what its head says, and the template that shows it. Paths start at the site's
// own folder, as in ./git-worktrees/; the build turns them into ones that work from where the page is.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { showCode } from './code.mjs';
import { guide, notFound } from './data/guide.mjs';
import { home } from './data/home.mjs';
import { copying } from './data/install.mjs';
import { verification } from './data/search.mjs';
import { site } from './data/site.mjs';
import { drawChart } from './drawings/chart.mjs';
import { guides } from './guides/index.mjs';
import { datesOf } from './history.mjs';
import { asScript, describeGuide, describeHome } from './search-data.mjs';
import { renderTemplate } from './template.mjs';

const REPOSITORY = join(import.meta.dirname, '..', '..');
const GUIDES = join(import.meta.dirname, 'guides');

// The files that hold the home page's own words and data. A guide's are all in its folder.
const HOME_FILES = ['home', 'hero', 'ensemble', 'how-it-works', 'examples', 'large-build', 'install', 'faq']
  .map((name) => `site/src/data/${name}.mjs`);

const INTER = './fonts/Inter.woff2';
const GEIST_MONO = './fonts/GeistMono.woff2';
const GEIST = './fonts/Geist.woff2';

// The opening plays once, for visitors who have not asked for less motion.
const OPENING = `if (!matchMedia('(prefers-reduced-motion: reduce)').matches) document.documentElement.classList.add('opening');`;

export const guideLinks = Object.entries(guides).map(([name, page]) => ({ path: `./${name}/`, name: page.name, summary: page.summary }));

// `address` is the site's own, or undefined when it isn't known. Then nothing that needs a real address is written.
export function allPages(address, assets, templates) {
  const common = (path) => ({
    path,
    file: path.endsWith('/') || !path ? `${path}index.html` : path,
    address: address ? new URL(path, address).href : `./${path}`,
    previewImage: address ? new URL(site.previewImage.file, address).href : site.previewImage.file,
    type: 'article',
    robots: [],
    verification: [],
    headScripts: [],
    fonts: [INTER, GEIST_MONO],
    pictures: [],
    ...assets.guide,
    top: './',
    home: './',
  });
  const listed = (page, describe) => ({
    ...page,
    listed: true,
    canonical: address ? [page.address] : [],
    structuredData: address ? [asScript(describe(page))] : [],
  });

  const homePage = listed({
    ...common(''),
    ...home,
    type: 'website',
    template: 'page',
    dates: datesOf(REPOSITORY, HOME_FILES),
    verification: [
      { name: 'google-site-verification', code: verification.google },
      { name: 'msvalidate.01', code: verification.bing },
    ].filter(({ code }) => code),
    headScripts: [OPENING],
    fonts: [INTER, GEIST_MONO, GEIST],
    pictures: ['./images/chip.svg'],
    ...assets.home,
    top: '#top',
    home: '',
  }, (page) => describeHome(page, address));

  const guidePages = Object.entries(guides).map(([name, page]) => {
    const { body, samples } = readGuide(name, templates);
    return listed({
      ...common(`${name}/`),
      ...page,
      preview: { title: page.title, description: page.description },
      template: 'guide',
      templates: { body },
      values: { guide, samples },
      chart: page.chart && { ...page.chart, rows: drawChart(page.chart.rows) },
      related: page.related.map((other) => guideLinks.find(({ path }) => path === `./${other}/`)),
      dates: datesOf(REPOSITORY, [`site/src/guides/${name}`]),
    }, (made) => describeGuide(made, address, made.address));
  });

  const missing = {
    ...common('404.html'),
    ...notFound,
    type: 'website',
    preview: { title: notFound.title, description: notFound.description },
    template: 'not-found',
    robots: ['noindex'],
    canonical: [],
    structuredData: [],
    // It is shown at addresses of any depth, so its links start at the host.
    root: address ? new URL(address).pathname : '/',
  };

  return [homePage, ...guidePages, missing];
}

// A guide's text, and its code as the panels that show it.
function readGuide(name, templates) {
  const folder = join(GUIDES, name);
  const samples = {};
  for (const file of readdirSync(folder).filter((entry) => !entry.startsWith('page.'))) {
    const [id] = file.split('.');
    const language = file.split('.').at(-1);
    const text = readFileSync(join(folder, file), 'utf8').trimEnd();
    samples[id] = renderTemplate('sample', templates, {
      id: `code-${id}`,
      language,
      name: { js: file.includes('.part.') ? 'In your workflow' : file, sh: 'Terminal', txt: 'Your agent' }[language],
      code: showCode(text, language),
      ...(language === 'txt'
        ? { copy: copying.copyPrompt, copied: copying.promptCopied }
        : { copy: copying.copyCode, copied: copying.codeCopied }),
    });
  }
  return { body: readFileSync(join(folder, 'page.html'), 'utf8'), samples };
}
