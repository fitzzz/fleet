## Script shape

```js
export const meta = {
  name: 'audit-routes',               // required, a pure literal
  description: 'What this does',      // required
  whenToUse: 'When a saved copy applies',
  phases: [{ title: 'Scan', detail: 'optional' }, { title: 'Fix' }],
};

phase('Scan');
const routes = await agent('List the HTTP routes in src/. One per line.', { label: 'scan' });
return routes;
```

`meta` must come first and contain only literals, so swarm can list and check a script without running
it. Top-level `await` and `return` work. The returned value must be JSON and becomes the run's result.
Optional `handlesFailures: true` says the script deals with failed agents itself, so the lead is not told of each
one mid-run (see "A failed agent" above); a resume with `--script` takes the new script's.

Make `meta.name` a few key words saying what this run is about, a shorthand for the experiment, such as
`result-area-models`, not a generic `review`. Herdr's sidebar names the run's engine terminal after it
(lowercased, other characters made `-`, at most 32; a second live run of the same name gets `-2`). Each
agent's terminal is named after its `label` the same way, `propose:opus` becoming `propose-opus`, or
`agent-<index>` without one; a label already in use gets `-2`, `-3`. Names are only shown: swarm finds its
terminals by their `swarm.*` labels.

