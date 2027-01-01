// ui/companion/install.sh (D120), run against a temporary app home with a fake herdr-app first on PATH. The fake
// answers status and check, and records every call with the HERDR_APP_HOME it was given, so each test also
// shows that nothing reached a real home or window.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { register } from 'node:module';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { tempDir } from './tmp.mjs';

register('./companion-hooks.mjs', import.meta.url);

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = join(repo, 'ui/companion/install.sh');

const tabs = { id: 'tabs', type: 'block', size: { px: 30 }, content: { mod: 'tabs' } };
const MAIN = { id: 'root', type: 'column', children: [tabs, { id: 'main', type: 'block', content: { tab: 'active' } }] };
const SLOTTED = { id: 'root', type: 'column', children: [
  { id: 'tabs-row', type: 'row', children: [{ ...tabs, content: { mod: 'house-tabs' } }, { id: 'fleet-bar', type: 'block', content: { mod: 'fleet-bar' } }] },
  { id: 'main', type: 'block', content: { tab: 'active' } },
] };
// Says "fleet-bar" twice, but no node's content.mod is it.
const LEGACY_SLOT = JSON.parse(JSON.stringify(SLOTTED).replaceAll('fleet-bar', 'swarm-bar'));
const DECOY = { id: 'root', type: 'column', note: 'fleet-bar', children: [tabs, { id: 'fleet-bar', type: 'block', content: { mod: 'other', props: { mod: 'fleet-bar' } } }] };

const FAKE = `#!/bin/sh
echo "$HERDR_APP_HOME|$*" >> "$FAKE_STATE/calls"
case "$1" in
  status) case "$(cat "$FAKE_STATE/status" 2>/dev/null)" in
      fail) echo "no window" >&2; exit 1 ;;
      garbage) echo "<<not json" ;;
      *) printf '{"layout":"%s"}\\n' "$(cat "$FAKE_STATE/shown" 2>/dev/null)" ;;
    esac ;;
  check) exit 0 ;;
  do) if [ "$2" = layout.switch ]; then echo "$3" >> "$FAKE_STATE/switches"; echo "$3" | sed 's/.*"name":"\\([^"]*\\)".*/\\1/' > "$FAKE_STATE/shown"; fi ;;
esac
`;

function setup({ shown = 'main', linkedHouse = true } = {}) {
  const root = tempDir('swci-');
  const home = join(root, 'app');
  const bahamut = join(root, 'Bahamut');
  const state = join(root, 'state');
  const bin = join(root, 'bin');
  for (const d of [join(home, 'layouts'), join(bahamut, 'experiences'), state, bin]) mkdirSync(d, { recursive: true });
  writeFileSync(join(bin, 'herdr-app'), FAKE, { mode: 0o755 });
  writeFileSync(join(state, 'shown'), `${shown}\n`);
  writeJson(join(home, 'layouts/main.json'), MAIN);
  if (linkedHouse) {
    const target = join(bahamut, 'experiences/layout.json');
    writeJson(target, SLOTTED);
    symlinkSync(target, join(home, 'layouts/bahamut.json'));
  } else writeJson(join(home, 'layouts/bahamut.json'), SLOTTED);
  const env = { ...process.env, HERDR_APP_HOME: home, BAHAMUT: bahamut, FAKE_STATE: state, HOME: join(root, 'home'), PATH: `${bin}:${process.env.PATH}` };
  const run = (args, script = SCRIPT) => {
    // installers-macos.test.mjs runs this file again with macOS's bash and tools.
    const r = spawnSync(process.env.FLEET_TEST_BASH ?? 'bash', [script, ...args], { env: { ...env, PATH: `${bin}:${process.env.FLEET_TEST_TOOLS ?? process.env.PATH}` }, encoding: 'utf8' });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  const read = (rel) => readFileSync(join(home, rel), 'utf8');
  const has = (rel) => existsSync(join(home, rel));
  const switches = () => (existsSync(join(state, 'switches')) ? readFileSync(join(state, 'switches'), 'utf8').trim().split('\n') : []);
  const setShown = (name) => writeFileSync(join(state, 'shown'), `${name}\n`);
  const done = () => {
    // Every herdr-app call this test made went to its own temporary home.
    const calls = existsSync(join(state, 'calls')) ? readFileSync(join(state, 'calls'), 'utf8').trim().split('\n') : [];
    for (const c of calls) assert.equal(c.split('|')[0], home, `herdr-app called outside the test home: ${c}`);
    rmSync(root, { recursive: true, force: true });
  };
  return { root, home, bahamut, state, env, run, read, has, switches, setShown, done };
}

function writeJson(path, value) {
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n');
}

// Every path under a folder, with what it is: a link's target or a file's checksum.
function snapshot(dir) {
  const out = {};
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      const st = lstatSync(p);
      if (st.isSymbolicLink()) out[p] = `-> ${readlinkSync(p)}`;
      else if (st.isDirectory()) { out[p] = 'dir'; walk(p); }
      else {
        try { out[p] = createHash('sha256').update(readFileSync(p)).digest('hex'); } catch { out[p] = `unreadable ${st.mode}`; }
      }
    }
  };
  walk(dir);
  return out;
}

