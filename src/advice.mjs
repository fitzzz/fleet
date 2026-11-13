// What `swarm check` points a lead to (D118, merge 4): read from the script's source, never by running it. Advice on
// stderr, never a refusal: nothing here changes what check or run accepts, and stdout keeps its JSON.
// Each option of an agent() call is in one of three states: known present (written in a literal options object),
// known absent (a literal object with no spread or computed key that does not name it, or no options at all), and not
// determined (a variable, a spread, a computed key, a call's result, a wrapper's parameter, or what a profile holds).
// Only known absence is ever reported as missing. A kind is never inferred from the prompt's words.
import { IGNORED_OPTS, KNOWN_OPTS } from './agents.mjs';
import { KINDS, kindFlag } from './kinds.mjs';
import { agentCalls, literalText, parseScript } from './meta.mjs';
import { kindRow } from './model-guide.mjs';
import { vendorOfModel } from './models.mjs';

// About 5,000 bytes of advice (ASTRA-REVIEW section 5, "Preflight boundaries"); fatal errors are never counted or cut.
export const ADVICE_BYTES = 5000;
const RUNNER_PAGES = ['claude', 'codex', 'agy', 'muse'];
// The topic page for each option a script can be seen to use, by the routes of src/skill-pages.mjs.
const OPTION_TOPICS = [
  ['readOnly', 'readonly', (v) => !(v?.type === 'Literal' && v.value === false)],
  ['isolation', 'worktrees', (v) => literalText(v) === null || literalText(v) === 'worktree'],
  ['helpers', 'helpers', (v) => !(v?.type === 'Literal' && v.value === false)],
  ['profile', 'profiles'],
  ['tier', 'profiles'],
  ['accounts', 'accounts'],
  ['permissions', 'permissions'],
  ['stallMs', 'recovery'],
  ['toolStallMs', 'recovery'],
];
const WHY = { isolation: "isolation: 'worktree'", profile: 'profile (its runner, model and effort are in the config, not determined here)' };
// Calls whose results depend on timing, which the resume page is about: a key must not depend on timing.
const TIMING = ['all', 'allSettled', 'race', 'any'];

// The state of one option of a call: { state: 'present', node } | { state: 'absent' } | { state: 'unknown' }.
export function optionOf(call, name) {
  if (call.form === 'none') return { state: 'absent' };
  if (call.form === 'dynamic') return { state: 'unknown' };
  if (call.props.has(name)) return { state: 'present', node: call.props.get(name) };
  return { state: call.open ? 'unknown' : 'absent' };
}

// The strings an option can be, when every way it can be is written: 'review', a ? 'browser' : 'review', a || 'plan'.
// { values, complete }: complete is false when some branch is not a plain string.
export function literalChoices(node) {
  const text = literalText(node);
  if (text !== null) return { values: [text], complete: true };
  const parts = node?.type === 'ConditionalExpression' ? [node.consequent, node.alternate]
    : node?.type === 'LogicalExpression' ? [node.left, node.right] : null;
  if (!parts) return { values: [], complete: false };
  const each = parts.map(literalChoices);
  // `a || 'plan'`: the left side is a value only when it is itself a string.
  return { values: [...new Set(each.flatMap((c) => c.values))], complete: each.every((c) => c.complete) };
}

const lines = (list) => {
  const shown = list.slice(0, 8).join(', ');
  return `line${list.length > 1 ? 's' : ''} ${shown}${list.length > 8 ? ` and ${list.length - 8} more` : ''}`;
};

// A kind's start and step-up, as the guide words them (the shared renderer, kindRow), on one line with its lookup.
function kindLine(picks, kind, at) {
  const where = `kind ${kind} (${lines(at)})`;
  const lookup = `swarm --skill models ${kind}`;
  const row = picks ? kindRow(picks, kind) : null;
  if (!row) return { text: `${where}: no model picks to show here (models/picks.json is missing, unreadable or has no ${kind} row); every pick with its role: ${lookup}`, command: lookup };
  const part = (col) => {
    const c = row.columns.find((x) => x.col === col);
    return `${c.title}: ${c.text ?? `not shown (${c.problem})`}.`;
  };
  return { text: `${where}: ${part('start')} ${part('stepUp')} The cheaper pick and what does not pay: ${lookup}`, command: lookup };
}

