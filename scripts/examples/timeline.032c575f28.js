// The Large build: a row per agent, filled as an hour passes. The visitor can drag through it.
import { buildAgents, elapsedText, largeBuild, sliderText } from '../../data/large-build.f6abef1c70.js';
import { tools } from '../../data/tools.b881325e87.js';
import { currentTheme, scaleWithText } from '../environment.db209c7391.js';
import { drawBand } from '../pixels/band.e0de92a808.js';
import { PixelCanvas } from '../pixels/pixel-canvas.8034b29eff.js';

const HIGH = 2;
const FINISHED = 1e6;

export class Timeline {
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