test('--base with a slotted, linked layout records it, writes nothing to it and switches nothing', () => {
  const t = setup();
  const before = readFileSync(join(t.bahamut, 'experiences/layout.json'), 'utf8');
  const r = t.run(['--base', 'bahamut']);
  assert.equal(r.code, 0, r.out);
  assert.equal(t.read('.fleet-companion.base'), 'bahamut slot\n');
  assert.ok(lstatSync(join(t.home, 'layouts/bahamut.json')).isSymbolicLink());
  assert.equal(readFileSync(join(t.bahamut, 'experiences/layout.json'), 'utf8'), before);
  assert.ok(!t.has('layouts/fleet.json'));
  assert.ok(t.has('mods/fleet-bar/main.js'));
  assert.deepEqual(t.switches(), []);
  t.done();
});

test('a later run with no --base reuses the recorded base', () => {
  const t = setup();
  t.run(['--base', 'bahamut']);
  const r = t.run([]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /layouts\/bahamut\.json has the fleet-bar slot/);
  assert.equal(t.read('.fleet-companion.base'), 'bahamut slot\n');
  assert.ok(!t.has('layouts/fleet.json'));
  assert.deepEqual(t.switches(), []);
  t.done();
});

test('the bootstrap: ./install.sh --base bahamut, then a plain ./install.sh, keeps the active layout and makes no other', () => {
  const t = setup({ shown: 'bahamut' });
  const top = join(repo, 'install.sh');
  // --app-only: the top-level script goes straight to the companion installer, touching nothing else.
  let r = t.run(['--app-only', '--base', 'bahamut'], top);
  assert.equal(r.code, 0, r.out);
  assert.equal(t.read('.fleet-companion.base'), 'bahamut slot\n');
  r = t.run(['--app-only'], top);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(readdirSync(join(t.home, 'layouts')).sort(), ['bahamut.json', 'main.json']);
  assert.deepEqual(t.switches(), []);
  assert.equal(readFileSync(join(t.state, 'shown'), 'utf8').trim(), 'bahamut');
  // The companion script on its own does the same.
  r = t.run(['--base', 'bahamut']);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(readdirSync(join(t.home, 'layouts')).sort(), ['bahamut.json', 'main.json']);
  assert.deepEqual(t.switches(), []);
  t.done();
});

test('an old home with no recorded base gets its mods updated, no layout and no switch, and the commands to choose', () => {
  const t = setup();
  mkdirSync(join(t.home, 'mods/fleet-bar'), { recursive: true });
  writeFileSync(join(t.home, 'mods/fleet-bar/main.js'), readFileSync(join(repo, 'ui/companion/mods/fleet-bar/main.js')));
  const r = t.run([]);
  assert.equal(r.code, 0, r.out);
  assert.ok(t.has('mods/fleet/main.js'));
  assert.ok(!t.has('layouts/fleet.json'));
  assert.ok(!t.has('.fleet-companion.base'));
  assert.deepEqual(t.switches(), []);
  assert.match(r.out, /install\.sh --base <layout> /);
  assert.match(r.out, /install\.sh --base <layout> --activate/);
  t.done();
});

test('--activate with a base that needs a wrap writes fleet.json and switches once', () => {
  const t = setup();
  let r = t.run(['--base', 'main', '--activate']);
  assert.equal(r.code, 0, r.out);
  const layout = JSON.parse(t.read('layouts/fleet.json'));
  assert.equal(layout.children[0].children[1].content.mod, 'fleet-bar');
  assert.equal(t.read('.fleet-companion.base'), 'main wrap\n');
  assert.deepEqual(t.switches(), ['{"name":"fleet"}']);
  // Later runs, with or without --activate, switch nothing more.
  r = t.run([]);
  assert.equal(r.code, 0, r.out);
  r = t.run(['--activate']);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(t.switches(), ['{"name":"fleet"}']);
  t.done();
});

