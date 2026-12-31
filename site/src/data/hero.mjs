// The opening section: its words, and the colours of the eight streams of light.
import { largeBuild } from './large-build.mjs';

export const headline = { start: 'Command a', end: 'Fleet of agents.' };
export const tagline = 'Unleash multiple models across reasoning levels. It\'s Claude Ultracode across harnesses in Herdr.';

export const hero = {
  headline,
  tagline,
  installButton: 'Install Fleet',
  repositoryButton: 'GitHub Repo',
  builtFor: { before: 'Built for', omarchy: 'Omarchy', href: 'https://omarchy.org', linux: 'Linux', and: 'and', mac: 'macOS' },
  prompt: largeBuild.request,
  pictureDescription: 'Eight agents add live editing to shared notes.',
  chip: { description: 'Fleet via Herdr', via: 'via', host: 'Herdr' },
  worksWith: 'Works with',
  toolsDescription: 'Supported tools',
};

// Four streams run down the left side and four down the right. `label` colours the agent's model name in each theme,
// and `light` is the stream itself, as red, green and blue.
export const streams = [
  { label: { dark: '#ffac66', light: '#a6450c' }, light: { dark: [255, 123, 48], light: [231, 86, 6] } },
  { label: { dark: '#ff808e', light: '#b62149' }, light: { dark: [255, 65, 105], light: [243, 47, 105] } },
  { label: { dark: '#bc96ff', light: '#6934ba' }, light: { dark: [166, 81, 255], light: [130, 62, 246] } },
  { label: { dark: '#69c5ff', light: '#1259ab' }, light: { dark: [46, 151, 255], light: [5, 109, 220] } },
  { label: { dark: '#ffbd6b', light: '#a0460c' }, light: { dark: [255, 145, 46], light: [239, 112, 1] } },
  { label: { dark: '#ff7d9f', light: '#b6224c' }, light: { dark: [255, 64, 127], light: [241, 45, 118] } },
  { label: { dark: '#ae94ff', light: '#6734c3' }, light: { dark: [132, 97, 255], light: [109, 71, 245] } },
  { label: { dark: '#62dbef', light: '#096581' }, light: { dark: [39, 188, 251], light: [0, 137, 191] } },
];

// The agents are listed in pairs, one on each side, while the streams run down one side and then the other.
export const streamOfAgent = (index) => (index % 2) * 4 + Math.floor(index / 2);
