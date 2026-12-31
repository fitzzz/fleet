#!/usr/bin/env node
// node test/mac-check.mjs, on a Mac: whether macOS still answers what src/platform/macos.mjs asks of it, one line a check. It
// starts no agent and writes only in a temporary folder, so it can be run after a macOS update. Exits 1 when a check fails.
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, constants, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import * as platform from '../src/platform/macos.mjs';
import { READ_ONLY_SHELL, readOnlyEnv, readOnlyProblem } from '../src/runners/read-only.mjs';

if (process.platform !== 'darwin') {
  console.error('mac-check: this is not a Mac');
  process.exit(1);
}
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const root = realpathSync(mkdtempSync(join(tmpdir(), 'fleet-mac-check-')));
let failed = 0;
async function check(what, use) {
  const from = performance.now();
  let said;
  try {
    said = await use();
  } catch (e) {
    said = `threw ${e.message}`;
  }
  const ok = said === true;
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what} (${Math.round(performance.now() - from)} ms)${ok ? '' : `: ${JSON.stringify(said)}`}`);
}
const same = (seen, wanted) => JSON.stringify(seen) === JSON.stringify(wanted) || seen;

// A child that holds a file open, writes to it, and works in a folder of its own.
const folder = join(root, 'a b é');
mkdirSync(folder);
const out = join(folder, 'out.txt');
const child = spawn('/bin/sh', ['-c', 'while :; do echo line; sleep 0.2; done'], { cwd: folder, stdio: ['ignore', openSync(out, 'a'), 'ignore'], env: { HOME: '/Users/some one', PATH: '/usr/bin:/bin' } });
await pause(300);
try {
  await check('ps: when a process started', () => same(Math.abs(Number(platform.processStart(child.pid)) - Date.now() / 1000) < 5, true));
  await check('ps: a process that is not there', () => same(platform.processStart(999999), null));
  const look = platform.processes();
  await check('ps: parents, children and names', () => same([look.seen, look.parentOf(child.pid), look.childrenOf(process.pid).includes(child.pid), look.namesOf(process.pid).includes('node')], [true, process.pid, true, true]));
  await check('ps: arguments', () => same(look.argsOf(child.pid).slice(0, 2), ['/bin/sh', '-c']));
  await check('ps: the environment of a program of the person\'s own', async () => {
    const own = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 5000)'], { stdio: 'ignore', env: { HOME: '/Users/some one', PATH: '/usr/bin' } });
    await pause(300);
    const seen = platform.environOf(own.pid)?.split('\0').find((word) => word.startsWith('HOME='));
    own.kill();
    return same(seen, 'HOME=/Users/some one');
  });
  await check('lsof: the files a process has open', () => same(look.openFiles(child.pid).includes(out), true));
  await check('lsof: where a process works', () => same(platform.workingFolders().filter(({ pid }) => pid === child.pid).map(({ cwd }) => cwd.normalize()), [folder.normalize()]));
  await check('lsof: a tool that only prints is seen working', async () => {
    const before = platform.workUnder(process.pid)?.get(child.pid);
    await pause(700);
    const after = platform.workUnder(process.pid)?.get(child.pid);
    return before && after && before.io !== after.io ? true : { before, after };
  });
  await check('lsof: a lock file, open and not', async () => {
    const free = join(root, 'free.lock');
    writeFileSync(free, '');
    return same([await platform.lockHeld(out), await platform.lockHeld(free)], [true, false]);
  });
  await check('/.vol: a folder held open stays the same one', () => {
    const real = join(root, 'pinned');
    mkdirSync(real);
    const fd = openSync(real, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    try {
      const at = platform.pinnedFolder(fd);
      writeFileSync(join(at, '.new'), 'x', { flag: 'wx' });
      renameSync(real, `${real}-moved`);
      mkdirSync(real);
      renameSync(join(at, '.new'), join(at, 'kept'));
      return same([readdirSync(real), readFileSync(join(`${real}-moved`, 'kept'), 'utf8')], [[], 'x']);
    } finally {
      closeSync(fd);
    }
  });
  await check('a folder\'s name as it is on the disk', () => same(basename(platform.realFolder(join(dirname(folder), basename(folder).toUpperCase()))).normalize(), basename(folder).normalize()));
  await check('sandbox-exec: the lock holds', () => same(readOnlyProblem(folder), null));
  const locked = (command) => spawnSync(READ_ONLY_SHELL, [command], { encoding: 'utf8', cwd: root, env: { ...process.env, ...readOnlyEnv(folder), ...platform.lockEnv(folder) } });
  for (const [what, command, wanted] of [
    ['a here-document in zsh', 'cat <<E\nhere\nE', 'here\n'],
    ['a here-document in bash', "/bin/bash -c 'cat <<E\nhere\nE'", 'here\n'],
    ['a here-document in a zsh that lost TMPPREFIX', "unset TMPPREFIX; /bin/zsh -c 'cat <<E\nhere\nE'", 'here\n'],
    ['ps', 'ps -o pid= -p $$ | wc -l | tr -d " "', '1\n'],
    ['git', 'git --version | cut -c1-11', 'git version\n'],
    ['no write through a hard link', `ln '${out}' own-link 2>/dev/null; ln '${join(root, 'free.lock')}' "$TMPDIR/link" 2>/dev/null && echo x >> "$TMPDIR/link"; wc -c < '${join(root, 'free.lock')}' | tr -d " "`, '0\n'],
    ['no write in /tmp', 'echo x > /private/tmp/fleet-mac-check 2>/dev/null; ls /private/tmp/fleet-mac-check 2>/dev/null; echo end', 'end\n'],
    ['no other program opened', 'open -g -a TextEdit >/dev/null 2>&1 && echo opened || echo refused', 'refused\n'],
  ]) {
    await check(`sandbox-exec: ${what}`, () => {
      const { stdout, stderr } = locked(command);
      return stdout === wanted ? true : { stdout, stderr };
    });
  }
  await check('the core\'s socket', () => same(existsSync(platform.coreSocket()), true));
} finally {
  child.kill();
  rmSync(root, { recursive: true, force: true });
  rmSync('/private/tmp/fleet-mac-check', { force: true });
}
process.exitCode = failed ? 1 : 0;
