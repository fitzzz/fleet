## What `agent()` can give you

| What happened | You get |
|---|---|
| It delivered with `fleet return` | the string, or the validated object (checked in the dialect the schema's `$schema` names: 2020-12, 2019-09, otherwise draft-07; `format` is not checked, see below) |
| The same call has a result in the journal (resume) | the stored value, row state `cached` |
| It stalled or exited and a restart then returned, it waited out a usage limit, or it continued after an API error or busy servers | the value; you only see it in the log and the row |
| Skipped | `null`, and the journal records it failed |
| An API error it could not get past (status `error` for 30 s, or an error row at the end of a turn) through its continues: each waits (30 s, or on the pool while its status is not live, the `retry_after_seconds` it gives, at most 10 min) and carries on its conversation; 6 in a row with no reply between, 21 in all, or on the pool a model it does not serve said twice while live. Off the pool, a model the vendor says does not exist (Claude, Codex, muse) fails at once, not continued. OpenAI's "flagged for possible cybersecurity risk" fails at the first one: continuing resends the same content (D148). Give such a step to another vendor, or reword its prompt | `null`, logged `[label] failed: <reason> (still failing after 5 continues in a row)` and flagged |
| A usage limit or rejected login with no known reset under 24 h | `null`, logged `[label] failed: <reason>` |
| It stalled, got stuck in a tool, exited or could not start on all 6 attempts, or you ran `fleet retry` until the budget ran out | rejects, naming the reason, for example `agent stalled on all 6 attempts`; the journal records it failed |
| It stalled after its one retry for a throttled turn | rejects |
| Text agent still gave no return after the one nudge | its captured screen text, flagged in the log and the row |
| The run was stopped | the promise never settles; the row says `stopped`, and resume runs it again |
| Bad options, an unknown sandbox, the 1000-call cap (helpers not counted), an unknown profile or effort, an invalid schema; `helpers` where no helper could start (see Helpers) | rejects |
| Schema agent gave no valid return after 5 invalid tries, or after the nudge | rejects, and the journal records it failed |

So an `agent()` that fails gives you one of two things, and a script handles both: `null`, or a rejected
promise. A bare `await agent()` that rejects stops the script unless you catch it; `parallel` and `pipeline`
turn rejections into `null` for their slot. Drop failures with `results.filter((r) => r !== null)` after a
fan-out: `filter(Boolean)` would also drop a valid `false`, `0` or empty string, which a schema can allow.
`null` itself means a failure to these calls: `parallel` gives it for a failed slot, `pipeline` ends an item at a
stage that gives it, and the filter drops it. So do not let a schema return a bare `null` as a valid answer (such as
`{ type: ['string', 'null'] }`); wrap it in an object, `{ found: null }`, which none of them treats as a failure.

**`format` is not checked.** A schema's `format` (`email`, `date-time`, `uri`, `uuid` and the rest) is passed over
with a warning, so a value such as `"yesterday"` for a `date-time` is accepted and the agent is told its return was
recorded. Only the other keywords are enforced. To have a shape checked, say it with `pattern`, `enum`, `minLength`
and the like, or check the value in the script.

Agents deliver results with a command that fleet names in their prompt. The final message of an agent
is not read. An agent that ends a turn without delivering gets one nudge, then the outcome above.
A Claude agent that ends its turn while its own background command or Monitor still runs is not nudged: Claude Code
starts a new turn when that command ends, so fleet waits for it.

