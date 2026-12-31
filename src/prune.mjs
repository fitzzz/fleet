import { randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, renameSync, rmdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { pinnedFolder } from './platform/index.mjs';
import { activityRoot, engineHeld, inOwnDir, lockOwner, pidNamespace, readJson, releaseLock, runsRoot, takeLock } from './state.mjs';
import { keptLine, Sweep, sweepForPrune } from './sweep.mjs';

export const RETENTION_DAYS = 14;
const DAY_MS = 86_400_000;
const FINISHED = new Set(['completed', 'failed', 'killed']);
const LOCKS = ['resume.lock', 'sweep.lock'];
const RECORDS = ['run.json', 'state.json', 'result.json', 'journal.jsonl', 'sweep-memo.json', 'lock', ...LOCKS];
const stat = (path) => lstatSync(path, { throwIfNoEntry: false });

// Keep the opened directory pinned while git runs. Open every directory without following its final component.
async function withDirectory(path, use) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    return await use(pinnedFolder(fd), fstatSync(fd));
  } finally {
    closeSync(fd);
  }
}

function treeBytes(path, remove) {
  const entry = lstatSync(path);
  let bytes = entry.blocks * 512;
  if (!entry.isDirectory()) {
    if (remove) unlinkSync(path);
    return bytes;
  }
  bytes += inOwnDir(path, (dir) => readdirSync(dir).reduce((sum, name) => sum + treeBytes(join(dir, name), remove), 0));
  if (remove) rmdirSync(path);
  return bytes;
}

function candidate(dir, runId, cutoff, mtimeMs, ownLocks = false) {
  const records = Object.fromEntries(RECORDS.map((name) => [name, stat(join(dir, name))]));
  if (Object.values(records).some((entry) => entry && !entry.isFile())) throw new Error('a run record is not a regular file');
  const record = records['run.json'];
  const run = record && readJson(join(dir, 'run.json'));
  if (run?.id !== runId || stat(join(dir, 'resume.undo')) || engineHeld(dir)) return null;
  const foreign = run.pidNamespace && run.pidNamespace !== pidNamespace();
  if (!ownLocks && LOCKS.some((name) => foreign ? records[name] : lockOwner(dir, name))) return null;
  const state = readJson(join(dir, 'state.json'));
  const result = readJson(join(dir, 'result.json'));
  // Like fleet status, a known engine that died without an outcome counts as killed.
  const lost = run.engineTerminal && !records['result.json'] && !FINISHED.has(state?.status);
  const status = result?.status ?? (lost ? 'killed' : state?.status);
  if (!FINISHED.has(status)) return null;
  const endedAt = state?.endedAt ?? result?.endedAt ?? mtimeMs;
  return Number.isFinite(endedAt) && endedAt < cutoff ? { endedAt, status, record } : null;
}

function removeActivity(root, runId) {
  try {
    inOwnDir(root, (dir) => unlinkSync(join(dir, runId)));
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
}

async function pruneRun(root, activity, runId, cutoff, sweep) {
  const path = join(root, runId);
  if (!stat(path)?.isDirectory()) return null;
  return withDirectory(path, async (dir, folder) => {
    const entry = candidate(dir, runId, cutoff, folder.mtimeMs);
    if (!entry) return null;
    const held = [];
    try {
      if (!sweep.dryRun) {
        for (const name of LOCKS) {
          try {
            takeLock(dir, name);
            held.push(name);
          } catch (e) {
            if (lockOwner(dir, name)) return null;
            throw e;
          }
        }
        // Ignore our locks on the second check. A resume could have changed this run before we acquired them.
        const current = candidate(dir, runId, cutoff, folder.mtimeMs, true);
        if (!current || current.record.ino !== entry.record.ino) return null;
      }
      const worktrees = await sweepForPrune(dir, runId, sweep);
      if (sweep.dryRun) return { runId, status: entry.status, endedAt: entry.endedAt, bytes: treeBytes(path, false), worktrees };
      const current = stat(path);
      if (!current?.isDirectory() || current.ino !== folder.ino || current.dev !== folder.dev || engineHeld(dir)) return null;
      // Remove the run id atomically while it is locked, so a resume sees a whole run or no run.
      const name = `.prune-${runId}-${randomUUID()}`;
      const detached = join(root, name);
      renameSync(path, detached);
      for (const lock of held.splice(0).reverse()) releaseLock(dir, lock);
      let bytes;
      try {
        bytes = treeBytes(detached, true);
      } catch (e) {
        throw new Error(`could not finish deleting ${name}: ${e.message}`);
      }
      try {
        removeActivity(activity, runId);
      } catch (e) {
        return { runId, status: entry.status, endedAt: entry.endedAt, bytes, worktrees, activityError: e.message };
      }
      return { runId, status: entry.status, endedAt: entry.endedAt, bytes, worktrees };
    } finally {
      for (const name of held.reverse()) releaseLock(dir, name);
    }
  });
}

export async function pruneRuns({ days = RETENTION_DAYS, dryRun = false } = {}) {
  const cutoff = Date.now() - days * DAY_MS;
  const sweep = new Sweep({ dryRun });
  const runs = [];
  const errors = [];
  const root = runsRoot();
  const activity = activityRoot();
  if (stat(root)) {
    await withDirectory(root, async (dir) => {
      for (const runId of readdirSync(dir).filter((id) => /^wf_[a-z0-9-]{6,}$/.test(id)).sort()) {
        try {
          const run = await pruneRun(dir, activity, runId, cutoff, sweep);
          if (!run) continue;
          runs.push(run);
          if (run.activityError) errors.push({ runId, reason: run.activityError });
        } catch (e) {
          if (e.code !== 'ENOENT') errors.push({ runId, reason: e.message });
        }
      }
    });
  }
  return { days, dryRun, count: runs.length, bytes: runs.reduce((sum, run) => sum + run.bytes, 0), runs, errors };
}

export const pruneSummary = ({ count, bytes, dryRun }) =>
  `${dryRun ? 'would remove' : 'removed'} ${count} finished ${count === 1 ? 'run' : 'runs'} (${(bytes / 1e9).toFixed(2)} GB)`;

export function keptWorktrees(runs) {
  return runs.flatMap(({ runId, worktrees }) => worktrees
    .filter(({ action }) => action === 'kept')
    .map((row) => `${runId} ${keptLine(row.label, row, row.reason)}`));
}

export async function pruneAtLaunch() {
  try {
    const result = await pruneRuns();
    if (result.count) {
      const details = [...keptWorktrees(result.runs), ...result.errors.map(({ runId, reason }) => `${runId}: ${reason}`)];
      process.stderr.write(`fleet: ${[pruneSummary(result), ...details].join('. ').replace(/[\r\n]+/g, ' ')}\n`);
    }
  } catch {}
}
