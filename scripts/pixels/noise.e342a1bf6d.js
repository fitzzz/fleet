// Random-looking numbers that are the same on every visit, so a still frame is always the same picture.
const SIZE = 65536;
const table = new Float32Array(SIZE);

let state = 0x2f6e2b1;
for (let i = 0; i < SIZE; i++) {
  state = (state + 0x6d2b79f5) | 0;
  let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
  mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
  table[i] = ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
}

// A number from 0 to 1 for a pair of whole numbers.
export const noise = (x, y) => table[((x | 0) * 7919 + (y | 0) * 104729) & (SIZE - 1)];

// The same, but gliding from one whole x to the next.
export function smoothNoise(x, y) {
  const whole = Math.floor(x);
  const part = x - whole;
  const share = part * part * (3 - 2 * part);
  return noise(whole, y) * (1 - share) + noise(whole + 1, y) * share;
}
