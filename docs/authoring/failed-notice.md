**A failed agent.** When an agent of the script fails and fleet will not restart it (its restarts, waits
and continues are spent, or nothing could start it), you get one `state="failed"` notice while the run goes on: the
agent, its reason, and what `agent()` gave the script (`null`, or an error, which `parallel()` and `pipeline()` turn
into `null`). `fleet retry` does not take a failed agent. To run it again, `fleet stop <id>` and then
`fleet resume <id>`: that ends the agents still running and runs them again, runs the failed one again with what
follows it in its lane, and takes what has returned from the cache. Or do its part yourself, or tell the user. None
is sent for a helper (its asker is told), and a failure the script ends on is in the end message only. A script that
deals with failed agents itself sets `handlesFailures: true` in `meta`, and then none is sent.

