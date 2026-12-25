// Starting and closing the browser, and finding axe-core.
//
// The installed Google Chrome is tried first, so a normal machine downloads
// nothing, then Edge, then Playwright's own Chromium. Which one it was goes into
// the report: a result has to say which browser produced it.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);

// Playwright waits for every font before it takes a picture, and a font that
// never comes would hold each of them for its full time limit. The scan waits
// for the fonts itself, once, and with an end (openPage in page-check.mjs).
process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY = '1';

const ARGS = [
  // Windows draws the edges of letters in colours of their own, and those would be
  // measured as the colour of the text.
  '--disable-lcd-text',
  // On a Windows server animations are off, and a page that glides for its visitors
  // would jump there.
  '--enable-smooth-scrolling',
];

export class BootstrapError extends Error {
  constructor(message) {
    super(message);
    this.name = 'BootstrapError';
  }
}

export function engineInfo() {
  return {
    chromium: require('playwright-core').chromium,
    axeSource: readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8'),
    axeLocaleDir: path.join(path.dirname(require.resolve('axe-core/package.json')), 'locales'),
    versions: {
      'axe-core': require('axe-core/package.json').version,
      'playwright-core': require('playwright-core/package.json').version,
    },
  };
}

/** The process behind each browser, for closeBrowser. Playwright gives no other way to it. */
const processes = new WeakMap();
const processOf = (browser) => browser._connection?.toImpl?.(browser)?.options?.browserProcess;

export async function launchBrowser(chromium, { headless = true } = {}) {
  const tiers = [];
  if (process.env.FLOORCHECK_CHROME) {
    tiers.push({ label: 'env-override', opts: { executablePath: process.env.FLOORCHECK_CHROME, headless } });
  }
  tiers.push(
    { label: 'system-chrome', opts: { channel: 'chrome', headless } },
    { label: 'system-edge', opts: { channel: 'msedge', headless } },
    { label: 'playwright-chromium', opts: { headless } },
  );

  const failures = [];
  for (const tier of tiers) {
    try {
      const browser = await chromium.launch({ ...tier.opts, args: ARGS });
      processes.set(browser, processOf(browser));
      return { browser, tier: tier.label, version: browser.version() };
    } catch (err) {
      failures.push(`  ${tier.label}: ${String(err.message).split('\n')[0]}`);
    }
  }

  throw new BootstrapError([
    'floorcheck: could not start a browser. Tried:',
    ...failures,
    '',
    'Fix one of these:',
    '  - install Google Chrome or Microsoft Edge',
    '  - or download Playwright\'s Chromium: npx playwright-core install chromium',
    '  - or point FLOORCHECK_CHROME at a Chromium-based browser binary',
  ].join('\n'));
}

const CLOSE_WAIT_MS = 5000;

/**
 * Close the browser without waiting on it forever. The launcher holds until
 * the browser's output pipe closes, and a helper that Chrome started and that
 * outlives it (its crash handler, the updater) keeps that pipe open: close()
 * then never settles and a finished scan would hang before writing anything.
 * By now every result is in memory, so a slow close is not worth the wait.
 *
 * What is left of the browser is then killed and our end of the pipes closed: a
 * program that called scan() could not end as long as they are open.
 */
export async function closeBrowser(browser) {
  let timer;
  const gaveUp = new Promise((resolve) => { timer = setTimeout(resolve, CLOSE_WAIT_MS, true); });
  const tooLong = await Promise.race([browser.close().catch(() => {}), gaveUp]);
  clearTimeout(timer);
  if (!tooLong) return;
  const { process: child, kill } = processes.get(browser) ?? {};
  kill?.().catch(() => {});
  for (const pipe of child?.stdio ?? []) pipe?.destroy();
  child?.unref();
}
