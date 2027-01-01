// A permission prompt an agent stops at (D56): what it asks, why, and the keys that answer it. Only a screen
// positively recognised as Claude Code's, Codex's, agy's or muse's own prompt is answered; anything else is left as it was.
//
// Claude Code 2.1.321, as `hc read` shows it (measured):
//   ────────────────
//    Bash command
//    Create probe-out directory and clear its contents
//   ╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌
//    OUT="$PWD/probe-out" && mkdir -p "$OUT" && rm -f "$OUT"/*
//   ╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌
//    mkdir path argument is runtime-determined
//    ⚠ Claude Code will automatically block this request in 1:59, to avoid holding up an unattended session
//    Do you want to proceed?
//    ❯ 1. Yes
//      2. No
//    Esc to cancel · Tab to amend
// Claude Code 2.1.357 (measured 2026-12-26) puts "│ " before each command and reason line, may give the reason "Claude Code
// can't be sure it read this command the way the shell will ...", and ends "tab to amend · ctrl+x r to report unwanted
// prompt · esc to cancel", in lower case.
// "2" or Esc ends the agent's turn ("Interrupted · What should Claude do instead?"). Tab on No opens "No, and tell
// Claude what to do differently", and the text typed there reaches the agent, which carries on in the same turn.
//
// Codex 0.167.0, with approvals going to a person (approvals_reviewer="user"; measured):
//   Would you like to run the following command?
//   Environment: local
//   Reason: <the agent's own reason>
//   $ mkdir -p "$HOME/.cache/x" && touch "$HOME/.cache/x/y"
//   › 1. Yes, proceed (y)
//     2. Yes, and don't ask again for commands that start with `...` (p)
//     3. No, and tell Codex what to do differently (esc)
//   Press enter to confirm or esc to cancel
import { createHash } from 'node:crypto';

const OPTION = /^\s*([❯›>⟩])?\s*(\d+)\.\s+(.+?)\s*$/;
const CLAUDE_QUESTION = /^\s*Do you want to .+\?\s*$/;
const CODEX_QUESTION = /^\s*Would you like to .+\?\s*$/;
const DASHES = /^\s*╌{8,}\s*$/;
const RULE = /^\s*─{8,}\s*$/;
const AUTO_BLOCK = /automatically block this request in (?:(\d+):(\d\d)|about (\d+) (minute|second)s?)/;
const CUT = 2000;

// Only for what the lead reads: a prompt is told apart by its whole command (its key, below), never by this.
const cut = (text) => (text.length > CUT ? `${text.slice(0, CUT)}…` : text);

function options(lines, from) {
  const found = [];
  for (let i = from; i < lines.length; i++) {
    const m = OPTION.exec(lines[i]);
    if (m) found.push({ n: Number(m[2]), label: m[3], selected: Boolean(m[1]) });
    else if (found.length) break;
  }
  return found;
}

// The command and tool from Claude Code's own status line, "approve Bash: <command>" (OSC 7501 msg).
function fromStatus(msg) {
  const m = /^approve ([\w.-]+): ([\s\S]+)$/.exec(msg ?? '');
  return m ? { tool: m[1], command: m[2] } : null;
}

function readClaude(lines, statusMsg) {
  let q = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (CLAUDE_QUESTION.test(lines[i])) { q = i; break; }
  if (q < 0) return null;
  const opts = options(lines, q + 1);
  const yes = opts.find((o) => o.label === 'Yes');
  const no = opts.find((o) => /^No\b/.test(o.label));
  const after = lines.slice(q + 1 + opts.length).join('\n');
  if (!yes || !no || yes.n !== 1 || !/esc to cancel/i.test(after)) return null;
  // Up from the question: the reason, then the command between two dashed rules, then the tool's title under a rule.
  const dashes = [];
  for (let i = q - 1; i >= 0 && dashes.length < 2; i--) {
    if (RULE.test(lines[i])) break;
    if (DASHES.test(lines[i])) dashes.push(i);
  }
  let rule = -1;
  for (let i = (dashes[1] ?? q) - 1; i >= 0; i--) if (RULE.test(lines[i])) { rule = i; break; }
  const title = rule >= 0 ? lines.slice(rule + 1).find((l) => l.trim())?.trim() ?? null : null;
  const reasonLines = lines.slice((dashes[0] ?? q - 1) + 1, q).map((l) => l.trim().replace(/^│ ?/, '')).filter(Boolean);
  const block = reasonLines.find((l) => AUTO_BLOCK.test(l));
  const m = block ? AUTO_BLOCK.exec(block) : null;
  const blocksInMs = !m ? null : m[1] !== undefined ? (Number(m[1]) * 60 + Number(m[2])) * 1000 : Number(m[3]) * (m[4] === 'minute' ? 60000 : 1000);
  const shown = dashes.length === 2 ? lines.slice(dashes[1] + 1, dashes[0]).map((l) => l.replace(/^ /, '').replace(/^│ ?/, '').trimEnd()).join('\n').trim() : null;
  const status = fromStatus(statusMsg);
  return {
    vendor: 'claude',
    tool: status?.tool ?? (title ? title.replace(/ command$/, '') : null),
    command: status?.command ?? shown ?? title ?? '',
    reason: reasonLines.filter((l) => l !== block).join(' ') || null,
    question: lines[q].trim(),
    options: opts,
    blocksInMs,
    shown,
  };
}