test('--activate with a base that has the slot leaves the active layout alone', () => {
  const t = setup();
  const r = t.run(['--base', 'bahamut', '--activate']);
  assert.equal(r.code, 0, r.out);
  assert.ok(!t.has('layouts/fleet.json'));
  assert.deepEqual(t.switches(), []);
  t.done();
});

test('a layout that says "fleet-bar" with no such content.mod is not a slot', () => {
  const t = setup();
  writeJson(join(t.home, 'layouts/decoy.json'), DECOY);
  const r = t.run(['--base', 'decoy', '--activate']);
  assert.equal(r.code, 0, r.out);
  assert.equal(t.read('.fleet-companion.base'), 'decoy wrap\n');
  assert.ok(t.has('layouts/fleet.json'));
  assert.deepEqual(t.switches(), ['{"name":"fleet"}']);
  t.done();
});

test('a linked or Bahamut-path target is refused before anything is written', () => {
  for (const make of [
    (t) => symlinkSync(join(t.root, 'elsewhere.json'), join(t.home, 'layouts/fleet.json')),
    (t) => symlinkSync(join(t.root, 'elsewhere'), join(t.home, '.fleet-companion.base')),
    (t) => { mkdirSync(join(t.bahamut, 'mods')); symlinkSync(join(t.bahamut, 'mods'), join(t.home, 'mods')); },
  ]) {
    const t = setup();
    make(t);
    const before = snapshot(t.root);
    const r = t.run(['--base', 'bahamut']);
    assert.notEqual(r.code, 0, r.out);
    assert.match(r.out, /refusing: .* (is a link|is inside)/);
    assert.deepEqual(snapshot(t.root), before);
    t.done();
  }
  // A home that is itself inside Bahamut.
  const t = setup();
  const inside = join(t.bahamut, 'app');
  mkdirSync(join(inside, 'layouts'), { recursive: true });
  writeJson(join(inside, 'layouts/main.json'), MAIN);
  const r = t.run(['--base', 'main', inside]);
  assert.notEqual(r.code, 0, r.out);
  assert.match(r.out, /is inside/);
  assert.ok(!existsSync(join(inside, 'mods')));
  t.done();
});

test('keys.json stays read-only, with --uninstall too', () => {
  const t = setup();
  writeJson(join(t.home, 'keys.json'), { global: { 'ctrl-q': 'app.quit' }, terminal: { 'ctrl-c': 'copy' } });
  const before = t.read('keys.json');
  let r = t.run(['--base', 'bahamut']);
  assert.equal(r.code, 0, r.out);
  assert.equal(t.read('keys.json'), before);
  r = t.run(['--uninstall']);
  assert.equal(r.code, 0, r.out);
  assert.equal(t.read('keys.json'), before);
  t.done();
});

test('--dry-run writes nothing', () => {
  const t = setup();
  for (const args of [['--base', 'main', '--activate'], ['--base', 'bahamut'], []]) {
    const before = snapshot(t.root);
    const r = t.run([...args, '--dry-run']);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /would copy mods\/fleet/);
    // The fake's call log is the only change: it records the status question.
    const after = snapshot(t.root);
    delete after[join(t.state, 'calls')];
    delete before[join(t.state, 'calls')];
    assert.deepEqual(after, before);
  }
  assert.deepEqual(t.switches(), []);
  t.done();
});

test('a base that is not a plain layout name is refused before any write', () => {
  const t = setup();
  mkdirSync(join(t.home, 'layouts/sub'));
  writeJson(join(t.home, 'layouts/sub/x.json'), SLOTTED);
  const before = snapshot(t.root);
  for (const name of ['sub/x', '..', '../app/layouts/main', '/etc/passwd', '.hidden', 'a..b', 'fleet', 'swarm', '']) {
    const r = t.run(['--base', name]);
    assert.notEqual(r.code, 0, `${name}: ${r.out}`);
    assert.match(r.out, /refusing --base/, name);
  }
  assert.deepEqual(snapshot(t.root), before);
  t.done();
});

