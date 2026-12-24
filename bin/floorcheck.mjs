#!/usr/bin/env node
import { existsSync, statSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { BootstrapError } from '../src/lib/browser.mjs';
import { exitCode, FAIL_ON, pageLine, recordText, summarize, writeReports } from '../src/report.mjs';
import { toSarif } from '../src/sarif.mjs';
import { packageVersion, scan } from '../src/scan.mjs';
import { selfTest } from '../src/self-test.mjs';
import { urlsFromSitemap } from '../src/sitemap.mjs';

const HELP = `floorcheck - finds WCAG 2.2 A/AA failures in a real browser, and says when it did not see the page

Usage
  floorcheck <address...> [options]
  floorcheck --sitemap https://example.com/sitemap.xml [options]

  An address, a host without https://, a local file, or a folder with an index.html.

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

Exit codes
  0  every page scanned, no failures at or above --fail-on
  1  failures found
  2  usage error, no browser, or at least one page could not be scanned
  3  no failures, but reason to ask whether this was the page, or all of it:
     a stylesheet that did not load, a dialog over everything, an empty main part
  A page that was not scanned is never reported as clean.
`;

const say = (text) => process.stderr.write(`${text}\n`);

/** A wrong call. Thrown, so that it ends in one place. */
class UsageError extends Error {}
const wrong = (text) => { throw new UsageError(text); };

function wholeNumber(name, value, fallback, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!value.trim() || !Number.isInteger(n) || n < min || n > max) {
    wrong(`${name} needs a whole number${max < Number.MAX_SAFE_INTEGER ? ` from ${min} to ${max}` : min ? ` of at least ${min}` : ''}, got "${value}"`);
  }
  return n;
}

function parseViewports(spec) {
  if (spec === undefined) return null;
  return spec.split(',').map((s) => {
    const m = /^(\d+)x(\d+)$/.exec(s.trim());
    if (!m || !Number(m[1]) || !Number(m[2])) wrong(`bad viewport "${s}", expected WIDTHxHEIGHT such as 1280x800`);
    return { w: Number(m[1]), h: Number(m[2]) };
  });
}

function parseHeaders(list = []) {
  const headers = {};
  for (const h of list) {
    const i = h.indexOf(':');
    if (i < 1) wrong(`bad header "${h.slice(0, 40)}", expected "Name: value"`);
    headers[h.slice(0, i).trim().toLowerCase()] = h.slice(i + 1).trim();
  }
  return headers;
}

