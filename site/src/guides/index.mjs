// The guides, in the order the footer lists them. Each has a folder here with its name in the address: page.mjs has its
// title and the like, page.html its text, and the other files are the code it shows. A file that ends in .part.js is a
// piece of a workflow; every other .js file is a whole one.
import { page as together } from './claude-code-and-codex/page.mjs';
import { page as worktrees } from './git-worktrees/page.mjs';
import { page as recovery } from './recovery-and-resume/page.mjs';
import { page as tools } from './tools/page.mjs';
import { page as ultracode } from './ultracode-across-models/page.mjs';
import { page as patterns } from './workflow-patterns/page.mjs';

export const guides = {
  'ultracode-across-models': ultracode,
  'claude-code-and-codex': together,
  'git-worktrees': worktrees,
  'workflow-patterns': patterns,
  'recovery-and-resume': recovery,
  tools,
};
