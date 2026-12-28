// A canvas of square pixels: every moving picture below the hero is drawn on one.
import { currentTheme } from '../environment.db209c7391.js';
import { clamp } from '../numbers.0faecc3abb.js';

const WHITE = [255, 255, 255];
const INK = [16, 18, 32];
const FAINTEST = 0.012;

export class PixelCanvas {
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