test('a recorded base that is missing, unreadable or invalid stops before any write with the repair command', () => {
  for (const [record, prep] of [
    ['gone slot', () => {}],
    ['main', () => {}],
    ['main maybe', () => {}],
    ['broken wrap', (t) => writeFileSync(join(t.home, 'layouts/broken.json'), '{ not json')],
    ['notabs wrap', (t) => writeJson(join(t.home, 'layouts/notabs.json'), { id: 'root', type: 'column', children: [] })],
    ['../main slot', () => {}],
    ['locked wrap', (t) => { writeJson(join(t.home, 'layouts/locked.json'), MAIN); chmodSync(join(t.home, 'layouts/locked.json'), 0); }],
  ]) {
    const t = setup();
    writeFileSync(join(t.home, '.fleet-companion.base'), `${record}\n`);
    prep(t);
    // Running as root reads a mode-0 file anyway; that case is then not testable here.
    if (record.startsWith('locked') && process.getuid?.() === 0) { t.done(); continue; }
    const before = snapshot(t.root);
    const r = t.run([]);
    assert.notEqual(r.code, 0, `${record}: ${r.out}`);
    assert.match(r.out, /--base <layout>/, record);
    const after = snapshot(t.root);
    delete after[join(t.state, 'calls')];
    assert.deepEqual(after, before, record);
    assert.deepEqual(t.switches(), []);
    t.done();
  }
});

test('a recorded base whose slot was removed stops before any write, with the repair command', () => {
  const t = setup({ linkedHouse: false });
  let r = t.run(['--base', 'bahamut']);
  assert.equal(r.code, 0, r.out);
  const { children } = SLOTTED;
  writeJson(join(t.home, 'layouts/bahamut.json'), { ...SLOTTED, children: [children[0].children[0], children[1]] });
  const before = snapshot(t.root);
  r = t.run([]);
  assert.notEqual(r.code, 0, r.out);
  assert.match(r.out, /no longer has its fleet-bar slot.*--base <layout>/s);
  r = t.run(['--activate']);
  assert.notEqual(r.code, 0, r.out);
  const after = snapshot(t.root);
  delete after[join(t.state, 'calls')];
  delete before[join(t.state, 'calls')];
  assert.deepEqual(after, before);
  assert.ok(!t.has('layouts/fleet.json'));
  assert.deepEqual(t.switches(), []);
  t.done();
});

test('an explicit --base that differs replaces the record, and says so in one line', () => {
  const t = setup();
  t.run(['--base', 'main']);
  assert.equal(t.read('.fleet-companion.base'), 'main wrap\n');
  const r = t.run(['--base', 'bahamut']);
  assert.equal(r.code, 0, r.out);
  assert.equal(r.out.split('\n').filter((l) => /recorded base/.test(l)).length, 1);
  assert.match(r.out, /replace the recorded base main with bahamut/);
  assert.equal(t.read('.fleet-companion.base'), 'bahamut slot\n');
  assert.deepEqual(t.switches(), []);
  t.done();
});

test('--uninstall switches back only when the window shows the fleet layout it deletes', () => {
  // It shows fleet, and fleet.json is this installer's: one switch, to the recorded base.
  let t = setup();
  t.run(['--base', 'main', '--activate']);
  let r = t.run(['--uninstall']);
  assert.equal(r.code, 0, r.out);
  assert.ok(!t.has('layouts/fleet.json'));
  assert.ok(!t.has('.fleet-companion.base'));
  assert.deepEqual(t.switches(), ['{"name":"fleet"}', '{"name":"main"}']);
  t.done();
  // It shows another layout: no switch.
  t = setup();
  t.run(['--base', 'main', '--activate']);
  t.setShown('bahamut');
  r = t.run(['--uninstall']);
  assert.equal(r.code, 0, r.out);
  assert.ok(!t.has('layouts/fleet.json'));
  assert.deepEqual(t.switches(), ['{"name":"fleet"}']);
  t.done();
  // It shows fleet, but fleet.json was edited by hand, so it stays and so does the window.
  t = setup();
  t.run(['--base', 'main', '--activate']);
  writeFileSync(join(t.home, 'layouts/fleet.json'), t.read('layouts/fleet.json').replace('"px": 120', '"px": 140'));
  r = t.run(['--uninstall']);
  assert.equal(r.code, 0, r.out);
  assert.ok(t.has('layouts/fleet.json'));
  assert.deepEqual(t.switches(), ['{"name":"fleet"}']);
  t.done();
  // It shows fleet, and no fleet.json is there at all: nothing is deleted, so no switch.
  t = setup({ shown: 'fleet' });
  t.run(['--base', 'bahamut']);
  r = t.run(['--uninstall']);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(t.switches(), []);
  t.done();
});

