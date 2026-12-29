// The site as a whole: its name, its links and what every page shows.
export const repository = 'https://github.com/fitzzz/fleet';

export const site = {
  name: 'Fleet',
  repository,
  // Sections of the home page.
  navigation: [
    { label: 'How it works', section: '#how' },
    { label: 'Examples', section: '#examples' },
    { label: 'FAQ', section: '#faq' },
  ],
  controls: {
    skip: 'Skip to content',
    home: 'Fleet home',
    navigation: 'Main',
    menu: 'Menu',
    darkMode: 'Dark mode',
    guides: 'Guides',
    trail: 'Breadcrumb',
  },
  previewImage: {
    file: './og-image.png',
    type: 'image/png',
    width: 1200,
    height: 630,
    description: 'Command a Fleet of agents. Eight streams of light meet at a Fleet via Herdr chip.',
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
