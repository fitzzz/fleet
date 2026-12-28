// A band of pixels that one agent fills from left to right: a bright, ragged front with a trail behind it.
import { noise, smoothNoise } from './noise.e342a1bf6d.js';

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
export function drawBand(canvas, band) {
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
