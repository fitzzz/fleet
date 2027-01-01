// Loaded into a run (NODE_OPTIONS=--import) to make fs.watch what it can be on macOS: no file names in its events or, as
// nameless-watch.mjs?missed, no events.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const missed = import.meta.url.endsWith('?missed');
const { watch } = fs;
fs.watch = (path, listener) => watch(path, (event) => missed || listener(event, null));
syncBuiltinESMExports();
