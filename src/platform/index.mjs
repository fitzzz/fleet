// What fleet asks of the system it runs on: its processes, their files, and folders held open. Nothing outside this
// folder reads /proc or names ps, lsof or caffeinate. It imports only node's own modules, since src/cli.mjs loads it on
// every call. linux.mjs and macos.mjs export the same names (test/platform-macos.test.mjs).
import * as linux from './linux.mjs';
import * as macos from './macos.mjs';
import { standIns } from './stand-ins.mjs';

const here = process.platform === 'darwin' || standIns ? macos : linux;

export const {
  coreSocket, environOf, helpersUntil, keepAwake, lockEnv, lockHeld, lockNeeds, lockNests, lockNote, lockReads, lockShell, lockTest,
  openFilesOf, pidNamespace, processes, processStart, programFolders, realFolder, sameClaude, workNote, workUnder, workingFolders,
} = here;
// The folder's real name, or the one given when there is no such folder.
export const realOr = (path) => {
  try {
    return realFolder(path);
  } catch {
    return path;
  }
};
// Linux has no /.vol, whatever stands in for the rest.
export const { pinnedFolder } = process.platform === 'darwin' ? macos : linux;
