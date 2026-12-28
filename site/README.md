# Fleet's website

One page, built from plain HTML, CSS and JavaScript. Node.js 22 is all it needs.

```sh
npm run site:build      # writes site/dist/
npm run site:preview    # serves it at http://127.0.0.1:4791/ (node site/preview.mjs 8080 for another port)
```

`site/dist/` is a complete folder that works at any address. Build it with the address it will have, so link previews
show their picture:

```sh
node site/build.mjs --url https://example.org/fleet/
```

## Publish

The site is at https://fitzzz.github.io/fleet/, served by GitHub Pages from the `gh-pages` branch. Pushing to `main` does
not change it. To publish, build with `--url https://fitzzz.github.io/fleet/`, replace the files on `gh-pages` with those
in `site/dist/` (keep `.nojekyll`), commit and push that branch.

## Change the words or the examples

All of them are in `src/data/`, one file per part of the page. The HTML and the scripts read the same files.

- `examples.mjs` has the five examples and the three cards under them. `large-build.mjs` has the Large build, which is
  also what the hero shows.
- `tools.mjs` has the four tools, their logos and colors. `ensemble.mjs` has the eight models that race.
- `install.mjs` has the install commands. A test compares them with `install.sh` and the main README.

## Find your way around

| Folder | What is there |
|---|---|
| `src/sections/` | One HTML template per section, and `page.html`, which puts them together. `src/template.mjs` explains the `{{ }}` |
| `src/styles/` | `tokens.css` has the colors of both themes, `base.css` what the sections share, then a file per section |
| `src/scripts/` | What moves or reacts in the browser. `main.mjs` starts it all |
| `src/drawings/` | The drawings made while building |
| `public/` | Fonts, logos and images, copied as they are |

Run `npm test site` after a change.
