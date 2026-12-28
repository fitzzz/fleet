// The small template language of the HTML files in src/sections/.
//   {{> name}}                    another template, indented like the line it stands on
//   {{#each list}} ... {{/each}}  its content once per item; the item's own fields are found first, or {{item}} itself
//   {{path.to.value}}             a value as text
//   {{{path.to.value}}}           a value that is HTML
// A name that does not exist stops the build.
const TAG = /(\{\{\{[^{}]+\}\}\}|\{\{[^{}]+\}\})/;
const LOOP_LINE = /^[ \t]*(\{\{(?:#each [\w.]+|\/each)\}\})[ \t]*\n/gm;
const INCLUDE_LINE = /^([ \t]*)\{\{> ([\w-]+)\}\}$/gm;

export function renderTemplate(name, templates, values) {
  const tokens = include(name, templates).replace(LOOP_LINE, '$1').split(TAG);
  return write(parse(tokens), [values]);
}

export const escapeHtml = (text) =>
  String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

function include(name, templates) {
  if (!Object.hasOwn(templates, name)) throw new Error(`no template is called ${name}`);
  return templates[name].trimEnd().replace(INCLUDE_LINE, (_, indent, child) =>
    include(child, templates).replace(/^(?=.)/gm, indent));
}

// Turns the tokens up to the end, or up to a loop's {{/each}}, into strings, values and loops.
function parse(tokens) {
  const nodes = [];
  while (tokens.length) {
    const token = tokens.shift();
    if (token === '{{/each}}') break;
    if (token.startsWith('{{{')) nodes.push({ value: token.slice(3, -3).trim(), html: true });
    else if (token.startsWith('{{#each ')) nodes.push({ list: token.slice(8, -2).trim(), body: parse(tokens) });
    else if (token.startsWith('{{')) nodes.push({ value: token.slice(2, -2).trim() });
    else nodes.push(token);
  }
  return nodes;
}

function write(nodes, scopes) {
  return nodes.map((node) => {
    if (typeof node === 'string') return node;
    if (node.list) return look(node.list, scopes).map((item) => write(node.body, [item, { item }, ...scopes])).join('');
    const value = look(node.value, scopes);
    return node.html ? value : escapeHtml(value);
  }).join('');
}

// The nearest scope that has the path's first name decides.
function look(path, scopes) {
  const [first, ...rest] = path.split('.');
  const scope = scopes.find((values) => Object(values) === values && first in values);
  const value = rest.reduce((object, key) => object?.[key], scope?.[first]);
  if (value === undefined) throw new Error(`no value is called ${path}`);
  return value;
}
