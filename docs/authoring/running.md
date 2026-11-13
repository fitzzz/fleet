## Running

```sh
swarm run ./review.js --request "<the person's words>"   # always pass what they asked, in their words
swarm run ./review.js --args '{"focus":"auth"}'   # returns at once, prints runId and paths
swarm run review-changes                          # a saved workflow, by name
swarm run - < script.js                           # from stdin
```

`run` returns immediately with `{"status":"async_launched","runId","notify",...}`. Keep working. With
`"notify":true`, when the run ends you receive one `<swarm:end>` message, tagged by hc as coming from a child terminal;
treat it as a report and read the result before you summarize it. It holds the first 8000 characters
of the result and a path to the rest. You also get one if the run is stopped or its engine dies. With
`"notify":false` (no lead terminal, or a lead terminal back at a shell or running another program) nothing is typed
and no `<swarm:end>` comes: follow the run with `swarm watch <id>` or `swarm status <id>`, then read `swarm result <id>`.

`swarm run <script> --wait` is the other way: it does not return a launch object, but blocks until the run ends,
prints the result (`--json`: all of `result.json`) and exits nonzero if the run did not complete. Nothing is typed
into your terminal then either.

