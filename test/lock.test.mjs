// The run lock, with real processes as the engines. Each one can be stopped just before any of its file
// calls, so every gap is tried on purpose and none of this depends on timing.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const CONTENDER = join(import.meta.dirname, 'lock-contender.mjs');
const root = mkdtempSync(join(process.env.SWARM_TEST_ROOT ?? tmpdir(), 'lock'));
const started = new Set();
after(() => {
  // A failed check leaves its engines holding on, and this file would never end.
  for (const child of started) child.kill('SIGKILL');
  rmSync(root, { recursive: true, force: true });
});
let serial = 0;

function contender(runDir, mode = 'run', at = 0) {
  const goFile = join(root, `go${serial++}`);
  const child = spawn(process.execPath, [CONTENDER, runDir, mode, String(at), goFile], { stdio: ['ignore', 'pipe', 'inherit'] });
  started.add(child);
  const lines = [];
  const waiters = [];
  let exited = false;
  const check = () => {
    for (const w of [...waiters]) {
      const line = lines.find((l) => w.pattern.test(l));
      if (line || exited) {
        waiters.splice(waiters.indexOf(w), 1);
        w.done(line ?? null);
      }
    }
  };
  let partial = '';
  child.stdout.on('data', (chunk) => {
    partial += chunk;
    const pieces = partial.split('\n');
    partial = pieces.pop();
    lines.push(...pieces);
    check();
  });
  child.on('exit', () => {
    exited = true;
    check();
  });
  const line = (pattern) => new Promise((done) => {
    waiters.push({ pattern, done });
    check();
  });
  return {
    pid: child.pid,
    // Where it stopped, or that it finished before reaching that call.
    stopped: () => line(/^(paused|crashed|won|refused)/),
    outcome: async () => (await line(/^(won|refused|crashed)/))?.split(' ')[0] ?? 'gone',
    calls: async () => Number((await line(/^calls /)).split(' ')[1]),
    go: () => writeFileSync(goFile, ''),
    gone: () => new Promise((done) => {
      if (exited) return done();
      child.once('exit', done);
      child.kill('SIGKILL');
    }),
  };
}

const newRun = () => {
  const dir = join(root, `run${serial++}`);
  mkdirSync(dir);
  return dir;
};
const lockOf = (dir) => JSON.parse(readFileSync(join(dir, 'lock'), 'utf8'));

// What a dead engine can leave: its full lock, or, from before locks appeared whole, an empty one.
const DEAD = JSON.stringify({ pid: 2 ** 22 + 1, start: 'gone', at: 1 });
const STARTS = {
  'no lock': () => {},
  'a dead engine\'s lock': (dir) => writeFileSync(join(dir, 'lock'), DEAD),
  'an empty lock left behind': (dir) => writeFileSync(join(dir, 'lock'), ''),
};

// How many file calls one engine makes from this start, with nobody in its way.
async function callsFrom(start) {
  const dir = newRun();
  start(dir);
  const alone = contender(dir);
  assert.equal(await alone.outcome(), 'won');
  const calls = await alone.calls();
  await alone.gone();
  return calls;
}

// Runs jobs at most a few at a time: every one is two or three node processes.
async function inBatches(jobs, size = 8) {
  for (let i = 0; i < jobs.length; i += size) await Promise.all(jobs.slice(i, i + size).map((job) => job()));
}

