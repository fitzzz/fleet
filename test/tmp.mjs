// Temp folders for tests. Every one is removed when its test file's tests end, pass or fail, so none is left behind
// (2026-11-13: leftovers filled /tmp's inodes). Under npm test they sit in the run's own root (SWARM_TEST_ROOT), which
// test/run.mjs also removes; a test file run any other way puts them in the system's temp folder and still removes them.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';

const made = new Set();
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
  made.clear();
});

export function tempDir(prefix) {
  const dir = mkdtempSync(join(process.env.SWARM_TEST_ROOT ?? tmpdir(), prefix));
  made.add(dir);
  return dir;
}
