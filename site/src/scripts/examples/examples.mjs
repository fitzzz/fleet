// "Give your agent a job": the five examples play one after the other until the visitor picks one or moves the timeline.
import { examples } from '../../data/examples.mjs';
import { restoreCopyButtons } from '../copy-buttons.mjs';
import { reducedMotion } from '../environment.mjs';
import { clamp } from '../numbers.mjs';
import { addScene, wakeScenes } from '../scenes.mjs';
import { HandoffPicture } from './handoff-picture.mjs';
import { Timeline } from './timeline.mjs';

// Seconds an example rests on its result before the next one starts.
const HOLD = 5;

export function startExamples() {
  const player = new ExamplePlayer();
  player.listen();
  player.show(0);
  addScene(player.illustration, player);
  player.watch();
}

class ExamplePlayer {
  panel = document.querySelector('.examples-panel');
  buttons = [...this.panel.querySelectorAll('.picker button')];
  // The words of every example are in the page: what is asked above the picture, and the prompt under it.
  words = ['.request', '.example-foot'].map((selector) => [...this.panel.querySelectorAll(selector)]);
  illustration = this.find('.illustration');
  slider = this.find('#scrub');
  narration = this.find('#narration');
  handoff = new HandoffPicture(this.find('#handoff'));
  timeline = new Timeline(this.find('.timeline'), this.find('#elapsed'));
  onScreen = false;
  playing = false;
  // Goes to the next example by itself, until the visitor takes over.
  automatic = true;

  find(selector) {
    return this.panel.querySelector(selector);
  }

  listen() {
    this.buttons.forEach((button, i) => button.addEventListener('click', () => {
      this.automatic = false;
      this.show(i);
      wakeScenes();
    }));
    const seek = () => this.seek(Number(this.slider.value));
    this.slider.addEventListener('pointerdown', seek);
    this.slider.addEventListener('input', seek);
    this.slider.addEventListener('keydown', (event) => this.pressKey(event));
  }

  watch() {
    new IntersectionObserver(([entry]) => {
      this.onScreen = entry.intersectionRatio >= 0.32;
      if (this.onScreen) wakeScenes();
    }, { threshold: [0, 0.32] }).observe(this.illustration);
  }

  show(index) {
    this.index = index;
    this.example = examples[index];
    const { timeline } = this.example;
    this.buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
    for (const parts of this.words) parts.forEach((part, i) => { part.hidden = i !== index; });
    restoreCopyButtons(this.panel);
    this.picture = timeline ? this.timeline : this.handoff;
    this.timeline.setHidden(!timeline);
    this.handoff.setHidden(Boolean(timeline));
    this.playing = !reducedMotion.matches;
    this.time = this.playing ? 0 : this.picture.duration;
    this.layout();
    this.render(0);
  }

  seek(minute) {
    this.automatic = false;
    this.playing = false;
    this.time = clamp(minute / this.timeline.minutes, 0, 1) * this.timeline.duration;
    this.render(0);
  }

  pressKey(event) {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (event.key !== ' ' && !step) return;
    event.preventDefault();
    if (step) {
      this.seek(Number(this.slider.value) + step);
      return;
    }
    this.playing = !this.playing;
    this.render(0);
    wakeScenes();
  }

  isPlaying() {
    return this.playing && this.onScreen;
  }

  motionChanged() {
    const { duration } = this.picture;
    this.playing = !reducedMotion.matches;
    if (!this.playing) this.time = duration;
    else if (this.time === duration) this.time = 0;
  }

  layout() {
    this.picture.layout(this.example);
  }

  render(seconds) {
    const { duration } = this.picture;
    const before = this.time;
    const cycling = this.automatic && !reducedMotion.matches;
    if (this.playing && this.onScreen) this.time += seconds;
    if (cycling && this.time >= duration + HOLD) {
      this.show((this.index + 1) % examples.length);
      return;
    }
    if (!cycling && this.time >= duration) {
      this.time = duration;
      this.playing = false;
    }
    this.buttons[this.index].style.setProperty('--remaining', cycling ? 1 - this.time / (duration + HOLD) : 1);
    // The result stands still while it rests, so there is nothing new to draw.
    if (seconds && before >= duration) return;
    const note = this.picture.render(Math.min(this.time, duration), this.example);
    if (this.narration.textContent !== note) this.narration.textContent = note;
  }
}
