# floorcheck

A WCAG 2.2 accessibility scanner for the command line, built on [axe-core](https://github.com/dequelabs/axe-core) and Playwright.

The name comes from the rule it's built around: an automated scan is the floor, not the audit. floorcheck tries to be honest about that. It keeps real failures, things a person has to check, and general advice in separate piles. It looks at what a rule engine can't read from the code: what the text looks like on the screen, where the Tab key goes, what is left of the page at 320px. And it won't tell you a page is clean when it never actually saw the page.

```
$ npx floorcheck https://www.w3.org/WAI/demos/bad/before/home.html \
                 https://www.w3.org/WAI/demos/bad/after/home.html

scanning 2 pages (quick mode)
  x  https://www.w3.org/WAI/demos/bad/before/home.html
     61 failures: color-contrast, html-has-lang, image-alt, link-name, select-name, target-size, ... | 3 to review
  x  https://www.w3.org/WAI/demos/bad/after/home.html
     3 failures: target-size, reflow-horizontal-overflow | 1 to review

64 WCAG A/AA failures | 4 to review | 63 advisory | 2 pages scanned
report: floorcheck-report/report.html
```

(Those are the W3C's own before-and-after demo pages. The "after" page was made before WCAG 2.1 and 2.2, so it fails some of the newer criteria.)

**Coming from version 1?** Version 2 looks at much more, so it takes longer, it can find more on a page that hasn't changed, and it has a new exit code. See [what changed](CHANGELOG.md#200).

## Why another scanner

I build and fix websites, and I kept running into the same problems with automated scans.

**A 403 page has no accessibility errors.** Neither does a Cloudflare "Just a moment..." page, a maintenance notice or an empty JavaScript shell. Most scanners will happily report all of these as clean. I learned this the hard way when my first count of "clean" homepages in a batch scan turned out to include error pages and bot checks. floorcheck looks at what actually loaded, and if it's not the real page it says so and exits with code 2. When it did scan something but can't be sure it was the whole page, for example because a stylesheet didn't load or a dialog covers everything, it says that too and exits with code 3.

**Not everything axe returns is a failure.** axe has `violations`, `incomplete` (it couldn't decide) and best-practice rules that aren't WCAG requirements. Mixing them makes a report either scary or useless. floorcheck keeps three sections that never merge: WCAG A/AA failures, needs review, and advisory. Only the first one can fail your build.

**axe leaves a lot of contrast for you to check by hand.** Text over a photo, a gradient or a see-through layer comes back as "needs review". floorcheck brings such text into view, takes a picture of it with and without its letters, and measures what is really on the screen. On twelve real sites axe left 439 pieces of text undecided. 373 of them were fine, 6 were failures, and 60 stayed for a person. What axe calls a contrast failure is measured again in the same way.

**Some things only show when you press Tab.** floorcheck walks through the page with real key presses, forwards and backwards, and compares pictures of the screen at every stop. That finds a skip link hidden under a cookie banner, a menu where nothing shows which item has focus, and a place the keyboard can't get out of.

These are the main checks it adds to axe:

| Check | WCAG | Result |
|---|---|---|
| Text or a control runs past the edge at 320px, or is cut off there | 1.4.10 Reflow (AA) | failure |
| The same for a data table, a drawing, a formula or code, which may need two dimensions, and lines wider than the box they scroll in | 1.4.10 Reflow (AA) | needs review |
| Keyboard trap, or a script that takes focus away | 2.1.2 (A), 2.1.1 (A) | failure |
| Focus lands on something that lies wholly under a sticky header or banner | 2.4.11 Focus Not Obscured (AA) | failure |
| Nothing on the screen shows where focus is | 2.4.7 Focus Visible (AA) | failure |
| The focus mark is there but too faint to see | 1.4.11 Non-text Contrast (AA) | failure |
| Text is cut off when the reader widens the spacing | 1.4.12 Text Spacing (AA) | failure |
| The page is blocked in portrait or landscape | 1.3.4 Orientation (AA) | failure |
| The page says it's in one language and is written in another | 3.1.1 Language of Page (A) | failure |
| Contrast under the pointer, on focus and in the dark theme (`--mode full`) | 1.4.3 Contrast (AA) | failure |
| Things that move by themselves, panels on hover, words inside pictures, links that say nothing (`--mode full`) | several | needs review |
| Accessibility overlay or toolbar installed (UserWay, accessiBe and others) | none | context |

What each one looks at, when it stays silent and where it can be wrong is written down in [docs/checks.md](docs/checks.md).

**It works where other setups quietly don't.** axe and the other checks run apart from the page's own scripts, the way a browser extension does, so an old script library can't break them and a strict Content-Security-Policy can't block them. Cookies and auth headers you pass are sent only to the site you're scanning, never to the analytics and font hosts the page loads. Every run records the exact axe-core and browser versions, so two scans can be compared.

## Install

You need Node.js 20 or newer and Google Chrome or Microsoft Edge. No browser download unless you want one.

Run it without installing:

```sh
npx floorcheck https://example.com
```

Or add it to a project:

```sh
npm install --save-dev floorcheck
npx floorcheck https://example.com
```

No Chrome or Edge on the machine? Download Playwright's Chromium once with `npx playwright-core install chromium`, or point `FLOORCHECK_CHROME` at any Chromium-based browser.

To confirm everything works on your machine:

```sh
npx floorcheck --self-test
```

This scans a few pages where every problem is planted on purpose, and one that has none, and checks that each problem is found in the right section and nothing else is. If a check ever silently stops working, this is how you find out.

## How long it takes

Pressing Tab and taking pictures takes time.

| | A small page | A long, busy home page |
|---|---|---|
| by default | about 30 seconds | 1.5 to 2 minutes |
| `--no-probes` | 10 to 15 seconds | 30 to 60 seconds |
| `--no-probes --no-contrast-recheck` | 5 to 10 seconds | 10 to 30 seconds |
| `--mode full` | 1 to 1.5 minutes | about 3 minutes |

(Five home pages on an Apple M4, four scans at a time. Version 1 took about 5 seconds for any of them.)

So for a whole site, scan every page with `--no-probes`, and give the full check to one page of each kind: the home page, an article, a form, a product.

## Examples

Scan a whole site from its sitemap, four pages at a time:

```sh
floorcheck --sitemap https://example.com/sitemap.xml --max-pages 100 --concurrency 4 --no-probes
```

Everything it can do, on one page. This adds a 390px width, movement, hover, the dark theme, a comparison with two more pages of the site, pictures of what was found, and a table of all 55 criteria:

```sh
floorcheck https://example.com --mode full
```

Scan pages behind a login. Cookies and headers go only to the scanned site:

```sh
floorcheck https://app.example.com/account --header "Cookie: session=abc123"
```

Leave out a third-party widget you can't fix, or look at the page as if it wasn't there:

```sh
floorcheck https://example.com --exclude "#chat-widget"
floorcheck https://example.com --block widget.example.net
```

Single-page app that renders after load:

```sh
floorcheck https://example.com --wait-for "main h1"
```

Point each finding at a likely file and line in your code (works with React, Vue, Svelte, Astro, PHP and plain HTML projects):

```sh
floorcheck http://localhost:3000 --project .
```

If the project has ESLint and `eslint-plugin-jsx-a11y` installed, floorcheck also runs the full jsx-a11y recommended set with your own ESLint. Nothing is installed or changed.

## Use it in CI

Exit codes are built for pipelines:

| Code | Meaning |
|---|---|
| 0 | every page scanned, no failures at or above `--fail-on` |
| 1 | failures found |
| 2 | bad options, no browser, or at least one page couldn't be scanned |
| 3 | no failures, but reason to doubt that this was the page, or all of it |

`--fail-on serious` lets minor and moderate failures through while you work on the rest. `--allow-doubts` turns code 3 into 0 and still prints the reason. Needs-review items never fail a run, and neither do failures inside another company's embedded map or video: they are in the report, marked as such.

### GitHub Action

The action scans your pages, writes a summary on the run page, adds annotations, and leaves a SARIF file. Upload the SARIF and failures that floorcheck can place in your source show up as code scanning alerts on the right line, in pull requests and in the Security tab.

```yaml
name: Accessibility
on: [pull_request]

permissions:
  contents: read
  security-events: write   # for the SARIF upload

jobs:
  floorcheck:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      # Build and serve the site, or skip this and scan a preview URL instead.
      - run: npm ci && npm run build
      - run: npx -y serve@14 -l 4173 dist &
      - run: npx -y wait-on@8 http://localhost:4173

      - uses: Pryzmastudio/floorcheck@v2
        with:
          urls: http://localhost:4173/ http://localhost:4173/contact
          project: .            # where the source is, for file:line
          fail-on: serious
      - uses: github/codeql-action/upload-sarif@v4
        if: always()
        with:
          sarif_file: floorcheck.sarif
```

| Input | Default | |
|---|---|---|
| `urls` | | pages to scan, separated by spaces, commas or new lines |
| `sitemap` | | a sitemap or sitemap index to read pages from |
| `max-pages` | `50` | most pages to take from the sitemap |
| `project` | `.` | source folder for file:line; empty to skip |
| `fail-on` | `minor` | lowest impact that fails the step, or `none` |
| `allow-doubts` | `false` | `true` to pass when nothing was found but a page is in doubt |
| `locale` | `en` | language of the axe messages |
| `sarif-file` | `floorcheck.sarif` | where the SARIF goes |
| `report-dir` | `floorcheck-report` | where `report.html`, `findings.md`, `findings.json` and `summary.md` go |
| `args` | | any other options, e.g. `--mode full --exclude "#chat"` |

Outputs: `failures`, `doubts`, `not-scanned`, `sarif-file`, `report-dir`. A page that could not be scanned always fails the step.

Only findings with a source location become SARIF results, because code scanning can't show an alert without a file and line. Everything else is in the summary and in the report. Code scanning is free on public repositories; on private ones it needs GitHub Advanced Security, and the summary and annotations work either way.

GitHub's runners already have Chrome, so there's nothing else to install.

### Any other CI

```yaml
- run: npx -y floorcheck https://staging.example.com --fail-on serious --sarif floorcheck.sarif
```

GitLab, Azure DevOps and most code review tools can read the SARIF file too.

## Output

Each run writes to `./floorcheck-report/` (change it with `--out`, skip it with `--no-report`):

- `report.html` is for reading. It opens in any browser, needs no internet, and in full mode shows pictures of the places it talks about.
- `findings.md` says the same as plain text, for an issue tracker or a pull request. One entry per cause rather than per element, so a hundred links in one faint menu don't bury everything else. Each entry says who is affected and what to do, and has the WCAG criterion, the EN 301 549 clause where there is one, the widths it showed up at, and the elements.
- `findings.json` is the full record: every element, its selector and HTML, both contrast measurements, plus the versions and settings of the run.
- With `--sarif FILE`, a SARIF 2.1.0 file for code scanning tools. It holds the findings that `--project` could place at a file and line.

If floorcheck makes the folder, it puts a `.gitignore` in it, so reports don't end up in your commits by accident. The reports are written after every page, so a run you stop halfway keeps what it has.

`--json` prints the full report to stdout as well.

## Options

```
Pages
  --sitemap URL          read page addresses from a sitemap or sitemap index
  --urls-file FILE       read page addresses from a file, one per line
  --max-pages N          limit for --sitemap and --urls-file (default 50)
  --all-origins          with --sitemap, keep addresses on other sites too

Scan
  --mode quick|full      quick: 1280px and 320px wide (default)
                         full: adds 390px, movement, hover, dark theme, words in pictures, a
                         comparison with two more pages, pictures of what was found and a table
                         of all 55 criteria
  --viewports WxH,...    other window sizes, e.g. 1440x900,375x667
  --concurrency N        pages scanned at the same time, each in a browser of its own, 1 to 8
                         (default 2, or 1 on a machine with fewer than four cores)
  --timeout MS           page load timeout (default 45000)
  --wait MS              extra wait after load. The scan waits for the page to settle anyway
  --wait-for SELECTOR    wait until this element is shown, for pages built by JavaScript
  --header "Name: v"     add a request header, repeatable. Sent only to the scanned site,
                         e.g. --header "Cookie: session=..." for pages behind a login
  --exclude SELECTOR     leave a region out, repeatable, e.g. a third-party chat widget
  --block HOST,...       load nothing from these hosts, e.g. to see the page without a widget
  --locale CODE          language of the axe messages: en (default), pl, de, fr, es, ...
                         or auto to follow the page's own language
  --allow-error-pages    scan pages that look like errors, bot checks or maintenance

Faster
  --no-probes            do not press Tab, turn the screen or widen the text spacing.
                         For a whole sitemap: the full check on one page of each kind is enough
  --no-contrast-recheck  keep what axe-core says about contrast, without measuring it again
  --sample-pages N       other pages to compare with, 0 to 5 (default: 2 in full mode, 0 in quick)
  --no-extra-checks      axe-core only

Output
  --out, -o DIR          where the reports go (default ./floorcheck-report): report.html to read,
                         findings.md for an issue tracker, findings.json with everything
  --no-report            do not write report files
  --json                 print the full JSON report to stdout
  --sarif FILE           also write SARIF 2.1.0 for GitHub code scanning. Only failures that
                         --project can place at a file and line go in
  --advisory             list best-practice and AAA findings as well
  --fail-on LEVEL        lowest impact that fails the run: critical, serious, moderate,
                         minor (default) or none
  --allow-doubts         exit code 0 instead of 3 when nothing was found on a page in doubt
  --project DIR          point findings at likely file:line in your source code,
                         and run jsx-a11y if the project has ESLint and the plugin

Other
  --self-test            scan the built-in test pages and confirm that the checks work here
  --headed               show the browser window
  -v, --version
  -h, --help
```

## Node API

```js
import { scan, summarize, exitCode } from 'floorcheck';

const report = await scan(['https://example.com'], { mode: 'quick', concurrency: 2 });
const s = summarize(report);
console.log(s.conformance, 'failures,', s.review, 'to review,', s.notScanned, 'not scanned');
process.exitCode = exitCode(report);
```

`scan` takes the same options as the command in camelCase (`waitFor`, `allowErrorPages`, `contrastRecheck` and so on), plus an `onPage(result, index, total)` callback for progress.

## How it is tested

A scanner that is wrong is worse than no scanner, so a check only gets in with pages that prove it. [`test/pages`](test/pages) holds almost 200 small pages: some with a planted problem, and many that only look as if they had one. `npm run verify` scans them all and compares every answer with the expected one. It takes about twenty minutes, and it's run before each release. Give it a computer with nothing else to do: on a busy one, a few pages about things that move or come late answer differently. The expected answers come from a Mac. On Windows and Linux the letters have other widths, so a few pages answer a little differently there.

floorcheck can also be run against the W3C [ACT Rules](https://www.w3.org/WAI/standards-guidelines/act/) test cases, the shared test suite accessibility tools use to show how their results line up with WCAG:

```sh
npm run act-report
```

This writes an EARL report for the axe-core rules that axe maps to ACT rules, and for floorcheck's own check of focus styles (ACT rule [oj04fd](https://www.w3.org/WAI/standards-guidelines/act/rules/oj04fd/)). The report in [`act/`](act) was made with version 1.2.0.

## What it can't do

No automated tool can tell you a site is accessible. axe-core 4.14 has rules for 22 of the 55 WCAG 2.2 A/AA success criteria. floorcheck has something to say about 37, and it can't settle a single one of them completely: it finds a missing alt text, not a useless one. A page with zero failures here still needs someone to go through it with a keyboard and a screen reader. The W3C's [Easy Checks](https://www.w3.org/WAI/test-evaluate/easy-checks/) are a good place to start.

Some limits worth knowing:

- It sees the page as it is when it loads. Menus, dialogs and the next step of a form need to be opened and tested by hand or with your own Playwright scripts.
- It only uses Chrome and other Chromium browsers. Safari and Firefox can behave differently, above all with the keyboard.
- Words inside pictures are only read on macOS, with the text recognition built into the system. On other systems the report says that this check did not run.
- On a site with the Google Translate widget, Google sometimes lays its own bar over the page, and the bar ends up in the results. `--block translate.google.com` keeps it away.
- It never tries to get past a bot check, a CAPTCHA or a login, and doesn't pretend to be another browser. A site that refuses robots is reported as not scanned.

Found something it gets wrong? [Open an issue](https://github.com/Pryzmastudio/floorcheck/issues) with the page or a small piece of HTML. A false alarm counts as a bug here, and a worse one than a miss.

## How it compares

- **axe-core CLI / axe DevTools**: same engine. floorcheck adds the second look at contrast, the keyboard walk and the other checks above, the error-page guard, sitemap input and the reports.
- **pa11y**: runs axe or HTML_CodeSniffer, and is lighter, faster and well established. Neither engine checks reflow.
- **Lighthouse**: a subset of axe rules inside a broader performance audit. Great for a score, not built for a fix list.

Use whichever fits. They all sit on the same floor.

## License

MIT. axe-core is © Deque Systems and licensed under MPL-2.0; it's installed as a dependency, not copied into this repository.

Made by [Vayle](https://vayle.art), a web studio. Issues and pull requests are welcome.
