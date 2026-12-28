// The opening: light runs in from both edges, uncovers the strands and the agents on its way, and the chip powers up.
// The page's head adds the class `opening`; src/styles/hero.css hides everything until this uncovers it.
import { clamp, during } from '../numbers.0faecc3abb.js';
import { drawHalo, rgba } from './light.d5aec62817.js';

// Seconds since the page was opened, so a new size or theme halfway never plays it again.
const ARRIVE = 1.05;
const END = 1.5;

const POWER_UP = { blue: [71, 167, 255], white: [172, 224, 255] };

export class Opening {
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
