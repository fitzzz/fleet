---
read_when: Read when adding, changing or publishing a page of the website, or writing its title and description.
paths:
  - "site/**"
  - "test/site-checks.mjs"
  - "test/*site.test.mjs"
checks:
  - "test/site.test.mjs"
  - "test/e2e-site.test.mjs"
  - "test/publish-site.test.mjs"
---

# Being found: the website's pages, titles and publishing

"Fleet" is also the name of an editor, a Kubernetes tool and a device manager. A page is found for the job it helps with, so its title names that job and the tools involved. Fitz asked for professional titles and descriptions that earn the click and have no filler, on every page, as a matter of process. See [D169](../decisions/D169.md).

## Titles and descriptions

| Part | Length | Form |
|---|---|---|
| `title` | 25 to 60 characters | What the reader gets, then `\| Fleet`. Sentence case, no period, no word twice |
| `description` | 90 to 158 characters | One or two whole sentences: the problem or the job, then what the page shows |
| `heading` (h1) | 15 to 85 characters | The same promise as the title, in fewer words |

1. Read it aloud. If you wouldn't say it to a colleague, rewrite it. A row of product names is not a sentence.
2. Promise only what the page keeps. Every claim comes from this repository's docs.
3. Name the tool the reader types into a search: Claude Code, Codex, Antigravity CLI, Muse Code. They say what Fleet works with. Their makers do not endorse it.
4. Give no number, customer, rating or superlative that nobody has measured.

| Weak | Better | Why |
|---|---|---|
| Fleet \| Run AI agents in parallel | Run Claude Code and Codex agents in parallel \| Fleet | Names what people already use |
| Multi-agent workflow patterns and code review \| Fleet | Four workflow patterns for AI coding agents \| Fleet | A promise with a number the page keeps |
| Agent stall recovery, rate limits and resume \| Fleet | When a coding agent stalls or hits a usage limit \| Fleet | The reader's problem, not a list of keywords |

Link previews repeat a page's title and description. The home page's show the approved headline and tagline instead. Those two texts are Fitz's and the only ones the filler check lets through.

## Names

| Write | Not |
|---|---|
| Fleet, and `fleet` for the command | Fleet AI, swarm |
| Claude Code, Codex, Muse Code | ClaudeCode, MuseCode |
| Antigravity CLI in titles, descriptions and headings | agy, except as `runner: 'agy'` in code |
| Git worktree | git-worktree |
| lead, run, workflow, agent as in [Naming](naming.md) | supervisor, job, worker |

No decision numbers, internal names, private setup, or word on how Fleet picks models from its own measurements.

## Add a guide

Add one when people search for something that Fleet's docs answer and no page answers yet. Don't add a page for a keyword, a model version, a comparison with a product we haven't used, or a second page for the same question.

1. Make a folder `site/src/guides/<address>/`. Its name is the address: lower case, words joined by hyphens.
2. `page.mjs` has the name for links, title, description, heading, summary, related guides and the drawing's rows.
3. `page.html` has the text, 500 to 900 words beside the code. The first two sentences answer the search. The rest shows how, and teaches something to a reader who never installs Fleet. Links start at the site's own folder: `./git-worktrees/`.
4. Code goes in files of its own, shown with `{{{samples.<name>}}}`: `.js` for a whole workflow, `.part.js` for a piece of one, `.sh` for the terminal, `.txt` for a prompt.
5. List the folder in `site/src/guides/index.mjs`, and add it to `related` in two other guides.
6. Give each new workflow a run in `test/e2e-site.test.mjs`. Look at the page in both themes, on a phone too.

The build does the rest: the footer links, the canonical link, the preview tags, the structured data and the sitemap. A page's dates come from the last and first commit that touched its own words or data: a guide's folder, or the home page's data files.

## What the checks enforce

`npm test site` runs them, and `npm run verify` includes them. Each check in `test/site-checks.mjs` also runs on copies of the site that are broken on purpose, so a check that no longer finds its problem fails too.

| Check | Fails on |
|---|---|
| Titles, descriptions, h1 | Missing, repeated, wrong length, no Fleet, not a sentence |
| Filler | Words such as unlock, seamless, powerful or effortless anywhere on a page; `!` or capitals in titles and descriptions |
| Names | A wrong tool name, a decision number, a private name |
| Addresses | A canonical link, preview address or sitemap entry that differs; a sitemap date still to come; a 404 page open to search |
| Links | A dead link or `#id`, a missing slash at the end, a page that no other page links to |
| Structured data | Broken JSON, a rating or review, anything that differs from the page |
| Content | An example that is not in the HTML, a guide that is too short or too long |
| Names for screen readers | A picture without `alt` or size, a drawing, link or button without a name, a skipped heading level |
| Fonts and weight | A character a font lacks (the build stops), more than 125 KB before the first paint |
| Code | A workflow that fails `fleet check` or doesn't run, a `fleet` command or option that doesn't exist |

## Publish

After a change to `site/` is on `origin/main`, run it from that commit. The lead does this as part of shipping:

```sh
npm run site:publish -- --dry-run    # everything up to the push
npm run site:publish
```

It refuses uncommitted changes and a commit that is not on `origin/main`. It builds with the real address, runs the site's tests, replaces the files on `gh-pages`, waits until every page in the new sitemap and the 404 page show, and tells IndexNow, which Bing and others read, which pages have new words. Any failure exits with an error and says what is live. If only IndexNow failed, `npm run site:publish -- --notify` tells it again.

Google has no such call. It finds changes through links and, once the site is in Search Console, the sitemap. The codes that Search Console and Bing Webmaster Tools give out go in `verification` in `site/src/data/search.mjs`, which also holds the site's address, the only place that does. A `robots.txt` in `/fleet/` would do nothing: crawlers read it only at the top of the host.
