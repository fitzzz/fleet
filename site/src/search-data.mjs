// What a page tells search engines in schema.org's words, and the list of pages. Both need the site's real address.
import { site } from './data/site.mjs';

const CONTEXT = 'https://schema.org';
const author = { '@type': 'Person', name: site.credits.author.name, url: site.credits.author.href };

// The home page describes the program. No ratings or reviews: there are none.
export function describeHome({ title, description }, address) {
  return {
    '@context': CONTEXT,
    '@graph': [
      { '@type': 'WebSite', '@id': `${address}#website`, name: site.name, url: address, description, inLanguage: 'en' },
      {
        '@type': 'SoftwareApplication',
        '@id': `${address}#fleet`,
        name: site.name,
        headline: title,
        description,
        url: address,
        image: new URL(site.previewImage.file, address).href,
        applicationCategory: 'DeveloperApplication',
        operatingSystem: 'Linux, macOS',
        softwareRequirements: 'Node.js 22 or later, npm, Git, herdr-core and at least one of Claude Code, Codex, Antigravity CLI and Muse Code',
        installUrl: `${address}#install`,
        sameAs: site.repository,
        license: `${site.repository}/blob/main/LICENSE`,
        isAccessibleForFree: true,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
        author,
      },
    ],
  };
}

export function describeGuide({ heading, name, description, dates }, home, address) {
  return {
    '@context': CONTEXT,
    '@graph': [
      {
        '@type': 'TechArticle',
        headline: heading,
        description,
        url: address,
        mainEntityOfPage: address,
        image: new URL(site.previewImage.file, home).href,
        datePublished: dates.published,
        dateModified: dates.changed,
        inLanguage: 'en',
        about: { '@id': `${home}#fleet` },
        isPartOf: { '@id': `${home}#website` },
        author,
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: site.name, item: home },
          { '@type': 'ListItem', position: 2, name, item: address },
        ],
      },
    ],
  };
}

export const asScript = (data) => JSON.stringify(data).replaceAll('<', '\\u003c');

export function sitemap(pages) {
  const entries = pages.map(({ address, changed }) => `  <url>\n    <loc>${address}</loc>\n    <lastmod>${changed}</lastmod>\n  </url>\n`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join('')}</urlset>\n`;
}
