// npm test -- --as-macos on Linux: the folder of the stand-ins (test/macos/) that answer as macOS's own programs do.
// Null everywhere else: only a test run has FLEET_TEST_ROOT, and only that flag puts this folder in it.
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const folder = process.env.FLEET_TEST_ROOT && join(process.env.FLEET_TEST_ROOT, 'macos');
export const standIns = folder && existsSync(folder) ? folder : null;
