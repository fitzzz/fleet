// "Mix models in one run": eight agents race from left to right, a row each, and what they leave behind spells FLEET.
import { racers } from '../data/ensemble.762b9d5d5e.js';
import { levels } from '../data/tools.b881325e87.js';
import { currentTheme, reducedMotion, scaleWithText } from './environment.db209c7391.js';
import { clamp, during } from './numbers.0faecc3abb.js';
import { drawBand } from './pixels/band.e0de92a808.js';
import { fleetWord } from './pixels/fleet-word.1aa6b9472c.js';
import { noise, smoothNoise } from './pixels/noise.e342a1bf6d.js';
import { PixelCanvas } from './pixels/pixel-canvas.8034b29eff.js';
import { addScene, wakeScenes } from './scenes.db6d329302.js';

// Seconds into a lap.
const START = 0.36;
const SHEEN = 6.15;
const DISSOLVE = 12;
const LAP = 12.8;
const DISSOLVE_TIME = 0.8;

const FINISHED = 1e5;

export function startEnsembleRace() {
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
