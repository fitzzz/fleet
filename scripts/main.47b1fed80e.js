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

// ../data/ensemble.mjs
const module4 = (() => {
// "Mix models in one run": the eight agents that race to spell FLEET, one row of the word each.
// `pixels` is the colour of the agent's row in each theme, as red, green and blue.
const { toolIds } = module1;

const racers = [
  { model: 'Claude Fable 5.2', tool: 'claude', level: 'xhigh', pixels: { dark: [255, 130, 41], light: [233, 88, 8] } },
  { model: 'Claude Opus 5.6', tool: 'claude', level: 'xhigh', pixels: { dark: [255, 171, 57], light: [240, 138, 5] } },
  { model: 'GPT-6.3 Astra', tool: 'codex', level: 'xhigh', pixels: { dark: [255, 96, 99], light: [225, 50, 65] } },
  { model: 'Gemini 4 Neon', tool: 'agy', level: 'xhigh', pixels: { dark: [255, 75, 144], light: [232, 22, 111] } },
  { model: 'Gemini 4 Carbon', tool: 'agy', level: 'high', pixels: { dark: [207, 110, 255], light: [170, 45, 215] } },
  { model: 'GPT-6.2 Sol', tool: 'codex', level: 'high', pixels: { dark: [155, 119, 255], light: [111, 62, 238] } },
  { model: 'Muse Wonder 1.0', tool: 'muse', level: 'high', pixels: { dark: [71, 163, 255], light: [29, 108, 228] } },
  { model: 'Gemini 4 Neon', tool: 'agy', level: 'xhigh', pixels: { dark: [43, 212, 242], light: [6, 154, 198] } },
];

const ensemble = {
  kicker: 'The ensemble',
  title: 'Mix models in one run.',
  intro: 'Each agent can use its own model and reasoning level.',
  rosterDescription: 'Eight models and reasoning levels',
  raceDescription: 'Each agent draws one colored band of pixels. Together they spell Fleet.',
  agentCount: `${racers.length} agents`,
  toolCount: `${toolIds.length} tools`,
};
return { racers, ensemble };
})();

// environment.mjs
const module5 = (() => {
// What the drawings need to know about the page around them.
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

const currentTheme = () => document.documentElement.dataset.theme;

function onThemeChange(callback) {
  new MutationObserver(callback).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}

// Turns a size that suits 16 px text into one that suits the page's text, which grows on very wide screens.
const scaleWithText = (size) => size * parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
return { reducedMotion, currentTheme, onThemeChange, scaleWithText };
})();

// numbers.mjs
const module6 = (() => {
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

// From 0 to 1 with a soft start and end.
const smooth = (value) => (value <= 0 ? 0 : value >= 1 ? 1 : value * value * (3 - 2 * value));

// How far something is that starts at a time and takes so long, from 0 to 1.
const during = (time, start, duration) => clamp((time - start) / duration, 0, 1);

const between = (time, start, end) => during(time, start, end - start);
return { clamp, smooth, during, between };
})();

// pixels/noise.mjs
const module7 = (() => {
// Random-looking numbers that are the same on every visit, so a still frame is always the same picture.
const SIZE = 65536;
const table = new Float32Array(SIZE);

let state = 0x2f6e2b1;
for (let i = 0; i < SIZE; i++) {
  state = (state + 0x6d2b79f5) | 0;
  let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
  mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
  table[i] = ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
}

// A number from 0 to 1 for a pair of whole numbers.
const noise = (x, y) => table[((x | 0) * 7919 + (y | 0) * 104729) & (SIZE - 1)];

// The same, but gliding from one whole x to the next.
function smoothNoise(x, y) {
  const whole = Math.floor(x);
  const part = x - whole;
  const share = part * part * (3 - 2 * part);
  return noise(whole, y) * (1 - share) + noise(whole + 1, y) * share;
}
return { noise, smoothNoise };
})();

// pixels/band.mjs
const module8 = (() => {
// A band of pixels that one agent fills from left to right: a bright, ragged front with a trail behind it.
const { noise, smoothNoise } = module7;

const CODE_COLOR = [128, 134, 168];

// Every tool's pixels shimmer in their own way. Each gives a brightness from 0 to 1.
const PATTERNS = {
  claude(column, row, time) {
    const own = noise(column, row);
    const wave = Math.sin(time * (1.6 + 3.4 * own) + own * 40);
    return wave > 0 ? wave * wave * wave : 0;
  },
  codex(column, row, time) {
    const block = Math.floor((column + time * 11) / 4);
    return noise(block, (row >> 1) + 90) > 0.48 ? 0.95 : 0.12;
  },
  agy(column, row, time) {
    const wave = Math.sin((column + row * 2.1) * 0.33 - time * 4.4) * 0.5 + 0.5;
    return wave * wave;
  },
  muse(column, row, time, rows) {
    const crest = (Math.sin(column * 0.17 - time * 2.7) * 0.5 + 0.5) * (rows - 1);
    const distance = Math.abs(row - crest);
    return distance < 1.7 ? 1 - distance / 2.4 : 0.08;
  },
};

// Draws a band on a PixelCanvas:
//   x, y, width, rows   where it is
//   front               the column the agent has reached; anything past the width is a finished band
//   tool, color         whose shimmer and which colour
//   effort              the reasoning level as a number from 0; more effort is livelier
//   time, seed          the moment, and what makes this band's noise its own
//   reach               how many columns the bright trail behind the front is long
//   rest                the brightness that finished pixels keep
//   isLit(column)       optional: only these columns keep it. The others sink back to `ember` times a faint glow
//   sheen(column)       optional: extra light that passes over the band
//   code                optional: how clearly grey lines of code show ahead of the front
function drawBand(canvas, band) {
  const { width, rows, front, effort, time, seed } = band;
  for (let row = 0; row < rows; row++) {
    const ragged = front < width ? raggedness(row, effort, time, seed) : 6;
    for (let column = 0; column < width; column++) {
      const behind = front - column + ragged;
      if (behind >= 0) drawFilled(canvas, band, column, row, behind);
      else if (band.code) drawCode(canvas, band, column, row, behind);
    }
  }
}

const raggedness = (row, effort, time, seed) =>
  (smoothNoise(row * 0.9 + time * 5, seed + 11) - 0.5) * (4 + effort * 3) + (noise(row, ((time * 9) | 0) + seed) - 0.5) * 3;

function drawFilled(canvas, band, column, row, behind) {
  const { x, y, width, rows, front, tool, color, effort, time, seed, reach, rest, isLit, sheen, ember = 1 } = band;
  const shimmer = PATTERNS[tool](column, row, time * (0.7 + effort * 0.22) + seed * 3.7, rows);
  const lit = !isLit || isLit(column);
  let brightness;
  let highlight = 0;
  if (behind < reach && front < width + reach) {
    const near = 1 - behind / reach;
    const atFront = behind < 3.2;
    const spark = atFront ? 0.55 + 0.45 * noise(column, ((time * 24) | 0) + row) : 0;
    brightness = Math.max(near * (0.3 + 0.8 * shimmer) + near * near * 0.25, spark);
    highlight = atFront ? 0.75 : near * near * shimmer * (0.35 + effort * 0.1);
    if (isLit && lit) brightness = Math.max(brightness, rest + shimmer * 0.3);
  } else if (lit) {
    brightness = rest + shimmer * (1 - rest) * 0.9;
    highlight = shimmer * shimmer * effort * 0.035;
  } else {
    brightness = shimmer * shimmer * (0.05 + effort * 0.022) * ember;
  }
  const shine = sheen ? sheen(column) : 0;
  if (shine > 0) brightness = lit ? brightness + shine * 0.3 : brightness * (1 - shine);
  canvas.put(x + column, y + row, color, brightness, Math.max(highlight, shine));
}

function drawCode(canvas, { x, y, time, seed, code }, column, row, behind) {
  const ink = code * codeInk(column + ((time * 2) | 0), row + seed * 13);
  if (!ink) return;
  const flicker = behind > -16 ? (1 + behind / 16) * noise(column, ((time * 14) | 0) + row) : 0;
  canvas.put(x + column, y + row, CODE_COLOR, ink * 0.34 + flicker * 0.3);
}

// From far away it reads as lines of code: indented, of different lengths, in words.
function codeInk(column, row) {
  if (row & 1) return 0;
  const line = Math.floor(column / 46);
  const at = column - line * 46;
  const indent = Math.floor(noise(line, row + 5) * 4) * 3;
  const length = 12 + noise(line, row) * 32;
  if (at < indent || at > indent + length) return 0;
  const word = Math.floor((at - indent) / (3 + noise(line, row + 1) * 5));
  if (noise(line * 50 + word, row + 3) <= 0.22 || noise(at, row + line) <= 0.1) return 0;
  return 0.55 + 0.45 * noise(line * 50 + ((at / 5) | 0), row);
}
return { drawBand };
})();

// pixels/fleet-word.mjs
const module9 = (() => {
// The word FLEET in eight rows, for a grid of any width: which columns are lit in each row.
const WORD_ROWS = 8;
const LAST = WORD_ROWS - 1;

// The first four letters are a stem with up to three arms: the lengths of the top, middle and bottom one.
const F = [4.6, 2.6];
const L = [0, 0, 3.4];
const E = [4.6, 3, 4];
const SECOND_E = [4, 3, 4.6];

function fleetWord(columns) {
  const unit = columns / 37.6;
  const stem = Math.max(2, Math.round(2.1 * unit));
  const gap = Math.max(1, Math.round(0.3 * unit));
  const rows = Array.from({ length: WORD_ROWS }, () => new Uint8Array(columns + 2));

  function fill(firstRow, lastRow, from, to) {
    for (let row = firstRow; row <= lastRow; row++) {
      for (let column = Math.round(from); column < Math.round(to); column++) {
        if (column >= 0 && column < columns) rows[row][column] = 1;
      }
    }
  }

  let x = 0;
  for (const arms of [F, L, E, SECOND_E]) {
    const left = Math.round(x);
    const armsFrom = left + stem + gap;
    fill(0, LAST, left, left + stem);
    arms.forEach((length, i) => fill(i * 3, i * 3 + 1, armsFrom, armsFrom + length * unit));
    x += (2.4 + Math.max(...arms)) * unit + 1.05 * unit;
  }
  const stemOfT = (x + columns) / 2 - stem / 2;
  fill(0, 1, x, columns);
  fill(2, LAST, stemOfT, stemOfT + stem);
  return rows;
}
return { WORD_ROWS, fleetWord };
})();