// The advice for a script: [{ text, command }] in order, most relevant first. `lead` is the lead's runner ('claude',
// 'codex', 'agy', 'muse') or null when not determined; `picks` models/picks.json or null; `catalog` the model catalog
// or null. Throws ScriptError only where parseScript does (check has already parsed the script by then).
export function adviseScript(source, { lead = null, picks = null, catalog = null } = {}) {
  const { ast } = parseScript(source);
  const calls = agentCalls(ast);
  const flags = new Map();
  const flag = (text, line, command = null) => {
    if (!flags.has(text)) flags.set(text, { lines: [], command });
    if (!flags.get(text).lines.includes(line)) flags.get(text).lines.push(line);
  };
  const kinds = new Map();
  const topics = new Map();
  const point = (topic, line, why) => {
    if (!topics.has(topic)) topics.set(topic, { lines: [], why: new Set() });
    const t = topics.get(topic);
    if (!t.lines.includes(line)) t.lines.push(line);
    t.why.add(why);
  };
  const noKind = [];
  const notRead = [];
  const runners = new Map();

  for (const call of calls) {
    const { line } = call;
    if (call.form === 'dynamic' || call.open) notRead.push(line);
    for (const key of call.props.keys()) {
      if (IGNORED_OPTS.includes(key)) flag(`${key} has no effect in swarm: it is accepted so Claude Code scripts run, logged and ignored`, line);
      else if (!KNOWN_OPTS.includes(key)) flag(`unknown option "${key}": agent() rejects it when the call runs. Known: ${KNOWN_OPTS.join(', ')}`, line, 'swarm --skill api');
    }
    const kind = optionOf(call, 'kind');
    let callKinds = [];
    if (kind.state === 'absent') noKind.push(line);
    else if (kind.state === 'present') {
      const { values, complete } = literalChoices(kind.node);
      if (!complete) notRead.push(line);
      for (const k of values) {
        if (!KINDS.includes(k)) flag(`kind '${k}' is not a kind of work: agent() rejects it when the call runs. Kinds: ${KINDS.join(', ')}`, line);
        else callKinds.push(k);
      }
      callKinds = [...new Set(callKinds)];
      if (callKinds.includes('browser') && callKinds.length > 1) {
        flag(`one agent() is kind 'browser' or ${callKinds.filter((k) => k !== 'browser').map((k) => `'${k}'`).join(' or ')}: browser work runs at medium or lower, so give it its own agent at medium or lower and have the other judge its report`, line, 'swarm --skill models browser');
      }
      for (const k of callKinds) {
        if (!kinds.has(k)) kinds.set(k, []);
        if (!kinds.get(k).includes(line)) kinds.get(k).push(line);
      }
    }
    // What the run would flag for this step, when its kind, model and effort are all written out (kindFlag, D105).
    const effort = optionOf(call, 'effort');
    const model = optionOf(call, 'model');
    const profile = optionOf(call, 'profile');
    const effortText = effort.state === 'present' ? literalText(effort.node) : null;
    const modelText = model.state === 'present' ? literalText(model.node) : null;
    if (effortText) {
      for (const k of callKinds) {
        const said = kindFlag(picks, catalog, k, modelText ?? undefined, effortText);
        if (said) flag(said.replace(/^flagged: /, ''), line, `swarm --skill models ${k}`);
      }
    }
    for (const [name, topic, uses = () => true] of OPTION_TOPICS) {
      const o = optionOf(call, name);
      if (o.state === 'present' && uses(o.node)) point(topic, line, WHY[name] ?? name);
    }
    // The runner a call names, or its model's vendor; a profile's runner is in the config, not determined here.
    const runner = optionOf(call, 'runner');
    const named = runner.state === 'present' ? literalText(runner.node) : null;
    const byModel = !named && runner.state === 'absent' && profile.state === 'absent' && modelText ? vendorOfModel(modelText) : null;
    const vendor = named ?? byModel;
    if (vendor && RUNNER_PAGES.includes(vendor) && vendor !== lead) {
      if (!runners.has(vendor)) runners.set(vendor, []);
      if (!runners.get(vendor).includes(line)) runners.get(vendor).push(line);
    }
  }
  walkCalls(ast, (node) => {
    const c = node.callee;
    if (c.type === 'MemberExpression' && c.object.type === 'Identifier' && c.object.name === 'Promise' && !c.computed && TIMING.includes(c.property.name)) {
      point('resume', node.loc.start.line, `Promise.${c.property.name}`);
    }
    if (c.type === 'Identifier' && c.name === 'failures') point('outcomes', node.loc.start.line, 'failures()');
  });

  const out = [];
  for (const [text, { lines: at, command }] of flags) out.push({ text: `${lines(at)}: ${text}`, command });
  for (const [kind, at] of kinds) out.push(kindLine(picks, kind, at));
  if (noKind.length) {
    out.push({ text: `${lines(noKind)}: agent() with no kind. Name the step's kind (${KINDS.join(', ')}), then read its picks: swarm --skill models <kind>`, command: 'swarm --skill models' });
  }
  if (notRead.length) {
    out.push({ text: `${lines([...new Set(notRead)].sort((a, b) => a - b))}: options not written as a plain object (a variable, a spread, a computed key or a call's result): their kind, model and features are not determined here, which is not the same as absent`, command: null });
  }
  for (const [vendor, at] of runners) {
    out.push({ text: `${lines(at)}: runner ${vendor}${lead ? `, where the lead runs ${lead}` : ' (the lead\'s runner is not determined)'}: swarm --skill ${vendor}`, command: `swarm --skill ${vendor}` });
  }
  for (const [topic, { lines: at, why }] of topics) out.push({ text: `${lines(at)}: ${[...why].join(', ')}: swarm --skill ${topic}`, command: `swarm --skill ${topic}` });
  return out;
}

