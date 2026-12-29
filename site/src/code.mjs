// The code in a guide as HTML: comments step back and Fleet's own calls stand out.
import { escapeHtml } from './template.mjs';

const CALLS = 'agent|agentDetail|parallel|pipeline|phase|log|report|shuffle|failures';
const JS = new RegExp(`(?<comment>//.*)|(?<text>'(?:[^'\\\\\\n]|\\\\.)*')|\\b(?<call>${CALLS})(?=\\()`, 'g');
const SHELL = /(?<comment>(?:^|(?<=\s))#.*)|(?<call>^(?:fleet|git|cd|\.\/install\.sh)\b(?: [a-z]+)?)/gm;

export function showCode(text, language) {
  let html = '';
  let last = 0;
  for (const match of text.matchAll(language === 'js' ? JS : SHELL)) {
    const { comment, call } = match.groups;
    html += escapeHtml(text.slice(last, match.index));
    const shown = escapeHtml(match[0]);
    html += comment ? `<i>${shown}</i>` : call ? `<b>${shown}</b>` : shown;
    last = match.index + match[0].length;
  }
  return html + escapeHtml(text.slice(last));
}
