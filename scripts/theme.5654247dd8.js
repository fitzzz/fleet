// The light and dark themes: the visitor's own choice, or the system's until they make one.
import { theme as settings } from '../data/site.2804b00ace.js';

// The build also copies this function into the page's head, so it can use nothing but its arguments and the browser.
export function showTheme({ storageKey, background }, choice) {
  if (!choice) {
    try {
      choice = localStorage.getItem(storageKey);
    } catch {} // storage can be blocked
  }
  const systemIsDark = matchMedia('(prefers-color-scheme: dark)').matches;
  const theme = choice === 'dark' || (choice !== 'light' && systemIsDark) ? 'dark' : 'light';
  document.documentElement.dataset.theme = theme;
  document.querySelector('[name="theme-color"]').content = background[theme];
  return theme;
}

export function startThemeSwitch() {
  const button = document.querySelector('#theme');
  let choice;

  function update() {
    const theme = showTheme(settings, choice);
    button.setAttribute('aria-checked', String(theme === 'dark'));
    button.title = settings.switchTo[theme === 'dark' ? 'light' : 'dark'];
  }

  button.addEventListener('click', () => {
    choice = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    update();
    try {
      localStorage.setItem(settings.storageKey, choice);
    } catch {} // the choice then lasts until the page is closed
  });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', update);
  update();
}