// pixels/pixel-canvas.mjs
const module10 = (() => {
// A canvas of square pixels: every moving picture below the hero is drawn on one.
const { currentTheme } = module5;
const { clamp } = module6;

const WHITE = [255, 255, 255];
const INK = [16, 18, 32];
const FAINTEST = 0.012;

class PixelCanvas {
  columns = 0;
  rows = 0;
  pixels = new Uint8Array(0);

  constructor(element) {
    this.element = element;
    this.context = element.getContext('2d');
    // One dot per pixel; blown up again, it is the glow around the bright ones.
    this.glow = document.createElement('canvas');
    this.glowContext = this.glow.getContext('2d');
  }

  // Sets the canvas's size and that of its pixels, in CSS pixels. `left` and `top` are a point the grid lines up with:
  // that point is then the pixel at firstColumn, firstRow.
  fit(width, height, size, left = 0, top = 0) {
    const density = Math.min(devicePixelRatio || 1, 2);
    this.step = Math.max(2, Math.round(size * density));
    this.size = this.step / density;
    this.element.width = Math.round(width * density);
    this.element.height = Math.round(height * density);
    this.offsetX = Math.round(left * density) % this.step;
    this.offsetY = Math.round(top * density) % this.step;
    this.firstColumn = Math.floor(Math.round(left * density) / this.step);
    this.firstRow = Math.floor(Math.round(top * density) / this.step);
    this.isLight = currentTheme() === 'light';
    this.resize(Math.ceil(width / this.size), Math.ceil(height / this.size));
  }

  resize(columns, rows) {
    if (columns !== this.columns || rows !== this.rows) this.pixels = new Uint8Array(columns * rows * 4);
    this.columns = columns;
    this.rows = rows;
    this.glow.width = columns;
    this.glow.height = rows;
    this.image = this.glowContext.createImageData(columns, rows);
  }

  clear() {
    this.pixels.fill(0);
  }

  // Lights one pixel. `brightness` goes from 0 to 1; `highlight` mixes the colour towards white, or towards ink on a
  // light page. Where two marks meet, the brighter one stays.
  put(x, y, color, brightness, highlight = 0) {
    const column = x | 0;
    const row = y | 0;
    if (column < 0 || row < 0 || column >= this.columns || row >= this.rows || brightness <= FAINTEST) return;
    const { pixels } = this;
    const at = (row * this.columns + column) * 4;
    const alpha = brightness > 1 ? 255 : (brightness * 255) | 0;
    if (pixels[at + 3] > alpha) return;
    const target = this.isLight ? INK : WHITE;
    const share = clamp(highlight, 0, 1);
    for (let i = 0; i < 3; i++) pixels[at + i] = color[i] + (target[i] - color[i]) * share;
    pixels[at + 3] = alpha;
  }

  erase(column, row) {
    this.pixels[(row * this.columns + column) * 4 + 3] = 0;
  }

  draw() {
    this.context.clearRect(0, 0, this.element.width, this.element.height);
    this.drawSquares();
    this.drawGlow();
  }

  // The brighter a pixel, the more of its square it fills.
  drawSquares() {
    const { context, pixels, step, isLight } = this;
    const largest = step - Math.max(1, Math.round(step * 0.145));
    for (let at = 0; at < pixels.length; at += 4) {
      if (!pixels[at + 3]) continue;
      const brightness = pixels[at + 3] / 255;
      const side = Math.max(1, Math.round(largest * (0.28 + 0.72 * Math.min(1, brightness * 1.32))));
      const inset = Math.floor((step - side) / 2);
      const shade = isLight ? 1 : 0.33 + 0.7 * brightness;
      const red = (pixels[at] * shade) | 0;
      const green = (pixels[at + 1] * shade) | 0;
      const blue = (pixels[at + 2] * shade) | 0;
      const column = (at / 4) % this.columns;
      const row = Math.floor(at / 4 / this.columns);
      context.globalAlpha = isLight ? Math.min(1, brightness * 1.23) : Math.min(1, 0.35 + 2 * brightness);
      context.fillStyle = `rgb(${red},${green},${blue})`;
      context.fillRect(this.offsetX + column * step + inset, this.offsetY + row * step + inset, side, side);
    }
  }

  // Two small copies of the picture, stretched over it, give the bright pixels a soft fringe.
  drawGlow() {
    const { context, glow, glowContext, image, columns, rows, step, isLight } = this;
    image.data.set(this.pixels);
    glowContext.putImageData(image, 0, 0);
    context.globalCompositeOperation = isLight ? 'source-over' : 'lighter';
    for (const reduction of [3, 9]) {
      const width = Math.max(1, Math.round(columns / reduction));
      const height = Math.max(1, Math.round(rows / reduction));
      glowContext.globalCompositeOperation = 'copy';
      glowContext.imageSmoothingQuality = 'medium';
      glowContext.drawImage(glow, 0, 0, width, height);
      context.globalAlpha = isLight ? 0.052 : 0.147;
      context.drawImage(glow, 0, 0, width, height, this.offsetX, this.offsetY, columns * step, rows * step);
      glowContext.putImageData(image, 0, 0);
    }
    context.globalCompositeOperation = 'source-over';
    context.globalAlpha = 1;
  }
}
return { PixelCanvas };
})();

// scenes.mjs
const module11 = (() => {
// One clock for the drawings below the hero. A scene moves only while it is on screen, and every scene stops while the
// tab is hidden or the install dialog is open. A scene has:
//   layout()          measures the page again, after a change of size or theme
//   render(seconds)   moves on by that much time and draws; 0 draws the same moment again
//   isPlaying()       whether it wants to move at all
//   motionChanged()   optional: the visitor switched reduced motion on or off
const { onThemeChange, reducedMotion } = module5;

const FRAME = 1000 / 36;
const LONGEST_STEP = 0.12;
const scenes = new Map();
let frame = 0;
let last = 0;

const isHalted = () => document.hidden || document.querySelector('dialog[open]') !== null;
const moving = () => [...scenes.values()].filter((scene) => scene.visible && scene.isPlaying());

const visibility = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) scenes.get(target).visible = isIntersecting;
  wakeScenes();
});

function addScene(element, scene) {
  const redraw = () => {
    if (!element.clientWidth || !element.clientHeight) return;
    scene.layout();
    scene.render(0);
  };
  scenes.set(element, scene);
  visibility.observe(element);
  new ResizeObserver(redraw).observe(element);
  onThemeChange(redraw);
  redraw();
}

function wakeScenes() {
  if (frame || isHalted() || !moving().length) return;
  last = performance.now();
  frame = requestAnimationFrame(tick);
}

function tick(now) {
  frame = 0;
  if (isHalted()) return;
  if (now - last >= FRAME) {
    const seconds = Math.min((now - last) / 1000, LONGEST_STEP);
    for (const scene of moving()) scene.render(seconds);
    last = now;
  }
  if (moving().length) frame = requestAnimationFrame(tick);
}

reducedMotion.addEventListener('change', () => {
  for (const scene of scenes.values()) {
    scene.motionChanged?.();
    scene.render(0);
  }
  wakeScenes();
});
document.addEventListener('visibilitychange', wakeScenes);
for (const dialog of document.querySelectorAll('dialog')) dialog.addEventListener('close', wakeScenes);
return { addScene, wakeScenes };
})();

// ensemble-race.mjs
const module12 = (() => {
// "Mix models in one run": eight agents race from left to right, a row each, and what they leave behind spells FLEET.
const { racers } = module4;
const { levels } = module1;
const { currentTheme, reducedMotion, scaleWithText } = module5;
const { clamp, during } = module6;
const { drawBand } = module8;
const { fleetWord } = module9;
const { noise, smoothNoise } = module7;
const { PixelCanvas } = module10;
const { addScene, wakeScenes } = module11;

// Seconds into a lap.
const START = 0.36;
const SHEEN = 6.15;
const DISSOLVE = 12;
const LAP = 12.8;
const DISSOLVE_TIME = 0.8;

const FINISHED = 1e5;

function startEnsembleRace() {
  const race = new EnsembleRace();
  race.watchTracks();
  addScene(race.section, race);
}

class EnsembleRace {
  section = document.querySelector('#ensemble');
  tracks = document.querySelector('#tracks');
  canvas = new PixelCanvas(document.querySelector('#race'));
  time = 0;
  sparks = [];
  onScreen = false;
  finished = reducedMotion.matches;

  // The section's title can be on screen long before the tracks are, so the tracks themselves start the race.
  watchTracks() {
    new IntersectionObserver(([entry]) => {
      if (entry.intersectionRatio >= 0.4) {
        this.onScreen = true;
        wakeScenes();
      } else if (!entry.isIntersecting) {
        this.onScreen = false;
        this.restart();
        this.render(0);
      }
    }, { threshold: [0, 0.4] }).observe(this.tracks);
  }

  restart() {
    this.time = 0;
    this.sparks = [];
  }

  isPlaying() {
    return this.onScreen && !reducedMotion.matches;
  }

  motionChanged() {
    this.finished = reducedMotion.matches;
    if (this.finished) this.restart();
  }

  // A racer in the list beside the tracks is exactly as high as its row of pixels.
  layout() {
    const density = Math.min(devicePixelRatio, 2);
    const phone = innerWidth < 800;
    const wanted = phone ? clamp(Math.round(innerWidth / 110), 3, 5) : scaleWithText(6);
    const size = Math.round(wanted * density) / density;
    this.rowHeight = phone ? 6 : 8;
    this.section.style.setProperty('--row', `${this.rowHeight * size}px`);

    const section = this.section.getBoundingClientRect();
    const tracks = this.tracks.getBoundingClientRect();
    this.canvas.fit(section.width, this.section.clientHeight, size, tracks.left - section.left, tracks.top - section.top);
    this.width = Math.floor(tracks.width / this.canvas.size);
    this.word = fleetWord(this.width);
    this.sparks = [];
  }

  render(seconds) {
    if (this.onScreen && !this.finished) this.time += seconds;
    if (this.time > LAP) this.restart();
    this.canvas.clear();
    if (this.finished || this.time >= START) {
      racers.forEach((racer, i) => this.drawRacer(racer, i, seconds));
      this.drawSparks(seconds);
      if (this.time > DISSOLVE) this.dissolve();
    }
    this.canvas.draw();
  }

  drawRacer({ tool, level, pixels }, i, seconds) {
    const { canvas, time, width } = this;
    const seed = i * 37 + 5;
    const effort = levels.indexOf(level);
    const delay = START + 0.11 * noise(seed, 5);
    if (!this.finished && time < delay) return;

    const duration = 4.85 + 0.22 * (effort - 2) + 1.25 * (noise(seed, 1) - 0.5);
    const progress = this.finished ? 1 : during(time, delay, duration);
    const wavering = progress + 0.08 * (smoothNoise(1.1 * time, seed) - 0.5) * Math.sin(progress * Math.PI);
    const reach = Math.min(10 + effort * 6, width * 0.145);
    const front = progress >= 1 ? FINISHED : wavering * (width + reach);
    const color = pixels[currentTheme()];
    const y = canvas.firstRow + i * this.rowHeight;
    drawBand(canvas, {
      x: canvas.firstColumn, y, width, rows: this.rowHeight - 1, front, tool, color, effort, seed, reach,
      time: time * 0.82,
      rest: 0.79,
      isLit: (column) => Boolean(this.word[i][column]),
      sheen: (column) => this.sheen(column),
      code: progress < 1 ? 0.64 : 0,
      ember: 0.97 * (1 - progress),
    });
    if (front < width && seconds) this.throwSparks({ y, front, color, seed });
  }

  // Light that sweeps over the finished word once.
  sheen(column) {
    const sweep = during(this.time, SHEEN, 1.1);
    return sweep > 0 && sweep < 1 ? Math.max(0, 0.43 - Math.abs(sweep * 1.4 - 0.2 - column / this.width) * 2.5) : 0;
  }

  // Pixels that flicker at the start line, and sparks that fly off the front.
  throwSparks({ y, front, color, seed }) {
    const { canvas, time, rowHeight } = this;
    const rows = rowHeight - 1;
    const flicker = (time * 14) | 0;
    for (let k = 1; k < 5 && k < canvas.firstColumn; k++) {
      if (noise(k + flicker, seed) <= 0.55) continue;
      canvas.put(canvas.firstColumn - k, y + 1 + ((noise(k, flicker + seed) * (rows - 1)) | 0), color, 0.5 - k * 0.09, 0.2);
    }
    const moment = (time * 60) | 0;
    if (noise(moment, seed) >= 0.84) return;
    this.sparks.push({
      x: canvas.firstColumn + front,
      y: y + noise(moment, seed + 13) * rows,
      speedX: 1 + 33 * noise(moment, seed + 2),
      speedY: -29 + 47 * noise(moment, seed + 1),
      life: 1,
      color,
    });
  }

  drawSparks(seconds) {
    const top = this.canvas.firstRow;
    const bottom = top + racers.length * this.rowHeight;
    for (const spark of this.sparks) {
      spark.x += spark.speedX * seconds;
      spark.y += spark.speedY * seconds;
      spark.speedY += 20 * seconds;
      spark.life -= seconds * 1.8;
      if (spark.y > top - 4 && spark.y < bottom + 4) this.canvas.put(spark.x, spark.y, spark.color, spark.life, spark.life * 0.72);
    }
    this.sparks = this.sparks.filter((spark) => spark.life > 0);
  }

  dissolve() {
    const { firstColumn, firstRow } = this.canvas;
    const gone = (this.time - DISSOLVE) / DISSOLVE_TIME;
    for (let row = firstRow; row < firstRow + racers.length * this.rowHeight; row++) {
      for (let column = firstColumn; column < firstColumn + this.width; column++) {
        if (noise(column, row) < gone) this.canvas.erase(column, row);
      }
    }
  }
}
return { startEnsembleRace };
})();

