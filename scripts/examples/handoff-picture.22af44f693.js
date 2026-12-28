// The picture of every example but the Large build: agents fill their bands, the work travels along dotted lines to one
// agent that combines it, and that agent draws the result, all in pixels. The labels are HTML, placed on the same grid.
import { describeHandoff, handoffColumns } from '../../data/examples.1faa7aa90c.js';
import { currentTheme, scaleWithText } from '../environment.db209c7391.js';
import { between, smooth } from '../numbers.0faecc3abb.js';
import { drawBand } from '../pixels/band.e0de92a808.js';
import { PixelCanvas } from '../pixels/pixel-canvas.8034b29eff.js';
import { results } from './results.a6bb0a71ca.js';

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

export class HandoffPicture {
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
