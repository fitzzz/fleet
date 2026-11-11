# Working on swarm

## Never edit the main checkout in place (Fitz, 2026-11-11)

`~/Work/Repos/swarm` is the live install. The `swarm` command runs from it on every call: every `swarm status`, every agent's `swarm return` and every lead's `swarm run`, on this machine and on Office.

So a half-written file there breaks every live run at once. On 2026-11-11 an in-progress edit to `src/agents.mjs` made the CLI fail to load (`SyntaxError: Private field '#ownLoginReset' ...`). That stopped `swarm return` for other people's live runs until it was moved out.

- Do all work in your own worktree under `~/.herdr/worktrees/swarm/<job>`:
  ```
  git -C ~/Work/Repos/swarm worktree add ~/.herdr/worktrees/swarm/<job> -b <job>
  ```
  Edit, test (`npm test`, and that worktree's own `bin/swarm`) and commit there.
- The main checkout changes only by a merge or fast-forward of finished, tested commits, done by swarm's lead.
- Never leave it in a state where `node --check src/*.mjs` fails.
- A mod change reaches herdr-app only through `./ui/companion/install.sh --key`, run from the main checkout after the merge, here and on Office.
