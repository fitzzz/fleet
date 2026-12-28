// The drawings on the three cards under Examples. Their colours are the custom properties of each .art in
// src/styles/example-cards.css, so they follow the theme.
import { creature } from './creatures.mjs';

const ACCENT = 'var(--illustration)';

const repeat = (count, draw) => Array.from({ length: count }, (_, i) => draw(i)).join('\n');

const rect = (x, y, width, height, radius, fill, opacity = 1) =>
  `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${radius}" fill="${fill}" opacity="${opacity}"/>`;

// Every drawing sits on a soft glow and a field of dots that fades out towards the edges.
function card(name, content) {
  return `<svg viewBox="0 0 380 178" style="color: ${ACCENT}" fill="none">
  <defs>
    <radialGradient id="${name}-glow">
      <stop stop-color="${ACCENT}" stop-opacity=".18"/>
      <stop offset="1" stop-color="${ACCENT}" stop-opacity="0"/>
    </radialGradient>
    <pattern id="${name}-grid" width="12" height="12" patternUnits="userSpaceOnUse">
      <circle cx="6" cy="6" r=".85" fill="${ACCENT}" opacity=".24"/>
    </pattern>
    <radialGradient id="${name}-fade">
      <stop offset=".4" stop-color="white"/>
      <stop offset="1" stop-color="black"/>
    </radialGradient>
    <mask id="${name}-mask"><ellipse cx="190" cy="93" rx="205" ry="110" fill="url(#${name}-fade)"/></mask>
  </defs>
  <ellipse cx="190" cy="93" rx="194" ry="97" fill="url(#${name}-glow)"/>
  <g mask="url(#${name}-mask)">${rect(0, 0, 380, 178, 0, `url(#${name}-grid)`)}</g>
  ${content}
</svg>`;
}

// One line of a diff: the changed words in the line's own colour, the rest in grey.
const diffLine = (y, color, width) => [
  rect(145, y, width, 4, 2, color),
  rect(145 + width + 6, y, 28, 4, 2, 'var(--sample)', 0.6),
  rect(145 + width + 40, y, 19, 4, 2, color, 0.68),
].join('\n');

const review = `<g stroke="currentColor">
  <path stroke-dasharray="3 4" opacity=".65" d="M32 88h78m161 0h80"/>
  <rect x="106" y="42" width="168" height="100" rx="9" fill="var(--screen)" stroke-opacity=".6"/>
  <path d="M106 63h168" opacity=".26"/>
</g>
${repeat(3, (i) => rect(117 + i * 8, 51, 4, 4, 2, 'currentColor', 0.8))}
${rect(117, 74, 145, 22, 3, '#ff816b', 0.14)}
${rect(117, 101, 145, 22, 3, '#7bffb1', 0.12)}
<path d="M125 85h10" stroke="var(--minus)" stroke-width="2"/>
<path d="M125 112h10m-5-5v10" stroke="var(--plus)" stroke-width="2"/>
${diffLine(83, 'var(--minus)', 16)}
${diffLine(110, 'var(--plus)', 34)}
${creature('scout', 75, 65, 44)}
${creature('ghost', 260, 109, 42)}`;

const design = `<g transform="rotate(-9 145 87)">
  <rect x="78" y="45" width="149" height="98" rx="10" fill="var(--screen)" stroke="#9862c5"/>
  ${rect(89, 55, 127, 14, 4, '#d093ff', 0.2)}
  ${rect(90, 77, 51, 55, 5, '#cc93ff', 0.74)}
  ${rect(149, 78, 50, 7, 2, 'var(--wireframe)', 0.72)}
  ${repeat(3, (i) => rect(149, 92 + i * 8, 62, 3, 1, '#d19aff', 0.35))}
</g>
<g transform="rotate(8 224 88)">
  <rect x="162" y="49" width="140" height="97" rx="10" fill="var(--screen)" stroke="#d29aff"/>
  ${rect(174, 61, 116, 73, 5, '#c688ff', 0.13)}
  <path d="M175 106V85C194 85 196 70 213 77S246 114 263 103 275 84 289 87V125H175Z" fill="#ae83eb" opacity=".38"/>
  ${rect(182, 92, 55, 6, 2, 'var(--wireframe)')}
  ${rect(182, 104, 74, 3, 1, 'var(--wireframe)', 0.7)}
  ${rect(182, 115, 22, 8, 3, 'var(--wireframe)')}
</g>
${creature('beetle', 144, 27, 43)}
${creature('mouse', 269, 100, 42)}`;

// The sound track of the recording: played up to the playhead, faint after it.
function soundBar(i) {
  const reach = Math.round((Math.sin(i * 1.46) * 0.64 + 1.08) * (Math.cos(i * 0.58) * 0.45 + 0.68) * 11) + 1;
  return rect(76 + i * 4.6, 98 - reach, 2.7, 2 * reach, 1.35, 'currentColor', i < 29 ? 0.95 : 0.49);
}

const video = `<rect x="66" y="65" width="248" height="66" rx="8" fill="var(--screen)" stroke="#75bbff" stroke-opacity=".58"/>
${repeat(50, soundBar)}
<path d="M205 53v88M201 53h8l-4 5z" stroke="var(--playhead)" stroke-width="2" fill="var(--playhead)"/>
${repeat(3, (i) => rect(74 + i * 41, 137, i === 2 ? 32 : 38, 4, 2, 'currentColor', 0.63))}
${creature('cat', 83, 36, 44)}
${creature('crab', 266, 111, 42)}`;

export const cardDrawings = {
  review: card('review', review),
  design: card('design', design),
  video: card('video', video),
};
