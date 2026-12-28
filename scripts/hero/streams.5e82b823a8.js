// The hero: eight agents around the Fleet chip, joined by streams of light. The strands are a still drawing; the lights
// that run along them to the chip are drawn on a second canvas, frame by frame.
import { streamOfAgent, streams } from '../../data/hero.4ba94d9af5.js';
import { currentTheme, onThemeChange, reducedMotion } from '../environment.db209c7391.js';
import { clamp } from '../numbers.0faecc3abb.js';
import { rgba } from './light.d5aec62817.js';
import { Opening } from './opening.3bb8f66bf3.js';
import { drawStrands } from './strands.58db32b845.js';

const FRAME = 1000 / 65;
const phone = matchMedia('(max-width: 699px)');

// Where the agents sit in the scene, as shares of its width and height, in the order of the streams.
const PLACES = {
  wide: { x: [0.293, 0.173, 0.204, 0.316, 0.707, 0.827, 0.796, 0.684], y: [0.155, 0.384, 0.62, 0.845] },
  narrow: { x: [0.291, 0.16, 0.175, 0.302, 0.709, 0.84, 0.825, 0.698], y: [0.155, 0.384, 0.62, 0.845] },
  phone: { x: [0.253, 0.168, 0.17, 0.26, 0.747, 0.832, 0.83, 0.74], y: [0.137, 0.377, 0.623, 0.863] },
};

export function startHeroStreams() {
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