function readCodex(lines) {
  let q = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (CODEX_QUESTION.test(lines[i])) { q = i; break; }
  if (q < 0) return null;
  let o = q + 1;
  while (o < lines.length && !OPTION.test(lines[o])) o++;
  const opts = options(lines, o);
  const yes = opts.find((x) => /^Yes, proceed\b/.test(x.label));
  const no = opts.find((x) => /^No, and tell Codex what to do differently\b/.test(x.label));
  if (!yes || !no || !/esc to cancel/i.test(lines.slice(o + opts.length).join('\n'))) return null;
  const body = lines.slice(q + 1, o).map((l) => l.trim()).filter(Boolean);
  const reason = body.find((l) => l.startsWith('Reason: '))?.slice(8) ?? null;
  const start = body.findIndex((l) => l.startsWith('$ '));
  const command = start >= 0 ? body.slice(start).join('\n').slice(2) : '';
  return { vendor: 'codex', tool: 'shell', command, reason, question: lines[q].trim(), options: opts, blocksInMs: null };
}

// agy 1.5.5 in --mode auto (measured; D70). A command it does not count as safe:
//   Command
//   ────────────────
//   Reason: The command messages a pre-existing local agent (t2c2) that was not created or started in this session.
//   Requesting permission for:
//      hc send t2c2 "Part A + Part D complete ...
//      ⋯ (27 lines hidden)
//   Run this command?
//   > 1. Yes, run command
//     2. Yes, and always allow in this conversation for commands that start with 'hc'
//     3. Yes, and always allow for commands that start with 'hc' (Persist to settings.json)
//     4. No, cancel
//     ↑/↓ Navigate · tab Amend · ctrl+g edit/expand command
//   esc to cancel
// and a file outside the workspace, "Read: <path>", "Reason: outside workspace", "Allow access to this file?", with
// "1. Yes, allow access" and "No, deny access" last. Its status line is "Approve <Tool>: <what>". The digit picks an
// option and submits it. Its No ends the turn ("Interrupted · What should Antigravity CLI do instead?"), as Codex's does.
const AGY_QUESTION = /^\s*(Run this command|Allow access to this file)\?\s*$/;
function readAgy(lines, statusMsg) {
  let q = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (AGY_QUESTION.test(lines[i])) { q = i; break; }
  if (q < 0) return null;
  const opts = options(lines, q + 1);
  const yes = opts.find((x) => /^Yes, (run command|allow access)$/.test(x.label));
  const no = opts.find((x) => /^No, (cancel|deny access)$/.test(x.label));
  if (!yes || yes.n !== 1 || !no || !/esc to cancel/i.test(lines.slice(q + 1 + opts.length).join('\n'))) return null;
  let top = q - 1;
  while (top >= 0 && !RULE.test(lines[top])) top--;
  const body = lines.slice(top + 1, q).map((l) => l.trim()).filter((l) => l && !/^⋯ \(\d+ lines? hidden\)$/.test(l));
  const reason = body.find((l) => l.startsWith('Reason: '))?.slice(8) ?? null;
  const asking = body.indexOf('Requesting permission for:');
  const shown = asking >= 0 ? body.slice(asking + 1).join('\n') : body.filter((l) => !l.startsWith('Reason: ')).join('\n');
  const status = /^Approve ([\w.-]+): ([\s\S]+)$/.exec(statusMsg ?? '');
  const file = /^Allow access/.test(lines[q].trim());
  return {
    vendor: 'agy',
    tool: status?.[1] ?? (file ? 'file access' : 'command'),
    command: status?.[2] ?? shown,
    reason,
    question: lines[q].trim(),
    options: opts,
    blocksInMs: null,
  };
}

