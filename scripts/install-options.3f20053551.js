// The Install section's two choices: with or without the Herdr app, and which tool the first prompt is for.
import { install } from '../data/install.6df8b01f6f.js';
import { tools } from '../data/tools.b881325e87.js';
import { restoreCopyButtons } from './copy-buttons.ebdb51e627.js';

export function startInstallOptions() {
  const section = document.querySelector('#install');
  const withApp = section.querySelector('#app');
  const tool = section.querySelector('#tool');

  function update() {
    restoreCopyButtons(section);
    section.querySelector('#commands').textContent = install.commands + (withApp.checked ? '' : install.withoutApp);
    section.querySelector('#first b').textContent = tool.value === tools.codex.name ? install.command.codex : install.command.usual;
  }

  withApp.addEventListener('change', update);
  tool.addEventListener('change', update);
  // A browser that goes back to the page can restore the choices without a change event.
  window.addEventListener('pageshow', update);
  update();
}
