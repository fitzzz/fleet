# Fleet's website

A home page, six guides and a page for missing addresses, built from plain HTML, CSS and JavaScript. Node.js 22 is all
it needs.

```sh
npm run site:build      # writes site/dist/
npm run site:preview    # serves it at http://127.0.0.1:4791/ (node site/preview.mjs 8080 for another port)
npm test site           # checks it
```

`site/dist/` is a complete folder. To see it as it will be published, with its sitemap and search data, build it with its
address:

```sh
node site/build.mjs --url https://example.org/fleet/
```

## Publish

The site is at https://fitzzz.github.io/fleet/, served by GitHub Pages from the `gh-pages` branch. Pushing to `main` does
not change it. Once your change is on `origin/main`:

```sh
npm run site:publish -- --dry-run    # everything up to the push
npm run site:publish
```

[Being found](../docs/rules/search.md) says what that does, how to write a title and description, and how to add a guide.

## Change the words or the examples

The home page's are in `src/data/`, one file per part of the page. The HTML and the scripts read the same files.

- `home.mjs` has its title and description. `search.mjs` has the site's address, and `site.mjs` what every page shows.
- `examples.mjs` has the five examples and the three cards under them. `large-build.mjs` has the Large build, which is
  also what the hero shows.
- `tools.mjs` has the four tools, their logos and colors. `ensemble.mjs` has the eight models that race.
- `install.mjs` has the install commands. A test compares them with `install.sh` and the main README.

A guide has a folder in `src/guides/` with its text, its data and the code it shows.

## Find your way around

| Folder | What is there |
|---|---|
| `src/guides/` | One folder per guide. `index.mjs` lists them |
| `src/sections/` | One HTML template per section. `page.html`, `guide.html` and `not-found.html` put them together. `src/template.mjs` explains the `{{ }}` |
| `src/styles/` | `tokens.css` has the colors of both themes, `base.css` what the sections share, then a file per section, and `guide.css` |
| `src/scripts/` | What moves or reacts in the browser. `main.mjs` starts the home page and `guide.mjs` the others. The build joins each with what it imports |
| `src/drawings/` | The drawings made while building |
| `public/` | Fonts, logos and images, copied as they are |

`src/pages.mjs` decides what each page's head says, and `build.mjs` puts everything together.

## Add a character to a font

The build stops when a page uses a character that Inter or Geist Mono doesn't have. Inter and Geist hold only part of
the original fonts, which are in this repository's history. To make them again, add the character to the list and run:

```sh
git show 772f691:site/public/fonts/Inter.woff2 > /tmp/Inter.woff2
uvx --from 'fonttools[woff]' pyftsubset /tmp/Inter.woff2 --flavor=woff2 --output-file=site/public/fonts/Inter.woff2 \
  --unicodes='U+0020-007E,U+00A0-00FF,U+2010-2015,U+2018-201E,U+2022,U+2026,U+2190-2193,U+2212'

git show 772f691:site/public/fonts/Geist.ttf > /tmp/Geist.ttf
uvx --from 'fonttools[woff]' pyftsubset /tmp/Geist.ttf --flavor=woff2 --output-file=site/public/fonts/Geist.woff2 \
  --text='via Herdr THEZOCQSLUfijkdbhuvxzoescnrpqgjy'
```

Geist is only for the words on the chip. The other letters are the ones a renderer measures to align text with the
pixels; without them the chip's words look slightly different. Geist Mono is as it came, and has no arrows: use the
arrow icon.