// muse 1.4.15 with approvals going to a person (--approval-mode on-request --approval-judge off; measured, D71), first as
// "Approval request · keys active in a moment", which is not answered, then:
//   Would you like to run the following command?
//     $ curl -sI https://example.com | head -1
//   ⟩ 1. Yes, proceed (y)
//     2. No, and tell Muse Code what to do differently (esc)
//   Change approval defaults in /permissions
// A long command shows its first and last rows around "… N command rows omitted". y approves; 2 refuses it, and its model
// is told so and carries on in the same turn. It gives no reason and no status message.
//
// A command of several stages can ask for one stage at a time (seen in run wf_e8d0aa698c52, muse 1.4.15; D91):
//   Would you like to run the following command?
//     $ cat > /tmp/a1.py << 'PY'
//     │ import json, collections
//     │ PY
//     │ python3 /tmp/a1.py 2>&1 | head -n 250
//     Stage 1/3
//     Current argv: ["cat"]
//   ⟩ 1. Allow this stage once (y)
//     2. Abort the entire command (esc)
//   Change approval defaults in /permissions
// y allows that stage only; Esc aborts the whole command. Its binary also has "... current argv details continue" and
// "... skipped stage details continue" for long details, and an always option (allow_local_prefix), never pressed.
const MUSE_STAGE = /^Stage (\d+)\/(\d+)$/;
const MUSE_ARGV = /^Current argv: (.*)$/;
const MUSE_ELIDED = /^(… \d+ command rows? omitted|\.\.\. (current argv|skipped stage) details continue)$/;
function readMuse(lines) {
  let q = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (/^\s*Would you like to run the following command\?\s*$/.test(lines[i])) { q = i; break; }
  if (q < 0) return null;
  let o = q + 1;
  while (o < lines.length && !OPTION.test(lines[o])) o++;
  const opts = options(lines, o);
  if (!/^\s*Change approval defaults in \/permissions/.test(lines[o + opts.length] ?? '')) return null;
  const whole = opts.some((x) => /^Yes, proceed \(y\)$/.test(x.label)) && opts.some((x) => /^No, and tell Muse Code what to do differently\b/.test(x.label));
  const staged = opts.some((x) => x.label === 'Allow this stage once (y)') && opts.some((x) => x.label === 'Abort the entire command (esc)');
  if (!whole && !staged) return null;
  const body = lines.slice(q + 1, o).map((l) => l.trim()).filter((l) => l && !MUSE_ELIDED.test(l));
  const at = body.findIndex((l) => MUSE_STAGE.test(l));
  if (staged && at < 0) return null;
  const shown = (at < 0 ? body : body.slice(0, at)).map((l) => l.replace(/^│ ?/, ''));
  const command = shown.join('\n').replace(/^\$ /, '');
  // Each stage is a prompt of its own, so the stage is part of what is asked: an answer to one is never pressed on the next.
  let stage = null;
  if (staged) {
    const [, n, of] = MUSE_STAGE.exec(body[at]);
    stage = { n: Number(n), of: Number(of), argv: body.slice(at + 1).map((l) => MUSE_ARGV.exec(l)?.[1]).find(Boolean) ?? null };
  }
  return { vendor: 'muse', tool: 'shell', command, reason: null, question: lines[q].trim(), options: opts, blocksInMs: null, stage };
}

const READERS = { claude: readClaude, codex: readCodex, agy: readAgy, muse: readMuse };

// The prompt on this screen, or null when it is not one fleet knows. vendor: 'claude', 'codex', 'agy' or 'muse'.
// key is what tells it apart (D117): a hash of its vendor, question, whole command and muse stage. command and reason are
// what the lead reads, cut at 2,000 characters, a muse stage after the command so that it is never cut off.
export function readPermissionPrompt(screen, vendor, statusMsg = '') {
  const lines = String(screen ?? '').split('\n').filter((l) => !/^\[hc\] /.test(l));
  const read = READERS[vendor]?.(lines, statusMsg) ?? null;
  if (!read) return null;
  // shown is the screen's own command, for promptIdentity only.
  const { shown, ...p } = read;
  const stage = p.stage ?? null;
  const key = createHash('sha256').update(JSON.stringify([p.vendor, p.question, p.command, stage])).digest('hex');
  const note = stage ? `\n(stage ${stage.n} of ${stage.of}${stage.argv ? `, which runs ${stage.argv}` : ''})` : '';
  return { ...p, key, command: `${cut(p.command)}${note}`, reason: p.reason ? cut(p.reason) : null };
}

// The same prompt as before: a screen that now asks about something else, even with the same shortened text, is not
// answered on the earlier one's behalf.
export const samePrompt = (a, b) => Boolean(a?.key && a.key === b?.key);

