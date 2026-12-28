// "Give your agent a job": the five examples play one after the other until the visitor picks one or moves the timeline.
import { examples } from '../../data/examples.1faa7aa90c.js';
import { install } from '../../data/install.6df8b01f6f.js';
import { restoreCopyButtons } from '../copy-buttons.ebdb51e627.js';
import { reducedMotion } from '../environment.db209c7391.js';
import { clamp } from '../numbers.0faecc3abb.js';
import { addScene, wakeScenes } from '../scenes.db6d329302.js';
import { HandoffPicture } from './handoff-picture.22af44f693.js';
import { Timeline } from './timeline.032c575f28.js';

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
    const { title, intro, prompt, timeline } = this.example;
    this.buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
    this.find('#example-title').textContent = title;
    this.find('#explain').textContent = intro;
    this.find('#ask').textContent = `${install.command.usual} ${prompt}`;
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
