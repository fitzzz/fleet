// Both installers as a Mac runs them (D170), checked on Linux: bash 3.2, only the programs macOS has, and none of GNU's
// own options. On a Mac its own bash and tools are used. Without a bash 3.2 (node test/tools/bash32.mjs builds one) these
// tests are skipped, saying so.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readlinkSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { LABEL, plist } from '../src/launch-agent.mjs';
import { tempDir } from './tmp.mjs';
import { findBash32 } from './tools/bash32.mjs';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const mac = process.platform === 'darwin';
const bash = findBash32();
const needs = { skip: bash ? false : 'no bash 3.2: run node test/tools/bash32.mjs once' };

// The programs the installers may use, as macOS has them. An option only GNU's has ends the run with its name.
const TOOLS = ['awk', 'basename', 'bash', 'cat', 'chmod', 'cmp', 'cp', 'date', 'dirname', 'env', 'git', 'grep', 'head', 'mkdir', 'mktemp', 'node', 'npm', 'readlink', 'rm', 'rmdir', 'sed', 'sh', 'sort', 'tail', 'tr'];
const GNU_ONLY = { ln: '-*T*', mv: '-*T*|-t', find: '-quit|-printf', xargs: '-r|--no-run-if-empty', realpath: '-*' };
function macTools(root) {
  if (mac) return process.env.PATH;
  const dir = join(root, 'mac-tools');
  mkdirSync(dir);
  const where = (name) => spawnSync('sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).stdout.trim();
  for (const name of TOOLS) symlinkSync(name === 'node' ? process.execPath : where(name), join(dir, name));
  for (const [name, options] of Object.entries(GNU_ONLY)) {
    writeFileSync(join(dir, name), `#!/bin/sh\nfor a do case $a in --) break ;; ${options}) echo "macOS's ${name} has no $a" >&2; exit 64 ;; esac; done\nexec ${where(name)} "$@"\n`, { mode: 0o755 });
  }
  // shasum prints what sha256sum does, and is a Perl program that starts slowly.
  writeFileSync(join(dir, 'shasum'), `#!/bin/sh\nshift 2\nexec ${where('sha256sum')} "$@"\n`, { mode: 0o755 });
  return dir;
}

test('the panel installer passes its own tests with macOS\'s bash and tools', needs, () => {
  const { NODE_TEST_CONTEXT, ...env } = process.env;
  const r = spawnSync(process.execPath, ['--test', join(repo, 'test/companion-install.test.mjs')], { encoding: 'utf8', env: { ...env, FLEET_TEST_BASH: bash, FLEET_TEST_TOOLS: macTools(tempDir('mac-ui-')) } });
  assert.equal(r.status, 0, r.stdout.split('\n').filter((l) => /^✖|not ok|Error|macOS's/.test(l.trim())).slice(0, 20).join('\n'));
});

function fixture() {
  const home = tempDir('mac-install-');
  const fake = join(home, 'fake-bin');
  const log = join(home, 'launchctl.log');
  mkdirSync(fake);
  const put = (name, text) => writeFileSync(join(fake, name), `#!/bin/sh\n${text}\n`, { mode: 0o755 });
  put('uname', 'echo Darwin');
  put('hc', 'exit 0');
  // The first bootstrap fails, as launchd's does while an earlier bootout is still under way.
  put('launchctl', 'echo "$*" >> "$LOG"; case $1 in bootstrap) [ "$(grep -c ^bootstrap "$LOG")" -gt 1 ] || { echo "Bootstrap failed: 5: Input/output error" >&2; exit 5; } ;; esac');
  const env = { ...process.env, HOME: home, LOG: log, PATH: `${fake}:${macTools(home)}`, BAHAMUT: join(home, 'Bahamut'), HERDR_APP_HOME: join(home, 'herdr-app') };
  for (const name of ['XDG_STATE_HOME', 'XDG_CONFIG_HOME', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'FLEET_BIN_DIR', 'SWARM_BIN_DIR']) delete env[name];
  const run = (...args) => spawnSync(bash, [join(repo, 'install.sh'), ...args], { env, encoding: 'utf8' });
  const install = (...args) => {
    const r = run(...args);
    assert.equal(r.status, 0, r.stderr || r.stdout);
    return r.stdout;
  };
  return { home, log, run, install, agent: join(home, 'Library/LaunchAgents', `${LABEL}.plist`) };
}

test('on a Mac a plain install links the command and skills, a second one changes nothing, and uninstall leaves nothing', needs, () => {
  const f = fixture();
  assert.match(f.install('--dry-run'), /would link .*\/fleet/);
  assert.ok(!existsSync(join(f.home, '.local')));
  const first = f.install();
  assert.match(first, /\.local\/bin is not on your PATH[^]*\.zprofile/);
  assert.equal(readlinkSync(join(f.home, '.local/bin/fleet')), join(repo, 'bin/fleet'));
  for (const dir of ['.claude/skills', '.codex/skills', '.gemini/config/skills']) assert.equal(readlinkSync(join(f.home, dir, 'fleet')), join(repo, 'skills/fleet'));
  assert.doesNotMatch(f.install(), /^link /m);
  assert.ok(!existsSync(f.agent) && !existsSync(f.log), 'the nightly job only when asked for');
  f.install('--uninstall');
  for (const dir of ['.local/bin', '.claude/skills', '.codex/skills', '.gemini/config/skills']) assert.deepEqual(readdirSync(join(f.home, dir)), []);
});

test('--nightly on a Mac writes the LaunchAgent, tries launchd again after error 5, and later runs keep it', needs, () => {
  const f = fixture();
  assert.match(f.install('--dry-run', '--nightly'), /would write .*LaunchAgents/);
  assert.ok(!existsSync(f.agent));
  f.install('--nightly');
  assert.match(readFileSync(f.agent, 'utf8'), /fleet-models-refresh/);
  const calls = readFileSync(f.log, 'utf8').trim().split('\n').map((line) => line.split(' ')[0]);
  assert.deepEqual(calls, ['bootout', 'bootstrap', 'bootstrap', 'enable']);
  assert.match(f.install(), /^write .*LaunchAgents/m);
  f.install('--uninstall');
  assert.ok(!existsSync(f.agent));
  assert.match(readFileSync(f.log, 'utf8').trim().split('\n').at(-1), /^bootout /);
});

test('a Mac install refuses what is not its own, and --migrate', needs, () => {
  const f = fixture();
  mkdirSync(dirname(f.agent), { recursive: true });
  writeFileSync(f.agent, '<plist/>');
  const taken = f.run('--nightly');
  assert.equal(taken.status, 1);
  assert.match(taken.stderr, /belongs to another install/);
  assert.ok(!existsSync(join(f.home, '.local')), 'nothing was linked');
  f.install('--uninstall');
  assert.equal(readFileSync(f.agent, 'utf8'), '<plist/>');
  assert.match(f.run('--migrate').stderr, /no older install to migrate on macOS/);
});

test('real answers as realpath -m does: missing ends, links, loops, dots and spaces', { skip: needs.skip || (mac ? 'macOS has no realpath -m to compare with' : false) }, () => {
  const root = tempDir('mac-real-');
  mkdirSync(join(root, 'a b/c'), { recursive: true });
  symlinkSync('a b', join(root, 'to'));
  symlinkSync('to/c', join(root, 'chain'));
  symlinkSync('gone/away', join(root, 'dangling'));
  for (const path of ['.', 'a b/c', 'to/c', 'chain', 'chain/x/../y', 'dangling', 'dangling/z', 'none/at/all', 'to/../to/c/', '//usr/./bin/..', '/', '/nope', `${root}/to/new`]) {
    const want = spawnSync('realpath', ['-m', '--', path], { cwd: root, encoding: 'utf8' }).stdout;
    const got = spawnSync(bash, ['-c', '. "$1"; real "$2"', 'x', join(repo, 'ui/companion/real.sh'), path], { cwd: root, encoding: 'utf8' }).stdout;
    assert.equal(got, want, path);
  }
});

test('the LaunchAgent names its programs by full path, with the characters XML reserves written out', () => {
  const text = plist({ root: '/Users/a&b/<fleet>', home: '/Users/a&b', node: '/opt/homebrew/bin/node', log: '/l.log' });
  assert.match(text, /<string>\/Users\/a&amp;b\/&lt;fleet&gt;\/bin\/fleet-models-refresh<\/string>/);
  assert.match(text, /<key>PATH<\/key><string>\/opt\/homebrew\/bin:\/Users\/a&amp;b\/\.local\/bin:\/usr\/local\/bin:\/usr\/bin/);
  assert.match(text, /<key>Hour<\/key><integer>0<\/integer>/);
  assert.doesNotMatch(text.replace(/&(amp|lt|gt);/g, ''), /&/);
});
