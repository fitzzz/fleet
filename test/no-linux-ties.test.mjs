// Fleet runs on Linux and macOS, and most changes are made and tested on Linux. So what only Linux has stays in
// src/platform/linux.mjs, and what bash 3.2, macOS's bash, cannot read stays out of the scripts (D170).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, readlinkSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { test } from 'node:test';

const ROOT = join(import.meta.dirname, '..');
const walk = (path) => (statSync(path).isDirectory() ? readdirSync(path).flatMap((name) => walk(join(path, name))) : [path]);
const TIES = [
  ['/proc', /\/proc\b/], ['systemctl', /\bsystemctl\b/], ['realpath -m', /\brealpath -\w*[ms]/], ['mv -T', /\bmv -\w*T/], ['ln -T', /\bln -\w*T/],
  ['flock', /\bflock\b/], ['an associative array', /\bdeclare -A\b/], ['mapfile', /\b(?:mapfile|readarray)\b/],
];
// "${X[@]}" stops bash 3.2 under set -u when X is empty; ${X[@]+"${X[@]}"} does not.
const bareArray = /(?<!\+)"\$\{\w+\[@\]\}"/;
const isScript = (text) => /^#!.*\b(?:ba)?sh\b/.test(text);
const uncommented = (line) => line.replace(/^\s*(?:\/\/|#).*$/, '');

test('nothing but src/platform/linux.mjs leans on what only Linux has', () => {
  const found = [];
  for (const path of ['src', 'bin'].flatMap((folder) => walk(join(ROOT, folder)))) {
    const name = relative(ROOT, path);
    if (name === 'src/platform/linux.mjs') continue;
    const text = readFileSync(path, 'utf8');
    text.split('\n').map(uncommented).forEach((line, i) => {
      for (const [what, tie] of [...TIES, ...(isScript(text) ? [['an array bash 3.2 may stop at', bareArray]] : [])]) if (tie.test(line)) found.push(`${name}:${i + 1}: ${what}`);
    });
  }
  assert.deepEqual(found, []);
});

test('only src/platform/ asks the system about its processes', () => {
  const asks = /['"`/](?:ps|lsof|caffeinate)['"`]/;
  const found = walk(join(ROOT, 'src')).filter((path) => !relative(ROOT, path).startsWith('src/platform/') && asks.test(readFileSync(path, 'utf8'))).map((path) => relative(ROOT, path));
  assert.deepEqual(found, []);
});

// 2027-01-01: a worktree's link to another checkout's node_modules was committed, and took the place of the installed
// packages in every checkout that pulled it.
test('the repository holds no installed package, and no link that leaves it', () => {
  const tracked = execFileSync('git', ['ls-files', '-s'], { cwd: ROOT, encoding: 'utf8' }).trim().split('\n').map((line) => line.split('\t'));
  const links = tracked.filter(([entry]) => entry.startsWith('120000')).map(([, name]) => name);
  const leaves = (name) => relative(ROOT, join(ROOT, dirname(name), readlinkSync(join(ROOT, name)))).startsWith('..') || isAbsolute(readlinkSync(join(ROOT, name)));
  assert.deepEqual([...tracked.map(([, name]) => name).filter((name) => /^node_modules/.test(name)), ...links.filter(leaves)], []);
});
