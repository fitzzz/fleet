// The word FLEET in eight rows, for a grid of any width: which columns are lit in each row.
export const WORD_ROWS = 8;
const LAST = WORD_ROWS - 1;

// The first four letters are a stem with up to three arms: the lengths of the top, middle and bottom one.
const F = [4.6, 2.6];
const L = [0, 0, 3.4];
const E = [4.6, 3, 4];
const SECOND_E = [4, 3, 4.6];

export function fleetWord(columns) {
  const unit = columns / 37.6;
  const stem = Math.max(2, Math.round(2.1 * unit));
  const gap = Math.max(1, Math.round(0.3 * unit));
  const rows = Array.from({ length: WORD_ROWS }, () => new Uint8Array(columns + 2));

  function fill(firstRow, lastRow, from, to) {
    for (let row = firstRow; row <= lastRow; row++) {
      for (let column = Math.round(from); column < Math.round(to); column++) {
        if (column >= 0 && column < columns) rows[row][column] = 1;
      }
    }
  }

  let x = 0;
  for (const arms of [F, L, E, SECOND_E]) {
    const left = Math.round(x);
    const armsFrom = left + stem + gap;
    fill(0, LAST, left, left + stem);
    arms.forEach((length, i) => fill(i * 3, i * 3 + 1, armsFrom, armsFrom + length * unit));
    x += (2.4 + Math.max(...arms)) * unit + 1.05 * unit;
  }
  const stemOfT = (x + columns) / 2 - stem / 2;
  fill(0, 1, x, columns);
  fill(2, LAST, stemOfT, stemOfT + stem);
  return rows;
}
