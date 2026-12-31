---
read_when: Read when shipping a fleet change or when an install, approval, or operational exception needs someone to act.
paths:
  - ".ai/guidelines/**"
  - "install.sh"
  - "ui/companion/install.sh"
  - "systemd/**"
  - "src/launch-agent.mjs"
  - "src/models-refresh.mjs"
  - "docs/authoring/core.md"
  - "site/publish.mjs"
checks:
  - "test/docs.test.mjs"
  - "test/companion-install.test.mjs"
  - "test/install-migrate.test.mjs"
  - "test/models.test.mjs"
  - "test/publish-site.test.mjs"
---

# Human-in-the-loop ledger

A change that carries out a decision Fitz stated, or fixes a verified bug, and passes `npm run verify` is merged to main, pushed and synced by fleet's lead without a review card for Fitz. The live checkout moves only by fast-forward of finished, tested commits from a worktree. The lead owns the merge and sync. The reserved decisions below stay with Fitz. Record newly discovered manual steps and move a loop to Closed once its toolchain and verification gate are in use.

## Open loops (automation candidates)

| Loop ID | Area | Bottleneck | How to Close the Loop | Target Owner / Tool |
|---|---|---|---|---|
| O1 | Companion rollout | Updating a host checkout alone leaves its installed mods at the previous version. The other machines need their own installation where they run the Companion. A first setup or migration can also need a base layout or a console-owned key binding. | For each affected host, fast-forward its checkout and run `./ui/companion/install.sh` there. Reuse the recorded base, with `bahamut` on the main workstation. Check installed mods and confirm a test run shows in the host's panel. Use `--activate` only for an intended layout switch. Coordinate machine and Bahamut changes with the console. Record this as closed once routine sync does the per-host install and check. See [D26](../decisions/D26.md), [D120](../decisions/D120.md) and the [Companion guide](../../ui/companion/README.md). | Fleet lead for repository and mod rollout, host console for shared layout or key changes |
| O2 | Catalog refresh exceptions | The nightly refresh needs the runner listings. agy needs a signed-in session. Failed listings retain their previous entries, and a failed test or unsuitable main checkout can defer publication. | Read the refresh log, identify the failed listing or publication check, and rerun the refresh after restoring the prerequisite. Track recurring failures and make the log identify the affected runner or failed publication step. See [D89](../decisions/D89.md) and the [catalog instructions](models.md#model-catalog). | Fleet lead and `fleet-models-refresh.service`, signed-in user when login is required |
| O3 | Research for a new catalog entry | The refresh log names a new model and the command to gather performance data. Catalog presence alone supplies no benchmark results. | Keep the log line and the research command connected. Bring the lead the new entries and the evidence needed for a refresh. Route a decision that spends money to Fitz. See [D108](../decisions/D108.md), [D132](../decisions/D132.md) and [D138](../decisions/D138.md). | Fleet lead and `fleet-model-research` |
| O4 | A change that reaches macOS | `npm run verify` on Linux runs the macOS code over stand-ins. Only a Mac shows whether macOS itself still answers as they do, and no Mac is always awake. | On a Mac that has a clone, run `node test/mac-check.mjs` before a release that changes `src/platform/`, the lock or an installer, and after a macOS update. Save new output as fixtures in `test/fixtures/macos/`. See [D170](../decisions/D170.md). | Fleet's lead |

## Closed loops (autonomously agent-managed)

| Loop ID | Area | Autonomous Toolchain | Verification Gate |
|---|---|---|---|
| C1 | Merge and sync of verified, decided changes | Fleet's lead implements a stated Fitz decision or fixes a verified bug in a worktree, runs `npm run verify`, fast-forwards the live main checkout, pushes and syncs. [D150](../decisions/D150.md) | `verify` checks syntax throughout `src/`, validates the docs and passes the test suite. Confirm main and the synced checkouts point to the verified commit, and use O1 for installed Companion changes. |
| C2 | Routine nightly catalog refresh | The main workstation's user timer runs `bin/fleet-models-refresh` from a login shell. The refresh commits changed catalog data in its own worktree, fast-forwards suitable main, pushes and logs the models added or removed. See [D89](../decisions/D89.md) and [D165](../decisions/D165.md). | `npm run verify` must pass in the refresh worktree after the guide is regenerated. The log records verification and publication steps. |
| C3 | Runner permission relay | The engine identifies a supported prompt and tells the lead how to answer with `fleet approve` or `fleet deny`. The optional Claude hook is off by default. See [D56](../decisions/D56.md), [D117](../decisions/D117.md) and [D127](../decisions/D127.md). | Match the full command and stage to the current prompt. Permission tests cover the relay and stale answers. |
| C4 | Finished worktree sweep | The engine and `fleet sweep` check retained worktrees against main and clean up work already integrated. See [D137](../decisions/D137.md). | Require integrated work and a clean worktree. Keep dirty, active or unmerged worktrees. |
| C5 | Website publishing | After a merge that changes `site/`, fleet's lead runs `npm run site:publish` from that commit. It builds with the real address, replaces `gh-pages`, and tells IndexNow which pages changed. The sitemap, dates and search data come from the build. See [D169](../decisions/D169.md) and [Being found](../rules/search.md#publish). | It publishes only a clean commit on `origin/main` that passes the site's tests, then compares every live page with the build. A failure exits with an error and says what is live. |

## Reserved human-authority loops

| Loop ID | Decision | Human Authority | Agent Preparation / Relay | Turnaround Cost |
|---|---|---|---|---|
| R1 | New product direction | Fitz | Bring the decision, user impact and supporting evidence. Carry out the chosen direction through C1. | One product decision. Track elapsed time when raised. |
| R2 | Choice between options Fitz has yet to decide | Fitz | State the options, consequences and recommendation. For potential run width above its cap with no cap supplied by the person, give both numbers and ask whether to keep or raise it before launch. See [D131](../decisions/D131.md). | One selection. The launch waits when the cap is the question. |
| R3 | Outward-facing action Fitz has yet to approve | Fitz | Prepare the exact material, audience and destination for review. | One approval before the outward-facing action. |
| R4 | Spending | Fitz | Bring cost estimates and what the spend buys. | One spending decision before incurring cost. |
