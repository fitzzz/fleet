// ../data/site.mjs
const module0 = (() => {
// The site as a whole: its name, its links and what every page shows.
const repository = 'https://github.com/fitzzz/fleet';

const site = {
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

const theme = {
  storageKey: 'fleet.landing.theme',
  // The page's background, which a phone's browser also gives its own toolbar.
  background: { dark: '#08090b', light: '#fbfbff' },
  switchTo: { dark: 'Switch to dark mode', light: 'Switch to light mode' },
};
return { repository, site, theme };
})();

// ../data/tools.mjs
const module1 = (() => {
// The four agent tools. `logo` is the product's logo and `mark` the simpler sign used in "How it works".
// `pixels` is the colour of the tool's pixels in each theme, as red, green and blue.
const tools = {
  claude: {
    name: 'Claude Code',
    logo: './logos/claude.svg',
    mark: './logos/claude-code.svg',
    pixels: { dark: [255, 140, 52], light: [240, 106, 7] },
  },
  codex: {
    name: 'Codex',
    logo: './logos/codex.svg',
    mark: './logos/codex.svg',
    pixels: { dark: [255, 82, 126], light: [232, 34, 96] },
  },
  agy: {
    name: 'Antigravity CLI',
    shortName: 'Antigravity',
    logo: './logos/antigravity.svg',
    mark: './logos/antigravity.svg',
    pixels: { dark: [167, 119, 255], light: [115, 60, 218] },
  },
  muse: {
    name: 'Muse Code',
    logo: './logos/muse-code.svg',
    mark: './logos/meta.svg',
    pixels: { dark: [69, 180, 255], light: [18, 131, 219] },
  },
};

const toolIds = Object.keys(tools);

// Reasoning levels, from the quickest to the most thorough.
const levels = ['low', 'medium', 'high', 'xhigh', 'max'];
return { tools, toolIds, levels };
})();

// ../data/install.mjs
const module2 = (() => {
// The Install section, the install dialog and what the copy buttons say.
const { repository } = module0;
const { toolIds, tools } = module1;

const clone = `git clone ${repository}.git`;

const install = {
  kicker: 'Get started',
  title: 'Install Fleet.',
  requirements: 'You\'ll need Node.js 22 or later, npm, Git, <a class="keep" href="https://herdr.dev" target="_blank" rel="noopener">herdr-core</a> and at least one supported agent tool. Works on Linux and macOS.',
  following: 'Use the Herdr app to see a run under your agent\'s terminal, or follow it with <code class="keep">fleet watch &lt;run&gt;</code>.',
  terminal: 'Run in your terminal',
  withApp: 'With Herdr app',
  commands: [clone, 'cd fleet', './install.sh'].join('\n'),
  withoutApp: ' --no-app',
  copyCommands: 'Copy install commands',
  firstRun: 'Try your first run',
  chooseTool: 'Choose your agent tool',
  toolNames: toolIds.map((id) => tools[id].name),
  // What starts Fleet in every tool, and in Codex.
  command: { usual: '/fleet', codex: '$fleet' },
  firstPrompt: 'review my last commit <span class="keep">from three angles</span>',
  copyFirstPrompt: 'Copy first prompt',
};

const oneLine = `${clone} && fleet/install.sh`;

const installDialog = {
  title: 'Install Fleet',
  close: 'Close install dialog',
  methods: 'Install method',
  terminal: { tab: 'Terminal', command: oneLine, hint: 'Paste into your terminal on Linux or macOS.' },
  agent: { tab: 'Ask your agent', command: `Install Fleet on this computer. Run ${oneLine}`, hint: 'Paste into your agent on Linux or macOS.' },
};

const copying = {
  copy: 'Copy',
  copyPrompt: 'Copy prompt',
  copied: 'Copied',
  promptCopied: 'Prompt copied',
  commandsCopied: 'Commands copied',
  copyCode: 'Copy code',
  codeCopied: 'Code copied',
  selected: 'Text selected. Use Copy to save it.',
};
return { install, installDialog, copying };
})();

// copy-buttons.mjs
const module3 = (() => {
// The copy buttons. data-copy names the element whose text a button copies, and data-copied is what is said then when it
// isn't a prompt.
const { copying: words } = module2;

const CONFIRM_FOR = 2100;
const TOAST_FOR = 2400;
const restorers = new Map();

function startCopyButtons() {
  for (const button of document.querySelectorAll('.copy')) startCopyButton(button);
}

// Puts the buttons in a part of the page back to "Copy" at once, because what they copy has changed.
function restoreCopyButtons(container) {
  for (const [button, restore] of restorers) if (container.contains(button)) restore();
}

function startCopyButton(button) {
  const label = button.querySelector('span');
  const originalLabel = label?.textContent;
  let timer;

  function show(copied) {
    clearTimeout(timer);
    button.classList.toggle('copied', copied);
    button.querySelector('use').setAttribute('href', copied ? '#check' : '#copy');
    if (label) label.textContent = copied ? words.copied : originalLabel;
  }

  restorers.set(button, () => show(false));
  button.addEventListener('click', async () => {
    const source = document.getElementById(button.dataset.copy);
    if (!await copyText(source)) {
      showToast(words.selected);
      return;
    }
    show(true);
    if (!document.querySelector('dialog[open]')) showToast(button.dataset.copied ?? words.promptCopied);
    timer = setTimeout(show, CONFIRM_FOR, false);
  });
}

async function copyText(source) {
  try {
    await navigator.clipboard.writeText(source.textContent);
    return true;
  } catch {
    return copySelection(source);
  }
}

// The older way, for browsers that refuse the clipboard. When it fails too, the text stays selected.
function copySelection(source) {
  const selection = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(source);
  selection.removeAllRanges();
  selection.addRange(range);
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {}
  if (copied) selection.removeAllRanges();
  return copied;
}

let toastTimer;
function showToast(text) {
  const toast = document.querySelector('.toast');
  clearTimeout(toastTimer);
  toast.textContent = text;
  toast.classList.add('on');
  toastTimer = setTimeout(() => {
    toast.classList.remove('on');
    toast.textContent = '';
  }, TOAST_FOR);
}
return { startCopyButtons, restoreCopyButtons };
})();

// menu.mjs
const module4 = (() => {
// The bar at the top: its phone menu, and its background once the page has scrolled.
function startHeader() {
  startMenu();
  const header = document.querySelector('header');
  const update = () => header.classList.toggle('scrolled', window.scrollY > 12);
  window.addEventListener('scroll', update, { passive: true });
  update();
}

function startMenu() {
  const button = document.querySelector('.menu-toggle');
  const menu = document.querySelector('#main-nav');
  const isOpen = () => menu.classList.contains('open');

  function setOpen(open) {
    menu.classList.toggle('open', open);
    button.setAttribute('aria-expanded', String(open));
    if (open) menu.querySelector('a').focus();
  }

  button.addEventListener('click', () => setOpen(!isOpen()));
  document.addEventListener('click', ({ target }) => {
    if (!button.contains(target)) setOpen(false);
  });
  document.addEventListener('focusin', ({ target }) => {
    if (!menu.contains(target) && !button.contains(target)) setOpen(false);
  });
  document.addEventListener('keydown', ({ key }) => {
    if (key !== 'Escape' || !isOpen()) return;
    setOpen(false);
    button.focus();
  });
}
return { startHeader };
})();

// theme.mjs
const module5 = (() => {
// The light and dark themes: the visitor's own choice, or the system's until they make one.
const { theme: settings } = module0;

// The build also copies this function into the page's head, so it can use nothing but its arguments and the browser.
function showTheme({ storageKey, background }, choice) {
  if (!choice) {
    try {
      choice = localStorage.getItem(storageKey);
    } catch {} // storage can be blocked
  }
  const systemIsDark = matchMedia('(prefers-color-scheme: dark)').matches;
  const theme = choice === 'dark' || (choice !== 'light' && systemIsDark) ? 'dark' : 'light';
  document.documentElement.dataset.theme = theme;
  document.querySelector('[name="theme-color"]').content = background[theme];
  return theme;
}

function startThemeSwitch() {
  const button = document.querySelector('#theme');
  let choice;

  function update() {
    const theme = showTheme(settings, choice);
    button.setAttribute('aria-checked', String(theme === 'dark'));
    button.title = settings.switchTo[theme === 'dark' ? 'light' : 'dark'];
  }

  button.addEventListener('click', () => {
    choice = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    update();
    try {
      localStorage.setItem(settings.storageKey, choice);
    } catch {} // the choice then lasts until the page is closed
  });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', update);
  update();
}
return { showTheme, startThemeSwitch };
})();

// guide.mjs
const module6 = (() => {
// Starts the few things that react on a guide and on the page for a missing address.
const { startCopyButtons } = module3;
const { startHeader } = module4;
const { startThemeSwitch } = module5;

startThemeSwitch();
startHeader();
startCopyButtons();
return {  };
})();