/** Host names. An address will do, its host is meant. */
function parseHosts(list = []) {
  const hosts = list.join(',').toLowerCase().split(',').map((given) => given.trim().replace(/^[a-z]+:\/\//, '').split('/')[0]).filter(Boolean);
  const bad = hosts.find((host) => !/^[\w-]+(\.[\w-]+)+$/.test(host));
  if (bad || (list.length && !hosts.length)) wrong(`--block takes host names such as widget.example.com, got "${bad ?? list.join(',')}"`);
  return hosts;
}

/**
 * What was typed, as an address: a URL stays as it is, a local file gets file://, a
 * folder means the page a server would send for it, a bare host gets https://.
 */
function addressOf(typed) {
  const asFile = (file) => {
    if (!statSync(file).isDirectory()) return pathToFileURL(path.resolve(file)).href;
    const index = ['index.html', 'index.htm'].map((name) => path.join(file, name)).find((name) => existsSync(name));
    if (!index) wrong(`"${typed}" is a folder without an index.html: name the page (a source folder goes after --project)`);
    return pathToFileURL(path.resolve(index)).href;
  };
  const typedUrl = /^[a-z][a-z\d+.-]*:\/\//i.test(typed);
  if (!typedUrl && existsSync(typed)) return asFile(typed);
  const whole = typedUrl ? typed
    : /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(typed) ? `http://${typed}`
      : /^[\w-]+(\.[\w-]+)+(:\d+)?([/?#]|$)/.test(typed) ? `https://${typed}` : '';
  if (!whole || !URL.canParse(whole)) wrong(`"${typed}" is neither an address nor a file`);
  const url = new URL(whole);
  if (!/^(https?|file):$/.test(url.protocol)) wrong(`"${typed}": only http, https and file addresses can be scanned`);
  if (url.protocol === 'file:') {
    const file = fileURLToPath(url);
    if (existsSync(file) && statSync(file).isDirectory()) return asFile(file);
  }
  return whole;
}

/** The folder of the reports. One that is made here is kept out of git; one that was there belongs to somebody. */
async function reportFolder(given) {
  const dir = path.resolve(given ?? 'floorcheck-report');
  try {
    if (await mkdir(dir, { recursive: true }) !== undefined) await writeFile(path.join(dir, '.gitignore'), '*\n');
  } catch (err) {
    wrong(`cannot write to ${dir}: ${err.message}`);
  }
  return dir;
}

async function addressesOf(o, positionals) {
  const maxPages = wholeNumber('--max-pages', o['max-pages'], 50, { min: 1 });
  const urls = positionals.map(addressOf);
  if (o['urls-file'] !== undefined) {
    const text = await readFile(o['urls-file'], 'utf8').catch((err) => wrong(`cannot read ${o['urls-file']}: ${err.message}`));
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
    if (lines.length > maxPages) say(`using the first ${maxPages} of ${lines.length} addresses (raise with --max-pages)`);
    urls.push(...lines.slice(0, maxPages).map(addressOf));
  }
  if (o.sitemap !== undefined) {
    say(`reading ${o.sitemap} ...`);
    const sm = await urlsFromSitemap(addressOf(o.sitemap), { maxPages, sameOrigin: !o['all-origins'] }).catch((err) => wrong(err.message));
    say(`  ${sm.urls.length} page(s)${sm.truncated ? ` (stopped at --max-pages ${maxPages})` : ''}`
      + `${sm.skippedOtherOrigin ? `, ${sm.skippedOtherOrigin} on other sites skipped` : ''}`);
    if (!sm.urls.length) wrong(`no pages to scan in ${o.sitemap}`);
    urls.push(...sm.urls);
  }
  return [...new Set(urls)];
}

async function runSelfTest(update) {
  say('floorcheck self-test: scanning the built-in test pages...');
  const res = await selfTest({ update });
  if (res.updated) { say(`expected.json regenerated with axe-core ${res.axeCore}`); return 0; }
  if (res.ok) { say(`self-test passed (axe-core ${res.axeCore}): every planted problem was found, and nothing on the page that has none.`); return 0; }
  say(`self-test FAILED. Do not trust scan results until this passes:\n${res.problems.map((p) => `  - ${p}`).join('\n')}`);
  return 1;
}

async function main() {
  // Whoever reads the output may leave early, and the run still has its answer.
  for (const out of [process.stdout, process.stderr]) out.on('error', () => {});
  // The browser library catches these to close its browser, and the run would go on with a new one.
  for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) process.once(signal, () => process.exit(code));

  let args;
  try {
    args = parseArgs({
      allowPositionals: true,
      options: {
        sitemap: { type: 'string' },
        'urls-file': { type: 'string' },
        'max-pages': { type: 'string' },
        'all-origins': { type: 'boolean' },
        mode: { type: 'string' },
        viewports: { type: 'string' },
        concurrency: { type: 'string' },
        timeout: { type: 'string' },
        wait: { type: 'string' },
        'wait-for': { type: 'string' },
        header: { type: 'string', multiple: true },
        exclude: { type: 'string', multiple: true },
        block: { type: 'string', multiple: true },
        locale: { type: 'string' },
        'allow-error-pages': { type: 'boolean' },
        'no-probes': { type: 'boolean' },
        'no-contrast-recheck': { type: 'boolean' },
        'sample-pages': { type: 'string' },
        'no-extra-checks': { type: 'boolean' },
        out: { type: 'string', short: 'o' },
        'no-report': { type: 'boolean' },
        json: { type: 'boolean' },
        sarif: { type: 'string' },
        advisory: { type: 'boolean' },
        'fail-on': { type: 'string' },
        'allow-doubts': { type: 'boolean' },
        project: { type: 'string' },
        'self-test': { type: 'boolean' },
        'update-expected': { type: 'boolean' },
        headed: { type: 'boolean' },
        version: { type: 'boolean', short: 'v' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (err) {
    wrong(err.message);
  }
  const o = args.values;

  if (o.help) { process.stdout.write(HELP); return 0; }
  if (o.version) { process.stdout.write(`${await packageVersion()}\n`); return 0; }
  if (o['self-test']) return runSelfTest(o['update-expected']);

  const mode = o.mode ?? 'quick';
  if (!['quick', 'full'].includes(mode)) wrong(`--mode must be quick or full, got "${mode}"`);
  const failOn = o['fail-on'] ?? 'minor';
  if (!FAIL_ON.includes(failOn)) wrong(`--fail-on must be one of ${FAIL_ON.join(', ')}`);
  if (o.project !== undefined && !(existsSync(o.project) && statSync(o.project).isDirectory())) {
    wrong(`--project takes the folder of the source code, and "${o.project}" is none`);
  }
  const options = {
    mode,
    viewports: parseViewports(o.viewports),
    concurrency: wholeNumber('--concurrency', o.concurrency, null, { min: 1, max: 8 }),
    // Without an end a page that never answers would hold the run for ever.
    timeout: wholeNumber('--timeout', o.timeout, 45000, { min: 1000, max: 600000 }),
    wait: wholeNumber('--wait', o.wait, 0, { max: 60000 }),
    waitFor: o['wait-for'] ?? null,
    headers: parseHeaders(o.header),
    exclude: o.exclude ?? [],
    block: parseHosts(o.block),
    locale: o.locale ?? 'en',
    allowErrorPages: !!o['allow-error-pages'],
    extraChecks: !o['no-extra-checks'],
    probes: !o['no-probes'],
    contrastRecheck: !o['no-contrast-recheck'],
    samplePages: wholeNumber('--sample-pages', o['sample-pages'], null, { max: 5 }),
    advisory: !!o.advisory,
    project: o.project ?? null,
    headless: !o.headed,
    failOn,
  };

  const urls = await addressesOf(o, args.positionals);
  if (!urls.length) { process.stderr.write(HELP); return 2; }
  const outDir = o['no-report'] ? null : await reportFolder(o.out);

  say(`scanning ${urls.length} page${urls.length === 1 ? '' : 's'} (${mode} mode)`);
  // Whoever stops the run, or gives it only so much time, keeps the pages that are done.
  // Pages that end while a report is being written go into the next one together.
  let writing = null;
  let more = false;
  const keep = (soFar) => {
    more = !!writing;
    writing ??= writeReports(outDir, soFar(), options).catch(() => {}).then(() => { writing = null; if (more) keep(soFar); });
  };
  let done = 0;
  const report = await scan(urls, {
    ...options,
    outDir,
    onWarning: (text) => say(`     ${text}`),
    onPage: (r, i, total, soFar) => {
      say(pageLine(r));
      if (outDir && ++done < total) keep(soFar);
    },
  });
  while (writing) await writing;
  if (outDir) await writeReports(outDir, report, options);

  const sum = summarize(report, failOn);
  say(`\n${sum.human}`);
  if (outDir) {
    const file = path.join(outDir, 'report.html');
    const near = path.relative(process.cwd(), file);
    say(`report: ${near.startsWith('..') ? file : near}`);
  }
  if (o.sarif !== undefined) {
    const sarif = toSarif(report, { projectRoot: o.project ? path.resolve(o.project) : null });
    await writeFile(path.resolve(o.sarif), `${JSON.stringify(sarif, null, 2)}\n`);
    const n = sarif.runs[0].results.length;
    say(`sarif: ${o.sarif} (${n} result${n === 1 ? '' : 's'} placed in your source${o.project ? '' : '; add --project so failures can point at file:line'})`);
  }
  // process.exit does not wait for a pipe: without this all but the first 64 KB is lost.
  if (o.json) await new Promise((resolve) => { process.stdout.write(recordText(report), resolve); });

  const code = exitCode(report, failOn, { allowDoubts: !!o['allow-doubts'] });
  if (code === 2) say(`\n${sum.notScanned} page(s) were not scanned. That is not a pass.`);
  else if (code === 1 && failOn !== 'minor') say(`${sum.failing} failure(s) at or above "${failOn}".`);
  else if (code === 3) say('\nNothing to fail the run, but this may not have been the page, or not all of it. That is not a pass (exit code 3; --allow-doubts accepts it).');
  else if (sum.foreign && sum.foreign === sum.conformance) say('Every failure is in the code of another site: reported, and no reason to fail the run.');
  return code;
}

/** No result is code 2, whatever went wrong. Left alone, Node would end with 1, the code for failures. */
function giveUp(err) {
  if (err instanceof UsageError) say(`floorcheck: ${err.message}\n\nRun floorcheck --help for options.`);
  else if (err instanceof BootstrapError) say(err.message);
  else say(`floorcheck: unexpected error\n${err.stack}`);
  process.exit(2);
}
process.on('uncaughtException', giveUp);
main().then((code) => process.exit(code), giveUp);
