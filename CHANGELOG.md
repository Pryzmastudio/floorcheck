# Changelog

## 2.0.1

- A program that calls `scan()` could stay open forever after the scan, when a helper process of Chrome outlived the browser. The command and the GitHub Action were not affected

## 2.0.0

The engine was rebuilt. It looks at much more than axe-core's answers, so expect more findings on a page that hasn't changed, and a slower scan. The README has the times and says when to use `--no-probes`.

**What can break a script or a pipeline**

- New exit code 3: nothing to fail the run, but reason to doubt that this was the page, or all of it. For example a stylesheet that did not load, a dialog over everything, or an empty main part. `--allow-doubts` turns it into 0 and still prints the reason. The GitHub Action has an `allow-doubts` input and a `doubts` output
- Failures inside another site's embedded frame (a map, a video) are reported and no longer fail the run
- `report.html` is new, `findings.md` and `findings.json` are laid out differently. In `findings.json` every page now says in `target` where it ended up and what speaks against it, and `manifest.engine.axeCoverage` is gone
- Rule names: `reflow-two-dimensional-content` is now `reflow-horizontal-overflow` in the review section, `looping-motion-no-reduced-motion` is now `reduced-motion-not-respected` (advice) and `auto-motion` (review), `focus-no-visible-change` gave way to the keyboard checks and only runs with `--no-probes` in full mode. A page that scrolls sideways at 320px is a failure only when text or a control lies past the edge; an empty box or a picture is for review. `reflow-scroll-container` now names a box only when a line of text in it is wider than the box, so rows of cards are no longer listed
- `label-content-name-mismatch` from axe-core is always for review, because whether two texts mean the same is for a person to say
- `--concurrency` defaults to 1 on machines with fewer than four cores, and is limited to 8. Each page gets a browser of its own, because a page in the background gets no keyboard focus
- The GitHub Action is `Pryzmastudio/floorcheck@v2`. `@v1` stays on 1.3.0

**New**

- Contrast is measured again on the screen. Text over a picture, a gradient or a see-through layer is photographed with and without its letters, so most of what axe-core leaves undecided gets an answer. Full mode also looks at links and buttons under the pointer and with focus, and at the dark theme
- A walk through the page with real Tab presses, forwards and backwards: keyboard traps, focus that a script takes away, focus hidden under a banner or a sticky header, no visible focus mark or one too faint to see, stops that nobody can see, and things that can be clicked but not reached
- Text spacing (1.4.12) and orientation (1.3.4) are tried out on the page
- Text and controls cut off at 320px, not only pages that scroll sideways
- The language of the text against the language the page claims
- Full mode: things that move by themselves, panels that open on hover, single-key shortcuts, words inside pictures (macOS), links and titles that say nothing, a comparison of navigation and help with two more pages of the site, and a table of all 55 WCAG 2.2 A and AA criteria that says what was looked at and what is left for a person
- `report.html`: one file that opens anywhere, with pictures of the places in full mode
- `--block HOST` loads nothing from a host, `--no-probes`, `--no-contrast-recheck` and `--sample-pages N` control how much is done
- An address can be a host without `https://`, a local file or a folder with an `index.html`. A user name and password in an address are used to open the page and kept out of the reports
- axe-core and the other checks run apart from the page's own scripts, the way a browser extension does
- [docs/checks.md](docs/checks.md) says what each check looks at, when it stays silent and where it can be wrong
- `npm run verify`: the long test of every check, on the pages in `test/pages`

**Better at telling what loaded**

- Sign-in pages, pages that never finish, pages the browser can't draw and files that are no web page are reported as not scanned
- A bot check gets a few seconds to clear by itself before the page is given up. floorcheck still never tries to get past one

## 1.3.0

- GitHub Action: `uses: Pryzmastudio/floorcheck@v1` scans your pages, writes a job summary, adds annotations and leaves a SARIF file
- `--sarif FILE` writes SARIF 2.1.0 for GitHub code scanning and other tools. Failures that `--project` places at a file and line become alerts on that line

## 1.2.1

- A reCAPTCHA, Turnstile or similar widget no longer marks an ordinary page as a bot challenge. These widgets often sit in contact and signup forms, so they now count only on a page with little text and almost no links. Full-page challenge markup still counts on its own

## 1.2.0

- Reflow: overflow caused only by code, tables, canvas or drawings now goes to needs-review (WCAG 1.4.10 allows two-dimensional scrolling when the layout is essential) instead of failing
- Reflow: text that scrolls sideways inside its own box is reported for review
- Reflow: when no element sticks out, the innermost element with a line that spills out is named (a long line in `<pre>`, a long URL)

## 1.1.0

- `npm run act-report`: runs the W3C ACT Rules test cases and writes an EARL report (`act/floorcheck-earl.json`)
- Focus check skips elements taken out of the Tab order with a negative tabindex

## 1.0.1

- Fix the author field in the npm metadata
- Install instructions use the npm package

## 1.0.0

First public release.

- WCAG 2.2 A/AA scan with axe-core 4.14.0 at 1280px and 320px (390px too in full mode)
- Three separate sections: WCAG A/AA failures, needs review, advisory
- Extra checks axe-core does not have: reflow at 320px, focus visible, positive tabindex, looping motion
- Overlay and accessibility toolbar detection
- Error, bot-challenge, maintenance and empty pages are reported as not scanned (exit code 2)
- Sitemap and URL-file input, parallel pages, `--wait-for`, `--exclude`
- `--header` with cookies and auth headers sent only to the scanned site
- `--fail-on` threshold for CI
- `--project` maps findings to likely source lines and runs jsx-a11y with the project's ESLint
- `--self-test` against a page with planted problems
- Markdown and JSON reports, Node API
