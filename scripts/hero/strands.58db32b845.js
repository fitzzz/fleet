// The still part of the hero: eight streams, each a bundle of strands that leaves the chip at its own pin, passes an agent
// and spreads out to the edge of the page. Drawn once per size and theme.
import { clamp, smooth } from '../numbers.0faecc3abb.js';
import { drawHalo, rgba } from './light.d5aec62817.js';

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
export function drawStrands(context, scene) {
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