// ../data/large-build.mjs
const module13 = (() => {
// The Large build: the eight agents around the chip in the hero, and the rows of the timeline under Examples.
// Times are example minutes.
const largeBuild = {
  request: 'Add live editing to shared notes.',
  level: 'high',
  minutes: 60,
  waves: [
    {
      name: 'Build in parallel',
      agents: [
        { role: 'Builder 1', model: 'Opus 5.6', tool: 'claude', start: 0, end: 20 },
        { role: 'Builder 2', model: 'Opus 5.6', tool: 'claude', start: 0, end: 15 },
        { role: 'Networking', model: 'Neon', tool: 'agy', start: 0, end: 20 },
        { role: 'Docs', model: 'Neon', tool: 'agy', start: 0, end: 10 },
      ],
    },
    {
      name: 'Integrate and review',
      agents: [
        { role: 'Integrate', model: 'Astra 6.3', tool: 'codex', start: 20, end: 30 },
        { role: 'Review', model: 'Fable 5.2', tool: 'claude', start: 30, end: 40 },
      ],
    },
    {
      name: 'Fix and verify',
      agents: [
        { role: 'Fix', model: 'Astra 6.3', tool: 'codex', start: 40, end: 50 },
        { role: 'Verify', model: 'Neon', tool: 'agy', start: 50, end: 60 },
      ],
    },
  ],
  // What the line under the timeline says from each minute on.
  notes: [
    { from: 0, text: 'Four agents build from the same plan.' },
    { from: 20, text: 'Astra combines the editor, networking and docs.' },
    { from: 30, text: 'Fable checks for conflicting edits.' },
    { from: 40, text: 'Astra fixes the merge conflict.' },
    { from: 50, text: 'Neon tests two edits to the same note.' },
    { from: 60, text: 'Both edits appear in the shared note.' },
  ],
};

const buildAgents = largeBuild.waves.flatMap((wave) => wave.agents);

const elapsedText = (minute) => `${minute} / ${largeBuild.minutes} min`;
const sliderText = (minute, note) => `${minute} minutes. ${note}`;
return { largeBuild, buildAgents, elapsedText, sliderText };
})();

// ../data/examples.mjs
const module14 = (() => {
// "Give your agent a job": the five animated examples and the three prompts under them.
const { largeBuild } = module13;

const examplesIntro = {
  kicker: 'Examples',
  title: 'Give your agent a job.',
  panelDescription: 'Example workflows',
  chooserDescription: 'Choose a job',
  timelineDescription: 'Build timeline grouped by wave',
  sliderDescription: 'Example build time in minutes',
};

// Each example but the Large build is a picture of `agents` handing work to one agent, which makes one result.
//   agents   name, then what is under it: the reasoning level, or the model and level
//   inputs   what every agent reads, when they all read the same things; `findings` is then what each one found
//   stages   the three headings, and `actions` the words under them
//   notes    the line under the picture: while they work, hand over, combine, and at the end
//   result   the pixel picture of the result (src/scripts/examples/results.mjs)
const examples = [
  {
    tab: 'Research',
    title: 'Can we move to Postgres without downtime?',
    intro: 'Five models independently plan the move from MySQL. A separate Neon agent checks their evidence, ranks the options and writes one plan.',
    prompt: 'Plan a live MySQL to Postgres migration. Run Fable 5.2, Opus 5.6, Astra 6.3 and Gemini Neon at xhigh, plus Gemini Carbon at high. Have Neon xhigh review, rank and combine their plans.',
    agents: [
      ['Fable 5.2', 'xhigh'],
      ['Opus 5.6', 'xhigh'],
      ['Astra 6.3', 'xhigh'],
      ['Gemini Neon', 'xhigh'],
      ['Gemini Carbon', 'high'],
    ],
    stages: ['Five proposals', 'Neon · xhigh', 'Migration plan'],
    actions: ['Research in parallel', 'Rank and review', 'Combine findings'],
    notes: [
      'Five models weigh the options.',
      'The proposals go to Neon.',
      'Neon checks sources and ranks the options.',
      'One plan covers the switch and rollback.',
    ],
    result: 'plan',
  },
  {
    tab: 'Large build',
    title: largeBuild.request,
    intro: 'Your lead plans the feature. Four agents build it in parallel, then the next two waves combine the changes and test simultaneous edits.',
    prompt: `${largeBuild.request} Plan the work, then split the editor, conflict handling, networking and docs across agents. Integrate, review and fix the changes. Verify that two people can edit the same note without losing text.`,
    timeline: true,
  },
  {
    tab: 'Migration',
    title: 'Replace a date library across an app.',
    intro: 'Each agent updates one set of imports. A separate agent runs the old and new code against the same dates, including time changes.',
    prompt: 'Replace our date library module by module in separate worktrees. Compare both versions across time zones and daylight saving changes. Add tests for any mismatch.',
    agents: [
      ['Calendar', 'Opus 5.6 high'],
      ['Invoices', 'Astra 6.3 high'],
      ['Reminders', 'Neon high'],
      ['Exports', 'Wonder 1.0 high'],
    ],
    stages: ['Four modules', 'Test agent', 'Matching dates'],
    actions: ['Update imports', 'Compare outputs', 'Regression tests'],
    notes: [
      'Each agent updates one module.',
      'The patches go to a test agent.',
      'Both libraries format the same dates.',
      'The tests preserve the old behavior.',
    ],
    result: 'calendar',
  },
  {
    tab: 'Root cause',
    title: 'Why did one order trigger two receipts?',
    intro: 'Each model reads the app logs, queue retries and mail logs for the same order. A test agent replays all three findings together.',
    prompt: 'Find out why one order triggered two receipts. Give Astra 6.3, Neon and Fable 5.2 the same app logs, queue retries and mail logs. Run each at xhigh. Have a test agent combine their findings and reproduce the duplicate with a fake mailer.',
    agents: [
      ['Astra 6.3', 'xhigh'],
      ['Neon', 'xhigh'],
      ['Fable 5.2', 'xhigh'],
    ],
    inputs: ['App logs', 'Queue retries', 'Mail logs'],
    findings: ['One checkout', 'Worker timed out', 'Mail already sent'],
    stages: ['Each model reads all three', 'Test agent', 'Root cause'],
    actions: ['Independent checks', 'Replay timeout', 'Duplicate receipt'],
    notes: [
      'Each model checks all three sources.',
      'Three findings go to the test agent.',
      'The test agent forces a timeout just after delivery.',
      'The queue retries a delivered email and sends it twice.',
    ],
    result: 'letter',
  },
  {
    tab: 'Designs',
    title: 'Which signup flow is easiest on a phone?',
    intro: 'Four agents build from one brief. A single judge tries each design without seeing the author and picks the clearest path to signup.',
    prompt: 'Build four mobile signup flows in separate worktrees. Hide the authors. Have one judge compare taps, typing and error recovery on a phone. Return the best screen and explain the choice.',
    agents: [
      ['Design A', 'Opus 5.6 xhigh'],
      ['Design B', 'Opus 5.6 high'],
      ['Design C', 'Astra 6.3 xhigh'],
      ['Design D', 'Astra 6.3 high'],
    ],
    stages: ['Four screens', 'One judge', 'Chosen screen'],
    actions: ['Same brief', 'Test on mobile', 'With reasons'],
    notes: [
      'Four agents design the signup flow.',
      'The screens go to one judge.',
      'The judge compares typing, taps and errors.',
      'You get the chosen screen and the reasons.',
    ],
    result: 'screen',
  },
];

// The cards under the examples. `drawing` names one in src/drawings/cards.mjs.
const moreJobs = [
  {
    drawing: 'review',
    title: 'Find the slow commit',
    prompt: 'Use Fleet to time startup across recent commits. Find the first slowdown and show me the line that caused it.',
  },
  {
    drawing: 'design',
    title: 'Catch layout bugs',
    prompt: 'Use Fleet to check each screen on a phone with large text. Send me a screenshot of every clipped button.',
  },
  {
    drawing: 'video',
    title: 'Turn a demo into tickets',
    prompt: 'Use Fleet to split my recording among agents. Turn each bug into a ticket with a timestamp and steps to reproduce it.',
  },
];

// The headings of the first and last column when every agent reads the same things.
const handoffColumns = { agent: 'Model', finding: 'Finding' };

// The picture in words, for people who cannot see it.
function describeHandoff({ agents, stages, actions, inputs, findings }) {
  const steps = [agents.map((agent) => agent.join(' ')).join(', '), stages.join(' to '), actions.join('. ')].join('. ');
  if (!inputs) return steps;
  return `${steps} Each reads ${inputs.join(', ')}. Findings in order: ${findings.join(', ')}.`;
}
return { examplesIntro, examples, moreJobs, handoffColumns, describeHandoff };
})();

