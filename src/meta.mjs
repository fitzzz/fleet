import * as acorn from 'acorn';

export class ScriptError extends Error {}

function parse(source) {
  try {
    return acorn.parse(source, {
      ecmaVersion: 'latest',
      sourceType: 'module',
      allowReturnOutsideFunction: true,
      allowHashBang: true,
      locations: true,
    });
  } catch (e) {
    throw new ScriptError(`syntax error: ${e.message}`);
  }
}

function walk(node, visit) {
  if (Array.isArray(node)) {
    for (const item of node) walk(item, visit);
  } else if (node && typeof node.type === 'string') {
    visit(node);
    for (const key of Object.keys(node)) {
      const value = node[key];
      if (value && typeof value === 'object' && key !== 'loc') walk(value, visit);
    }
  }
}

function literal(node) {
  const refuse = (what, at = node) => {
    throw new ScriptError(`meta must be a pure literal: ${what} at line ${at.loc.start.line}`);
  };
  switch (node.type) {
    case 'Literal':
      if (node.regex || node.bigint) refuse('regular expression or bigint');
      return node.value;
    case 'TemplateLiteral':
      if (node.expressions.length) refuse('template with an expression');
      return node.quasis[0].value.cooked;
    case 'UnaryExpression':
      if (node.operator === '-' && node.argument.type === 'Literal' && typeof node.argument.value === 'number') {
        return -node.argument.value;
      }
      return refuse(`operator ${node.operator}`);
    case 'ArrayExpression':
      return node.elements.map((el) => (el === null ? refuse('array hole') : literal(el)));
    case 'ObjectExpression': {
      const out = {};
      for (const prop of node.properties) {
        if (prop.type !== 'Property' || prop.computed || prop.method || prop.shorthand || prop.kind !== 'init') {
          refuse('spread, computed key, method or shorthand', prop);
        }
        const name = prop.key.type === 'Identifier' ? prop.key.name : String(prop.key.value);
        if (name === '__proto__') refuse('__proto__', prop);
        out[name] = literal(prop.value);
      }
      return out;
    }
    default:
      return refuse(node.type);
  }
}

function checkMeta(meta) {
  for (const field of ['name', 'description']) {
    if (typeof meta[field] !== 'string' || !meta[field].trim()) {
      throw new ScriptError(`meta.${field} is required and must be a non-empty string`);
    }
  }
  for (const field of ['title', 'whenToUse']) {
    if (meta[field] !== undefined && typeof meta[field] !== 'string') {
      throw new ScriptError(`meta.${field} must be a string`);
    }
  }
  // The script deals with its own failed agents, so the lead is not told of each one (D84).
  if (meta.handlesFailures !== undefined && typeof meta.handlesFailures !== 'boolean') {
    throw new ScriptError('meta.handlesFailures must be true or false');
  }
  if (meta.phases !== undefined) {
    if (!Array.isArray(meta.phases)) throw new ScriptError('meta.phases must be an array');
    for (const phase of meta.phases) {
      if (typeof phase?.title !== 'string' || !phase.title) throw new ScriptError('each meta.phases entry needs a title');
      if (phase.detail !== undefined && typeof phase.detail !== 'string') {
        throw new ScriptError('meta.phases[].detail must be a string');
      }
    }
  }
}

// Parse a workflow script without executing anything. Returns its meta and AST.
export function parseScript(source) {
  const ast = parse(source);
  const first = ast.body[0];
  const decl = first?.declaration;
  if (
    first?.type !== 'ExportNamedDeclaration' ||
    decl?.type !== 'VariableDeclaration' ||
    decl.kind !== 'const' ||
    decl.declarations.length !== 1 ||
    decl.declarations[0].id.name !== 'meta' ||
    !decl.declarations[0].init
  ) {
    throw new ScriptError('the script must start with: export const meta = {name, description, ...}');
  }
  walk(ast.body.slice(1), (node) => {
    if (node.type === 'ImportDeclaration' || node.type.startsWith('Export')) {
      throw new ScriptError(`only meta may be exported and imports are unavailable (line ${node.loc.start.line})`);
    }
    if (node.type === 'ImportExpression' || node.type === 'MetaProperty') {
      throw new ScriptError(`import is unavailable in workflow scripts (line ${node.loc.start.line})`);
    }
    if (node.type === 'VariableDeclaration' && node.kind === 'await using') {
      throw new ScriptError(`await using is unavailable in workflow scripts (line ${node.loc.start.line})`);
    }
  });
  const init = decl.declarations[0].init;
  const meta = literal(init);
  if (init.type !== 'ObjectExpression') throw new ScriptError('meta must be an object literal');
  checkMeta(meta);
  return { meta, ast, exportStart: first.start, metaNode: init };
}

const isMember = (node, object, property) =>
  node.type === 'MemberExpression' &&
  node.object.type === 'Identifier' &&
  node.object.name === object &&
  (node.computed ? node.property.value === property : node.property.name === property);

