## Script shape

`meta` holds only literals, so fleet can list and check a script without running it: `name` and `description`
(required), `whenToUse` (accepted from Claude Code's scripts, and shown by `fleet check`) and `phases` (`[{ title, detail }]`, `detail` optional). The value the script
returns becomes the run's result. Optional `handlesFailures: true` says the script deals with failed agents itself,
so the lead is not told of each one mid-run (`fleet --skill outcomes`); a resume with `--script` takes the new
script's.

**Names.** Make `meta.name` a few key words saying what this run is about, a shorthand for the experiment, such as
`result-area-models`, not a generic `review`. Herdr's sidebar names the run's engine terminal after it
(lowercased, other characters made `-`, at most 32; a second live run of the same name gets `-2`). Each
agent's terminal is named after its `label` the same way, `propose:opus` becoming `propose-opus`, or
`agent-<index>` without one; a label already in use gets `-2`, `-3`. Names are only shown: fleet finds its
terminals by their `fleet.*` labels.

