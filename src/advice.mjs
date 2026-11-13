// What `swarm check` points a lead to (D118, merge 4): read from the script's source, never by running it. Advice on
// stderr, never a refusal: nothing here changes what check or run accepts, and stdout keeps its JSON.
// Each option of an agent() call is in one of three states: known present (written in a literal options object),
// known absent (a literal object with no spread or computed key that does not name it, or no options at all), and not
// determined (a variable, a spread, a computed key, a call's result, a wrapper's parameter, or what a profile holds).
// A name written before a spread or computed key is not determined either, as they can overwrite it. A profile holds a
// runner, model, effort, tier and permissions, never a kind, so a call with a profile and no kind has no kind.
// Only known absence is ever reported as missing. A kind is never inferred from the prompt's words.
import { KINDS, kindFlag } from './kinds.mjs';
import { agentCalls, literalText, parseScript } from './meta.mjs';
import { IGNORED_OPTS, KNOWN_OPTS, shellWord } from './agents.mjs';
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

// The script's own text in a line (an unknown kind or option name), at most 40 characters, with its length when longer.
const clip = (text) => (text.length > 40 ? `${text.slice(0, 40)}... (${text.length} characters)` : text);

const lines = (list) => {
  const shown = list.slice(0, 8).join(', ');
  return `line${list.length > 1 ? 's' : ''} ${shown}${list.length > 8 ? ` and ${list.length - 8} more` : ''}`;
};

