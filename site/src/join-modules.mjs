// Joins a script and everything it imports into one file, so a page needs one request for all of it. Each module
// becomes a function that is called once and returns what the module exports, so no names can clash. It knows the few
// forms this site uses, `import { a, b as c } from './file.mjs';` and `export` before a declaration, and stops at others.
import { readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

const IMPORT = /^import\s*\{([^}]*)\}\s*from\s*'(\.{1,2}\/[^']+)';$/gm;
const EXPORT = /^export (?=(?:async function|function|class|const) (\w+))/gm;

export function joinModules(main) {
  const names = new Map();
  const parts = [];
  function add(file) {
    if (names.has(file)) {
      if (!names.get(file)) throw new Error(`${file} imports itself through another module`);
      return names.get(file);
    }
    names.set(file, '');
    const exported = [];
    const text = readFileSync(file, 'utf8')
      .replace(IMPORT, (_, list, path) => `const {${list.replace(/\s+as\s+/g, ': ')}} = ${add(join(dirname(file), path))};`)
      .replace(EXPORT, (_, name) => {
        exported.push(name);
        return '';
      });
    const other = text.match(/^(?:import|export)\b.*/m);
    if (other) throw new Error(`${file} has a line that cannot be joined: ${other[0]}`);
    const name = `module${parts.length}`;
    parts.push(`// ${relative(dirname(main), file)}\nconst ${name} = (() => {\n${text}return { ${exported.join(', ')} };\n})();\n`);
    names.set(file, name);
    return name;
  }
  add(main);
  return parts.join('\n');
}
