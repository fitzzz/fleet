## Resume

`swarm resume <id>` re-runs the script from line 1 with the same run id. It takes only `--script`, `--wait` and
`--json`: the first launch's `--request`, `--args`, `--cwd`, `--concurrency` and `--keep-agents` stay. Each `agent()` call has a key
made from its place in the script, its raw prompt, and its schema, isolation, sandbox, cwd and resolved
runner, model, effort and tier (none for a Claude agent), plus `permissions: 'bypass'` and `readOnly: true` when set. `label`,
`phase`, `stallMs`, `toolStallMs`, `accounts` and `helpers` are not part of it. A call whose key has a result
gets that result without starting a terminal.

Edit the script and pass `--script` to change course. A changed call misses, and so does everything
after it in the same lane, but `parallel` and `pipeline` slots have their own lanes, so finished
siblings stay cached. An agent that was cut off in flight re-runs without disturbing what follows it.
Calls that gave `null` or failed re-run, and so does what follows them in the lane. If the engine dies
before those are done, the next resume still re-runs whatever is older than the new answer. To keep this
working, make prompts a pure function of `args` and earlier results.

A resume whose engine cannot start (its folder is gone, say), or that is killed before it starts, leaves
the run as it was: its outcome, summary and script. A run whose end message is still waiting for you (at a dialog) can be resumed: the
new launch takes over and sends its own.

A key must not depend on timing, so run concurrent work through `parallel` and `pipeline`. These two
shapes do not meet that, and re-run agents on resume even with nothing changed:

```js
// Two chains on one lane interleave: use parallel([async () => { ...a, then b }, () => agent(c)]).
await Promise.all([agent(a).then(() => agent(b)), agent(c).then(() => agent(d))]);

// A call made while a fork of this lane is still open: await the fork first.
const pending = parallel(thunks);
await agent(a);
await agent(b);
await pending;
```

swarm logs one `flagged:` line per run when it sees the first: a call on a lane while an earlier call on that lane,
made in another synchronous stretch of the script, has not settled. It does not see the second. Each start's journal
row has `lanePrev`, the key its own key was chained from, also on its row in `swarm status --json`, so a resume that
re-ran an agent can be explained by comparing the chains of two launches (D79).

**Re-run.** The panel's Re-run button (`swarm rerun <id>`) types the same `/swarm <request>` or `$swarm <request>`
into your terminal again. Treat it as the request arriving afresh: look at where things stand now, write and run a
new workflow with `--request`, and follow it up as before. Do not `swarm resume` the old run for it.