// examples/results.mjs
const module15 = (() => {
// The pixel picture of each example's result. A digit is a pixel in that colour of the palette, counted from 1.
// `lanes` is the palette colour of each agent's band, counted from 0.
const results = {
  plan: {
    lanes: [0, 1, 2, 3, 4],
    picture: [
      '111111111    ',
      '11     22    ',
      '11     222   ',
      '11     2222  ',
      '11     22222 ',
      '11         22',
      '11 333333  22',
      '11         22',
      '11 4444444 22',
      '11         22',
      '11 55555   22',
      '11         22',
      '11 666666  22',
      '11         22',
      '1111111111122',
    ],
  },
  calendar: {
    lanes: [0, 2, 3, 4],
    picture: [
      '  11      11  ',
      '11111111111111',
      '11111111111111',
      '              ',
      '22          22',
      '22 33 44 55 22',
      '22 33 44 55 22',
      '22          22',
      '22 44 55 66 22',
      '22 44 55 66 22',
      '22          22',
      '22222222222222',
    ],
  },
  letter: {
    lanes: [2, 3, 0],
    picture: [
      '111111111111111',
      '11           11',
      '222         222',
      '22 33     33 22',
      '22  44   44  22',
      '22   55555   22',
      '22    666    22',
      '22           22',
      '22           22',
      '222222222222222',
    ],
  },
  screen: {
    lanes: [0, 1, 2, 2],
    picture: [
      ' 11111111 ',
      '11      11',
      '11 2222 11',
      '11      11',
      '11 333  11',
      '11      11',
      '11 4444 11',
      '11      11',
      '11 5555 11',
      '11      11',
      '11 6666 11',
      '11 6666 11',
      '11      11',
      '11  11  11',
      ' 11111111 ',
    ],
  },
};
return { results };
})();

// examples/handoff-picture.mjs
const module16 = (() => {
// The picture of every example but the Large build: agents fill their bands, the work travels along dotted lines to one
// agent that combines it, and that agent draws the result, all in pixels. The labels are HTML, placed on the same grid.
const { describeHandoff, handoffColumns } = module14;
const { currentTheme, scaleWithText } = module5;
const { between, smooth } = module6;
const { drawBand } = module8;
const { PixelCanvas } = module10;
const { results } = module15;

const PALETTE = {
  dark: [[255, 132, 49], [255, 172, 65], [255, 80, 132], [171, 111, 255], [65, 170, 255], [44, 219, 198]],
  light: [[221, 81, 6], [234, 108, 4], [220, 17, 94], [120, 56, 224], [4, 113, 212], [0, 141, 144]],
};
// Whose shimmer goes with each palette colour.
const SHIMMER = ['claude', 'claude', 'codex', 'agy', 'muse'];
const RESULT_LINE = 4;

// Seconds into the picture. The agents finish a little apart.
const AGENT_ENDS = [0.23, 0.49, 0.04, 0.36, 0.12].map((later) => 2.55 + later);
const HAND_OVER = [3.12, 4.63];
const COMBINE = [4.55, 6.55];
const SEND_RESULT = [6.5, 7.9];
const NOTES_FROM = [0, HAND_OVER[0], 4.6, 8.9];
const FINISHED = 1e6;

class HandoffPicture {
  duration = 9.1;

  constructor(box) {
    this.box = box;
    this.canvas = new PixelCanvas(box.querySelector('canvas'));
  }

  setHidden(hidden) {
    this.box.hidden = hidden;
  }

  layout(example) {
    this.result = results[example.result];
    this.box.setAttribute('aria-label', describeHandoff(example));
    this.measure(example);
    for (const label of this.box.querySelectorAll('.label')) label.remove();
    this.labelStages(example);
    this.lanes = example.agents.map((agent, i) => this.addLane(example, agent, i));
  }

  // Where everything goes, in pixels of the grid. A narrow box puts the agents above and the result below.
  measure({ inputs }) {
    const box = this.box.getBoundingClientRect();
    const narrow = box.width < (inputs ? 800 : 645);
    this.box.classList.toggle('narrow', narrow);
    this.canvas.fit(box.width, box.height, scaleWithText(narrow ? 4 : 6));
    const width = Math.floor(box.width / this.canvas.size);
    const height = Math.floor(box.height / this.canvas.size);
    const at = (share) => Math.round(width * share);

    const place = inputs
      ? { bandStart: narrow ? 0.263 : 0.134, bandEnd: narrow ? 0.842 : 0.406, middle: narrow ? 0.28 : 0.717, half: narrow ? 0.145 : 0.055 }
      : { bandStart: narrow ? 0.4 : 0.183, bandEnd: narrow ? 0.8 : 0.425, middle: narrow ? 0.28 : 0.652, half: narrow ? 0.145 : 0.074 };
    const middle = at(place.middle);
    const half = at(place.half);
    const resultX = at(narrow ? 0.77 : 0.902);
    Object.assign(this, {
      narrow, width, height, middle, resultX,
      bandStart: at(place.bandStart),
      bandEnd: at(place.bandEnd),
      centerY: Math.round(height * (narrow ? 0.733 : 0.54)),
      combineStart: middle - half,
      combineEnd: middle + half,
      resultStart: resultX - (this.result.picture[0].length >> 1),
    });
  }

  labelStages({ inputs, stages, actions }) {
    const { narrow, width, height, middle, resultX, centerY, bandStart, bandEnd } = this;
    const top = height * 0.083;
    const bandMiddle = (bandStart + bandEnd) / 2;
    if (inputs) this.labelInputs(inputs, narrow ? height * 0.038 : top);
    if (inputs && !narrow) {
      this.addLabel(bandStart - width * 0.02, top, handoffColumns.agent, null, 'input name');
      this.addLabel(bandEnd + width * 0.015, top, handoffColumns.finding, null, 'input finding');
    }
    if (!inputs && !narrow) this.addLabel(bandMiddle, top, stages[0], null, 'stage');
    const stageY = narrow ? centerY + 14 : top;
    this.addLabel(middle, stageY, stages[1], narrow ? actions[1] : null, 'stage');
    this.addLabel(resultX, stageY, stages[2], narrow ? actions[2] : null, 'stage');
    if (narrow) return;
    [bandMiddle, middle, resultX].forEach((x, i) => this.addLabel(x, height * 0.932, actions[i], null, 'action'));
  }

  labelInputs(inputs, y) {
    const { bandStart, bandEnd } = this;
    inputs.forEach((input, i) => this.addLabel(bandStart + (i + 0.5) * (bandEnd - bandStart) / 3, y, input, null, 'input'));
  }

  addLabel(x, y, title, detail, kind) {
    const label = document.createElement('span');
    label.className = `label ${kind}`;
    label.style.left = `${x * this.canvas.size}px`;
    label.style.top = `${y * this.canvas.size}px`;
    label.append(Object.assign(document.createElement('b'), { textContent: title }));
    if (detail) label.append(Object.assign(document.createElement('small'), { textContent: detail }));
    this.box.append(label);
  }

  addLane({ agents, inputs, findings }, [name, detail], i) {
    const { narrow, width, height, bandStart, bandEnd } = this;
    const share = (i + 0.5) / agents.length;
    const narrowY = inputs ? 0.071 + share * 0.492 : 0.02 + share * 0.53;
    const y = Math.round(height * (narrow ? narrowY : 0.167 + share * 0.67));
    if (inputs) this.addLabel(narrow ? bandStart : bandEnd + width * 0.015, narrow ? y + 5 : y, findings[i], null, 'finding');
    this.addLabel(narrow ? 1 : bandStart - width * 0.022, y, name, detail, 'name');
    return { y, path: this.pathToMiddle(y, i, agents.length, inputs) };
  }

  // The pixels the work passes on its way from a band to the agent that combines it.
  pathToMiddle(y, i, count, inputs) {
    const { narrow, width, middle, combineStart, centerY, bandEnd } = this;
    const from = inputs && !narrow ? Math.round(width * 0.565) : bandEnd;
    const to = narrow
      ? { x: middle + (count - 1 - i * 2) * 1.4, y: centerY - 6 }
      : { x: combineStart - 1, y: centerY + (i - (count - 1) / 2) * 2 };
    const path = [];
    for (let step = 0; step <= 100; step++) {
      const share = step / 100;
      const x = narrow
        ? bandEnd + (to.x - bandEnd) * share ** 3 + Math.sin(share * Math.PI) * width * (0.19 - i * 0.028)
        : from + (to.x - from) * share;
      const pixel = { x: Math.round(x), y: Math.round(y + (to.y - y) * smooth(share)) };
      const last = path.at(-1);
      if (pixel.x !== last?.x || pixel.y !== last?.y) path.push(pixel);
    }
    return path;
  }

  // Draws a moment, in seconds, and returns the line that goes with it.
  render(time, { notes, inputs }) {
    this.time = time;
    this.palette = PALETTE[currentTheme()];
    this.canvas.clear();
    this.lanes.forEach((lane, i) => {
      this.drawAgent(lane, i, inputs);
      this.drawHandover(lane, i);
    });
    this.drawCombining();
    this.drawResult();
    this.canvas.draw();
    return notes[NOTES_FROM.findLastIndex((from) => time >= from)];
  }

  drawAgent({ y }, i, inputs) {
    const { time, height, narrow, bandStart, bandEnd } = this;
    const color = this.result.lanes[i];
    const rows = narrow ? 5 : Math.max(4, Math.round(0.074 * height));
    const top = y - (rows >> 1);
    const end = AGENT_ENDS[i];
    if (!inputs) {
      this.fillBand({ x: bandStart, y: top, width: bandEnd - bandStart, rows, color, seed: 41 * i + 3 }, between(time, -0.5, end));
      return;
    }
    // One part of the band for each thing the agent reads, one after the other.
    const size = (bandEnd - bandStart) / 3;
    for (let j = 0; j < 3; j++) {
      const x = bandStart + Math.round(j * size);
      const width = bandStart + Math.round((j + 1) * size) - x - 1;
      const progress = between(time, -0.35 + j * 0.9, end - 1.8 + j * 0.9);
      this.fillBand({ x, y: top, width, rows, color, seed: 41 * i + j + 3 }, progress);
    }
  }

  fillBand({ x, y, width, rows, color, seed }, progress) {
    const { canvas, time, palette } = this;
    for (let column = 0; column < width; column++) {
      for (let row = 0; row < rows; row++) canvas.put(x + column, y + row, palette[color], 0.115);
    }
    if (progress <= 0) return;
    drawBand(canvas, {
      x, y, width, rows, seed,
      front: progress === 1 ? FINISHED : (width + 3) * progress,
      tool: SHIMMER[color],
      color: palette[color],
      effort: 2,
      time: Math.min(time, 7.7) * 0.54,
      rest: 0.77,
      reach: Math.min(12, width * 0.4),
    });
  }

  get faintLine() {
    return this.canvas.isLight ? 0.31 : 0.28;
  }

  // A dotted line, with a short bright trail that runs along it once.
  drawHandover({ path }, i) {
    const { canvas } = this;
    const color = this.palette[this.result.lanes[i]];
    const progress = between(this.time, ...HAND_OVER);
    const running = progress > 0 && progress < 1;
    path.forEach(({ x, y }, step) => {
      const behind = progress - step / path.length;
      if (step % 2 === 0) canvas.put(x, y, color, behind > 0 ? 0.54 : this.faintLine);
      if (!running || behind < 0 || behind >= 0.18) return;
      canvas.put(x, y, color, 1 - behind * 3, 0.73 - behind * 4);
      if (behind < 0.065) canvas.put(x, y - 1, color, 0.9, 0.25);
    });
  }

  // The agent in the middle works in everyone's colours.
  drawCombining() {
    const { centerY, combineStart, combineEnd } = this;
    const { lanes } = this.result;
    const progress = between(this.time, ...COMBINE);
    lanes.forEach((color, i) => {
      const y = centerY - (lanes.length - 1) + i * 2;
      this.fillBand({ x: combineStart, y, width: combineEnd - combineStart, rows: 2, color, seed: i * 13 + 8 }, progress);
    });
  }

  drawResult() {
    const { canvas, time, palette, centerY, combineEnd, resultStart } = this;
    const { picture } = this.result;
    const sent = between(time, ...SEND_RESULT);
    for (let x = combineEnd + 1; x < resultStart - 1; x += 2) {
      canvas.put(x, centerY, palette[RESULT_LINE], sent > 0 ? 0.6 : this.faintLine);
    }
    if (sent > 0 && sent < 1) canvas.put(combineEnd + (resultStart - combineEnd) * sent, centerY, palette[RESULT_LINE], 1, 0.8);
    const top = centerY - (picture.length >> 1);
    picture.forEach((line, row) => {
      const shown = between(time, 7.45 + row * 0.071, 7.89 + row * 0.071);
      [...line].forEach((digit, column) => {
        if (digit !== ' ') canvas.put(resultStart + column, top + row, palette[digit - 1], 0.25 + 0.72 * shown, shown * (1 - shown));
      });
    });
  }
}
return { HandoffPicture };
})();

