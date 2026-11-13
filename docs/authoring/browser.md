**Browser work runs at `medium` or lower, on every model and vendor** (Fitz's rule, 2026-11-09: agents at
high effort or above take very long in a browser and burn tokens). Any agent whose job includes driving a
browser (agent-browser, Playwright, end-to-end or manual browser checks) gets `effort: 'medium'` or lower.
When a step at `high`, `xhigh` or `max` needs browser evidence (an implementer, integrator or finalizer),
split it: a separate agent at `medium` or lower drives the browser and reports what it saw, and the
higher-effort agent judges that report without touching the browser itself. Say so in each prompt, since
an agent told to "verify it works" will otherwise open a browser on its own.

