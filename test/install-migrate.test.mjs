import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import nodeTest from 'node:test';
import { pidNamespace, processStart } from '../src/state.mjs';

// systemd's timer and the move from the old name, which only Linux has. On a Mac these would reach the real launchd;
// installers-macos.test.mjs has its installs, with a stand-in for it.
const test = (name, body) => nodeTest(name, { skip: process.platform === 'darwin' && 'only on Linux' }, body);
const repo = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const oldTimer = 'swarm-models-refresh.timer';
const newTimer = 'fleet-models-refresh.timer';

function fixture(t, host = 'main-workstation') {
  const home = mkdtempSync(join(tmpdir(), 'fleet-install-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const state = join(home, 'state files');
  const config = join(home, 'config files');
  const appHome = join(home, 'herdr-app');
  const unitDir = join(config, 'systemd/user');
  const fakeBin = join(home, 'fake-bin');
  const installBin = join(home, 'commands');
  const claude = join(home, '.claude/skills');
  const codex = join(home, '.codex/skills');
  const gemini = join(home, '.gemini/config/skills');
  const log = join(home, 'systemctl.log');
  const dirFor = (path) => mkdirSync(dirname(path), { recursive: true });
  const file = (path, text, options) => { dirFor(path); writeFileSync(path, text, options); };
  const link = (path, target) => { dirFor(path); symlinkSync(target, path); };
  file(join(fakeBin, 'hostname'), `#!/bin/sh\necho '${host}'\n`, { mode: 0o755 });
  file(join(fakeBin, 'systemctl'), '#!/bin/sh\nprintf "%s\\n" "$*" >> "$FLEET_INSTALL_TEST_LOG"\n', { mode: 0o755 });
  const env = {
    ...process.env,
    HOME: home,
    XDG_STATE_HOME: state,
    XDG_CONFIG_HOME: config,
    CLAUDE_CONFIG_DIR: '',
    CODEX_HOME: '',
    FLEET_BIN_DIR: installBin,
    SWARM_BIN_DIR: join(home, 'unused-commands'),
    BAHAMUT: join(home, 'Bahamut'),
    HERDR_APP_HOME: appHome,
    PATH: `${fakeBin}:${process.env.PATH}`,
    FLEET_INSTALL_TEST_LOG: log,
  };
  const setup = (...args) => spawnSync(join(repo, 'install.sh'), args, { env, encoding: 'utf8' });
  const install = (...args) => {
    const result = setup(...args);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    return result.stdout;
  };
  return { home, state, config, appHome, fakeBin, unitDir, installBin, claude, codex, gemini, log, file, link, setup, install };
}

test('dry-run previews the state, skills, and timer migration without changing them', (t) => {
  const f = fixture(t);
  f.file(join(f.state, 'swarm/runs/wf_example/run.json'), '{}');
  f.file(join(f.config, 'swarm/config.json'), '{}');
  f.file(join(f.unitDir, oldTimer), '# swarm-managed: old install\n');
  const geminiOld = join(f.gemini, 'swarm');
  f.link(geminiOld, join(repo, 'skill'));

  const out = f.install('--dry-run', '--migrate', '--no-app');
  assert.ok(out.includes(`would move ${f.state}/swarm to ${f.state}/fleet`));
  assert.ok(out.includes(`leaving configuration in ${f.config} untouched`));
  assert.ok(out.includes(`would remove ${geminiOld}`));
  assert.ok(out.includes(`would enable ${newTimer}`));
  assert.ok(out.includes(`would disable ${oldTimer}`));
  assert.equal(readlinkSync(geminiOld), join(repo, 'skill'));
  assert.equal(existsSync(f.log), false);
  for (const path of [join(f.state, 'fleet'), join(f.config, 'fleet'), join(f.unitDir, newTimer), f.installBin]) {
    assert.equal(existsSync(path), false, path);
  }
});

test('migration keeps historical paths and stowed config links and relinks all three skill names', (t) => {
  const f = fixture(t);
  const run = join(f.state, 'swarm/runs/wf_example');
  const config = join(f.config, 'swarm/config.json');
  f.file(join(run, 'run.json'), '{"name":"old run"}');
  f.file(join(run, 'lock'), JSON.stringify({ pid: process.pid, start: '0' }));
  f.file(join(f.home, 'Bahamut/settings.json'), '{"concurrency":4}');
  f.link(config, '../../Bahamut/settings.json');
  const oldIno = statSync(run).ino;
  const oldService = 'swarm-models-refresh.service';
  f.file(join(f.unitDir, oldService), '# swarm-managed: old install\n');
  f.file(join(f.unitDir, oldTimer), '# swarm-managed\n');
  for (const suffix of ['', '-model-research', '-model-effectiveness-summary']) {
    for (const skills of [f.claude, f.codex, f.gemini]) f.link(join(skills, 'swarm' + suffix), join(repo, 'skill' + suffix));
  }
  const custom = join(f.gemini, 'swarm-custom');
  f.link(custom, join(f.home, 'my-skill'));

  f.install('--migrate', '--no-app');
  assert.equal(statSync(join(f.state, 'fleet/runs/wf_example')).ino, oldIno);
  assert.equal(readFileSync(join(run, 'run.json'), 'utf8'), '{"name":"old run"}');
  assert.equal(readlinkSync(join(f.state, 'swarm')), 'fleet');
  assert.equal(existsSync(join(f.config, 'fleet')), false);
  assert.equal(readlinkSync(config), '../../Bahamut/settings.json');
  assert.equal(readFileSync(config, 'utf8'), '{"concurrency":4}');
  for (const bin of ['fleet', 'swarm']) assert.equal(readlinkSync(join(f.installBin, bin)), join(repo, 'bin', bin));
  for (const suffix of ['', '-model-research', '-model-effectiveness-summary']) {
    for (const skills of [f.claude, f.codex, f.gemini]) assert.equal(readlinkSync(join(skills, 'fleet' + suffix)), join(repo, 'skills', 'fleet' + suffix));
    for (const skills of [f.claude, f.codex]) assert.equal(readlinkSync(join(skills, 'swarm' + suffix)), join(repo, `skills/aliases/swarm${suffix}`));
    assert.throws(() => lstatSync(join(f.gemini, 'swarm' + suffix)), { code: 'ENOENT' });
  }
  assert.equal(readlinkSync(custom), join(f.home, 'my-skill'));
  const service = readFileSync(join(f.unitDir, 'fleet-models-refresh.service'), 'utf8');
  assert.ok(service.includes(join(repo, 'bin/fleet-models-refresh')));
  assert.ok(readFileSync(join(f.unitDir, newTimer), 'utf8').includes('Unit=fleet-models-refresh.service'));
  for (const unit of [oldService, oldTimer]) assert.equal(existsSync(join(f.unitDir, unit)), false);
  assert.deepEqual(readFileSync(f.log, 'utf8').trim().split('\n'), [
    '--user daemon-reload', `--user enable --now ${newTimer}`, `--user disable --now ${oldTimer}`, '--user daemon-reload',
  ]);

  assert.doesNotMatch(f.install('--migrate', '--no-app'), /^(?:move|link|write|remove|disable) /m);
  f.install('--uninstall', '--no-app');
  assert.equal(existsSync(join(f.installBin, 'fleet')), false);
  assert.throws(() => lstatSync(join(f.claude, 'swarm')), { code: 'ENOENT' });
  assert.equal(existsSync(join(f.unitDir, newTimer)), false);
  assert.equal(readFileSync(config, 'utf8'), '{"concurrency":4}');
});

test('live engine and resume locks stop migration before writing, including an engine from another PID namespace', (t) => {
  const f = fixture(t);
  const lock = JSON.stringify({ pid: process.pid, start: processStart(process.pid) });
  for (const [name, lockFile, namespace, data] of [
    ['swarm', 'lock', pidNamespace(), lock],
    ['fleet', 'resume.lock', pidNamespace(), lock],
    ['swarm', 'lock', 'pid:[different]', '{}'],
  ]) {
    const run = join(f.state, name, 'runs/wf_example');
    f.file(join(run, 'run.json'), JSON.stringify({ pidNamespace: namespace }));
    f.file(join(run, lockFile), data);
    const result = f.setup('--migrate', '--no-app');
    assert.equal(result.status, 1);
    assert.match(result.stderr, /has a live engine or resume lock/);
    assert.equal(existsSync(f.installBin), false);
    assert.equal(existsSync(f.log), false);
    rmSync(join(f.state, name), { recursive: true });
  }
});

test('destination conflicts stop migration and a retry repairs an interrupted rename', (t) => {
  const f = fixture(t, 'second-workstation');
  f.file(join(f.state, 'swarm/runs/wf_example/run.json'), '{}');
  f.file(join(f.config, 'swarm/config.json'), '{}');
  f.file(join(f.state, 'fleet/runs/wf_other/run.json'), '{}');
  const result = f.setup('--migrate', '--no-app');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /both .* exist/);
  assert.ok(existsSync(join(f.state, 'swarm/runs/wf_example/run.json')));
  assert.equal(existsSync(f.installBin), false);

  rmSync(join(f.state, 'swarm'), { recursive: true });
  f.install('--migrate', '--no-app');
  assert.equal(readlinkSync(join(f.state, 'swarm')), 'fleet');
  assert.equal(existsSync(f.log), false);
});

test('legacy state without runs merges into an existing Fleet directory without overwriting files', (t) => {
  const f = fixture(t, 'second-workstation');
  const old = join(f.state, 'swarm');
  const current = join(f.state, 'fleet');
  f.file(join(old, '.history'), 'legacy');
  f.file(join(old, 'models-refresh.log'), 'saved log');
  f.file(join(current, 'runs/wf_new/run.json'), '{}');
  f.file(join(current, '.history'), 'current');
  assert.equal(f.setup('--migrate', '--no-app').status, 1);
  assert.equal(readFileSync(join(current, '.history'), 'utf8'), 'current');
  assert.equal(existsSync(join(current, 'models-refresh.log')), false);
  rmSync(join(current, '.history'));
  f.install('--migrate', '--no-app');
  assert.equal(readlinkSync(old), 'fleet');
  assert.equal(readFileSync(join(current, '.history'), 'utf8'), 'legacy');
  assert.equal(readFileSync(join(current, 'models-refresh.log'), 'utf8'), 'saved log');
  assert.equal(readFileSync(join(old, 'runs/wf_new/run.json'), 'utf8'), '{}');
});

test('uninstall disables the legacy timer and removes owned units before migration', (t) => {
  const f = fixture(t);
  const service = join(f.unitDir, 'swarm-models-refresh.service');
  f.file(join(f.unitDir, oldTimer), '# swarm-managed: old install');
  f.file(service, '# swarm-managed');
  f.install('--uninstall', '--no-app');
  assert.match(readFileSync(f.log, 'utf8'), /--user disable --now swarm-models-refresh.timer/);
  assert.equal(existsSync(service), false);
  assert.equal(existsSync(join(f.unitDir, oldTimer)), false);
  f.file(service, '# personal service');
  f.install('--uninstall', '--no-app');
  assert.equal(readFileSync(service, 'utf8'), '# personal service');
});

test('ordinary install leaves the existing schedule active until migration', (t) => {
  const f = fixture(t);
  f.file(join(f.unitDir, oldTimer), '# swarm-managed: old install\n');
  assert.match(f.install('--no-app'), /--migrate to switch the nightly timer/);
  assert.equal(existsSync(f.log), false);
  assert.equal(existsSync(join(f.unitDir, newTimer)), true);
  assert.equal(existsSync(join(f.unitDir, oldTimer)), true);
});

test('migration invokes the Companion installer with the chosen base and preserves the layout and key', (t) => {
  const f = fixture(t, 'second-workstation');
  const layout = '{"children":[{"id":"swarm-bar","content":{"mod":"swarm-bar"}}]}';
  const keys = '{"global":{"ctrl-shift-s":"mod.open:swarm-start"}}';
  f.file(join(f.appHome, 'layouts/main.json'), '{}');
  f.file(join(f.appHome, 'layouts/bahamut.json'), layout);
  f.file(join(f.appHome, 'keys.json'), keys);
  f.file(join(f.fakeBin, 'herdr-app'), `#!/bin/sh
case "$1" in
  status) echo '{"layout":"bahamut"}' ;;
  check) printf '%s\\n' "$2" >> "$HERDR_APP_HOME/checked" ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 });

  const preview = f.install('--migrate', '--dry-run', '--base', 'bahamut');
  const mods = [...preview.matchAll(/^would copy mods\/\S+ to (.+)$/gm)].map((match) => match[1]);
  assert.equal(mods.length, 3);
  assert.equal(existsSync(join(f.appHome, 'mods')), false);
  assert.equal(existsSync(join(f.appHome, 'checked')), false);
  f.install('--migrate', '--base', 'bahamut');
  const checked = readFileSync(join(f.appHome, 'checked'), 'utf8').trim().split('\n');
  for (const mod of mods) assert.ok(checked.includes(mod), mod);
  assert.equal(readFileSync(join(f.appHome, 'layouts/bahamut.json'), 'utf8'), layout);
  assert.equal(readFileSync(join(f.appHome, 'keys.json'), 'utf8'), keys);
  assert.equal(existsSync(join(f.appHome, 'layouts/fleet.json')), false);
});

test('migration preflights foreign unit and skill collisions and Bahamut paths', (t) => {
  const f = fixture(t);
  const oldUnit = join(f.unitDir, oldTimer);
  const foreignSkill = join(f.codex, 'swarm/SKILL.md');
  f.file(join(f.state, 'swarm/runs/wf_example/run.json'), '{}');
  f.file(oldUnit, '# local unit\n');
  assert.match(f.setup('--migrate', '--no-app', '--nightly').stderr, /belongs to another install/);
  rmSync(oldUnit);
  f.file(foreignSkill, 'local skill');
  assert.match(f.setup('--migrate', '--no-app').stderr, /already exists and belongs to another install/);
  rmSync(dirname(foreignSkill), { recursive: true });
  f.file(join(f.home, 'Bahamut', 'config.json'), '{}');
  f.link(join(f.config, 'swarm'), join(f.home, 'Bahamut'));
  f.install('--migrate', '--no-app');
  assert.equal(readlinkSync(join(f.config, 'swarm')), join(f.home, 'Bahamut'));
  assert.equal(existsSync(join(f.config, 'fleet')), false);
});

test('an update takes over links that pointed at the skill folders of earlier versions, and leaves others alone', (t) => {
  const f = fixture(t, 'laptop');
  for (const suffix of ['', '-model-research', '-model-effectiveness-summary']) {
    for (const skills of [f.claude, f.codex, f.gemini]) f.link(join(skills, 'fleet' + suffix), join(repo, 'skill' + suffix));
    for (const skills of [f.claude, f.codex]) f.link(join(skills, 'swarm' + suffix), join(repo, `skill-swarm${suffix}-alias`));
  }
  f.install('--no-app');
  for (const suffix of ['', '-model-research', '-model-effectiveness-summary']) {
    for (const skills of [f.claude, f.codex, f.gemini]) assert.equal(readlinkSync(join(skills, 'fleet' + suffix)), join(repo, 'skills', 'fleet' + suffix));
    for (const skills of [f.claude, f.codex]) assert.equal(readlinkSync(join(skills, 'swarm' + suffix)), join(repo, 'skills/aliases/swarm' + suffix));
  }
  assert.doesNotMatch(f.install('--no-app'), /^(?:link|remove) /m, 'a second run changes nothing');
});

test('the nightly refresh is installed only when asked for, and kept by later runs', (t) => {
  const f = fixture(t, 'laptop');
  f.install('--no-app');
  assert.equal(existsSync(join(f.unitDir, newTimer)), false);
  f.install('--no-app', '--nightly');
  assert.equal(existsSync(join(f.unitDir, newTimer)), true);
  f.install('--no-app');
  assert.equal(existsSync(join(f.unitDir, newTimer)), true);
  f.install('--uninstall', '--no-app');
  assert.equal(existsSync(join(f.unitDir, newTimer)), false);
});
