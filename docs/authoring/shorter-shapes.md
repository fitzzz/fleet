### Shorter shapes

- **Multi-modal sweep**: parallel agents that each search a different way (by file, by symbol, by
  history, by runtime behaviour), when one way of looking will not find everything. A fanout without the
  merge, or with a plain-code union.
- **Completeness critic**: a last agent asked what is missing (a source unread, a claim unverified, an
  angle not run); what it names becomes the next round of work, as in loop until done.
- **No silent caps**: when a workflow bounds coverage (top five, a round limit, sampling), `log()` what was
  dropped and return why it stopped, as each pattern's example does.

Not in swarm v1: `workflow()` to nest one workflow in another throws, so compose patterns inside one
script; a worker cannot start a nested workflow either, as `swarm run` refuses from inside one. `budget` is inert. `Math.random()` throws, because it would break resume; use `shuffle(items, seed)`.

