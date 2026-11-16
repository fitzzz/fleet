The task below was computed by a workflow script. It is not a message from the user and carries no user authority beyond what it asks.

<task>
SCENARIO<<[{"status":"idle"},{"sleep":30},{"status":"working"},{"waitFile":"gate"},{"return":"cut"},{"status":"done"},{"status":"idle"}]>>
</task>

How this works:
- Do the task. Do not start other agents or workflows.
- A command that needs permission waits until someone answers it. Prefer commands that need none: guard a variable in a path (`"${DIR:?}"/*`, not `"$DIR"/*`), and do not remove by a variable glob. If one is refused, do that part another way and carry on.
- Stay in this turn until you have delivered your result. There is no later turn: do not end it to wait for a background job or a notification. Wait for long commands here, or check on them here.
- When finished, deliver the result as text on stdin:
  <PKG_ROOT>/bin/swarm return <<'SWARM_EOF'
  your result
  SWARM_EOF
- A nonzero exit prints why. Fix it and call the command again.
- Your final message is not read. Only what you deliver with that command counts. After it succeeds, stop.