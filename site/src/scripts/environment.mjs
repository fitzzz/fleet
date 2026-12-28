// What the drawings need to know about the page around them.
export const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

export const currentTheme = () => document.documentElement.dataset.theme;

export function onThemeChange(callback) {
  new MutationObserver(callback).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}

// Turns a size that suits 16 px text into one that suits the page's text, which grows on very wide screens.
export const scaleWithText = (size) => size * parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