// A2: moving to a slotted base retires the old generated fleet.json only when all four conditions hold.
function withOldFleet() {
  const t = setup();
  t.run(['--base', 'main', '--activate']);
  t.setShown('main');
  return t;
}

test('an unchanged recorded fleet.json is retired to a hidden backup when the base has the slot', () => {
  const t = withOldFleet();
  const old = t.read('layouts/fleet.json');
  const r = t.run(['--base', 'bahamut']);
  assert.equal(r.code, 0, r.out);
  assert.ok(!t.has('layouts/fleet.json'));
  const stamps = readdirSync(join(t.home, '.fleet-companion-backup'));
  assert.equal(stamps.length, 1);
  assert.match(stamps[0], /^\d{8}T\d{6}Z\.\w{6}$/);
  assert.equal(readFileSync(join(t.home, '.fleet-companion-backup', stamps[0], 'layouts/fleet.json'), 'utf8'), old);
  assert.doesNotMatch(t.read('.fleet-companion.sha256'), /layouts\/fleet\.json/);
  assert.deepEqual(t.switches(), ['{"name":"fleet"}']);
  t.done();
});

test('a fleet.json that is changed, unrecorded, shown, or under --dry-run is left with a line saying why', () => {
  const cases = [
    ['changed', (t) => writeFileSync(join(t.home, 'layouts/fleet.json'), t.read('layouts/fleet.json') + ' '), [], /leaving .*fleet\.json: it is not in .* as written.*remove it by hand/],
    ['unrecorded', (t) => rmSync(join(t.home, '.fleet-companion.sha256')), [], /leaving .*fleet\.json: it is not in .* as written/],
    ['shown', (t) => t.setShown('fleet'), [], /leaving .*fleet\.json: the window shows it/],
    ['dry-run', () => {}, ['--dry-run'], /would retire .*fleet\.json/],
  ];
  for (const [name, prep, extra, said] of cases) {
    const t = withOldFleet();
    prep(t);
    const kept = t.read('layouts/fleet.json');
    const r = t.run(['--base', 'bahamut', ...extra]);
    assert.equal(r.code, 0, `${name}: ${r.out}`);
    assert.match(r.out, said, name);
    assert.equal(t.read('layouts/fleet.json'), kept, name);
    assert.ok(!t.has('.fleet-companion-backup'), name);
    t.done();
  }
});

