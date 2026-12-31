// The bash macOS has, 3.2.57, for testing the installers on Linux: node test/tools/bash32.mjs builds it once from GNU's
// source into ~/.cache/fleet-test. It needs a C compiler and make.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { cpus, homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

const SOURCE = 'https://ftp.gnu.org/gnu/bash/bash-3.2.57.tar.gz';
const SHA256 = '3fa9daf85ebf35068f090ce51283ddeeb3c75eb5bc70b1a4a7cb05868bfe06a4';
const BUILT = join(homedir(), '.cache', 'fleet-test', 'bash-3.2.57');

export function findBash32() {
  return ['/bin/bash', BUILT].find((path) => existsSync(path) && /version 3\.2\./.test(spawnSync(path, ['--version'], { encoding: 'utf8' }).stdout)) ?? null;
}

if (import.meta.main && !findBash32()) {
  const dir = mkdtempSync(join(tmpdir(), 'bash32-'));
  const run = (command, args, cwd = dir) => execFileSync(command, args, { cwd, stdio: ['ignore', 'ignore', 'inherit'] });
  try {
    run('curl', ['-fsSLo', 'bash.tar.gz', SOURCE]);
    const sum = createHash('sha256').update(readFileSync(join(dir, 'bash.tar.gz'))).digest('hex');
    if (sum !== SHA256) throw new Error(`${SOURCE} has the checksum ${sum}, not ${SHA256}`);
    run('tar', ['-xzf', 'bash.tar.gz']);
    const source = join(dir, 'bash-3.2.57');
    // Its C is from before today's compilers made these errors.
    const flags = '-std=gnu89 -fcommon -O1 -w -Wno-error=implicit-function-declaration -Wno-error=implicit-int -Wno-error=int-conversion -Wno-error=incompatible-pointer-types';
    run('./configure', ['--without-bash-malloc', '--disable-nls', 'CC=gcc -std=gnu89 -fcommon -fpermissive -w', `CFLAGS=${flags}`], source);
    run('make', [`-j${cpus().length}`, 'bash'], source);
    mkdirSync(join(homedir(), '.cache', 'fleet-test'), { recursive: true });
    copyFileSync(join(source, 'bash'), BUILT);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (import.meta.main) console.log(findBash32() ?? 'no bash 3.2 could be built');
