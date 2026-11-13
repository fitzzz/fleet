**The end message** has one line saying what ran, grouped: `Models: 3 gpt-6.1-terra low, 1 claude-haiku-5-5 low`.
Tell the person if it is not what you expected.
It counts each agent that started, failed and cached ones too, under the model its vendor's own records name.
Codex's records also name the effort; Claude's do not, so a Claude agent shows the effort swarm asked for. It stays
one short line for any size of fleet, and is cut at 1000 bytes. Its `<usage>` line has `tokens`, every agent's added up,
helpers included, counted as Claude Code counts them: each agent's latest context plus its last output, added up over
its conversations. `state.json` has the same per row (`tokens`) and for the run, and the panel shows them. Both the
tokens and the time (`duration_ms`, the panel's header) cover the whole run, every launch of it: after a resume an
agent that runs again goes on from what it counted before, and a cached one keeps its count (D55). Its `<usage>`
counts of done, failed, skipped, stopped and cached are the script's agents only; `agents` includes helpers, and
`helpers` says how many of them there were.

