// The dark theme, where a page has one. The scan runs in the light one. A visitor whose
// computer is set to dark gets other colours, and a text whose colour was written for
// paper may stay as it was.
//
// The browser is told that the visitor prefers dark. When next to nothing changes, the
// page has no such theme. Otherwise its text is asked for its contrast once more, by
// axe-core and by the second measurement. What fails in the light theme too is told
// there. A theme that only a button of the page switches on is not seen.
//
// The page is left in its dark theme, so that pictures can be taken of it.
//
// dark-theme-contrast (report, 1.4.3), dark-theme-contrast-unconfirmed (flag)

import { askRules, normalizeAxe } from './axe.mjs';
import { verifyContrastFindings } from './contrast-verify.mjs';
import { toFindings } from './extra-checks.mjs';
import { overlookedText } from './overlooked.mjs';
import { bucketOf } from './record.mjs';

const FEW = 5;
const SETTLE_MS = 700;

const coloursOf = (page) => page.evaluate(() => [document.documentElement, ...document.body.querySelectorAll('*')].slice(0, 6000).map((el) => {
  const c = getComputedStyle(el);
  return [c.color, c.backgroundColor, c.backgroundImage.slice(0, 80)].join();
}));

/** `known`: what the scan has found in the light theme at this width. */
export async function runDarkTheme(page, { source, locale, exclude, viewport, url, known }) {
  const light = await coloursOf(page);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(SETTLE_MS);
  const dark = await coloursOf(page);
  const changed = dark.filter((c, i) => c !== light[i]).length;
  if (changed < FEW) return { findings: [], stats: { changed: 0, asked: 0 } };

  const axe = await askRules(page, { source, ids: ['color-contrast'], locale, exclude });
  const at = { viewport: `${viewport.w}x${viewport.h}`, url };
  const found = ['violation', 'incomplete'].flatMap((bucket) => normalizeAxe(axe, { ...at, bucket }));
  found.push(...await overlookedText(page, found, { viewport, url }));
  const { checked } = await verifyContrastFindings(page, found);

  const standing = (bucket) => new Set(known.filter((f) => f.id === 'color-contrast' && f.viewport === at.viewport && bucketOf(f) === bucket).map((f) => f.selector));
  const [fails, open] = [standing('conformance'), standing('review')];
  const news = found.filter((f) => !fails.has(f.selector) && !(open.has(f.selector) && bucketOf(f) === 'review'));
  const checks = [
    ['dark-theme-contrast', 'conformance', 'report', ''],
    ['dark-theme-contrast-unconfirmed', 'review', 'flag', ' The scan could not settle these: switch your computer to dark and look.'],
  ].map(([id, bucket, cls, more]) => {
    const mine = news.filter((f) => bucketOf(f) === bucket);
    return {
      mine,
      id,
      cls,
      sc: '1.4.3',
      impact: 'serious',
      message: 'Text that can be read in the light theme is too weak in the dark one.',
      detail: 'The page has a dark theme for visitors whose computer asks for it. The scan switched it on and measured the text again; '
        + `what is listed here is not a problem in the light theme.${more} WCAG 1.4.3 Contrast (Minimum) counts in every theme the page offers.`,
      nodes: mine.map(({ selector, htmlSnippet, detail, verification: v }) => ({
        selector, html: htmlSnippet, note: detail, cause: v?.text && v.background ? `${v.text} on ${v.background}` : null,
      })),
    };
  }).filter((c) => c.mine.length);
  return {
    findings: checks.flatMap(({ mine, ...check }) => toFindings([check], { viewport, url }).map((f, i) => ({ ...f, embedded: mine[i].embedded }))),
    stats: { changed, asked: checked },
  };
}
