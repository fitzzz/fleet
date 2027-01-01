// What fleet asks of macOS (src/platform/macos.mjs, D170), on Linux and on a Mac alike: each test gives it a ps, an lsof or a
// sandbox-exec of its own, in place of the system's, so it also says what happens when one of them fails or hangs.
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import * as linux from '../src/platform/linux.mjs';
import * as macos from '../src/platform/macos.mjs';
import { AGY_IN_LOCK, agyArgv } from '../src/runners/agy.mjs';
import { READ_ONLY_SHELL } from '../src/runners/read-only.mjs';
import { profileOf } from './macos-profile.mjs';
import { tempDir } from './tmp.mjs';
import { findBash32 } from './tools/bash32.mjs';

const SRC = join(import.meta.dirname, '..', 'src');
const fixture = (name) => join(import.meta.dirname, 'fixtures', 'macos', name);
const module = (path) => JSON.stringify(pathToFileURL(join(SRC, path)).href);

// A folder of programs that stand in for macOS's: { ps: 'shell script', ... }. OWN in a fixture becomes the asking process.
function standIns(programs) {
  const root = tempDir('platform-');
  mkdirSync(join(root, 'macos'));
  for (const [name, body] of Object.entries(programs)) {
    writeFileSync(join(root, 'macos', name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(root, 'macos', name), 0o755);
  }
  return root;
}
const prints = (name, code = 0) => `sed "s/OWN/$PPID/" '${fixture(name)}'; exit ${code}`;
// What `code` returns in a process that takes those programs for macOS's. platform is src/platform/index.mjs.
const ask = (programs, code, env = {}) => new Promise((done, fail) => {
  const script = `const platform = await import(${module('platform/index.mjs')}); const seen = await (async () => { ${code} })().catch((e) => ({ threw: e.message })); process.stdout.write(JSON.stringify(seen === undefined ? 'undefined' : seen));`;
  execFile(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', env: { ...process.env, ...env, FLEET_TEST_ROOT: standIns(programs) } }, (e, stdout, stderr) => (e ? fail(new Error(stderr)) : done(JSON.parse(stdout))));
});

test('both systems answer the same questions', () => {
  assert.deepEqual(Object.keys(macos).sort(), Object.keys(linux).sort());
});

test('a start is the same second each time it is asked, across midnight and in one-digit days', async () => {
  const at = (line) => ask({ ps: `echo '${line}'` }, 'return platform.processStart(1);');
  assert.equal(await at('Thu Dec 31 23:59:59 2026'), String(Date.UTC(2026, 11, 31, 23, 59, 59) / 1000));
  assert.equal(await at('Fri Jan  1 00:00:00 2027    '), String(Date.UTC(2027, 0, 1) / 1000));
  assert.equal(await ask({ ps: 'exit 1' }, 'return platform.processStart(1);'), null);
});

test('one ps answers for parents, children and names', async () => {
  const ps = `case "$2" in *ucomm*) printf '  701 2.1.358         \\n  702 a helper        \\n  703 zsh             \\n';; *) echo x >> "$FLEET_TEST_ROOT/asked"; ${prints('ps.txt')};; esac`;
  const seen = await ask({ ps }, `const look = platform.processes();
    return { seen: look.seen, parent: look.parentOf(705), gone: look.parentOf(9999), children: look.childrenOf(703), names: [701, 702, 703].map(look.namesOf), asked: (await import('node:fs')).readFileSync(process.env.FLEET_TEST_ROOT + '/asked', 'utf8') };`);
  assert.deepEqual(seen, { seen: true, parent: 704, gone: 0, children: [704, 706], names: [['claude', '2.1.358'], ['a helper', 'a helper'], ['-zsh', 'zsh']], asked: 'x\n' });
});

test('what runs under an agent: its CPU in hundredths, its place in each file, and not Codex\'s own helper', async () => {
  // lsof exits 1 whenever one of the processes asked for has nothing to show.
  const work = await ask({ ps: prints('ps.txt'), lsof: prints('lsof-offsets.txt', 1) }, 'return [...platform.workUnder(701)];');
  const at = (day, ...time) => Date.UTC(2027, 0, day, ...time) / 1000;
  assert.deepEqual(work, [
    [702, { name: 'a helper', startedAt: at(1), cpu: 0, io: null }],
    [703, { name: '-zsh', startedAt: at(1, 0, 0, 1), cpu: 738456, io: '1:0t1234,3:0x5f5e100' }],
    [706, { name: '<defunct>', startedAt: at(1, 0, 0, 3), cpu: 0, io: null }],
    [705, { name: 'sleep', startedAt: at(1, 0, 0, 3), cpu: 2, io: '' }],
  ]);
  assert.equal(await ask({ ps: prints('ps.txt'), lsof: prints('lsof-offsets.txt') }, 'return platform.workUnder(9999);'), null, 'an agent that is not there');
});

test('a helper starts in the second of the first row or before it, a tool about a second later', () => {
  const row = Date.UTC(2026, 11, 31, 10, 0, 0) + 300;
  const second = (ms) => Math.floor(ms / 1000);
  assert.ok(second(row + 40) < macos.helpersUntil(row));
  assert.ok(second(row + 1000) >= macos.helpersUntil(row));
  for (let ms = 0; ms < 1000; ms++) assert.ok(second(row + ms + 1000) >= macos.helpersUntil(row + ms), 'no tool is taken for a helper');
});

test('working folders: spaces, accents and backslashes as they are, and a ^ read both ways', async () => {
  const folders = await ask({ lsof: prints('lsof-folders.txt', 1) }, 'return platform.workingFolders();');
  assert.deepEqual(folders, [
    { pid: 703, cwd: '/Users/p/work/a b/café' }, { pid: 705, cwd: '/Users/p/back\\slash' },
    { pid: 710, cwd: '/Users/p/odd^Aname' }, { pid: 710, cwd: '/Users/p/odd\u0001name' },
  ]);
});

test('a lock file another process has open is held; one that only fleet has open is not', async () => {
  const held = (lsof) => ask({ lsof }, `const path = process.env.FLEET_TEST_ROOT + '/w.lock'; (await import('node:fs')).writeFileSync(path, ''); return [await platform.lockHeld(path), await platform.lockHeld(path + '.none')];`);
  assert.deepEqual(await held('echo p$PPID; echo f20'), [false, false]);
  assert.deepEqual(await held('echo p$PPID; echo f20; echo p4242; echo f9'), [true, false]);
  assert.deepEqual(await held('exit 1'), { threw: 'lsof did not say who has it open' });
});

// Each program absent, silent and hung. Every question in a process of its own, all at once, since a hang takes the whole of
// its limit.
test('what cannot be seen is never free, dead or finished', { timeout: 60000 }, async () => {
  const blind = {
    "(await import(STATE)).pidAlive(process.ppid, '1')": true,
    'platform.processStart(process.ppid)': null,
    'platform.workUnder(process.ppid)': null,
    'platform.workingFolders()': { threw: 'lsof did not list the processes' },
    'platform.environOf(process.ppid)': null,
    '(await import(CODEX)).onlyHerdrHooks(process.ppid)': false,
    "(await import(ACCOUNTS)).writerLockClear('/etc/hosts', { limitMs: 50 })": '/etc/hosts could not be checked: lsof did not say who has it open',
    '(await import(LEAD)).terminalVendor({ pid: process.ppid })': { threw: 'the system did not list the processes, so what runs in the terminal is not known' },
  };
  const files = `const [STATE, CODEX, ACCOUNTS, LEAD] = [${['state.mjs', 'runners/codex.mjs', 'accounts.mjs', 'lead.mjs'].map(module)}];`;
  await Promise.all([{}, { ps: 'exit 1', lsof: 'exit 1' }, { ps: 'exec sleep 30', lsof: 'exec sleep 30' }].flatMap((programs) => Object.entries(blind).map(async ([question, answer]) => {
    assert.deepEqual(await ask(programs, `${files} return ${question};`), answer, `${question} with ${JSON.stringify(programs)}`);
  })));
  // ps answers and lsof does not: a tool's silence is then not known either.
  assert.equal(await ask({ ps: prints('ps.txt'), lsof: 'exit 1' }, 'return platform.workUnder(701);'), null);
});

test('a worktree stays when the system does not say who works in it', async () => {
  const kept = await ask({ lsof: 'exit 1' }, `
    const { execFileSync } = await import('node:child_process');
    const { Sweep } = await import(${module('sweep.mjs')});
    const repo = process.env.FLEET_TEST_ROOT + '/repo';
    const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args]);
    execFileSync('git', ['init', '-q', '-b', 'main', repo]);
    git('commit', '-q', '--allow-empty', '-m', 'first');
    const worktree = repo + '/.herdr/worktrees/wf_000000000000-0';
    git('worktree', 'add', '-q', '-b', 'fleet/wf_000000000000-0', worktree);
    return new Sweep().one('wf_000000000000', { worktree, branch: 'fleet/wf_000000000000-0' });`);
  assert.deepEqual(kept, { action: 'kept', reason: 'could not see which processes work in it' });
});

test('a process\'s environment is what ps adds to its arguments, and is unknown when a home could be read wrong', async () => {
  const environ = (args, env) => ask({ ps: `case "$*" in *-E*) printf '%s\\n' '${args} ${env}';; *) printf '%s\\n' '${args}';; esac` }, 'return platform.environOf(1);');
  assert.deepEqual((await environ('codex say HOME=/evil', 'PATH=/bin HOME=/Users/a b LANG=C')).split('\0'), ['PATH=/bin', 'HOME=/Users/a b', 'LANG=C']);
  assert.equal(await environ('codex', 'PATH=/bin'), null, 'macOS kept it back');
  assert.equal(await environ('codex', 'HOME=/Users/p NOTE=x CODEX_HOME=/a CODEX_HOME=/b'), null);
  assert.equal(await environ('codex', 'HOME=/Users/p NOTE=see HOME=/evil'), null);
});

test('a Claude Code record is a process\'s own when it was begun after the process was', async () => {
  const own = (startedAt) => ask({ ps: "echo 'Thu Dec 31 10:09:16 2026'" }, `return platform.sameClaude({ startedAt: ${startedAt}, procStart: 'x' }, 1);`);
  const start = Date.UTC(2026, 11, 31, 10, 9, 16);
  assert.equal(await own(start + 900), true);
  assert.equal(await own(start - 60000), false, 'left by an earlier process with this pid');
  assert.equal(await own(undefined), false);
});

test('the Mac is kept awake while the run lasts, and a run goes on when it cannot be', async () => {
  const said = (programs) => ask(programs, 'const lines = []; platform.keepAwake(process.pid, (line) => lines.push(line)); await new Promise((done) => setTimeout(done, 400)); return lines;');
  assert.deepEqual(await said({ caffeinate: '[ "$1 $2" = "-i -w" ] && exec sleep 2' }), ['Keeping this Mac awake until the run ends. Closing the lid still pauses it.']);
  const [line, ...rest] = await said({});
  assert.match(line, /^flagged: this Mac may sleep during the run: caffeinate did not start: /);
  assert.deepEqual(rest, []);
});

test('the core\'s socket is in its state folder, or in the person\'s own runtime folder', async () => {
  const at = (env) => ask({}, 'return platform.coreSocket();', { HC_SESSION: '', XDG_STATE_HOME: '', XDG_RUNTIME_DIR: '', ...env });
  assert.equal(await at({}), join(homedir(), '.local/state/herdr-core/default/default.sock'));
  assert.equal(await at({ XDG_STATE_HOME: '/s', HC_SESSION: 'one' }), '/s/herdr-core/one/one.sock');
  assert.equal(await at({ XDG_STATE_HOME: '/s', XDG_RUNTIME_DIR: '/r', HC_SESSION: 'one' }), '/r/herdr-core/one.sock');
});

test('the lock is tried and not only started: one that holds nothing, or everything, is a problem', async () => {
  const problem = (body) => ask({ 'sandbox-exec': `while [ "$1" != /bin/zsh ]; do shift; done; shift; ${body}` }, `const { readOnlyProblem } = await import(${module('runners/read-only.mjs')}); const { mkdirSync, existsSync } = await import('node:fs'); const dir = process.env.FLEET_TEST_ROOT + '/own'; mkdirSync(dir); const said = readOnlyProblem(dir); return [said, existsSync(dir + '.lock-test')];`);
  assert.deepEqual(await problem('exec sh "$@"'), ['it lets a write through', false]);
  assert.match((await problem('cd /; FLEET_READ_ONLY_DIR=/proc/none exec sh "$@"'))[0], /it refuses a write in the folder it should allow/);
  assert.deepEqual(await problem('echo "sandbox_apply: Operation not permitted" >&2; exit 71'), ['sandbox_apply: Operation not permitted', false]);
});

test('the profile lets a readOnly agent write in its own folder, and nowhere a file would last', () => {
  const may = profileOf(join(SRC, '..', 'bin', 'read-only.sb'), { OWN: '/Users/p/runs/a (1)', STATE: '/Users/p/.gemini' });
  for (const path of ['/Users/p/runs/a (1)/note', '/Users/p/.gemini/log/x', '/dev/null', '/dev/ttys012', '/dev/fd/3', '/private/tmp/zshA1b2C3', '/private/tmp/sh-thd-1798732572', '/private/var/tmp/sh-thd-17', '/private/var/folders/wv/gl0/T/xcrun_db', '/private/var/folders/wv/gl0/T/xcrun_db-a1']) {
    assert.equal(may('file-write-create', path), true, path);
  }
  for (const path of ['/Users/p/runs/a (1)-beside', '/Users/p/runs/b/x', '/Users/p/.zshrc', '/private/tmp/other', '/private/tmp/zsh/x', '/private/tmp/sh-thd-1/x', '/private/var/tmp/x', '/private/var/folders/wv/gl0/T/tmp.x', '/dev/disk0']) {
    assert.equal(may('file-write-create', path), false, path);
  }
  assert.equal(may('file-write-setugid', '/Users/p/runs/a (1)/x'), false);
  for (const operation of ['appleevent-send', 'lsopen']) assert.equal(may(operation, ''), false, operation);
  for (const operation of ['file-read-data', 'network-outbound', 'mach-lookup']) assert.equal(may(operation, '/x'), true, operation);
});

test('a here-document of macOS\'s bash 3.2 is a file the profile allows', { skip: process.platform === 'darwin' ? 'mac-check.mjs runs one in the real lock' : !findBash32() && 'no bash 3.2 here: node test/tools/bash32.mjs builds one' }, () => {
  // Where the shell put it: macOS's bash uses /var/tmp where GNU's uses /tmp, and neither looks at TMPDIR.
  const own = tempDir('here-');
  const [path] = execFileSync(findBash32(), ['-c', 'readlink /proc/self/fd/0 <<E\nx\nE'], { encoding: 'utf8', env: { ...process.env, TMPDIR: own } }).trim().split(' (deleted)');
  assert.match(path, /\/sh-thd-\d+$/);
  const may = profileOf(join(SRC, '..', 'bin', 'read-only.sb'), { OWN: own, STATE: own });
  assert.equal(may('file-write-create', path.replace(/^(\/private)?\/(var\/)?tmp/, '/private/var/tmp')), true, path);
});

test('what a readOnly agy is started with where its own sandbox cannot start', () => {
  const start = (inLock) => {
    const argv = agyArgv({ start: ['agy'], resolved: {}, opts: { readOnly: true }, fleet: 'fleet', cwd: '/w', agentDir: '/a', prompt: 'p' }, inLock);
    return { mode: argv[argv.indexOf('--mode') + 1], settings: JSON.parse(argv[argv.indexOf('--settings') + 1]) };
  };
  const alone = start(AGY_IN_LOCK.noSandbox);
  assert.deepEqual([alone.mode, alone.settings.enableTerminalSandbox, alone.settings.toolPermission], ['accept-edits', false, 'always-proceed']);
  const left = start(AGY_IN_LOCK.leaveSandbox);
  assert.equal(left.mode, 'auto');
  assert.ok(['command(*)', 'unsandboxed(*)', 'write_file(/a)'].every((rule) => left.settings.permissions.allow.includes(rule)));
  assert.match(AGY_IN_LOCK.refuse.problem, /Use runner 'claude' or 'codex'/);
  const linuxOne = start(null);
  assert.deepEqual([linuxOne.mode, 'toolPermission' in linuxOne.settings], ['auto', false]);
});

test('Homebrew\'s node brings Homebrew\'s folder with it', () => {
  assert.deepEqual(macos.programFolders('/opt/homebrew/Cellar/node/26.5.0'), ['/opt/homebrew/Cellar/node/26.5.0', '/opt/homebrew']);
  assert.deepEqual(macos.programFolders('/Users/p/.nvm/versions/node/v26.5.0'), ['/Users/p/.nvm/versions/node/v26.5.0']);
});

test('on a Mac, its own programs answer in the form the tests above give them', { skip: process.platform !== 'darwin' && 'this is not a Mac' }, () => {
  const out = spawnSync(process.execPath, [join(import.meta.dirname, 'mac-check.mjs')], { encoding: 'utf8' });
  assert.equal(out.status, 0, out.stdout);
  assert.ok(existsSync(READ_ONLY_SHELL) && readFileSync(READ_ONLY_SHELL, 'utf8').includes(macos.lockShell));
});
