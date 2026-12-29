// When a page's own words or data last changed, and when they first came: from the commits that touched its files.
import { spawnSync } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export function datesOf(root, paths) {
  const log = spawnSync('git', ['log', '--format=%cI', '--', ...paths], { cwd: root, encoding: 'utf8' });
  const dates = log.status === 0 ? log.stdout.split('\n').filter(Boolean) : [];
  if (dates.length) return { changed: moment(dates[0]), published: moment(dates.at(-1)) };
  // A page that is not committed yet, or a copy without git: the time its files were saved. Publishing refuses both.
  const saved = moment(Math.max(...paths.flatMap((path) => filesIn(join(root, path))).map((file) => statSync(file).mtimeMs)));
  return { changed: saved, published: saved };
}

const filesIn = (path) => (statSync(path).isDirectory() ? readdirSync(path).map((name) => join(path, name)) : [path]);

const moment = (time) => new Date(time).toISOString().replace(/\.\d+Z$/, 'Z');