// examples/timeline.mjs
const module17 = (() => {
// The Large build: a row per agent, filled as an hour passes. The visitor can drag through it.
const { buildAgents, elapsedText, largeBuild, sliderText } = module13;
const { tools } = module1;
const { currentTheme, scaleWithText } = module5;
const { drawBand } = module8;
const { PixelCanvas } = module10;

const HIGH = 2;
const FINISHED = 1e6;

class Timeline {
  duration = 19;
  minutes = largeBuild.minutes;

  constructor(figure, elapsed) {
    this.figure = figure;
    this.elapsed = elapsed;
    this.track = figure.querySelector('.track');
    this.cursor = figure.querySelector('.cursor');
    this.slider = figure.querySelector('#scrub');
    this.rows = [...figure.querySelectorAll('.row')];
    this.canvas = new PixelCanvas(this.track.querySelector('canvas'));
  }

  setHidden(hidden) {
    this.figure.hidden = hidden;
    this.elapsed.hidden = hidden;
  }

  // Each agent's band lines up with its name.
  layout() {
    const track = this.track.getBoundingClientRect();
    this.canvas.fit(track.width, track.height, scaleWithText(innerWidth < 700 ? 3 : 5));
    const { size } = this.canvas;
    this.bands = this.rows.map((row) => {
      const box = row.getBoundingClientRect();
      const rows = Math.max(3, Math.round(box.height / size * 0.55));
      return { y: Math.round((box.top + box.height / 2 - track.top) / size - rows / 2), rows };
    });
  }

  // Draws the hour at a moment of the animation, in seconds, and returns the line that goes with it.
  render(seconds) {
    const { minutes } = this;
    const now = Math.min(minutes, minutes * seconds / this.duration);
    this.canvas.clear();
    buildAgents.forEach((agent, i) => this.drawAgent(agent, i, now));
    this.canvas.draw();

    const note = largeBuild.notes.findLast(({ from }) => now >= from).text;
    const minute = Math.floor(now);
    this.cursor.style.left = `${now / minutes * 100}%`;
    this.slider.value = minute;
    this.slider.setAttribute('aria-valuetext', sliderText(minute, note));
    this.elapsed.textContent = elapsedText(minute);
    return note;
  }

  drawAgent({ tool, start, end }, i, now) {
    const { canvas, minutes } = this;
    const { y, rows } = this.bands[i];
    const color = tools[tool].pixels[currentTheme()];
    const x = Math.round(start / minutes * canvas.columns);
    const width = Math.round(end / minutes * canvas.columns) - x;
    for (let column = 0; column < width; column++) {
      for (let row = 0; row < rows; row++) canvas.put(x + column, y + row, color, canvas.isLight ? 0.29 : 0.22);
    }
    if (now > start) {
      drawBand(canvas, {
        x, y, width, rows, tool, color,
        front: now >= end ? FINISHED : width * (now - start) / (end - start),
        effort: HIGH,
        time: Math.min(now, end) / 5,
        seed: i * 17,
        rest: 0.8,
        reach: 7,
      });
    }
    this.rows[i].classList.toggle('running', now >= start && now < end);
  }
}
return { Timeline };
})();

// examples/examples.mjs
const module18 = (() => {
// "Give your agent a job": the five examples play one after the other until the visitor picks one or moves the timeline.
const { examples } = module14;
const { restoreCopyButtons } = module3;
const { reducedMotion } = module5;
const { clamp } = module6;
const { addScene, wakeScenes } = module11;
const { HandoffPicture } = module16;
const { Timeline } = module17;

// Seconds an example rests on its result before the next one starts.
const HOLD = 5;

function startExamples() {
  const player = new ExamplePlayer();
  player.listen();
  player.show(0);
  addScene(player.illustration, player);
  player.watch();
}

class ExamplePlayer {
  panel = document.querySelector('.examples-panel');
  buttons = [...this.panel.querySelectorAll('.picker button')];
  // The words of every example are in the page: what is asked above the picture, and the prompt under it.
  words = ['.request', '.example-foot'].map((selector) => [...this.panel.querySelectorAll(selector)]);
  illustration = this.find('.illustration');
  slider = this.find('#scrub');
  narration = this.find('#narration');
  handoff = new HandoffPicture(this.find('#handoff'));
  timeline = new Timeline(this.find('.timeline'), this.find('#elapsed'));
  onScreen = false;
  playing = false;
  // Goes to the next example by itself, until the visitor takes over.
  automatic = true;

  find(selector) {
    return this.panel.querySelector(selector);
  }

  listen() {
    this.buttons.forEach((button, i) => button.addEventListener('click', () => {
      this.automatic = false;
      this.show(i);
      wakeScenes();
    }));
    const seek = () => this.seek(Number(this.slider.value));
    this.slider.addEventListener('pointerdown', seek);
    this.slider.addEventListener('input', seek);
    this.slider.addEventListener('keydown', (event) => this.pressKey(event));
  }

  watch() {
    new IntersectionObserver(([entry]) => {
      this.onScreen = entry.intersectionRatio >= 0.32;
      if (this.onScreen) wakeScenes();
    }, { threshold: [0, 0.32] }).observe(this.illustration);
  }

  show(index) {
    this.index = index;
    this.example = examples[index];
    const { timeline } = this.example;
    this.buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
    for (const parts of this.words) parts.forEach((part, i) => { part.hidden = i !== index; });
    restoreCopyButtons(this.panel);
    this.picture = timeline ? this.timeline : this.handoff;
    this.timeline.setHidden(!timeline);
    this.handoff.setHidden(Boolean(timeline));
    this.playing = !reducedMotion.matches;
    this.time = this.playing ? 0 : this.picture.duration;
    this.layout();
    this.render(0);
  }

  seek(minute) {
    this.automatic = false;
    this.playing = false;
    this.time = clamp(minute / this.timeline.minutes, 0, 1) * this.timeline.duration;
    this.render(0);
  }

  pressKey(event) {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (event.key !== ' ' && !step) return;
    event.preventDefault();
    if (step) {
      this.seek(Number(this.slider.value) + step);
      return;
    }
    this.playing = !this.playing;
    this.render(0);
    wakeScenes();
  }

  isPlaying() {
    return this.playing && this.onScreen;
  }

  motionChanged() {
    const { duration } = this.picture;
    this.playing = !reducedMotion.matches;
    if (!this.playing) this.time = duration;
    else if (this.time === duration) this.time = 0;
  }

  layout() {
    this.picture.layout(this.example);
  }

  render(seconds) {
    const { duration } = this.picture;
    const before = this.time;
    const cycling = this.automatic && !reducedMotion.matches;
    if (this.playing && this.onScreen) this.time += seconds;
    if (cycling && this.time >= duration + HOLD) {
      this.show((this.index + 1) % examples.length);
      return;
    }
    if (!cycling && this.time >= duration) {
      this.time = duration;
      this.playing = false;
    }
    this.buttons[this.index].style.setProperty('--remaining', cycling ? 1 - this.time / (duration + HOLD) : 1);
    // The result stands still while it rests, so there is nothing new to draw.
    if (seconds && before >= duration) return;
    const note = this.picture.render(Math.min(this.time, duration), this.example);
    if (this.narration.textContent !== note) this.narration.textContent = note;
  }
}
return { startExamples };
})();

