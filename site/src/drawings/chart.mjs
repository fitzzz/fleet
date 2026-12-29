// The picture at the top of a guide: a row for each agent, and bands of pixels for the time it works. The bands are the
// ones that move on the home page (src/scripts/pixels/band.mjs), drawn once while building.
//   rows    name and detail, then its bands
//   bands   tools (one, or several that share the band), from and to in hundredths of the time shown; `stops` is a band
//           whose agent never finished
//   waits   from and to: a dotted line where nothing works
import { drawBand } from '../scripts/pixels/band.mjs';

const COLUMNS = 100;
const ROWS = 6;
const HIGH = 2;
const FINISHED = 1e6;
// How brightly each step of a pixel is drawn, and how much of its square it fills. The bands need no more than these.
const STEPS = [0.2, 0.4, 0.6, 0.8, 1];

export const drawChart = (rows) => rows.map(({ name, detail, bands, waits = [] }, i) => ({
  name,
  detail,
  picture: drawRow(bands, waits, i),
}));

function drawRow(bands, waits, seed) {
  const layers = new Map();
  const light = (tool, step, column, row) => {
    const key = `${tool} ${step}`;
    layers.set(key, `${layers.get(key) ?? ''}M${column} ${row}h${sideOf(step)}`);
  };
  bands.forEach((band, i) => band.tools.forEach((tool, lane) => {
    const rows = ROWS / band.tools.length;
    const canvas = {
      put(column, row, _, brightness) {
        if (column < 0 || column >= COLUMNS || brightness < 0.05) return;
        const step = Math.min(STEPS.length - 1, Math.floor(brightness * STEPS.length));
        light(tool, step, column, row);
      },
    };
    const width = band.to - band.from;
    drawBand(canvas, {
      x: band.from, y: lane * rows, width, rows, tool,
      front: band.stops ? width - 4 : FINISHED,
      effort: HIGH,
      time: 1.7 + i,
      seed: seed * 13 + lane * 7 + i,
      rest: 0.8,
      reach: 9,
    });
  }));
  for (const { from, to } of waits) {
    for (let column = from; column < to; column += 3) light('wait', 2, column, ROWS / 2);
  }
  const paths = [...layers].map(([key, squares]) => {
    const [tool, step] = key.split(' ');
    const inset = shorten((1 - sideOf(step)) / 2);
    const opacity = shorten(0.35 + 0.65 * STEPS[step]);
    return `<path class="${tool}" opacity="${opacity}" stroke-width="${sideOf(step)}" transform="translate(${inset} .5)" d="${squares}"/>`;
  });
  return `<svg viewBox="0 0 ${COLUMNS} ${ROWS}">${paths.join('')}</svg>`;
}

// A square is a short line as wide as it is long.
const sideOf = (step) => shorten(0.84 * (0.4 + 0.6 * STEPS[step]));

const shorten = (number) => String(Math.round(number * 100) / 100).replace(/^0\./, '.');
