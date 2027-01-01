import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadConfig, resolveProfile } from '../src/config.mjs';
import { buildRunnerArgv } from '../src/runners/index.mjs';
import { tempDir } from './tmp.mjs';

const PLUGIN_CHECK = fileURLToPath(new URL('../bin/check-claude-worker-plugins.mjs', import.meta.url));

const put = (path, data) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(data));
};

test('Claude launch and resume disable discovered plugins for normal and read-only workers and helpers', (t) => {
  const root = tempDir('claude-isolation-');
  const user = join(root, 'user');
  const repo = join(root, 'repo');
  const sub = join(repo, 'sub');
  const link = join(root, 'link');
  mkdirSync(sub, { recursive: true });
  symlinkSync(sub, link);
  const saved = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = user;
  t.after(() => {
    if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = saved;
  });

  put(join(user, 'settings.json'), { enabledPlugins: { 'user@market': true } });
  put(join(user, 'plugins', 'installed_plugins.json'), { plugins: { 'installed@market': [] } });
  put(join(user, 'plugins', 'synced', 'account', 'manifest.json'), { plugins: [{ name: 'cloud', marketplaceName: 'market' }] });
  put(join(user, 'skills', 'folder', '.claude-plugin', 'plugin.json'), { name: 'local-skill' });
  put(join(repo, '.claude', 'settings.json'), { enabledPlugins: { 'project@market': true, 'user@market': false } });
  put(join(sub, '.claude', 'settings.local.json'), { enabledPlugins: { 'worktree@market': true } });

  const config = loadConfig(join(root, 'no-config.json'));
  const claude = resolveProfile({ model: 'haiku' }, config);
  const plugins = {
    'cloud@market': false,
    'cloud@synced': false,
    'installed@market': false,
    'local-skill@skills-dir': false,
    'project@market': false,
    'user@market': false,
    'worktree@market': false,
  };
  for (const [readOnly, helpers] of [[false, false], [false, true], [true, false], [true, true]]) {
    const argv = buildRunnerArgv(claude, { readOnly }, config, {
      fleet: '/x/fleet', runDir: root, agentDir: join(root, 'agent'), cwd: link, prompt: 'p',
      helpers, ...(readOnly ? { resumeId: 'old' } : { sessionId: 'new' }),
    });
    assert.ok(argv.includes('--disable-slash-commands'));
    assert.ok(argv.includes('--strict-mcp-config'));
    assert.ok(argv.includes('--no-chrome'), 'D171');
    assert.ok(!argv.includes('--mcp-config'));
    assert.equal(argv.filter((word) => word === '--settings').length, 1);
    assert.deepEqual(JSON.parse(argv[argv.indexOf('--settings') + 1]).enabledPlugins, plugins);
    assert.ok(argv.includes('Bash(/x/fleet return:*)'));
    assert.equal(argv.includes('Bash(/x/fleet helper:*)'), helpers);
  }

  put(join(sub, '.claude', 'settings.local.json'), { enabledPlugins: { 'new@market': true } });
  const resumed = buildRunnerArgv(claude, {}, config, { runDir: root, cwd: link, resumeId: 'old', prompt: 'p' });
  delete plugins['worktree@market'];
  assert.deepEqual(JSON.parse(resumed[resumed.indexOf('--settings') + 1]).enabledPlugins, { ...plugins, 'new@market': false });
});

test('check-claude-worker-plugins flags leaked plugins, non-JSON output and launcher failures', () => {
  const root = tempDir('claude-plugin-check-');
  const fake = join(root, 'fake-claude.mjs');
  writeFileSync(fake, [
    'const mode = process.argv[2];',
    'if (mode === "clean") process.stdout.write(JSON.stringify([{ id: "cc-plugin-agents-md@builtin", enabled: true }, { id: "figma@official", enabled: false }]));',
    'else if (mode === "leak") process.stdout.write(JSON.stringify([{ id: "cc-plugin-agents-md@builtin", enabled: true }, { id: "leak@market", enabled: true }]));',
    'else if (mode === "bad-json") process.stdout.write("warning: banner\\n");',
    'else if (mode === "not-list") process.stdout.write("{}");',
    'else process.exit(2);',
  ].join('\n'));
  const run = (mode) => spawnSync(process.execPath, [PLUGIN_CHECK, process.execPath, fake, mode], {
    cwd: root, encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: join(root, 'empty-claude') },
  });

  const clean = run('clean');
  assert.equal(clean.status, 0, clean.stderr);
  assert.equal(clean.stderr, '');

  const leak = run('leak');
  assert.equal(leak.status, 1);
  assert.match(leak.stderr, /flagged: Claude worker plugin enabled: leak@market/);

  const badJson = run('bad-json');
  assert.equal(badJson.status, 1);
  assert.match(badJson.stderr, /flagged: Claude worker plugin inventory was not JSON:/);

  const notList = run('not-list');
  assert.equal(notList.status, 1);
  assert.match(notList.stderr, /flagged: Claude worker plugin inventory was not a list/);

  const failed = run('fail');
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /flagged: Claude worker plugin inventory failed: exit 2/);
});