// ../data/hero.mjs
const module19 = (() => {
// The opening section: its words, and the colours of the eight streams of light.
const { largeBuild } = module13;

const headline = { start: 'Command a', end: 'Fleet of agents.' };
const tagline = 'Unleash multiple models across reasoning levels. It\'s Claude Ultracode across harnesses in Herdr.';

const hero = {
  headline,
  tagline,
  installButton: 'Install Fleet',
  repositoryButton: 'GitHub Repo',
  builtFor: { before: 'Built for', omarchy: 'Omarchy', href: 'https://omarchy.org', linux: 'Linux', and: 'and', mac: 'macOS' },
  prompt: largeBuild.request,
  pictureDescription: 'Eight agents add live editing to shared notes.',
  chip: { description: 'Fleet via Herdr', via: 'via', host: 'Herdr' },
  worksWith: 'Works with',
  toolsDescription: 'Supported tools',
};

// Four streams run down the left side and four down the right. `label` colours the agent's model name in each theme,
// and `light` is the stream itself, as red, green and blue.
const streams = [
  { label: { dark: '#ffac66', light: '#a6450c' }, light: { dark: [255, 123, 48], light: [231, 86, 6] } },
  { label: { dark: '#ff808e', light: '#b62149' }, light: { dark: [255, 65, 105], light: [243, 47, 105] } },
  { label: { dark: '#bc96ff', light: '#6934ba' }, light: { dark: [166, 81, 255], light: [130, 62, 246] } },
  { label: { dark: '#69c5ff', light: '#1259ab' }, light: { dark: [46, 151, 255], light: [5, 109, 220] } },
  { label: { dark: '#ffbd6b', light: '#a0460c' }, light: { dark: [255, 145, 46], light: [239, 112, 1] } },
  { label: { dark: '#ff7d9f', light: '#b6224c' }, light: { dark: [255, 64, 127], light: [241, 45, 118] } },
  { label: { dark: '#ae94ff', light: '#6734c3' }, light: { dark: [132, 97, 255], light: [109, 71, 245] } },
  { label: { dark: '#62dbef', light: '#096581' }, light: { dark: [39, 188, 251], light: [0, 137, 191] } },
];

// The agents are listed in pairs, one on each side, while the streams run down one side and then the other.
const streamOfAgent = (index) => (index % 2) * 4 + Math.floor(index / 2);
return { headline, tagline, hero, streams, streamOfAgent };
})();

// hero/light.mjs
const module20 = (() => {
// What the hero's drawings share.
const rgba = (color, alpha) => `rgba(${color},${alpha})`;

// A soft ellipse of light.
function drawHalo(context, x, y, radiusX, radiusY, color, power) {
  context.save();
  context.translate(x, y);
  context.scale(radiusX, radiusY);
  const light = context.createRadialGradient(0, 0, 0, 0, 0, 1);
  light.addColorStop(0, rgba(color, power));
  light.addColorStop(0.37, rgba(color, power * 0.49));
  light.addColorStop(1, rgba(color, 0));
  context.fillStyle = light;
  context.fillRect(-1, -1, 2, 2);
  context.restore();
}
return { rgba, drawHalo };
})();

// hero/opening.mjs
const module21 = (() => {
// The opening: light runs in from both edges, uncovers the strands and the agents on its way, and the chip powers up.
// The page's head adds the class `opening`; src/styles/hero.css hides everything until this uncovers it.
const { clamp, during } = module6;
const { drawHalo, rgba } = module20;

// Seconds since the page was opened, so a new size or theme halfway never plays it again.
const ARRIVE = 1.05;
const END = 1.5;

const POWER_UP = { blue: [71, 167, 255], white: [172, 224, 255] };

class Opening {
  playing = document.documentElement.classList.contains('opening');
  start = 0.16;

  constructor({ chip, strands, agents }) {
    this.chip = chip;
    this.strands = strands;
    this.agents = agents;
  }

  begin() {
    this.start = clamp(performance.now() / 1000, 0.16, 0.6);
  }

  // Draws this moment of the opening, or ends it when its time is over or nobody is watching.
  draw(context, view, watched) {
    const time = performance.now() / 1000;
    if (time >= END || !watched) {
      this.finish();
      return;
    }
    const progress = during(time, this.start, ARRIVE - this.start);
    this.uncover(view, progress, time);
    if (progress > 0 && progress < 1) drawFront(context, view, progress);
    this.powerUp(context, view, Math.sin(during(time, 0.93, 0.57) * Math.PI));
  }

  uncover({ width, points, lights }, progress, time) {
    const travelled = progress * lights[0].stream.length;
    const clear = travelled - width * 0.034;
    const faint = travelled + width * 0.04;
    this.strands.style.opacity = 1;
    this.strands.style.maskImage = `linear-gradient(to right, black ${clear}px, #0001 ${faint}px, `
      + `#0001 calc(100% - ${faint}px), black calc(100% - ${clear}px))`;
    points.forEach(({ x }, i) => {
      const fromEdge = Math.min(x, width - x);
      this.agents[i].style.opacity = 0.06 + 0.94 * clamp((travelled - fromEdge + 0.07 * width) / (0.095 * width), 0, 1);
    });
    this.chip.style.opacity = 0.22 + 0.78 * during(time, 0.87, 0.22);
  }

  powerUp(context, { width, height }, power) {
    if (power <= 0) return;
    const side = this.chip.offsetWidth;
    drawHalo(context, width / 2, height / 2, side * 1.08, side * 0.95, POWER_UP.blue, power * 0.38);
    drawHalo(context, width / 2, height / 2, side * 0.76, side * 0.76, POWER_UP.white, power * 0.66);
  }

  finish() {
    this.playing = false;
    document.documentElement.classList.remove('opening');
    this.strands.style.removeProperty('mask-image');
    for (const element of [this.strands, this.chip, ...this.agents]) element.style.removeProperty('opacity');
  }
}

// The bright front of the light on every strand.
function drawFront(context, { scale, isLight, lights }, progress) {
  const { length } = lights[0].stream;
  const at = Math.round(length - progress * length);
  context.lineWidth = 1.75 * scale;
  context.lineCap = 'round';
  context.globalAlpha = Math.min(1, progress * 8);
  for (const { path, stream, color, tail } of lights) {
    const x = stream.xAt(at);
    drawHalo(context, x, path[at], 25 * scale, 10 * scale, color, 0.16);
    context.beginPath();
    context.moveTo(x, path[at]);
    for (let i = at + 1; i < Math.min(length, at + tail * scale * 2); i += 2) context.lineTo(stream.xAt(i), path[i]);
    context.strokeStyle = rgba(color, 0.82);
    context.stroke();
    context.fillStyle = isLight ? rgba(color, 1) : '#fff';
    context.fillRect(x - 1.4 * scale, path[at] - scale, 3.2 * scale, 2 * scale);
  }
  context.globalAlpha = 1;
  context.lineCap = 'butt';
}
return { Opening };
})();

// hero/strands.mjs
const module22 = (() => {
// The still part of the hero: eight streams, each a bundle of strands that leaves the chip at its own pin, passes an agent
// and spreads out to the edge of the page. Drawn once per size and theme.
const { clamp, smooth } = module6;
const { drawHalo, rgba } = module20;

const CENTER_LIGHT = [120, 99, 187];
const DUST = { dark: [170, 178, 218], light: [99, 110, 168] };
// How much there is of everything, and how large and bright it is, on a phone and on wider pages.
const PHONE = { size: 0.71, strands: 46, squares: 52, dust: 150, minAlpha: 0.126, beam: 0.094 };
const WIDE = { size: 1, strands: 56, squares: 150, dust: 750, minAlpha: 0.045, beam: 0.069 };

// Every drawing uses the same numbers in the same order, so the picture never changes.
function repeatableRandom(seed) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

// Draws the streams and returns the strands that lights will run along (hero/streams.mjs).
function drawStrands(context, scene) {
  const random = repeatableRandom(1719);
  const spread = () => random() + random() + random() - 1.5;
  const { width, height, scale, theme, agents, colors, phone } = scene;
  const amounts = phone ? PHONE : WIDE;
  const pen = { context, scene, amounts, random, spread, unit: scale * amounts.size, light: theme === 'light' };

  context.clearRect(0, 0, width, height);
  context.globalCompositeOperation = pen.light ? 'source-over' : 'lighter';
  drawHalo(context, width / 2, height / 2, width * 0.43, height * 0.48, CENTER_LIGHT, 0.08);
  const strands = agents.flatMap((agent, i) => drawStream(pen, streamGeometry(scene, agent, i), colors[i]));
  drawDust(pen);
  fadeEdges(pen);
  return strands;
}

// Streams 0 to 3 run left from the chip and 4 to 7 right. Distances along a stream count from the chip outwards.
function streamGeometry({ width, height, chipRadius, phone, scale }, agent, index) {
  const row = index % 4;
  const side = index < 4 ? -1 : 1;
  const startX = width / 2 + side * (chipRadius * 0.95 - 2);
  return {
    index, side, startX, phone, scale,
    outer: row === 0 || row === 3,
    startY: height / 2 + (row - 1.5) * chipRadius * 0.3,
    agentY: agent.y,
    toAgent: Math.abs(agent.x - width / 2) - chipRadius,
    length: width / 2 - chipRadius * 0.95 + 2,
    xAt: (distance) => startX + side * distance,
  };
}

// The height of a strand at every pixel of its length: it curves to the agent's row, then keeps drifting outwards.
function strandPath(stream, { bend, drift, pull, phase }) {
  const { index, startY, agentY, toAgent, length, phone, scale } = stream;
  const path = new Float32Array(Math.ceil(length) + 1);
  for (let i = 0; i < path.length; i++) {
    const along = i / toAgent;
    const beyond = Math.max(0, (i - toAgent) / (length - toAgent));
    const turn = phone ? Math.min(along, 1.5) + beyond : along;
    const wave = Math.sin(turn * 3.3 + phase) * Math.min(1, along * 1.5) * bend;
    path[i] = startY + (agentY - startY) * smooth(along * pull) + wave
      + Math.min(along, 1) * drift * 0.32
      + beyond * (drift * 0.9 + Math.sin(beyond * 3.8 + index) * 16 * scale);
  }
  return path;
}

function drawStream(pen, stream, color) {
  const middle = strandPath(stream, { bend: 0, drift: 0, pull: 1.05, phase: 0 });
  drawBeam(pen, stream, color, middle);
  const lit = [];
  for (let i = 0; i < pen.amounts.strands; i++) {
    const path = drawStrand(pen, stream, color, i);
    if (i % 4 === 0) lit.push({ path, stream, color, ...newLight(pen) });
  }
  drawSquares(pen, stream, color, middle);
  const { context, unit } = pen;
  drawHalo(context, stream.xAt(3), stream.startY, 30 * unit, 12 * unit, color, 0.76);
  drawHalo(context, stream.xAt(8), stream.startY, 66 * unit, 22 * unit, color, 0.23);
  return lit;
}

// The light that will run along a strand: where it starts, how fast it is and how long its tail is.
const newLight = ({ random }) => ({ offset: random(), speed: random() * 0.105 + 0.1, tail: random() * 17 + 5 });

// The soft light under a whole bundle.
function drawBeam({ context, unit, light, amounts }, stream, color, middle) {
  for (let i = 0; i < stream.length; i += Math.max(4, 12 * unit)) {
    const radiusY = (19 + 26 * i / stream.length) * unit;
    drawHalo(context, stream.xAt(i), middle[Math.floor(i)], 27 * unit, radiusY, color, light ? 0.075 : amounts.beam);
  }
}

function drawStrand(pen, stream, color, i) {
  const { context, unit, scene: { scale }, random, spread, light, amounts } = pen;
  const intensity = random();
  const drift = spread() * (stream.outer ? 44 : 52) * unit;
  const bend = spread() * (i < 7 ? 57 : 24) * unit;
  const path = strandPath(stream, { bend, drift, pull: 1.04 + spread() * 0.28, phase: random() * 5.5 });
  const dashed = i % 3 === 0;
  const from = i < 13 ? 0 : Math.floor(random() * stream.length * 0.24);
  const alpha = (dashed ? 0.55 : 0.22) * intensity + amounts.minAlpha;

  context.beginPath();
  for (let distance = from; distance < stream.length; distance += 2) context.lineTo(stream.xAt(distance), path[distance]);
  context.strokeStyle = rgba(color, light ? Math.min(1, alpha * 1.33) : alpha);
  context.lineWidth = clamp((random() * 0.8 + 0.28) * unit, 0.42, 3.1);
  if (dashed) context.setLineDash([(1 + random() * 4) * scale, (4 + random() * 11) * scale]);
  context.stroke();
  context.setLineDash([]);
  drawSparks(pen, stream, color, path);
  return path;
}

// Four squares sit on every strand; the larger ones glow.
function drawSparks({ context, unit, scene: { scale }, random }, stream, color, path) {
  for (let i = 0; i < 4; i++) {
    const distance = Math.floor(random() * stream.length);
    const size = (0.35 + random() * 1.9) * unit;
    const x = stream.xAt(distance);
    context.fillStyle = rgba(color, random() * 0.8 + 0.25);
    context.fillRect(x, path[distance], size * (random() > 0.84 ? 3 : 1), size);
    if (size > scale * 1.6) drawHalo(context, x, path[distance], size * 4, size * 3, color, 0.42);
  }
}

// Loose squares along the outside of the bundle.
function drawSquares({ context, unit, random, spread, amounts }, stream, color, middle) {
  for (let i = 0; i < amounts.squares; i++) {
    const distance = Math.floor(random() * stream.length);
    const y = middle[distance] + spread() * 93 * unit;
    const size = (0.4 + Math.pow(random(), 3) * 2.4) * unit;
    context.fillStyle = rgba(color, random() * 0.5 + 0.16);
    context.fillRect(stream.xAt(distance), y, size * (random() > 0.87 ? 2 : 1), size);
  }
}

function drawDust({ context, random, amounts, scene: { width, height, scale, theme } }) {
  for (let i = 0; i < amounts.dust; i++) {
    const x = random() * width;
    const y = random() * height;
    const size = (0.3 + random() * 1.15) * scale;
    context.fillStyle = rgba(DUST[theme], random() * 0.47 + 0.02);
    context.fillRect(x, y, size, size);
  }
}

function fadeEdges({ context, scene: { width, height } }) {
  const across = context.createLinearGradient(0, 0, width, 0);
  across.addColorStop(0, '#0003');
  across.addColorStop(0.085, 'black');
  across.addColorStop(0.915, 'black');
  across.addColorStop(1, '#0003');
  const down = context.createLinearGradient(0, 0, 0, height);
  down.addColorStop(0, 'transparent');
  down.addColorStop(0.13, 'black');
  down.addColorStop(0.87, 'black');
  down.addColorStop(1, 'transparent');
  context.globalCompositeOperation = 'destination-in';
  for (const mask of [across, down]) {
    context.fillStyle = mask;
    context.fillRect(0, 0, width, height);
  }
  context.globalCompositeOperation = 'source-over';
}
return { drawStrands };
})();

