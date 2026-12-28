// The site as a whole: its name, its links and what search engines and link previews show.
import { headline, tagline } from './hero.4ba94d9af5.js';

export const repository = 'https://github.com/fitzzz/fleet';

export const site = {
  name: 'Fleet',
  title: 'Fleet | Run AI agents in parallel',
  description: 'Give your agent one task. Fleet runs Claude Code, Codex, Antigravity CLI and Muse Code together and brings the result back to your terminal.',
  repository,
  navigation: [
    { label: 'How it works', href: '#how' },
    { label: 'Examples', href: '#examples' },
    { label: 'FAQ', href: '#faq' },
  ],
  controls: { skip: 'Skip to content', home: 'Fleet home', navigation: 'Main', menu: 'Menu', darkMode: 'Dark mode' },
  preview: {
    title: `Fleet | ${headline.start} ${headline.end}`,
    description: tagline,
    image: './og-image.png',
    imageType: 'image/png',
    imageWidth: 1200,
    imageHeight: 630,
    imageDescription: `${headline.start} ${headline.end} Eight streams of light meet at a Fleet via Herdr chip.`,
  },
  credits: {
    trademarks: 'Product names and logos show compatibility. Their makers do not endorse Fleet.',
    author: { intro: 'Open-source product by', name: 'Fitz Blaku', href: 'https://x.com/fitzblaku' },
  },
};

export const theme = {
  storageKey: 'fleet.landing.theme',
  // The page's background, which a phone's browser also gives its own toolbar.
  background: { dark: '#08090b', light: '#fbfbff' },
  switchTo: { dark: 'Switch to dark mode', light: 'Switch to light mode' },
};
