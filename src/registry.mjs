import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { PKG_ROOT } from './config.mjs';
import { checkScript, parseScript, renameMeta } from './meta.mjs';
import { appDir, configHome } from './state.mjs';

const userDir = () => join(configHome(), 'fleet', 'workflows');
const legacyUserDir = () => join(configHome(), 'swarm', 'workflows');

function userDirs() {
  const current = userDir();
  const legacy = legacyUserDir();
  try {
    if (realpathSync(current) === realpathSync(legacy)) return [current];
  } catch {
    // A directory can be absent. The scan skips missing paths.
  }
  return [legacy, current];
}

// What `fleet run` reads as a script's path, never as a saved workflow's name. `-` is stdin.
export const readsAsPath = (target) => target.includes('/') || target.endsWith('.js');
export const savedName = (name) => name.replace(/^swarm-/, 'fleet-');
const NOT_A_NAME = 'fleet run reads it as a file path or stdin, so it cannot run by name';

// Lowest precedence first. Walks from the filesystem root down so the nearest directory wins;
// at one level .herdr beats .claude because it is this tool's own.
function searchDirs(cwd) {
  const dirs = [
    { dir: join(PKG_ROOT, 'workflows'), source: 'builtin' },
    ...userDirs().map((dir) => ({ dir, source: 'user' })),
  ];
  const chain = [];
  for (let d = cwd; ; d = dirname(d)) {
    chain.unshift(d);
    if (d === dirname(d)) break;
  }
  for (const d of chain) {
    dirs.push({ dir: join(d, '.claude', 'workflows'), source: 'project' });
    dirs.push({ dir: join(d, '.herdr', 'workflows'), source: 'project' });
  }
  return dirs;
}

export function listSaved(cwd) {
  const good = new Map();
  const broken = [];
  for (const { dir, source } of searchDirs(cwd)) {
    if (!existsSync(dir)) continue;
    const local = new Map();
    for (const entry of readdirSync(dir).sort()) {
      if (!entry.endsWith('.js')) continue;
      const path = join(dir, entry);
      const stem = basename(entry, '.js');
      try {
        const meta = checkScript(readFileSync(path, 'utf8'));
        // Run by name it would be a file in the current folder, or another script there (the Companion runs by name too).
        if (meta.name === '-' || readsAsPath(meta.name)) throw new Error(`meta.name "${meta.name}": ${NOT_A_NAME}; rename it`);
        const name = savedName(meta.name);
        // In the same directory, the canonical metadata name wins over its earlier spelling.
        if (name !== meta.name && local.get(name)?.originalName === name) continue;
        local.set(name, {
          name,
          originalName: meta.name,
          description: meta.description,
          whenToUse: meta.whenToUse ?? null,
          phases: meta.phases ?? [],
          path,
          source,
          ...(stem === name ? {} : { stemDiffers: stem }),
        });
      } catch (e) {
        broken.push({ name: savedName(stem), path, source, error: e.message });
      }
    }
    for (const [name, workflow] of local) good.set(name, workflow);
  }
  return { workflows: [...good.values()].sort((a, b) => a.name.localeCompare(b.name)), broken };
}

export function saveWorkflow(source, { name, project, cwd, force }) {
  const { meta } = parseScript(source);
  const target = savedName(name ?? meta.name);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(target)) {
    throw new Error(`"${target}" cannot be a saved workflow name: use letters, digits, dot, dash and underscore. Pass --name.`);
  }
  if (readsAsPath(target)) throw new Error(`"${target}" cannot be a saved workflow name: ${NOT_A_NAME}. Pass --name without .js.`);
  const dir = project ? join(cwd, '.herdr', 'workflows') : join(appDir(configHome(), ''), 'workflows');
  const path = join(dir, `${target}.js`);
  if (existsSync(path) && !force) throw new Error(`${path} exists; pass --force to overwrite it`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path, target === meta.name ? source : renameMeta(source, target));
  return { name: target, path };
}