// The literal forms a reader would write by accident. Aliases get past this scan and hit
// the runtime shims in the sandbox instead.
export function scanDeterminism(ast) {
  const found = [];
  const flag = (node, what) => found.push({ line: node.loc.start.line, column: node.loc.start.column, what });
  walk(ast, (node) => {
    if (isMember(node, 'Date', 'now')) flag(node, 'Date.now');
    else if (isMember(node, 'Math', 'random')) flag(node, 'Math.random');
    else if (node.type === 'NewExpression' && node.callee.name === 'Date' && node.arguments.length === 0) flag(node, 'new Date()');
    else if (node.type === 'CallExpression' && node.callee.type === 'Identifier' && node.callee.name === 'Date') flag(node, 'Date()');
  });
  return found;
}

// Everything `run`, `check` and the registry want to know, with errors as text a model can act on.
export function checkScript(source) {
  const { meta, ast } = parseScript(source);
  const nondeterministic = scanDeterminism(ast);
  if (nondeterministic.length) {
    const lines = nondeterministic.map((f) => `line ${f.line}: ${f.what}`).join('; ');
    throw new ScriptError(`unavailable in workflow scripts (breaks resume): ${lines}. Pass the value in through args, or get it from an agent.`);
  }
  return meta;
}

// Rewrites meta.name in place, leaving every other byte of the script alone.
export function renameMeta(source, newName) {
  const { metaNode } = parseScript(source);
  const prop = metaNode.properties.find((p) => (p.key.name ?? p.key.value) === 'name');
  return source.slice(0, prop.value.start) + JSON.stringify(newName) + source.slice(prop.value.end);
}

// Every direct agent() / agentDetail() call in the script's body, read without running anything: its line, the callee,
// and its options as written. `form` is 'none' (no options argument), 'literal' (an object literal) or 'dynamic' (a
// variable, a call, a spread in the argument list, anything else). In a literal, `keys` is every name written and
// `props` each name's value as the call sees it: the last one written after the last spread or computed key, as a
// later spread or computed key can overwrite what comes before it. `open` is true when the literal has a spread or a
// computed key, so a name not among `props` may still be set. A call through another name (a wrapper's parameter, an
// alias) is not seen.
export function agentCalls(ast) {
  const calls = [];
  walk(ast.body.slice(1), (node) => {
    if (node.type !== 'CallExpression' || node.callee.type !== 'Identifier' || !['agent', 'agentDetail'].includes(node.callee.name)) return;
    const opts = node.arguments[1];
    // agent(...a) or agent(p, ...a): any argument can be the options, so they are not determined.
    const spread = node.arguments.slice(0, 2).some((a) => a.type === 'SpreadElement');
    const props = new Map();
    const keys = new Set();
    let open = false;
    if (!spread && opts?.type === 'ObjectExpression') {
      for (const p of opts.properties) {
        if (p.type === 'Property' && !p.computed) {
          const name = p.key.name ?? String(p.key.value);
          keys.add(name);
          props.set(name, p.value);
        } else {
          open = true;
          props.clear();
        }
      }
    }
    const form = spread ? 'dynamic' : opts === undefined ? 'none' : opts.type === 'ObjectExpression' ? 'literal' : 'dynamic';
    calls.push({ line: node.loc.start.line, callee: node.callee.name, node, form, props, keys, open });
  });
  return calls;
}

// A plain string written in the source: a string literal or a template with no expression; null for anything else.
export const literalText = (node) => (node?.type === 'Literal' && typeof node.value === 'string' ? node.value : node?.type === 'TemplateLiteral' && !node.expressions.length ? node.quasis[0].value.cooked : null);

// The literal runner and model of each agent() / agentDetail() call whose options are an object literal, for the
// model catalog's flag (D89). A model or runner that is not a plain string is not seen, and a call that names a
// profile and no runner is skipped, as the profile holds the runner. It reads the first property of a name, as it did
// before agentCalls existed, so check's `flagged` and run's catalog lines are unchanged (D118, merge 4); the advice
// reads agentCalls, which follows what the call sees.
export function scanAgentModels(source) {
  const { ast } = parseScript(source);
  const found = [];
  walk(ast.body.slice(1), (node) => {
    if (node.type !== 'CallExpression' || node.callee.type !== 'Identifier' || !['agent', 'agentDetail'].includes(node.callee.name)) return;
    const opts = node.arguments[1];
    if (opts?.type !== 'ObjectExpression') return;
    const get = (name) => opts.properties.find((p) => p.type === 'Property' && !p.computed && (p.key.name ?? p.key.value) === name)?.value;
    const model = literalText(get('model'));
    if (model === null) return;
    const runner = literalText(get('runner'));
    if (runner === null && get('runner') !== undefined) return;
    if (runner === null && get('profile') !== undefined) return;
    found.push({ line: node.loc.start.line, runner, model });
  });
  return found;
}
