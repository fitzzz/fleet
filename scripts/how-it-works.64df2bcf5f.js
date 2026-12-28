// "How it works" as one short film: a person types a line, four tools work on it at once, they check each other, and one
// report comes back. The HTML has every part of the picture; this moves them and draws the bands of pixels.
import { howItWorks } from '../data/how-it-works.49d91af6a7.js';
import { toolIds, tools } from '../data/tools.b881325e87.js';
import { currentTheme, reducedMotion, scaleWithText } from './environment.db209c7391.js';
import { during } from './numbers.0faecc3abb.js';
import { drawBand } from './pixels/band.e0de92a808.js';
import { smoothNoise } from './pixels/noise.e342a1bf6d.js';
import { PixelCanvas } from './pixels/pixel-canvas.8034b29eff.js';
import { addScene, wakeScenes } from './scenes.db6d329302.js';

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

export function startHowItWorks() {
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
