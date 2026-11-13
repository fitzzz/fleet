**What a script cannot use.** Scripts have no `process`, `require`, `fetch`, `import()`, `eval`, `Function`, `WebAssembly` or
`Temporal`. `Date.now()`, `Math.random()`, `new Date()`, `Date()` and `Intl.DateTimeFormat().format()`
with no date throw, because they would break resume; `new Date(value)` and formatting a given date are
fine. To use a time or a random value, pass it in through `args` or get it from an agent. Values cross
into and out of `agent()` as JSON. Agents do the file and shell work; the script only
decides what to ask next.

