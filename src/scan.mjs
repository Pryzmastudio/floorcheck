// The run: which addresses, in how many browsers, and what comes of them. What
// happens on one page is in scan-page.mjs.

import { mkdir, readFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import path from 'node:path';

import { ADVISORY_TAGS, CONFORMANCE_TAGS } from './lib/axe.mjs';
import { closeBrowser, engineInfo, launchBrowser } from './lib/browser.mjs';
import { DEFAULT_VIEWPORTS, firstLine, scanPage, vpLabel } from './scan-page.mjs';

export { DEFAULT_VIEWPORTS };

export const DEFAULTS = {
  mode: 'quick',
  viewports: null,
  /** Browsers side by side. Null: two, or one on a machine with fewer than four cores. */
  concurrency: null,
  timeout: 45000,
  wait: 0,
  waitFor: null,
  headers: {},
  exclude: [],
  block: [],
  locale: 'en',
  allowErrorPages: false,
  extraChecks: true,
  probes: true,
  contrastRecheck: true,
  /** Other pages of the site to compare with. Null: two in full mode, none in quick. */
  samplePages: null,
  advisory: false,
  outDir: null,
  project: null,
  headless: true,
  failOn: 'minor',
  onStart: null,
  onPage: null,
  onWarning: null,
};

export async function packageVersion() {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  return pkg.version;
}

/** A name and a password in an address are for the server alone: they go along with the request, and into no report. */
function takeSignIn(address, signIns) {
  const url = new URL(address);
  if (!url.username && !url.password) return address;
  const plain = (text) => { try { return decodeURIComponent(text); } catch { return text; } };
  signIns[url.origin] = { username: plain(url.username), password: plain(url.password), origin: url.origin };
  url.username = '';
  url.password = '';
  return url.href;
}

/**
 * Scan a list of addresses.
 *
 * `onPage(result, index, total, soFar)` is called as each one is done. `soFar()`
 * gives the report as it stands then, for whoever wants to keep what there is in
 * case the run is stopped.
 *
 * @param {string[]} urls http, https or file addresses
 * @param {Partial<typeof DEFAULTS>} options
 * @returns {Promise<{manifest: object, results: object[]}>}
 */
export async function scan(urls, options = {}) {
  const opts = { ...DEFAULTS, ...options, signIns: {} };
  opts.headers = Object.fromEntries(Object.entries(opts.headers).map(([name, value]) => [name.toLowerCase(), value]));
  if (!['quick', 'full'].includes(opts.mode)) throw new Error(`mode must be quick or full, got "${opts.mode}"`);
  const addresses = urls.map((url) => takeSignIn(url, opts.signIns));
  if (opts.outDir) await mkdir(opts.outDir, { recursive: true });

  const engine = engineInfo();
  const launch = () => launchBrowser(engine.chromium, { headless: opts.headless });
  const launched = await launch();
  const manifest = {
    tool: 'floorcheck',
    version: await packageVersion(),
    engine: { axeCore: engine.versions['axe-core'], playwrightCore: engine.versions['playwright-core'] },
    browser: { tier: launched.tier, version: launched.version, headless: opts.headless },
    run: {
      startedAt: new Date().toISOString(),
      finishedAt: null,
      node: process.version,
      platform: `${process.platform} ${process.arch}`,
      mode: opts.mode,
      viewports: (opts.viewports ?? DEFAULT_VIEWPORTS[opts.mode]).map(vpLabel),
      conformanceTags: CONFORMANCE_TAGS,
      advisoryTags: ADVISORY_TAGS,
      locale: opts.locale,
      exclude: opts.exclude,
      extraChecks: opts.extraChecks,
      probes: opts.extraChecks && opts.probes,
      contrastRecheck: opts.contrastRecheck,
      samplePages: opts.extraChecks ? (opts.samplePages ?? (opts.mode === 'full' ? 2 : 0)) : 0,
      failOn: opts.failOn,
    },
  };

  const results = new Array(addresses.length).fill(null);
  const soFar = () => ({
    manifest: { ...manifest, run: { ...manifest.run } },
    results: results.map((r, i) => r ?? { ok: false, url: addresses[i], error: 'the run was stopped before this address was done' }),
  });

  // One browser per job, never two pages side by side in one: a page in the
  // background gets no focus and slower timers, and these checks need both.
  const most = opts.concurrency ?? Math.max(1, Math.min(2, Math.floor(availableParallelism() / 2)));
  const jobs = Math.max(1, Math.min(most, addresses.length));
  let queued = 0;
  await Promise.all(Array.from({ length: jobs }, async (_, job) => {
    let { browser } = job === 0 ? launched : await launch();
    try {
      while (queued < addresses.length) {
        const i = queued++;
        const url = addresses[i];
        opts.onStart?.(url, i, addresses.length);
        const { stuck, ...result } = await scanPage(browser, url, opts, engine, i)
          .catch((err) => ({ ok: false, url, error: firstLine(err), stuck: true }));
        results[i] = result;
        opts.onPage?.(result, i, addresses.length, soFar);
        if (stuck) {
          // Nothing of a page that went wrong may reach the next address.
          await closeBrowser(browser);
          ({ browser } = await launch());
        }
      }
    } finally {
      await closeBrowser(browser);
    }
  }));
  manifest.run.finishedAt = new Date().toISOString();

  if (opts.project) {
    const { lintProject, mapFindingsToSource } = await import('./lib/source-map.mjs');
    const found = results.filter((r) => r.ok).flatMap((r) => r.findings);
    const { status } = await mapFindingsToSource(found, opts.project, opts.outDir && path.resolve(opts.outDir));
    const lint = await lintProject(opts.project);
    Object.assign(manifest.run, { project: opts.project, sourceMapping: status, lint: lint.status });
    if (lint.findings?.length) {
      results.push({ ok: true, url: `project:${opts.project}`, lintOnly: true, findings: lint.findings, lintConfigHint: lint.configHint });
    }
  }

  return { manifest, results };
}
