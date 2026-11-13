**`failures()`.** `parallel()` and `pipeline()` give `null` for a failed item, as Claude Code does, and
`failures()` says why, so a script can branch on it:

```js
const reviews = await parallel(files.map((f) => () => agent(`Review ${f}`, { label: `review:${f}` })));
const limited = failures().filter((f) => /usage limit/.test(f.reason));
if (limited.length) log(`${limited.length} reviews hit a usage limit`);
```

A failed agent's `label` is the one you gave it (else `agent-<index>`). A function of your own that throws
inside `parallel` or `pipeline` is `parallel[i]` or `pipeline[i]`. A skipped agent is not a failure and is not
listed. The rows are sorted by label, so their order does not depend on which agent finished first, and it is
a copy: changing it changes nothing. On a resume a failed agent runs again and an agent that succeeded comes
from the cache, so the list holds what failed in this launch; a result flagged the first time is listed again
from the cache. Give agents labels if a script compares them, because `agent-<index>` follows call order. The
`<failures>` block in the end message is a separate record and also has a row for each slot.

