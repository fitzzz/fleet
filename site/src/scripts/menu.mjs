// The bar at the top: its phone menu, and its background once the page has scrolled.
export function startHeader() {
  startMenu();
  const header = document.querySelector('header');
  const update = () => header.classList.toggle('scrolled', window.scrollY > 12);
  window.addEventListener('scroll', update, { passive: true });
  update();
}

function startMenu() {
  const button = document.querySelector('.menu-toggle');
  const menu = document.querySelector('#main-nav');
  const isOpen = () => menu.classList.contains('open');

  function setOpen(open) {
    menu.classList.toggle('open', open);
    button.setAttribute('aria-expanded', String(open));
    if (open) menu.querySelector('a').focus();
  }

  button.addEventListener('click', () => setOpen(!isOpen()));
  document.addEventListener('click', ({ target }) => {
    if (!button.contains(target)) setOpen(false);
  });
  document.addEventListener('focusin', ({ target }) => {
    if (!menu.contains(target) && !button.contains(target)) setOpen(false);
  });
  document.addEventListener('keydown', ({ key }) => {
    if (key !== 'Escape' || !isOpen()) return;
    setOpen(false);
    button.focus();
  });
}
