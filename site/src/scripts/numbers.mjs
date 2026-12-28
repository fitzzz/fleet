export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

// From 0 to 1 with a soft start and end.
export const smooth = (value) => (value <= 0 ? 0 : value >= 1 ? 1 : value * value * (3 - 2 * value));

// How far something is that starts at a time and takes so long, from 0 to 1.
export const during = (time, start, duration) => clamp((time - start) / duration, 0, 1);

export const between = (time, start, end) => during(time, start, end - start);
