#!/usr/bin/env node
// Stands in for hc where a test needs exact control. Every call is logged to $SWARM_STUB/calls.log.
// $SWARM_STUB/rules.json maps a command word to a list of answers, used in order, the last repeating:
// {"out": <JSON printed on stdout>} or {"kind": "<hc error kind>"}; add "waitFile": path to hold the reply.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.env.SWARM_STUB;
const [command, ...rest] = process.argv.slice(2);
const log = join(dir, 'calls.log');
const earlier = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter((l) => l.startsWith(`${command} `)).length : 0;
appendFileSync(log, `${command} ${JSON.stringify(rest)}\n`);
const answers = JSON.parse(readFileSync(join(dir, 'rules.json'), 'utf8'))[command] ?? [{ out: {} }];
const answer = answers[Math.min(earlier, answers.length - 1)];
while (answer.waitFile && !existsSync(answer.waitFile)) await new Promise((done) => setTimeout(done, 10));
if (answer.kind) {
  process.stderr.write(JSON.stringify({ error: { kind: answer.kind, message: `stub: ${answer.kind}` } }));
  process.exit(answer.code ?? 3);
}
process.stdout.write(typeof answer.out === 'string' ? answer.out : JSON.stringify(answer.out));
