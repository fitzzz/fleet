// The copy buttons. data-copy names the element whose text a button copies, and data-copied is what is said then when it
// isn't a prompt.
import { copying as words } from '../data/install.mjs';

const CONFIRM_FOR = 2100;
const TOAST_FOR = 2400;
const restorers = new Map();

export function startCopyButtons() {
  for (const button of document.querySelectorAll('.copy')) startCopyButton(button);
}

// Puts the buttons in a part of the page back to "Copy" at once, because what they copy has changed.
export function restoreCopyButtons(container) {
  for (const [button, restore] of restorers) if (container.contains(button)) restore();
}

function startCopyButton(button) {
  const label = button.querySelector('span');
  const originalLabel = label?.textContent;
  let timer;

  function show(copied) {
    clearTimeout(timer);
    button.classList.toggle('copied', copied);
    button.querySelector('use').setAttribute('href', copied ? '#check' : '#copy');
    if (label) label.textContent = copied ? words.copied : originalLabel;
  }

  restorers.set(button, () => show(false));
  button.addEventListener('click', async () => {
    const source = document.getElementById(button.dataset.copy);
    if (!await copyText(source)) {
      showToast(words.selected);
      return;
    }
    show(true);
    if (!document.querySelector('dialog[open]')) showToast(button.dataset.copied ?? words.promptCopied);
    timer = setTimeout(show, CONFIRM_FOR, false);
  });
}

async function copyText(source) {
  try {
    await navigator.clipboard.writeText(source.textContent);
    return true;
  } catch {
    return copySelection(source);
  }
}

// The older way, for browsers that refuse the clipboard. When it fails too, the text stays selected.
function copySelection(source) {
  const selection = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(source);
  selection.removeAllRanges();
  selection.addRange(range);
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {}
  if (copied) selection.removeAllRanges();
  return copied;
}

let toastTimer;
function showToast(text) {
  const toast = document.querySelector('.toast');
  clearTimeout(toastTimer);
  toast.textContent = text;
  toast.classList.add('on');
  toastTimer = setTimeout(() => {
    toast.classList.remove('on');
    toast.textContent = '';
  }, TOAST_FOR);
}
