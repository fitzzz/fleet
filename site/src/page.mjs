// What the templates in src/sections/ show: the data modules, plus the few values worked out from them.
import { racers, ensemble } from './data/ensemble.mjs';
import { examples, examplesIntro, moreJobs } from './data/examples.mjs';
import { faq } from './data/faq.mjs';
import { hero, streamOfAgent, streams } from './data/hero.mjs';
import { howItWorks } from './data/how-it-works.mjs';
import { copying, install, installDialog } from './data/install.mjs';
import { buildAgents, largeBuild } from './data/large-build.mjs';
import { site, theme } from './data/site.mjs';
import { levels, toolIds, tools } from './data/tools.mjs';
import { cardDrawings } from './drawings/cards.mjs';
import { wires } from './drawings/wires.mjs';

// The inline style of a .tinted element: its colour in each theme (src/styles/base.css picks one).
const tint = ({ dark, light }) => `--tint-dark: ${color(dark)}; --tint-light: ${color(light)}`;
const color = (value) => (Array.isArray(value) ? `rgb(${value.join(' ')})` : value);

const toolList = toolIds.map((id) => ({ id, ...tools[id], shortName: tools[id].shortName ?? tools[id].name }));

const heroAgents = buildAgents.map((agent, i) => ({
  ...agent,
  level: largeBuild.level,
  logo: tools[agent.tool].logo,
  tint: tint(streams[streamOfAgent(i)].label),
}));

const roster = racers.map((racer) => ({
  ...racer,
  tint: tint(racer.pixels),
  meter: levels.map((_, i) => (i <= levels.indexOf(racer.level) ? 'on' : 'off')),
}));

const timelineRow = (agent) => ({
  ...agent,
  level: largeBuild.level,
  tint: tint(tools[agent.tool].pixels),
  description: `${agent.role}, ${agent.model} ${largeBuild.level}, ${agent.start} to ${agent.end} minutes`,
});

const timeline = {
  ...largeBuild,
  waves: largeBuild.waves.map((wave, i) => ({ label: `Wave ${i + 1}`, name: wave.name, agents: wave.agents.map(timelineRow) })),
  marks: [0, 1, 2, 3, 4].map((quarter) => `${quarter * largeBuild.minutes / 4}${quarter === 4 ? ' min' : ''}`),
};

const cards = moreJobs.map((job) => ({
  ...job,
  picture: cardDrawings[job.drawing],
  copyLabel: `${copying.copyPrompt} to ${job.title.toLowerCase()}`,
}));

export const pageValues = {
  site,
  theme,
  hero: { ...hero, agents: heroAgents, tools: toolList },
  ensemble: { ...ensemble, racers: roster },
  howItWorks: { ...howItWorks, tools: toolList },
  wires,
  examplesIntro,
  examples: examples.map((example, i) => ({ ...example, pressed: i === 0 })),
  firstExample: examples[0],
  largeBuild: timeline,
  moreJobs: cards,
  install,
  installDialog,
  copying,
  faq,
};
