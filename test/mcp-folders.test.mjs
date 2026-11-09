import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { claudeFolderServers } from '../src/agents.mjs';

const root = mkdtempSync(join(process.env.SWARM_TEST_ROOT ?? tmpdir(), 'mcpsym-'));
after(() => rmSync(root, { recursive: true, force: true }));
const write = (dir, servers) => writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: servers }));

test('claudeFolderServers: a cwd reached through a symlink gets the servers above both its paths', () => {
  const above = claudeFolderServers(root).map((s) => s.name);
  const names = (cwd) => claudeFolderServers(cwd).map((s) => s.name).filter((n) => !above.includes(n));
  // The repository holds the agent's real folder; the link lives elsewhere, beside its own .mcp.json.
  const repo = join(root, 'repo');
  const sub = join(repo, 'packages', 'app');
  mkdirSync(sub, { recursive: true });
  write(repo, { 'repo-root': { command: 'php' } });
  write(sub, { here: { command: 'x' } });
  const links = join(root, 'links');
  mkdirSync(links);
  write(links, { 'link-side': { command: 'y' } });
  const link = join(links, 'app');
  symlinkSync(sub, link);
  // Above the physical folder (repo-root) and above the link (link-side), whichever path Claude Code walks.
  assert.deepEqual(names(link), ['here', 'link-side', 'repo-root']);
  // No symlink: the one chain, as before.
  assert.deepEqual(names(sub), ['here', 'repo-root']);
  // A cwd that does not resolve still reads its lexical chain.
  assert.deepEqual(names(join(links, 'gone')), ['link-side']);
});
