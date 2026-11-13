**Usage limits.** When a provider's agents wait in state `limit` (`swarm --skill accounts`), you get one `state="limit"`
notice per provider per wait, and only when the wait is long: 30 minutes or more from its first start to its latest end
(`recovery.limitNoticeMs`). Waits of one provider, on any model, that follow each other within 5 minutes count as one
wait, so an extension adds no notice; a shorter wait is only logged (`[label] ... waiting until <time>`). It says
until when the agents wait and that they then carry on; `swarm skip <id> <index>` drops one. When there is nothing to
wait for (the pool used up with no known reset under 24 h, or the run's waits used up), the agents fail and the
script gets `null`: you get one notice for that per provider, also with `handlesFailures`, and no `state="failed"`
notice for each of those agents. Tell the user; once the pool can serve again, `swarm stop` and `swarm resume` run them again.

