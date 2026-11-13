**A command that delivers for its agent.** When a brief has the agent run your own command, and that command calls
`swarm return` itself, have it call `swarm return --final`. A later `swarm return` in the same attempt, such as the agent
also returning by hand, is then refused ("A final result is already recorded for this attempt, and it stands"), and the
command's result is the one you get. Without `--final`, a later valid return replaces an earlier one until the turn ends.
A new attempt (a restart or a retry) starts clean.

