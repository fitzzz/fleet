// The home page's title and description in search results, and what a link preview of it shows instead: the approved
// headline and tagline.
import { headline, tagline } from './hero.mjs';

const words = `${headline.start} ${headline.end}`;

export const home = {
  title: 'Run Claude Code and Codex agents in parallel | Fleet',
  description: 'Give your agent one big task. Fleet runs Claude Code, Codex, Antigravity CLI and Muse Code side by side on Linux and returns one answer to your terminal.',
  preview: { title: `Fleet | ${words}`, description: tagline },
};
