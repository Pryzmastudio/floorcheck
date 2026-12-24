// The long self-test, for work on floorcheck itself: every page of test/pages, the
// limits of every check, and what a server can send. About twenty minutes.
//
//   npm run verify                         compare with test/pages/expected.json
//   npm run verify -- reflow-cut.html ...  these pages only
//   npm run verify -- --update             write expected.json anew, after reading what changes
//   npm run verify -- --jobs N             browsers at a time (default: half the cores, 4 at most)
//
// expected.json was written on a Mac. Elsewhere letters are a little wider or narrower, so on
// a few pages another line lies under a bar, and a ratio differs in its second decimal place.

import { mkdtemp } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { availableParallelism, tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import { closeBrowser, engineInfo, launchBrowser } from '../../src/lib/browser.mjs';
import { writeReports } from '../../src/report.mjs';
import { DEFAULTS, scan } from '../../src/scan.mjs';
import { scanPage } from '../../src/scan-page.mjs';
import { FIXTURE_DIR, allFixtureUrls, fixtureName, runSelfTest } from './self-test.mjs';

const say = (text) => process.stderr.write(`${text}\n`);
const sizes = (spec) => spec.split(',').map((size) => { const [w, h] = size.split('x').map(Number); return { w, h }; });

const { values, positionals } = parseArgs({ allowPositionals: true, options: { update: { type: 'boolean' }, jobs: { type: 'string' } } });
const named = positionals.map((name) => pathToFileURL(path.join(FIXTURE_DIR, path.basename(name))).href);
const unknown = named.filter((url) => !fixtureName(url));
if (unknown.length) {
  say(`not in test/pages: ${unknown.map((url) => path.basename(url)).join(', ')}`);
  process.exit(2);
}
const urls = named.length ? named : await allFixtureUrls();
const jobs = Number(values.jobs) || Math.max(1, Math.min(4, Math.floor(availableParallelism() / 2)));
const outDir = await mkdtemp(path.join(tmpdir(), 'floorcheck-verify-'));

const report = await scan(urls, {
  mode: 'full', locale: 'auto', outDir, concurrency: jobs, onPage: (r, i, total) => say(`${i + 1} of ${total}: ${path.basename(r.url)}`),
});
await writeReports(outDir, report);

const engine = engineInfo();
const judges = await Promise.all(Array.from({ length: jobs }, () => launchBrowser(engine.chromium)));
try {
  process.exitCode = await runSelfTest({
    results: report.results,
    // What a case leaves out or adds it says itself.
    scanners: judges.map(({ browser }) => ({
      browser,
      scan: (url, { viewports, ...more }) => scanPage(browser, url, {
        ...DEFAULTS, locale: 'auto', signIns: {}, ...more, viewports: viewports ? sizes(viewports) : null,
      }, engine),
    })),
    outDir,
    axe: createRequire(import.meta.url)('axe-core'),
    whole: !named.length,
    update: values.update,
    say,
  });
} finally {
  await Promise.all(judges.map(({ browser }) => closeBrowser(browser)));
}
say(`output: ${outDir}`);
process.exit();
