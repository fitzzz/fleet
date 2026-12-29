# Working on fleet

## Never edit the main checkout in place (Fitz, 2026-11-11)

`~/Work/Repos/fleet` is the live install. The `fleet` command runs from it on every call: every `fleet status`, every agent's `fleet return` and every lead's `fleet run`, on every machine that uses it.

So a half-written file there breaks every live run at once. On 2026-11-11 an in-progress edit to `src/agents.mjs` made the CLI fail to load (`SyntaxError: Private field '#ownLoginReset' ...`). That stopped `swarm return` for other people's live runs until it was moved out.

- Do all work in your own worktree under `~/.herdr/worktrees/fleet/<job>`:
  ```
  git -C ~/Work/Repos/fleet worktree add ~/.herdr/worktrees/fleet/<job> -b <job>
  ```
  Edit, test (`npm test`, and that worktree's own `bin/fleet`) and commit there.
- Never leave it in a state where `node --check` fails on any file under `src/`, subfolders included (`find src -name '*.mjs' -exec node --check {} \;`).
- A mod change reaches herdr-app only through `./ui/companion/install.sh`, run from the main checkout after the merge, on every machine that shows it. It reuses the base layout recorded by an earlier `--base` (on the main workstation, `--base bahamut`) and never switches the window's layout without `--activate` (D120).

## The skill's text is docs/authoring/ (D118)

`docs/AUTHORING.md` is generated. To change what `fleet --skill` prints, edit `docs/authoring/<segment>.md` (the order is `SEGMENTS` in `src/skill-pages.mjs`; bare `fleet --skill` prints `core.md`, the core, under 12,000 bytes, and `skills/fleet/SKILL.md` is the short bootstrap, under 2,000; D128: a rule Fitz asks for goes in and the cap is raised to fit, never a reason to cut it or hold it back), then run `node src/skill-pages.mjs --write`. The model guide's section in `docs/authoring/models.md` is written by `node src/model-guide.mjs --write`. `npm test` fails while AUTHORING.md differs from the segments.

## Decisions are files: docs/decisions/D<n>.md

A decision is its own file, `docs/decisions/D<n>.md`, the next free id, written in the same commit as its code: `# D<n>: <title>`, a blank line, `Source:` (stated, inferred or measured, as before) and, where known, `Date:` and `Replaces:`, a blank line, then its text. Then run `node src/decisions.mjs --write`, which regenerates `docs/DECISIONS.md`; `npm test` fails while the index differs. `docs/DESIGN.md` holds how fleet works now, not the decisions.

## Runner feature parity (Fitz, 2026-11-12)

The goal is always as much feature parity between the four runners as each vendor allows. An agent that changes a capability set (a runner kind, efforts, accounts, recovery, helpers, read-only, lead support or the skill) updates the [capability matrix](../../docs/capabilities/matrix.md) in the same commit. A gap is closed where the vendor allows it; a gap that cannot be closed says why, with its decision.

## Working rules

- **Clean up after yourself.** A change that replaces or supersedes code, a style, a test or a doc deletes the old one in the same change. A compatibility shim kept on purpose names its decision and when it goes (the `swarm` alias: D146).
- **Prove it for real.** Mocks alone do not prove a migration or refactoring. Where a real run, install, page or machine is within reach, exercise it end to end before calling the work done. Background jobs log every failure and leave a record of their last success.

## Verification and shipping

Run `npm run docs:build` after changing the guidelines, guide metadata or path rules. Run `npm run verify` before shipping. Update the corresponding guide when code changes a documented contract, capability or workflow.

The live main checkout changes only by `git merge --ff-only` to a verified commit, done by fleet's lead. Fleet's lead integrates finished changes in a worktree, creates any merge commit there, and runs `npm run verify` on the result. For a stated Fitz decision or a verified bug fix, the lead advances live main, pushes and syncs without a review card for Fitz. [D150](../../docs/decisions/D150.md) Fitz decides new product direction, choices he has yet to make, outward-facing work he has yet to approve, and spending. Proactive defect ownership (Fitz, 2026-12-10): fix a clear, preventable defect you find as soon as you find it, inside the work you are authorized for, instead of offering a manual workaround or asking permission; the decisions reserved for Fitz above stay his. Track the toolchain and verification gates in the [human-in-the-loop ledger](../../docs/operations/human-in-the-loop.md).
