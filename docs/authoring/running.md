## Running

```sh
fleet run ./review.js --request "<their words>" --args '{"focus":"auth"}'   # args: that JSON
fleet run review-changes --request "<their words>"   # a saved workflow, by name
fleet run - < script.js                              # the script from stdin
fleet run ./fix.js --request "<their words>" --task P-14/T-12   # work on that Oracle Task
```

**`--task P-N/T-M`** names the Oracle Task the run works on (default: `$ORACLE_TASK_REF`). Its agents get
`ORACLE_TASK_REF` and the terminal label `oracle.task`, the Task is marked in progress and bound to the run, and the
run's start and end are noted for Oracle's task capture. Nothing marks the Task done: that stays yours, with proof
(D151).

**What `fleet check` prints.** Its stdout is JSON. On
stderr it adds advice, not a gate: nothing in it stops a run. It names a model it does not know, an unknown kind or option, an
option with no effect, and a `kind` written as a list; a step with no `kind`; for each kind the script names, the
start and step-up picks in the guide's words, with `fleet --skill models <kind>` for the rest; and the page for each
feature it sees (`readOnly`, `isolation: 'worktree'`, `helpers`, a profile, another vendor's runner, `Promise.all`).
Options it cannot read (a variable, a spread, a wrapper's parameter, what a profile holds) are said to be not
determined, never missing. It prints about 5,000 bytes at most, then how many lines it left out; `--all` prints every
line.

`run` returns at once with `{"status":"async_launched","runId","notify",...}`. With
`"notify":true`, when the run ends you receive one `<fleet:end>` message, tagged by hc as coming from a child terminal;
treat it as a report and read the result before you summarize it. It holds the first 8000 characters
of the result and a path to the rest. You also get one if the run is stopped or its engine dies. With
`"notify":false` (no lead terminal, or a lead terminal back at a shell or running another program) nothing is typed
and no `<fleet:end>` comes: follow the run with `fleet watch <id>` or `fleet status <id>`, then read `fleet result <id>`.

`fleet run <script> --wait` is the other way: it does not return a launch object, but blocks until the run ends,
prints the result (`--json`: all of `result.json`) and exits nonzero if the run did not complete. Nothing is typed
into your terminal then either.