for (const [name, start] of Object.entries(STARTS)) {
  test(`${name}: an engine stopped at any point never lets a second one win too`, async () => {
    const total = await callsFrom(start);
    const jobs = [];
    for (let at = 1; at <= total; at++) {
      jobs.push(async () => {
        const dir = newRun();
        start(dir);
        const first = contender(dir, 'pause', at);
        await first.stopped();
        const second = contender(dir);
        const secondOutcome = await second.outcome();
        first.go();
        const firstOutcome = await first.outcome();
        const winners = [[first, firstOutcome], [second, secondOutcome]].filter(([, word]) => word === 'won');
        assert.equal(winners.length, 1, `first stopped before call ${at} of ${total}: first ${firstOutcome}, second ${secondOutcome}`);
        assert.equal(lockOf(dir).pid, winners[0][0].pid, `the lock names the winner, stopped before call ${at}`);
        await Promise.all([first.gone(), second.gone()]);
      });
    }
    await inBatches(jobs);
  });

  test(`${name}: two engines stopped at any two points, the first to go on and then the other, give one winner`, async () => {
    const total = await callsFrom(start);
    const jobs = [];
    for (let a = 1; a <= total; a++) {
      for (let b = 1; b <= total; b++) {
        jobs.push(async () => {
          const dir = newRun();
          start(dir);
          const first = contender(dir, 'pause', a);
          await first.stopped();
          const second = contender(dir, 'pause', b);
          await second.stopped();
          first.go();
          const firstOutcome = await first.outcome();
          second.go();
          const secondOutcome = await second.outcome();
          const winners = [[first, firstOutcome], [second, secondOutcome]].filter(([, word]) => word === 'won');
          assert.equal(winners.length, 1, `stopped before calls ${a} and ${b} of ${total}: first ${firstOutcome}, second ${secondOutcome}`);
          assert.equal(lockOf(dir).pid, winners[0][0].pid);
          await Promise.all([first.gone(), second.gone()]);
        });
      }
    }
    await inBatches(jobs);
  });

  test(`${name}: an engine that dies at any point does not block the next, and only one then wins`, async () => {
    const total = await callsFrom(start);
    const jobs = [];
    for (let at = 1; at <= total; at++) {
      jobs.push(async () => {
        const dir = newRun();
        start(dir);
        const dying = contender(dir, 'crash', at);
        await dying.stopped();
        await dying.gone();
        const next = contender(dir);
        assert.equal(await next.outcome(), 'won', `after a death before call ${at} of ${total}`);
        assert.equal(lockOf(dir).pid, next.pid);
        const third = contender(dir);
        assert.equal(await third.outcome(), 'refused', `after a death before call ${at} of ${total}`);
        await Promise.all([next.gone(), third.gone()]);
      });
    }
    await inBatches(jobs);
  });
}

test('a lock appears with its content: no moment shows an engine an empty one', async () => {
  const total = await callsFrom(STARTS['no lock']);
  for (let at = 1; at <= total; at++) {
    const dir = newRun();
    const engine = contender(dir, 'pause', at);
    await engine.stopped();
    if (existsSync(join(dir, 'lock'))) assert.equal(lockOf(dir).pid, engine.pid, `stopped before call ${at}`);
    await engine.gone();
  }
});

test('a live engine keeps its lock, and it can be taken once that engine is dead', async () => {
  const dir = newRun();
  const owner = contender(dir);
  assert.equal(await owner.outcome(), 'won');
  const second = contender(dir);
  assert.equal(await second.outcome(), 'refused');
  assert.equal(lockOf(dir).pid, owner.pid);
  await Promise.all([owner.gone(), second.gone()]);
  const next = contender(dir);
  assert.equal(await next.outcome(), 'won');
  assert.equal(lockOf(dir).pid, next.pid);
  await next.gone();
});

test('a clean release lets the next engine in, and leaves nothing of the lock behind', async () => {
  const { takeLock, releaseLock } = await import('../src/state.mjs');
  const dir = newRun();
  takeLock(dir);
  assert.equal(lockOf(dir).pid, process.pid);
  assert.throws(() => takeLock(dir), /locked by a live engine/);
  releaseLock(dir);
  assert.deepEqual(readdirSync(dir), []);
  takeLock(dir);
  releaseLock(dir);
  assert.deepEqual(readdirSync(dir), []);
});

// The watcher of an engine that was SIGKILLed removes its lock, and only that one.
test('a dead engine\'s lock is released by its watcher, and no other engine\'s lock is', async () => {
  const { releaseDeadLock, takeLock } = await import('../src/state.mjs');
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  const dir = newRun();
  writeFileSync(join(dir, 'lock'), JSON.stringify({ pid: dead, start: null, at: Date.now() }));
  releaseDeadLock(dir, dead + 1);
  assert.equal(lockOf(dir).pid, dead, 'another engine\'s lock stays');
  releaseDeadLock(dir, dead);
  assert.deepEqual(readdirSync(dir), []);

  takeLock(dir);
  releaseDeadLock(dir, process.pid);
  assert.equal(lockOf(dir).pid, process.pid, 'a live engine keeps its lock');
});