// What a Claude Code permission hook (D127) is asked, from its event: the tool, and its command whole, or for a tool with
// no command what it touches (its file or address), never its whole input. Only matched against a prompt's identity
// (hookFits): the lead reads the prompt off the screen, never this. null for an event that is not a tool's request.
export function hookAsked(event) {
  const tool = typeof event?.tool_name === 'string' ? event.tool_name : null;
  const input = event?.tool_input && typeof event.tool_input === 'object' ? event.tool_input : {};
  if (!tool) return null;
  const summary = ['command', 'file_path', 'notebook_path', 'path', 'url', 'pattern'].find((k) => typeof input[k] === 'string');
  return { tool, command: summary ? input[summary] : tool };
}

// Which Claude Code prompt is up, exactly (D127): the tool and command from its status line ("approve Bash: <command>"),
// as Claude Code wrote them, with every character kept. The screen has to show the same command between its dashed
// rules: that guards against a status line left over from the dialog before. The screen wraps a long command over
// several lines, so for a wrapped one that check drops white space; the identity itself never does. null when either
// is missing or they differ: such a prompt is answered with keys only.
export function promptIdentity(screen, vendor, statusMsg) {
  if (vendor !== 'claude') return null;
  const status = fromStatus(statusMsg);
  const lines = String(screen ?? '').split('\n').filter((l) => !/^\[hc\] /.test(l));
  const shown = readClaude(lines, '')?.shown;
  if (!status || !shown) return null;
  // On one line the screen shows the command as it is; only a wrapped one is compared with white space dropped.
  const plain = shown.includes('\n') ? (text) => text.replace(/\s+/g, '') : (text) => text;
  const cut = status.command.endsWith('…');
  const agrees = cut ? plain(shown).startsWith(plain(status.command.slice(0, -1))) : plain(shown) === plain(status.command);
  return agrees ? { tool: status.tool, exact: status.command } : null;
}

export const sameIdentity = (a, b) => Boolean(a && b && a.tool === b.tool && a.exact === b.exact);

// A hook's request (hookAsked) for a prompt (promptIdentity): the same tool and the same command, character for
// character. A command the status line shows cut ("…" at its end) fits a request whose command starts with exactly
// that text; the engine then takes it only when one live request does (pickHook).
export function hookFits(identity, asked) {
  if (!identity || !asked || identity.tool !== asked.tool || typeof asked.command !== 'string') return false;
  if (identity.exact === asked.command) return true;
  const stem = identity.exact.endsWith('…') ? identity.exact.slice(0, -1) : null;
  return Boolean(stem) && asked.command.startsWith(stem);
}

// The request a prompt is answered through, of candidates {at, asked}: the newest that fits, since Claude Code runs a
// prompt's hook as it shows it, one dialog at a time. For a cut command, only the one request that fits. null for none.
export function pickHook(identity, candidates) {
  const fit = candidates.filter((c) => hookFits(identity, c.asked));
  if (identity?.exact.endsWith('…') && fit.length !== 1) return null;
  return fit.sort((a, b) => b.at - a.at)[0] ?? null;
}

// The keys that pick Yes, once. Claude: its digit. Codex and muse: the letter (y). Never an "always allow" option.
export function approveKeys(prompt) {
  if (prompt.vendor === 'claude') return [String(prompt.options.find((o) => o.label === 'Yes').n)];
  if (prompt.vendor === 'agy') return ['1'];
  const yes = prompt.options.find((o) => /^(Yes, proceed|Allow this stage once)\b/.test(o.label));
  return [/\((\w)\)$/.exec(yes.label)?.[1] ?? String(yes.n)];
}

// Claude: the arrows from the selected option to No, then Tab, which opens its text box ("No, and tell Claude what to
// do differently"); the reason is pasted there and submitted, and the agent carries on in the same turn.
export function claudeDenyMoves(prompt) {
  const no = prompt.options.find((o) => /^No\b/.test(o.label));
  const at = prompt.options.find((o) => o.selected) ?? prompt.options[0];
  const step = no.n - at.n;
  return Array(Math.abs(step)).fill(step > 0 ? 'down' : 'up');
}

// Claude's prompt with No picked and its text box open.
export const claudeAmending = (screen) => /^\s*❯\s*\d+\.\s+No, and tell Claude what to do differently/m.test(String(screen ?? ''));
export const claudeOnNo = (screen) => {
  const p = readPermissionPrompt(screen, 'claude');
  return Boolean(p && /^No\b/.test(p.options.find((o) => o.selected)?.label ?? ''));
};

