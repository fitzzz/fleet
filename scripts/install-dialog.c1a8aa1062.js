// The install dialog and its two tabs: the command itself, or a prompt that has an agent run it.
import { installDialog as words } from '../data/install.6df8b01f6f.js';
import { restoreCopyButtons } from './copy-buttons.ebdb51e627.js';

export function startInstallDialog() {
  const dialog = document.querySelector('#install-dialog');
  const tabs = [...dialog.querySelectorAll('[role=tab]')];

  function showTab(chosen) {
    tabs.forEach((tab, i) => {
      tab.tabIndex = i === chosen ? 0 : -1;
      tab.setAttribute('aria-selected', String(i === chosen));
    });
    const { command, hint } = chosen === 0 ? words.terminal : words.agent;
    dialog.querySelector('#install-pane').setAttribute('aria-labelledby', tabs[chosen].id);
    dialog.querySelector('#install-command').textContent = command;
    dialog.querySelector('.install-end p').textContent = hint;
    restoreCopyButtons(dialog);
  }

  for (const button of document.querySelectorAll('[data-open-install]')) {
    button.addEventListener('click', () => {
      showTab(0);
      dialog.showModal();
      tabs[0].focus();
    });
  }
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => showTab(i));
    tab.addEventListener('keydown', (event) => {
      const next = { ArrowLeft: 1 - i, ArrowRight: 1 - i, Home: 0, End: 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      showTab(next);
      tabs[next].focus();
    });
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog && isOutside(event, dialog.getBoundingClientRect())) dialog.close();
  });
}

// A click on the backdrop is reported on the dialog itself.
const isOutside = ({ clientX, clientY }, box) =>
  clientX < box.left || clientX > box.right || clientY < box.top || clientY > box.bottom;
