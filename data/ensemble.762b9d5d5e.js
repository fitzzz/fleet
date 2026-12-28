// "Mix models in one run": the eight agents that race to spell FLEET, one row of the word each.
// `pixels` is the colour of the agent's row in each theme, as red, green and blue.
import { toolIds } from './tools.b881325e87.js';

export const racers = [
  { model: 'Claude Fable 5.2', tool: 'claude', level: 'xhigh', pixels: { dark: [255, 130, 41], light: [233, 88, 8] } },
  { model: 'Claude Opus 5.6', tool: 'claude', level: 'xhigh', pixels: { dark: [255, 171, 57], light: [240, 138, 5] } },
  { model: 'GPT-6.3 Astra', tool: 'codex', level: 'xhigh', pixels: { dark: [255, 96, 99], light: [225, 50, 65] } },
  { model: 'Gemini 4 Neon', tool: 'agy', level: 'xhigh', pixels: { dark: [255, 75, 144], light: [232, 22, 111] } },
  { model: 'Gemini 4 Carbon', tool: 'agy', level: 'high', pixels: { dark: [207, 110, 255], light: [170, 45, 215] } },
  { model: 'GPT-6.2 Sol', tool: 'codex', level: 'high', pixels: { dark: [155, 119, 255], light: [111, 62, 238] } },
  { model: 'Muse Wonder 1.0', tool: 'muse', level: 'high', pixels: { dark: [71, 163, 255], light: [29, 108, 228] } },
  { model: 'Gemini 4 Neon', tool: 'agy', level: 'xhigh', pixels: { dark: [43, 212, 242], light: [6, 154, 198] } },
];

export const ensemble = {
  kicker: 'The ensemble',
  title: 'Mix models in one run.',
  intro: 'Each agent can use its own model and reasoning level.',
  rosterDescription: 'Eight models and reasoning levels',
  raceDescription: 'Each agent draws one colored band of pixels. Together they spell Fleet.',
  agentCount: `${racers.length} agents`,
  toolCount: `${toolIds.length} tools`,
};
