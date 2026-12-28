// The four agent tools. `logo` is the product's logo and `mark` the simpler sign used in "How it works".
// `pixels` is the colour of the tool's pixels in each theme, as red, green and blue.
export const tools = {
  claude: {
    name: 'Claude Code',
    logo: './logos/claude.svg',
    mark: './logos/claude-code.svg',
    pixels: { dark: [255, 140, 52], light: [240, 106, 7] },
  },
  codex: {
    name: 'Codex',
    logo: './logos/codex.svg',
    mark: './logos/codex.svg',
    pixels: { dark: [255, 82, 126], light: [232, 34, 96] },
  },
  agy: {
    name: 'Antigravity CLI',
    shortName: 'Antigravity',
    logo: './logos/antigravity.svg',
    mark: './logos/antigravity.svg',
    pixels: { dark: [167, 119, 255], light: [115, 60, 218] },
  },
  muse: {
    name: 'Muse Code',
    logo: './logos/muse-code.svg',
    mark: './logos/meta.svg',
    pixels: { dark: [69, 180, 255], light: [18, 131, 219] },
  },
};

export const toolIds = Object.keys(tools);

// Reasoning levels, from the quickest to the most thorough.
export const levels = ['low', 'medium', 'high', 'xhigh', 'max'];
