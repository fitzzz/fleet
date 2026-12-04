**readOnly on muse is by instruction only** (Fitz's choice): no muse permission profile lets `fleet return` write while
everything else is read-only, so the agent runs with normal permissions, its brief tells it plainly that the task is
read-only, and the run logs `flagged: readOnly on muse is by instruction only` once. Give a muse agent readOnly only
when a slip would be harmless.

