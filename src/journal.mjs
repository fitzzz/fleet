import { appendFileSync, existsSync, readFileSync } from 'node:fs';

export function readRows(path) {
  if (!existsSync(path)) return [];
  const rows = [];
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line) continue;
    try {
      rows.push(JSON.parse(line));
    } catch {
      // A torn last line from a killed engine: that row never happened.
    }
  }
  return rows;
}

export class Journal {
  constructor(path) {
    this.path = path;
    if (existsSync(path) && !readFileSync(path, 'utf8').endsWith('\n') && readFileSync(path).length) {
      appendFileSync(path, '\n');
    }
  }

  append(row) {
    appendFileSync(this.path, `${JSON.stringify({ ...row, at: Date.now() })}\n`);
  }
}

// result stores, and is marked replaced if it follows a result, a demotion or a failure; started
// (or starting, written just before hc run) after a result demotes it; failed removes it. resultAt
// orders results across keys.
export function fold(rows) {
  const keys = new Map();
  const entry = (key) => {
    if (!keys.has(key)) keys.set(key, { hasResult: false, started: false, failed: false, demoted: false });
    return keys.get(key);
  };
  for (const [at, row] of rows.entries()) {
    if (row.type === 'result') {
      const e = entry(row.key);
      if (e.hasResult || e.demoted || e.failed) e.replaced = true;
      e.hasResult = true;
      e.result = row;
      e.resultAt = at;
    } else if (row.type === 'started' || row.type === 'starting') {
      const e = entry(row.key);
      e.started = true;
      e.worktree = row.worktree ?? e.worktree;
      e.branch = row.branch ?? e.branch;
      e.baseCommit = row.baseCommit ?? e.baseCommit;
      // A helper's row names its asker's key, so a resume that takes the asker from the cache brings it back too.
      if (row.parentKey) Object.assign(e, { parentKey: row.parentKey, model: row.model ?? null, effort: row.effort ?? null, promptPreview: row.promptPreview ?? '' });
      if (e.hasResult) {
        e.hasResult = false;
        delete e.result;
        e.demoted = true;
      }
    } else if (row.type === 'failed') {
      const e = entry(row.key);
      e.hasResult = false;
      delete e.result;
      e.failed = true;
    }
  }
  return keys;
}
