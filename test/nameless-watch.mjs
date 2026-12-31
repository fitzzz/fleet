// Loaded into a run (NODE_OPTIONS=--import) to make fs.watch report no file names, as it may on macOS.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const { watch } = fs;
fs.watch = (path, listener) => watch(path, (event) => listener(event, null));
syncBuiltinESMExports();