function walkCalls(ast, visit) {
  const seen = (node) => {
    if (Array.isArray(node)) return node.forEach(seen);
    if (!node || typeof node.type !== 'string') return;
    if (node.type === 'CallExpression') visit(node);
    for (const key of Object.keys(node)) if (key !== 'loc' && node[key] && typeof node[key] === 'object') seen(node[key]);
  };
  seen(ast.body.slice(1));
}

// The advice as stderr text, at most `limit` bytes in UTF-8 (null: no limit). Whole lines only, in order; the lines
// left out are counted and the commands that show them named, so nothing is cut mid-line.
export function renderAdvice(items, { limit = ADVICE_BYTES, path = '<script>' } = {}) {
  if (!items.length) return '';
  const head = 'swarm check: advice, not a gate (nothing here stops a run; check reads agent() calls written with plain options and runs nothing):\n';
  const size = (s) => Buffer.byteLength(s);
  const shown = [];
  let used = size(head);
  let i = 0;
  const tail = (rest) => {
    const commands = [...new Set(rest.map((x) => x.command).filter(Boolean))];
    return `${rest.length} more line(s) of advice not shown: swarm check --all ${path} prints every one${commands.length ? `; or ${commands.join(', ')}` : ''}\n`;
  };
  for (; i < items.length; i++) {
    const line = `- ${items[i].text}\n`;
    const rest = items.slice(i + 1);
    // Room for this line, and for the closing line if any come after it.
    if (limit !== null && used + size(line) + (rest.length ? size(tail(rest)) : 0) > limit) break;
    shown.push(line);
    used += size(line);
  }
  return head + shown.join('') + (i < items.length ? tail(items.slice(i)) : '');
}
