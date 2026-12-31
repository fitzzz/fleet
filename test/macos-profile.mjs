// Reads a macOS sandbox profile and says what it allows, as far as bin/read-only.sb goes: allow and deny rules on literal,
// subpath and regex paths, the last that matches deciding. Only macOS itself can say whether it takes the profile.
import { readFileSync } from 'node:fs';

function parse(text) {
  const tokens = [...text.replace(/^\s*;.*$/gm, '').matchAll(/#"([^"]*)"|"([^"]*)"|[()]|[^\s()"]+/g)];
  let at = 0;
  const next = () => {
    const token = tokens[at++];
    if (token[1] !== undefined) return { regex: new RegExp(token[1]) };
    if (token[2] !== undefined) return { text: token[2] };
    if (token[0] !== '(') return token[0];
    const list = [];
    while (tokens[at][0] !== ')') list.push(next());
    at++;
    return list;
  };
  const rules = [];
  while (at < tokens.length) rules.push(next());
  return rules;
}

export function profileOf(path, params) {
  const rules = parse(readFileSync(path, 'utf8')).filter(([verb]) => verb === 'allow' || verb === 'deny');
  const named = (operation, name) => name === 'default' || name === operation || (name.endsWith('*') && operation.startsWith(name.slice(0, -1)));
  const value = (given) => (Array.isArray(given) ? params[given[1].text] : given.text);
  const matches = ([kind, given], target) => {
    if (kind === 'literal') return target === value(given);
    if (kind === 'subpath') return target === value(given) || target.startsWith(`${value(given)}/`);
    if (kind === 'regex') return given.regex.test(target);
    if (kind === 'with') return true;
    throw new Error(`${path}: a filter this reader does not know: ${kind}`);
  };
  return (operation, target) => {
    let allowed = false;
    for (const [verb, name, ...filters] of rules) if (named(operation, name) && (!filters.length || filters.some((filter) => matches(filter, target)))) allowed = verb === 'allow';
    return allowed;
  };
}