// hero/streams.mjs
const module23 = (() => {
// The hero: eight agents around the Fleet chip, joined by streams of light. The strands are a still drawing; the lights
// that run along them to the chip are drawn on a second canvas, frame by frame.
const { streamOfAgent, streams } = module19;
const { currentTheme, onThemeChange, reducedMotion } = module5;
const { clamp } = module6;
const { rgba } = module20;
const { Opening } = module21;
const { drawStrands } = module22;

const FRAME = 1000 / 65;
const phone = matchMedia('(max-width: 699px)');

// Where the agents sit in the scene, as shares of its width and height, in the order of the streams.
const PLACES = {
  wide: { x: [0.293, 0.173, 0.204, 0.316, 0.707, 0.827, 0.796, 0.684], y: [0.155, 0.384, 0.62, 0.845] },
  narrow: { x: [0.291, 0.16, 0.175, 0.302, 0.709, 0.84, 0.825, 0.698], y: [0.155, 0.384, 0.62, 0.845] },
  phone: { x: [0.253, 0.168, 0.17, 0.26, 0.747, 0.832, 0.83, 0.74], y: [0.137, 0.377, 0.623, 0.863] },
};

function startHeroStreams() {
  const hero = new HeroStreams();
  hero.listen();
  // The headline and a working Install button are painted before the drawing takes its time.
  if (hero.opening.playing) requestAnimationFrame(() => requestAnimationFrame(() => hero.start()));
  else hero.start();
}

class HeroStreams {
  scene = document.querySelector('.scene');
  chip = this.scene.querySelector('.chip');
  strands = this.scene.querySelector('#strands');
  lightsCanvas = this.scene.querySelector('#lights');
  agents = inStreamOrder(this.scene.querySelectorAll('.agent'));
  dialog = document.querySelector('#install-dialog');
  opening = new Opening(this);
  lights = [];
  onScreen = true;
  clock = 0;
  last = 0;
  frame = 0;

  listen() {
    const update = () => this.update();
    new MutationObserver(update).observe(this.dialog, { attributes: true, attributeFilter: ['open'] });
    reducedMotion.addEventListener('change', update);
    document.addEventListener('visibilitychange', update);
    new IntersectionObserver(([entry]) => {
      this.onScreen = entry.isIntersecting;
      this.update();
    }).observe(this.scene);
    onThemeChange(() => {
      if (this.width) this.draw();
    });
  }

  start() {
    this.opening.begin();
    new ResizeObserver(() => this.layout()).observe(this.scene);
    this.layout();
    this.update();
  }

  layout() {
    const { clientWidth: width, clientHeight: height } = this.scene;
    if (width < 8 || !height || (width === this.width && height === this.height)) return;
    Object.assign(this, { width, height, scale: height / 425 });
    const density = Math.min(devicePixelRatio || 1, 2.5, 4600 / width);
    for (const canvas of [this.strands, this.lightsCanvas]) {
      canvas.width = Math.ceil(width * density);
      canvas.height = Math.ceil(height * density);
      canvas.getContext('2d').scale(density, density);
    }
    this.placeAgents();
    this.draw();
  }

  placeAgents() {
    const places = phone.matches ? PLACES.phone : this.width < 1020 ? PLACES.narrow : PLACES.wide;
    this.points = this.agents.map((agent, i) => {
      const x = places.x[i];
      const y = places.y[i % 4];
      agent.style.setProperty('--x', `${x * 100}%`);
      agent.style.setProperty('--y', `${y * 100}%`);
      return { x: x * this.width, y: y * this.height };
    });
  }

  draw() {
    const { width, height, scale, points } = this;
    const theme = currentTheme();
    this.lights = drawStrands(this.strands.getContext('2d'), {
      width, height, scale, theme,
      phone: phone.matches,
      agents: points,
      colors: streams.map(({ light }) => light[theme]),
      chipRadius: this.chip.getBoundingClientRect().width / 2,
    });
    this.paint();
  }

  paint() {
    const { width, height, points, lights } = this;
    const context = this.lightsCanvas.getContext('2d');
    const view = { width, height, points, lights, scale: this.scale * (width < 700 ? 0.68 : 1), isLight: currentTheme() === 'light' };
    context.clearRect(0, 0, width, height);
    if (this.opening.playing) this.opening.draw(context, view, !this.isHalted());
    if (!this.opening.playing) drawLights(context, view, this.clock);
  }

  isHalted() {
    return reducedMotion.matches || !this.onScreen || document.hidden || this.dialog.open;
  }

  update() {
    cancelAnimationFrame(this.frame);
    if (!this.width) return;
    if (this.isHalted()) {
      if (this.opening.playing) this.paint();
      return;
    }
    this.last = 0;
    this.frame = requestAnimationFrame((now) => this.animate(now));
  }

  animate(now) {
    if (now - this.last > FRAME) {
      if (this.last) this.clock += Math.min(100, now - this.last) / 1000;
      this.last = now;
      this.paint();
    }
    this.frame = requestAnimationFrame((next) => this.animate(next));
  }
}

function inStreamOrder(elements) {
  const ordered = [];
  elements.forEach((element, i) => {
    ordered[streamOfAgent(i)] = element;
  });
  return ordered;
}

// One light per strand runs from the edge to the chip, over and over. It fades in and out at both ends.
function drawLights(context, { height, scale, isLight, lights }, clock) {
  context.lineWidth = 1.6 * scale;
  for (const { path, stream, color, offset, speed, tail } of lights) {
    const phase = offset - clock * speed;
    const share = phase - Math.floor(phase);
    const at = Math.floor(share * stream.length);
    const x = stream.xAt(at);
    const y = path[at];
    context.globalAlpha = clamp(Math.min(share, 1 - share) * 6, 0, 1) * clamp(Math.min(y, height - y) / height * 8, 0, 1);
    context.strokeStyle = rgba(color, 0.93);
    context.beginPath();
    context.moveTo(x, y);
    for (let i = at + 1; i < Math.min(stream.length, at + tail * scale); i += 2) context.lineTo(stream.xAt(i), path[i]);
    context.stroke();
    context.fillStyle = isLight ? rgba(color, 1) : 'white';
    context.fillRect(x - scale, y - scale, 2 * scale, 2 * scale);
  }
  context.globalAlpha = 1;
}
return { startHeroStreams };
})();

// ../data/how-it-works.mjs
const module24 = (() => {
// "How it works": the three steps, and the words in the picture beside them.
const howItWorks = {
  kicker: 'How it works',
  title: ['From one prompt', 'to one answer.'],
  steps: [
    {
      title: 'Ask your usual agent.',
      text: 'Type <code>/fleet</code> and your task, or <code>$fleet</code> in Codex. Your agent writes the workflow and starts it.',
    },
    {
      title: 'Step in when you want.',
      text: 'Each agent works in its own terminal. Open any one to read along or give it a new instruction.',
    },
    {
      title: 'Get the result where you started.',
      text: 'Your lead agent brings the work together and replies in the same conversation.',
    },
  ],
  picture: {
    description: 'You type one prompt. Claude Code, Codex, Antigravity and Muse Code work on it at the same time, then check each other\'s findings. You get one verified report.',
    ask: 'You type',
    request: 'check our login for security holes',
    work: 'Four agents work at once',
    check: 'They check each other',
    answer: 'You get one answer',
    report: 'Verified report',
  },
};
return { howItWorks };
})();