// Codex: "No, and tell Codex what to do differently" by its digit. Codex ends the turn there and waits for the
// person's words, so the reason goes as the next message.
export function codexDenyKeys(prompt) {
  // muse's stage prompt: "Abort the entire command (esc)" (D91).
  if (prompt.vendor === 'muse' && prompt.stage) return ['esc'];
  if (prompt.vendor === 'muse') return [String(prompt.options.find((o) => /^No, and tell Muse Code/.test(o.label)).n)];
  if (prompt.vendor === 'agy') return [String(prompt.options.find((o) => /^No, (cancel|deny access)$/.test(o.label)).n)];
  return [String(prompt.options.find((o) => /^No, and tell Codex/.test(o.label)).n)];
}

// Claude Code's dialog about CLAUDE.md imports from outside its folder (2.1.322, measured, D95). An ancestor folder's CLAUDE.md
// is loaded too, and one that imports a file outside the agent's folder and outside the repository's main checkout asks:
//   Allow external CLAUDE.md file imports?
//   ...
//   ❯ No, disable external imports
//     Yes, allow external imports
//   Enter to confirm · Esc to cancel
// Enter on No answers it, and Claude Code carries on without the outer file. Yes is never pressed.
export const claudeExternalImports = (screen) => {
  const text = String(screen ?? '');
  return /^\s*Allow external CLAUDE\.md file imports\?\s*$/m.test(text) && /^\s*❯\s*No, disable external imports\s*$/m.test(text);
};

// Claude Code's dialog in a folder nobody has opened it in (2.1.357, measured on an empty settings folder, D168):
//   Trust this folder?               ("repository" in a linked worktree)
//   ...
//   ❯ No, exit
//     Yes, I trust this folder
//   enter to confirm · esc to cancel
// The keys that answer Yes from where the cursor is, or null when the screen is not on it. A workflow agent never stops at
// a trust prompt (Fitz, D28).
export const claudeTrustKeys = (screen) => {
  const prompt = screenPrompt(screen);
  if (!/^Trust this (folder|repository)\?$/.test(prompt?.question)) return null;
  const yes = prompt.options.findIndex((o) => /^(\d+\.\s+)?Yes, I trust this (folder|repository)$/.test(o));
  if (yes < 0) return null;
  const moves = yes - prompt.selected;
  return [...Array(Math.abs(moves)).fill(moves > 0 ? 'down' : 'up'), 'enter'];
};

// A screen that sits on a choice nobody told fleet about (D95): two or more option lines next to each other near the end of
// the screen, one of them marked as selected (❯ › ⟩ >), the others starting where its text does, and either numbered or
// followed by a hint to confirm or cancel. An input box is neither: Codex's `› Ask Codex to do anything` has its status
// lines right under it, starting where its text does (seen in real screens). Its question is the nearest line above the
// options that ends in "?", else the nearest line of text.
const RULE_LINE = /^[\s─━═╌┄-]*$/;
const MARKED = /^(\s*)[❯›⟩>]\s+(\S.*)$/;
const CHOICE_HINT = /enter to (confirm|select|continue)|esc to (cancel|go back|exit)|press enter|↑\/↓|\(y\/n\)|\[y\/n\]/i;
export function screenPrompt(screen) {
  const lines = String(screen ?? '').split('\n').filter((l) => !/^\[hc\] /.test(l)).map((l) => l.replace(/\s+$/, ''));
  while (lines.length && !lines.at(-1).trim()) lines.pop();
  const from = Math.max(0, lines.length - 30);
  for (let i = lines.length - 1; i >= from; i--) {
    const m = MARKED.exec(lines[i]);
    if (!m) continue;
    const at = lines[i].length - m[2].length;
    const option = (l) => l !== undefined && !RULE_LINE.test(l) && !MARKED.test(l) && l.length > at && /^\s*$/.test(l.slice(0, at)) && /\S/.test(l[at]);
    let top = i;
    let end = i;
    while (option(lines[top - 1])) top--;
    while (option(lines[end + 1])) end++;
    if (end === top) continue;
    const options = lines.slice(top, end + 1).map((l) => l.replace(MARKED, '$2').trim());
    const numbered = options.every((o) => /^\d+\.\s/.test(o));
    if (!numbered && !lines.slice(end + 1, end + 4).some((l) => CHOICE_HINT.test(l))) continue;
    const above = lines.slice(Math.max(0, top - 15), top).map((l) => l.trim()).filter((l) => l && !RULE_LINE.test(l));
    return { question: above.findLast((l) => l.endsWith('?')) ?? above.at(-1) ?? '', options, selected: i - top };
  }
  return null;
}