test('a window whose layout cannot be read, because status fails or prints garbage, keeps fleet.json', () => {
  for (const mode of ['fail', 'garbage']) {
    const t = withOldFleet();
    writeFileSync(join(t.state, 'status'), mode);
    const kept = t.read('layouts/fleet.json');
    const r = t.run(['--base', 'bahamut']);
    assert.equal(r.code, 0, `${mode}: ${r.out}`);
    assert.match(r.out, /leaving .*fleet\.json: the window's layout could not be read/, mode);
    assert.equal(t.read('layouts/fleet.json'), kept, mode);
    assert.ok(!t.has('.fleet-companion-backup'), mode);
    t.done();
  }
});

test('a retirement never overwrites an existing backup, even in the same second', () => {
  const t = withOldFleet();
  // A clock stuck on one second, and a backup already there under that very name.
  writeFileSync(join(t.root, 'bin/date'), '#!/bin/sh\necho 20260101T000000Z\n', { mode: 0o755 });
  const older = join(t.home, '.fleet-companion-backup/20260101T000000Z/layouts');
  mkdirSync(older, { recursive: true });
  writeFileSync(join(older, 'fleet.json'), 'older\n');
  let r = t.run(['--base', 'bahamut']);
  assert.equal(r.code, 0, r.out);
  // A second fleet.json retired in the same second gets its own folder too.
  r = t.run(['--base', 'main', '--activate']);
  assert.equal(r.code, 0, r.out);
  t.setShown('main');
  r = t.run(['--base', 'bahamut']);
  assert.equal(r.code, 0, r.out);
  assert.equal(readFileSync(join(older, 'fleet.json'), 'utf8'), 'older\n');
  const dirs = readdirSync(join(t.home, '.fleet-companion-backup')).sort();
  assert.equal(dirs.length, 3, dirs.join(' '));
  for (const d of dirs.slice(1)) assert.ok(existsSync(join(t.home, '.fleet-companion-backup', d, 'layouts/fleet.json')), d);
  t.done();
});


function legacyInstall() {
  const t = setup({ shown: 'bahamut', linkedHouse: false });
  writeJson(join(t.home, 'layouts/bahamut.json'), LEGACY_SLOT);
  writeFileSync(join(t.home, '.swarm-companion.base'), 'bahamut slot\n');
  const tracked = ['mods/swarm/main.js', 'mods/swarm-bar/main.js', 'mods/swarm-start/main.js', 'layouts/swarm.json'];
  const checksums = tracked.map((file) => {
    mkdirSync(dirname(join(t.home, file)), { recursive: true });
    const old = 'old installer ' + file;
    writeFileSync(join(t.home, file), old);
    return createHash('sha256').update(old).digest('hex') + '  ' + file;
  });
  writeFileSync(join(t.home, '.swarm-companion.sha256'), checksums.join('\n') + '\n');
  writeJson(join(t.home, 'programs.json'), { programs: { swarm: { name: 'swarm', tint: false, icon: 'mods/swarm/icon.svg' }, custom: { icon: 'custom.svg' } } });
  return { t, tracked, checksums };
}

test('uninstall removes owned files from both generations and preserves a customized legacy mod', () => {
  const { t, tracked } = legacyInstall();
  writeFileSync(join(t.home, 'mods/swarm-start/local.js'), 'custom');
  assert.match(t.run([]).out, /leaving .*mods\/swarm-start/);
  const result = t.run(['--uninstall']);
  assert.equal(result.code, 0, result.out);
  for (const file of [...tracked.filter((f) => !f.includes('swarm-start')), '.swarm-companion.base', '.swarm-companion.sha256']) {
    assert.equal(t.has(file), false, file);
  }
  assert.equal(t.read('mods/swarm-start/local.js'), 'custom');
  t.done();
});

test('a legacy install carries its base and ownership forward and keeps old entry points until cutover', async () => {
  const { t, tracked, checksums } = legacyInstall();
  const first = t.run(['--activate']);
  assert.equal(first.code, 0, first.out);
  assert.equal(t.read('.fleet-companion.base'), 'bahamut slot\n');
  assert.ok(!t.has('layouts/fleet.json'));
  assert.deepEqual(t.switches(), []);
  const record = t.read('.fleet-companion.sha256');
  assert.ok(record.includes(checksums.at(-1)));
  assert.equal(t.read('mods/swarm-bar/main.js'), t.read('mods/fleet-bar/main.js'));
  assert.ok(!t.has('mods/swarm-start'), 'the popup goes at once (D172)');
  const registry = { 'swarm.runs': {} };
  const calls = [];
  const notices = [];
  let activeLayout = LEGACY_SLOT;
  globalThis.herdrStub = {
    shared: (key) => registry[key], setShared: (key, value) => { registry[key] = value; },
    focused: () => null, spaces: () => [], panes: () => [], terminals: () => [],
    layout: () => activeLayout, settings: () => ({ zoom: 1 }),
    run: (name, args) => calls.push({ name, args }),
    notify: (notice) => notices.push(notice),
  };
  const { default: Bar } = await import(join(t.home, 'mods/swarm-bar/main.js'));
  const bar = new Bar();
  bar.sources = new Map();
  const local = bar.source(null);
  local.before = new Set();
  bar.reconcile();
  local.list = [{ runId: 'new', name: 'after install', status: 'completed', startedAt: 2 }];
  bar.reconcile();
  assert.equal(registry['fleet.runs'].new.name, 'after install');
  assert.equal(registry['swarm.runs'], null, 'the old key is dropped once copied (2026-12-14)');
  assert.deepEqual(notices, [], 'no workflow notices (D159)');
  bar.fit();
  assert.deepEqual(calls.at(-1), { name: 'layout.resize', args: { id: 'swarm-bar', px: 1 } });
  activeLayout = SLOTTED;
  bar.fit();
  assert.deepEqual(calls.at(-1), { name: 'layout.resize', args: { id: 'fleet-bar', px: 1 } });
  local.list = [...local.list, { runId: 'after-switch', name: 'switched', status: 'completed', startedAt: 3 }];
  bar.reconcile();
  assert.deepEqual(notices, []);
  assert.equal(t.read('mods/swarm/main.js'), t.read('mods/fleet/main.js'));
  assert.ok(t.has('mods/swarm/icon.svg'));
  assert.deepEqual(JSON.parse(t.read('programs.json')).programs, {
    fleet: { name: 'fleet', icon: 'mods/fleet/icon.svg', tint: false },
    swarm: { name: 'swarm', icon: 'mods/fleet/icon.svg', tint: false },
    custom: { icon: 'custom.svg' },
  });

  assert.notEqual(t.run(['--retire-legacy']).code, 0);
  writeJson(join(t.home, 'layouts/bahamut.json'), SLOTTED);
  const dry = t.run(['--retire-legacy', '--dry-run']);
  assert.equal(dry.code, 0, dry.out);
  assert.ok(t.has('mods/swarm-bar/main.js'));
  const retired = t.run(['--retire-legacy']);
  assert.equal(retired.code, 0, retired.out);
  for (const file of tracked.slice(1)) assert.ok(!t.has(file), file);
  assert.ok(t.has('mods/swarm/main.js'));

  // The new records suffice even after the old records go away.
  rmSync(join(t.home, '.swarm-companion.base'));
  rmSync(join(t.home, '.swarm-companion.sha256'));
  const retry = t.run([]);
  assert.equal(retry.code, 0, retry.out);
  assert.deepEqual(t.switches(), []);
  t.done();
});

test('retire-legacy ignores unrelated Fleet mod edits and warns once per customized legacy target', () => {
  const { t } = legacyInstall();
  assert.equal(t.run([]).code, 0);
  writeJson(join(t.home, 'layouts/bahamut.json'), SLOTTED);
  writeFileSync(join(t.home, 'mods/fleet/local.js'), 'local edit');
  writeFileSync(join(t.home, 'mods/swarm-bar/local.js'), 'custom bar');
  const retired = t.run(['--retire-legacy']);
  assert.equal(retired.code, 0, retired.out);
  assert.equal(retired.out.match(/leaving .*mods\/swarm-bar/g)?.length, 1, retired.out);
  assert.equal(t.has('layouts/swarm.json'), false);
  assert.equal(t.read('mods/swarm-bar/local.js'), 'custom bar');
  assert.equal(t.read('mods/fleet/local.js'), 'local edit');
  t.done();
});

test('the installer keeps custom legacy panels and program entries', () => {
  const t = setup();
  mkdirSync(join(t.home, 'mods/swarm'), { recursive: true });
  writeFileSync(join(t.home, 'mods/swarm/main.js'), 'custom');
  const programs = { swarm: { name: 'swarm', icon: 'other.svg' }, fleet: { name: 'custom Fleet', icon: 'new.svg' } };
  writeJson(join(t.home, 'programs.json'), { programs });
  const r = t.run(['--base', 'bahamut']);
  assert.equal(r.code, 0, r.out);
  assert.equal(t.read('mods/swarm/main.js'), 'custom');
  assert.deepEqual(JSON.parse(t.read('programs.json')), { programs });
  t.done();
});

// Fitz, 2027-01-01 (D172): no popup that starts workflows. An update takes the one an earlier version installed away.
test('an update removes the start popup it installed before, and leaves one somebody changed', () => {
  const t = setup();
  const popup = (text) => {
    mkdirSync(join(t.home, 'mods/fleet-start'), { recursive: true });
    writeFileSync(join(t.home, 'mods/fleet-start/main.js'), text);
  };
  assert.equal(t.run(['--base', 'bahamut']).code, 0);
  assert.ok(!t.has('mods/fleet-start'));
  popup('as installed');
  writeFileSync(join(t.home, '.fleet-companion.sha256'), `${t.read('.fleet-companion.sha256')}${createHash('sha256').update('as installed').digest('hex')}  mods/fleet-start/main.js\n`);
  assert.match(t.run(['--dry-run']).out, /would remove .*mods\/fleet-start/);
  assert.ok(t.has('mods/fleet-start/main.js'));
  const r = t.run([]);
  assert.equal(r.code, 0, r.out);
  assert.ok(!t.has('mods/fleet-start'));
  assert.ok(!t.read('.fleet-companion.sha256').includes('fleet-start'));
  popup('my own');
  assert.match(t.run([]).out, /leaving .*mods\/fleet-start/);
  assert.equal(t.read('mods/fleet-start/main.js'), 'my own');
  t.done();
});
