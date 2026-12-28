// One clock for the drawings below the hero. A scene moves only while it is on screen, and every scene stops while the
// tab is hidden or the install dialog is open. A scene has:
//   layout()          measures the page again, after a change of size or theme
//   render(seconds)   moves on by that much time and draws; 0 draws the same moment again
//   isPlaying()       whether it wants to move at all
//   motionChanged()   optional: the visitor switched reduced motion on or off
import { onThemeChange, reducedMotion } from './environment.db209c7391.js';

const FRAME = 1000 / 36;
const LONGEST_STEP = 0.12;
const scenes = new Map();
let frame = 0;
let last = 0;

const isHalted = () => document.hidden || document.querySelector('dialog[open]') !== null;
const moving = () => [...scenes.values()].filter((scene) => scene.visible && scene.isPlaying());

const visibility = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) scenes.get(target).visible = isIntersecting;
  wakeScenes();
});

export function addScene(element, scene) {
  const redraw = () => {
    if (!element.clientWidth || !element.clientHeight) return;
    scene.layout();
    scene.render(0);
  };
  scenes.set(element, scene);
  visibility.observe(element);
  new ResizeObserver(redraw).observe(element);
  onThemeChange(redraw);
  redraw();
}

export function wakeScenes() {
  if (frame || isHalted() || !moving().length) return;
  last = performance.now();
  frame = requestAnimationFrame(tick);
}

function tick(now) {
  frame = 0;
  if (isHalted()) return;
  if (now - last >= FRAME) {
    const seconds = Math.min((now - last) / 1000, LONGEST_STEP);
    for (const scene of moving()) scene.render(seconds);
    last = now;
  }
  if (moving().length) frame = requestAnimationFrame(tick);
}

reducedMotion.addEventListener('change', () => {
  for (const scene of scenes.values()) {
    scene.motionChanged?.();
    scene.render(0);
  }
  wakeScenes();
});
document.addEventListener('visibilitychange', wakeScenes);
for (const dialog of document.querySelectorAll('dialog')) dialog.addEventListener('close', wakeScenes);
