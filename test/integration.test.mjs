// scan() with a real browser against a local site. Needs Chrome, Edge or
// Playwright's Chromium on the machine, the same as the command itself.

import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { bucketOf } from '../src/report.mjs';
import { scan } from '../src/scan.mjs';
import { urlsFromSitemap } from '../src/sitemap.mjs';
import { startSite } from './site.mjs';

/** One width and no keyboard: enough wherever neither is what is asked. */
const fast = { viewports: [{ w: 1280, h: 800 }], probes: false };

let site;
let base;
before(async () => { site = await startSite(); ({ base } = site); });
after(() => site?.close());

const idsOn = (report, bucket = null) => report.results[0].findings.filter((f) => !bucket || bucketOf(f) === bucket).map((f) => f.id);

// Each scan has a browser of its own, so they do not wait for each other.
describe('scan()', { concurrency: 4 }, () => {
  test('error, challenge, maintenance and empty pages are not reported as scanned', async () => {
    const urls = ['/forbidden', '/challenge', '/maintenance', '/empty'].map((p) => base + p);
    const report = await scan(urls, { ...fast, concurrency: urls.length });
    for (const r of report.results) {
      assert.equal(r.ok, false, `${r.url} should not count as scanned`);
      assert.equal(r.notScanned, true);
    }
    assert.match(report.results[0].error, /HTTP 403/);
    assert.match(report.results[1].error, /bot check/);
    assert.match(report.results[2].error, /a notice came back instead of the page/);
    assert.match(report.results[3].error, /empty/);
  });

  test('a real page with a CAPTCHA widget in a form is scanned', async () => {
    const report = await scan([`${base}/captcha-form`], fast);
    assert.equal(report.results[0].ok, true, report.results[0].error);
  });

  test('--allow-error-pages scans them all the same, and says so', async () => {
    const report = await scan([`${base}/forbidden`], { ...fast, allowErrorPages: true });
    assert.equal(report.results[0].ok, true);
    assert.match(report.results[0].target.guardWarning, /HTTP 403/);
    assert.ok(idsOn(report).includes('image-alt'));
  });

  test('--exclude leaves a region out', async () => {
    const plain = await scan([`${base}/ok`], fast);
    assert.ok(idsOn(plain).includes('image-alt'));
    assert.ok(idsOn(plain).includes('button-name'));
    const without = await scan([`${base}/ok`], { ...fast, exclude: ['.chat-widget'] });
    assert.ok(idsOn(without).includes('image-alt'));
    assert.ok(!idsOn(without).includes('button-name'), 'the excluded widget should not be scanned');
  });

  test('--block shows the page without what another host sends', async () => {
    const plain = await scan([`${base}/widget`], fast);
    assert.ok(idsOn(plain).includes('button-name'));
    const without = await scan([`${base}/widget`], { ...fast, block: ['127.0.0.1'] });
    assert.deepEqual(idsOn(without, 'conformance'), []);
    assert.equal(without.results[0].target.heldBack['127.0.0.1'], 1);
  });

  test('--wait-for waits for what a script brings, and says when it never came', async () => {
    const report = await scan([`${base}/late`, `${base}/clean`], { ...fast, waitFor: '#late button', timeout: 6000 });
    assert.ok(idsOn(report).includes('button-name'));
    assert.equal(report.results[1].ok, false);
    assert.match(report.results[1].error, /waited in vain for "#late button"/);
  });

  test('reflow blames the wide element, not off-screen skip links', async () => {
    const report = await scan([`${base}/reflow`], { probes: false });
    const reflow = report.results[0].findings.filter((f) => f.id === 'reflow-horizontal-overflow');
    assert.ok(reflow.some((f) => /#wide/.test(f.selector)), 'the page scrolls sideways at 320px');
    assert.ok(reflow.every((f) => !/skip|span/.test(f.selector || '')), reflow.map((f) => f.selector).join(', '));
  });

  test('what needs two dimensions, or scrolls in a box of its own, is no failure of reflow', async () => {
    for (const wide of ['table', 'code']) {
      const report = await scan([`${base}/reflow-${wide}`], { probes: false });
      assert.ok(idsOn(report, 'review').includes('reflow-horizontal-overflow'), `${wide} goes to review`);
      assert.ok(!idsOn(report, 'conformance').some((id) => id.startsWith('reflow')));
    }
    const box = await scan([`${base}/reflow-box`], { probes: false });
    assert.ok(!idsOn(box, 'conformance').some((id) => id.startsWith('reflow')), 'the page itself does not scroll');
  });

  test('extra headers reach the scanned site only', async () => {
    await scan([`${base}/private`], { ...fast, headers: { Cookie: 'session=secret; theme=dark', authorization: 'Bearer t0ken' } });
    const { seenBySite } = site;
    const third = site.seenByOther.filter((req) => req.url === '/tracker.js');
    assert.ok(seenBySite.length > 0);
    for (const { headers } of seenBySite) {
      assert.match(headers.cookie || '', /session=secret/);
      assert.match(headers.cookie || '', /theme=dark/);
      assert.equal(headers.authorization, 'Bearer t0ken');
    }
    assert.ok(third.length > 0, 'the third-party script should have been requested');
    for (const { headers } of third) {
      assert.equal(headers.cookie, undefined, 'cookies must not leak to another host');
      assert.equal(headers.authorization, undefined, 'headers must not leak to another host');
    }
  });

  test('a name and a password in the address open the page and stay out of the report', async () => {
    const report = await scan([`${base.replace('//', '//reader:s3cret@')}/members`], fast);
    assert.equal(report.results[0].ok, true, report.results[0].error);
    assert.ok(!JSON.stringify(report).includes('s3cret'));
  });

  test('sitemap index, gzip and same-site filtering', async () => {
    const sm = await urlsFromSitemap(`${base}/sitemap.xml`);
    assert.deepEqual(sm.urls, [`${base}/ok`]);
    assert.equal(sm.skippedOtherOrigin, 1);
  });
});