// A kind's start and step-up, as the guide words them (the shared renderer, kindRow), on one line with its lookup.
function kindLine(picks, kind, at) {
  const where = `kind ${kind} (${lines(at)})`;
  const lookup = `swarm --skill models ${kind}`;
  const row = picks ? kindRow(picks, kind) : null;
  // With no row, `swarm --skill models <kind>` reads the same file and cannot show it either; the guide in the skill
  // keeps every kind's picks as last written.
  if (!row) return { text: `${where}: no model picks to show here (models/picks.json is missing, unreadable or has no ${kind} row, so ${lookup} cannot show them either); the guide's picks for every kind, as last written: swarm --skill models`, command: 'swarm --skill models' };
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
    for (const key of call.keys) {
      if (IGNORED_OPTS.includes(key)) flag(`${key} has no effect in swarm: it is accepted so Claude Code scripts run, logged and ignored`, line);
      else if (!KNOWN_OPTS.includes(key)) flag(`unknown option "${clip(key)}": agent() rejects it when the call runs. Known: ${KNOWN_OPTS.join(', ')}`, line, 'swarm --skill api');
    }
    const kind = optionOf(call, 'kind');
    let callKinds = [];
    if (kind.state === 'absent') noKind.push(line);
    else if (kind.state === 'present' && kind.node.type === 'ArrayExpression') {
      // kind: ['browser', 'review']: agent() takes one kind, and a list is not one of them.
      const each = kind.node.elements.map((e) => literalText(e));
      const named = [...new Set(each.filter((k) => k !== null))];
      flag(`kind is a list${named.length ? ` (${named.map((k) => `'${clip(k)}'`).join(', ')})` : ''}: agent() takes one kind and rejects a list when the call runs`, line, 'swarm --skill api');
      callKinds = named.filter((k) => KINDS.includes(k));
      if (callKinds.includes('browser') && callKinds.length > 1) {
        flag(`one agent() is asked to be kind 'browser' and ${callKinds.filter((k) => k !== 'browser').map((k) => `'${k}'`).join(' and ')}: browser work runs at medium or lower, so give it its own agent at medium or lower and have another judge its report`, line, 'swarm --skill models browser');
      }
      if (each.includes(null)) notRead.push(line);
    } else if (kind.state === 'present') {
      // A choice (a ? 'browser' : 'review') is one kind per call: each value it can be is pointed to, none combined.
      const { values, complete } = literalChoices(kind.node);
      const single = literalText(kind.node) !== null;
      if (!complete) notRead.push(line);
      for (const k of values) {
        if (!KINDS.includes(k)) flag(`kind '${clip(k)}' is not a kind of work: agent() rejects it ${single ? 'when the call runs' : 'if that is the value when the call runs'}. Kinds: ${KINDS.join(', ')}`, line);
        else callKinds.push(k);
      }
      callKinds = [...new Set(callKinds)];
    }
    for (const k of callKinds) {
      if (!kinds.has(k)) kinds.set(k, []);
      if (!kinds.get(k).includes(line)) kinds.get(k).push(line);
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
    // The runner a call names, or its model's vendor. With a profile, resolveProfile takes the profile's runner and a
    // runner named beside it has no effect; when a profile may be set, the runner is not determined here.
    const runner = optionOf(call, 'runner');
    if (profile.state === 'present' && runner.state === 'present') {
      flag('runner has no effect beside a profile: the profile\'s own runner is the one used', line, 'swarm --skill profiles');
    }
    const named = profile.state === 'absent' && runner.state === 'present' ? literalText(runner.node) : null;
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

  // Most relevant first: what the run would reject or flag, then steps whose kind is missing or not read, then each
  // kind's picks, another vendor's runner and the pages.
  const out = [];
  for (const [text, { lines: at, command }] of flags) out.push({ text: `${lines(at)}: ${text}`, command });
  if (noKind.length) {
    out.push({ text: `${lines(noKind)}: agent() with no kind. Name the step's kind (${KINDS.join(', ')}), then read its picks: swarm --skill models <kind>`, command: 'swarm --skill models' });
  }
  if (notRead.length) {
    out.push({ text: `${lines([...new Set(notRead)].sort((a, b) => a - b))}: options or a kind not written out (a variable, a spread, a computed key, a call's result, or a kind that is not a plain string): their kind, model and features are not determined here, which is not the same as absent`, command: null });
  }
  for (const [kind, at] of kinds) out.push(kindLine(picks, kind, at));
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

// The model catalog's flags for check (`line N: flagged: ...`, from unknownModels), as advice: one item per message,
// naming every line it was seen on, so a model named in a hundred calls is one line.
export function catalogItems(flagged) {
  const by = new Map();
  for (const f of flagged) {
    const m = /^line (\d+): (.*)$/s.exec(f);
    const text = m ? m[2] : f;
    if (!by.has(text)) by.set(text, []);
    if (m && !by.get(text).includes(Number(m[1]))) by.get(text).push(Number(m[1]));
  }
  return [...by].map(([text, at]) => ({ text: at.length ? `${lines(at)}: ${text}` : text, command: 'swarm models' }));
}

// The script's path as one shell word to copy (./ before a leading dash, so it is not read as an option), or a
// placeholder when it is too long to keep the closing line short.
const scriptWord = (path) => {
  const word = shellWord(path.startsWith('-') ? `./${path}` : path);
  return Buffer.byteLength(word) > 200 ? "<the script's path>" : word;
};

// The advice as stderr text, at most `limit` bytes in UTF-8 (null: no limit). Whole lines only, in order; a line that
// does not fit is left out and the ones after it still tried, and the lines left out are counted and the commands that
// show them named, so nothing is cut mid-line.
export function renderAdvice(items, { limit = ADVICE_BYTES, path = '<script>' } = {}) {
  if (!items.length) return '';
  const head = 'swarm check: advice, not a gate (nothing here stops a run; check reads agent() calls written with plain options and runs nothing):\n';
  const size = (s) => Buffer.byteLength(s);
  const body = items.map((x) => `- ${x.text}\n`);
  if (limit === null || size(head) + size(body.join('')) <= limit) return head + body.join('');
  const tail = (rest) => {
    const commands = [...new Set(rest.map((x) => x.command).filter(Boolean))];
    return `${rest.length} more line(s) of advice not shown: swarm check --all ${scriptWord(path)} prints every one${commands.length ? `; or ${commands.join(', ')}` : ''}\n`;
  };
  // Room kept for the closing line as it would be for every line, which is no shorter than for any part of them.
  const room = limit - size(head) - size(tail(items));
  const shown = [];
  const rest = [];
  let used = 0;
  items.forEach((x, i) => {
    if (used + size(body[i]) <= room) {
      shown.push(body[i]);
      used += size(body[i]);
    } else rest.push(x);
  });
  return head + shown.join('') + tail(rest);
}