// how-it-works.mjs
const module25 = (() => {
// "How it works" as one short film: a person types a line, four tools work on it at once, they check each other, and one
// report comes back. The HTML has every part of the picture; this moves them and draws the bands of pixels.
const { howItWorks } = module24;
const { toolIds, tools } = module1;
const { currentTheme, reducedMotion, scaleWithText } = module5;
const { during } = module6;
const { drawBand } = module8;
const { smoothNoise } = module7;
const { PixelCanvas } = module10;
const { addScene, wakeScenes } = module11;

const REQUEST = howItWorks.picture.request;
const HIGH = 2;

// Seconds into the film.
const TYPED = 1.7;
const WORK = 2.4;
const WORK_ENDS = [4.9, 4.3, 5.3, 4.6];
const ALL_DONE = 5.3;
const JOIN = 7.2;
const REPORT = 7.95;
const REPORT_ENDS = 9;
const END = 14.5;
const LAST_FRAME = END - 0.1;

// When the light runs along each set of wires, and for how long.
const SIGNALS = [
  { wires: '.to-tools', start: TYPED, duration: 0.8 },
  { wires: '.to-neighbours', start: ALL_DONE + 0.2, duration: 0.9 },
  { wires: '.to-report', start: JOIN, duration: 0.8 },
];

const DOTS = { dark: [138, 146, 190], light: [120, 104, 206] };
const FINISHED = 1e6;

function startHowItWorks() {
  const film = new HowItWorks();
  film.watch();
  addScene(film.figure, film);
}

class HowItWorks {
  figure = document.querySelector('#workflow');
  canvas = new PixelCanvas(this.figure.querySelector('canvas'));
  typed = this.figure.querySelector('.typed');
  untyped = this.figure.querySelector('.untyped');
  report = this.figure.querySelector('.report');
  names = this.all('.step-name');
  working = this.all('.at-work .member');
  checking = this.all('.checking .member');
  signals = SIGNALS.map(({ wires }) => this.all(`${wires} .signal`));
  steps = [...document.querySelectorAll('#how ol li')];
  bands = [];
  letters = -1;
  inView = false;
  time = reducedMotion.matches ? LAST_FRAME : 0;

  all(selector) {
    return [...this.figure.querySelectorAll(selector)];
  }

  // It plays while most of the picture is in view, and starts again once it has been away.
  watch() {
    new IntersectionObserver(([entry]) => {
      this.inView = entry.isIntersecting;
      if (this.inView) wakeScenes();
    }, { rootMargin: '-6% 0px -30% 0px' }).observe(this.figure);
    new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting || reducedMotion.matches) return;
      this.time = 0;
      this.render(0);
    }).observe(this.figure);
  }

  isPlaying() {
    return this.inView && !reducedMotion.matches;
  }

  motionChanged() {
    if (reducedMotion.matches) this.time = LAST_FRAME;
  }

  // The bands are drawn on one canvas, over the empty .pixels elements that hold their places.
  layout() {
    const figure = this.figure.getBoundingClientRect();
    this.canvas.fit(figure.width, figure.height, scaleWithText(innerWidth < 700 ? 3 : 4));
    const { size } = this.canvas;
    this.bands = this.all('.pixels').map((element) => {
      const box = element.getBoundingClientRect();
      const x = Math.round((box.left - figure.left) / size);
      const y = Math.round((box.top - figure.top) / size);
      return {
        x,
        y,
        width: Math.max(1, Math.round((box.right - figure.left) / size) - x),
        rows: Math.max(1, Math.round((box.bottom - figure.top) / size) - y),
      };
    });
  }

  render(seconds) {
    this.time += seconds;
    if (this.time > END) this.time = 0;
    this.type();
    this.moveSignals();
    this.markSteps();
    if (!this.bands.length) return;
    this.canvas.clear();
    toolIds.forEach((tool, i) => this.drawWork(tool, i));
    this.drawReport();
    this.canvas.draw();
  }

  type() {
    const letters = Math.round(during(this.time, 0.25, 1.35) * REQUEST.length);
    if (letters !== this.letters) {
      this.typed.textContent = REQUEST.slice(0, letters);
      this.untyped.textContent = REQUEST.slice(letters);
      this.letters = letters;
    }
    this.figure.classList.toggle('typing', this.time < TYPED);
  }

  moveSignals() {
    SIGNALS.forEach(({ start, duration }, i) => {
      const progress = during(this.time, start, duration);
      for (const signal of this.signals[i]) {
        signal.style.strokeDashoffset = 18 - progress * 120;
        signal.style.opacity = progress > 0 && progress < 1 ? 1 : 0;
        signal.parentNode.classList.toggle('lit', this.time >= start);
      }
    });
  }

  // Lights the names, tools and stamps in the picture, and the numbered step beside it.
  markSteps() {
    const { time } = this;
    const row = SIGNALS.filter(({ start }) => time >= start).length;
    const step = [0, 1, 1, 2][row];
    this.names.forEach((name, i) => name.classList.toggle('now', i === row));
    this.steps.forEach((element, i) => element.classList.toggle('now', i === step));
    this.working.forEach((member) => member.classList.toggle('on', time > WORK));
    this.checking.forEach((member, i) => {
      member.classList.toggle('on', time > ALL_DONE + 1.05);
      member.classList.toggle('checked', time > ALL_DONE + 1.35 + i * 0.12);
    });
    this.report.classList.toggle('on', time > REPORT);
  }

  // A row of dots while a tool waits, a racing front while it works, and a steady band when it is done.
  drawWork(tool, i) {
    const place = this.bands[i];
    const end = WORK_ENDS[i];
    const seed = i * 13 + 4;
    this.drawDots(place);
    if (this.time <= WORK) return;
    const progress = Math.min(1, (this.time - WORK) / (end - WORK));
    const done = progress >= 1;
    const wavering = (smoothNoise(this.time * 1.7, seed) - 0.5) * 0.13 * Math.min(1, progress * 6) * Math.min(1, (1 - progress) * 6);
    drawBand(this.canvas, {
      ...place, tool, seed,
      color: tools[tool].pixels[currentTheme()],
      effort: HIGH,
      front: done ? FINISHED : (progress + wavering) * place.width,
      time: done ? end : this.time,
      rest: 0.8,
      reach: Math.min(place.width * 0.4, 8 + HIGH * 5),
    });
  }

  // The report's band is made of all four colours.
  drawReport() {
    const place = this.bands.at(-1);
    this.drawDots(place);
    const progress = during(this.time, REPORT, 1);
    if (progress <= 0) return;
    const share = place.width / toolIds.length;
    toolIds.forEach((tool, i) => {
      const from = Math.round(i * share);
      drawBand(this.canvas, {
        tool,
        x: place.x + from,
        y: place.y,
        width: Math.round((i + 1) * share) - from,
        rows: place.rows,
        color: tools[tool].pixels[currentTheme()],
        effort: 1,
        front: progress >= 1 ? FINISHED : progress * place.width - from,
        time: Math.min(this.time, REPORT_ENDS),
        seed: i + 60,
        rest: 0.84,
        reach: 5,
      });
    });
  }

  drawDots({ x, y, width, rows }) {
    for (let i = 0; i < width; i += 3) this.canvas.put(x + i, y + (rows >> 1), DOTS[currentTheme()], 0.3);
  }
}
return { startHowItWorks };
})();

// install-dialog.mjs
const module26 = (() => {
// The install dialog and its two tabs: the command itself, or a prompt that has an agent run it.
const { installDialog: words } = module2;
const { restoreCopyButtons } = module3;

function startInstallDialog() {
  const dialog = document.querySelector('#install-dialog');
  const tabs = [...dialog.querySelectorAll('[role=tab]')];

  function showTab(chosen) {
    tabs.forEach((tab, i) => {
      tab.tabIndex = i === chosen ? 0 : -1;
      tab.setAttribute('aria-selected', String(i === chosen));
    });
    const { command, hint } = chosen === 0 ? words.terminal : words.agent;
    dialog.querySelector('#install-pane').setAttribute('aria-labelledby', tabs[chosen].id);
    dialog.querySelector('#install-command').textContent = command;
    dialog.querySelector('.install-end p').textContent = hint;
    restoreCopyButtons(dialog);
  }

  for (const button of document.querySelectorAll('[data-open-install]')) {
    button.addEventListener('click', () => {
      showTab(0);
      dialog.showModal();
      tabs[0].focus();
    });
  }
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => showTab(i));
    tab.addEventListener('keydown', (event) => {
      const next = { ArrowLeft: 1 - i, ArrowRight: 1 - i, Home: 0, End: 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      showTab(next);
      tabs[next].focus();
    });
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog && isOutside(event, dialog.getBoundingClientRect())) dialog.close();
  });
}

// A click on the backdrop is reported on the dialog itself.
const isOutside = ({ clientX, clientY }, box) =>
  clientX < box.left || clientX > box.right || clientY < box.top || clientY > box.bottom;
return { startInstallDialog };
})();

// install-options.mjs
const module27 = (() => {
// The Install section's two choices: with or without the Herdr app, and which tool the first prompt is for.
const { install } = module2;
const { tools } = module1;
const { restoreCopyButtons } = module3;

function startInstallOptions() {
  const section = document.querySelector('#install');
  const withApp = section.querySelector('#app');
  const tool = section.querySelector('#tool');

  function update() {
    restoreCopyButtons(section);
    section.querySelector('#commands').textContent = install.commands + (withApp.checked ? '' : install.withoutApp);
    section.querySelector('#first b').textContent = tool.value === tools.codex.name ? install.command.codex : install.command.usual;
  }

  withApp.addEventListener('change', update);
  tool.addEventListener('change', update);
  // A browser that goes back to the page can restore the choices without a change event.
  window.addEventListener('pageshow', update);
  update();
}
return { startInstallOptions };
})();

// menu.mjs
const module28 = (() => {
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
const module29 = (() => {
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

// main.mjs
const module30 = (() => {
// Starts every part of the page. The theme itself is set in the page's head, before the first paint.
const { startCopyButtons } = module3;
const { startEnsembleRace } = module12;
const { startExamples } = module18;
const { startHeroStreams } = module23;
const { startHowItWorks } = module25;
const { startInstallDialog } = module26;
const { startInstallOptions } = module27;
const { startHeader } = module28;
const { startThemeSwitch } = module29;

startThemeSwitch();
startHeader();
startCopyButtons();
startInstallDialog();
startInstallOptions();
startHeroStreams();
startEnsembleRace();
startExamples();
startHowItWorks();
return {  };
})();
