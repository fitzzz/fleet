// The lines between the rows of the "How it works" picture, drawn 600 wide with a tool every 150.
import { toolIds } from '../data/tools.mjs';

const MIDDLE = 300;
const toolX = (i) => 75 + i * 150;
const neighbour = (i) => (i % 2 ? i - 1 : i + 1);

const wiresFor = (path) => toolIds.map((tool, i) => ({ tool, path: path(i) }));

export const wires = {
  toTools: wiresFor((i) => `M${MIDDLE} 0C${MIDDLE} 34 ${toolX(i)} 18 ${toolX(i)} 58`),
  toNeighbours: wiresFor((i) => `M${toolX(i)} 0C${toolX(i)} 36 ${toolX(neighbour(i))} 14 ${toolX(neighbour(i))} 50`),
  toReport: wiresFor((i) => `M${toolX(i)} 0C${toolX(i)} 40 ${MIDDLE} 24 ${MIDDLE} 58`),
};
