#!/usr/bin/env node
// One engine taking a run's lock, in its own process, as takeLock runs in a real engine. It can stop
// just before its nth file call on the run folder and wait there, or die there, so a test can put another
// engine into any gap with no help from timing. Nothing in src/ knows about this.
// lock-contender.mjs <runDir> <run|pause|crash> <n> <goFile>
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const [runDir, mode, stopAt, goFile] = process.argv.slice(2);
const say = (line) => fs.writeSync(1, `${line}\n`);
const nap = new Int32Array(new SharedArrayBuffer(4));
const realExists = fs.existsSync;
let calls = 0;

function point() {
  calls++;
  if (calls !== Number(stopAt)) return;
  if (mode === 'crash') {
    say('crashed');
    process.kill(process.pid, 'SIGKILL');
  }
  if (mode === 'pause') {
    say('paused');
    while (!realExists(goFile)) Atomics.wait(nap, 0, 0, 2);
  }
}

// takeLock is synchronous, so these are the only places another engine can get in.
for (const name of ['openSync', 'closeSync', 'writeSync', 'writeFileSync', 'linkSync', 'renameSync', 'unlinkSync', 'rmSync', 'readFileSync', 'statSync', 'existsSync']) {
  const real = fs[name];
  fs[name] = (...args) => {
    if (typeof args[0] === 'number' ? args[0] > 2 : String(args[0]).startsWith(runDir)) point();
    return real(...args);
  };
}
syncBuiltinESMExports();

const { takeLock } = await import('../src/state.mjs');
let word = 'won';
try {
  takeLock(runDir);
} catch (e) {
  word = `refused ${e.message}`;
}
say(`calls ${calls}`);
say(word);
// A winner holds the lock for as long as it lives, as an engine does. The test kills it.
setInterval(() => {}, 1000);
