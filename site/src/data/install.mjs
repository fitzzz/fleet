// The Install section, the install dialog and what the copy buttons say.
import { repository } from './site.mjs';
import { toolIds, tools } from './tools.mjs';

const clone = `git clone ${repository}.git`;

export const install = {
  kicker: 'Get started',
  title: 'Install Fleet.',
  requirements: 'You\'ll need Node.js 22 or later, npm, Git, <a class="keep" href="https://herdr.dev" target="_blank" rel="noopener">herdr-core</a> and at least one supported agent tool. Works on Linux and macOS.',
  following: 'Use the Herdr app to see a run under your agent\'s terminal, or follow it with <code class="keep">fleet watch &lt;run&gt;</code>.',
  terminal: 'Run in your terminal',
  withApp: 'With Herdr app',
  commands: [clone, 'cd fleet', './install.sh'].join('\n'),
  withoutApp: ' --no-app',
  copyCommands: 'Copy install commands',
  firstRun: 'Try your first run',
  chooseTool: 'Choose your agent tool',
  toolNames: toolIds.map((id) => tools[id].name),
  // What starts Fleet in every tool, and in Codex.
  command: { usual: '/fleet', codex: '$fleet' },
  firstPrompt: 'review my last commit <span class="keep">from three angles</span>',
  copyFirstPrompt: 'Copy first prompt',
};

const oneLine = `${clone} && fleet/install.sh`;

export const installDialog = {
  title: 'Install Fleet',
  close: 'Close install dialog',
  methods: 'Install method',
  terminal: { tab: 'Terminal', command: oneLine, hint: 'Paste into your terminal on Linux or macOS.' },
  agent: { tab: 'Ask your agent', command: `Install Fleet on this computer. Run ${oneLine}`, hint: 'Paste into your agent on Linux or macOS.' },
};

export const copying = {
  copy: 'Copy',
  copyPrompt: 'Copy prompt',
  copied: 'Copied',
  promptCopied: 'Prompt copied',
  commandsCopied: 'Commands copied',
  copyCode: 'Copy code',
  codeCopied: 'Code copied',
  selected: 'Text selected. Use Copy to save it.',
};
