// One address, scanned at every width: everything between opening the page and
// closing it. Which addresses, in what order and in how many browsers is decided
// in scan.mjs.

import path from 'node:path';

import { ADVISORY_TAGS, ASKED_RULES, CONFORMANCE_TAGS, brokenOff, loadLocale, normalizeAxe, runAxe } from './lib/axe.mjs';
import { placeFindings } from './lib/causes.mjs';
import { runConsistency } from './lib/consistency.mjs';
import { verifyContrastFindings } from './lib/contrast-verify.mjs';
import { coverageOf, criteriaTable, rulesRunOf } from './lib/criteria-table.mjs';
import { runDarkTheme } from './lib/dark-theme.mjs';
import { takePictures } from './lib/evidence.mjs';
import { checkError, dropDoubles, injectChecks, runExtraChecks, toFindings } from './lib/extra-checks.mjs';
import { settleHoverOnly } from './lib/hover-keys.mjs';
import { settleLabelInName } from './lib/label-in-name.mjs';
import { overlookedText } from './lib/overlooked.mjs';
import { doubtsAbout, lookAt, openPage, waitForContent, watchAnswers, whatChanged, whyNotThePage } from './lib/page-check.mjs';
import { armFacts, readFacts } from './lib/page-facts.mjs';
import { shownPdfs } from './lib/pdf.mjs';
import { pictureTextChecks } from './lib/picture-text.mjs';
import { settlePointerTargets } from './lib/pointer-handlers.mjs';
import { armMotionWatch, readMotion, runProbes } from './lib/probes.mjs';
import { RECORD_BUCKET, bucketOf, mergeWidths, plural } from './lib/record.mjs';
import { openClosedRoots, renderSkipped, scrollThrough } from './lib/settle.mjs';
import { settleSilentVideos } from './lib/silent-video.mjs';
import { enterOwnWorld } from './lib/world.mjs';

export const DEFAULT_VIEWPORTS = {
  quick: [{ w: 1280, h: 800 }, { w: 320, h: 512 }],
  full: [{ w: 1280, h: 800 }, { w: 390, h: 844 }, { w: 320, h: 512 }],
};

export const vpLabel = (v) => `${v.w}x${v.h}`;
export const firstLine = (err) => String(err.message).split('\n')[0];
const siteOf = (address) => { try { return new URL(address).hostname.replace(/^www\./, ''); } catch { return ''; } };

/** Part of a file name that tells the addresses of one run apart: its number, the host, the path. */
function shotStem(url, index) {
  const u = new URL(url, 'file:///');
  const place = `${u.hostname || 'local'}${u.protocol === 'file:' ? `-${path.basename(u.pathname, '.html')}` : u.pathname}`;
  return `${String(index + 1).padStart(3, '0')}-${place.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80)}`;
}

/** The page stopped answering, and the browser it is in cannot be used any more. */
class StuckPage extends Error {}
const SILENCE_S = 60;

/**
 * A page whose scripts never let go, or are not allowed to run, answers no
 * question, and a question to a page has no end of its own. The limits are far
 * above what a heavy page needs: reaching one is no result for the address.
 *
 * With `page`, for work made of many small questions, the page is asked the
 * smallest of all as well, again and again. One that says nothing for a minute
 * is given up then, and not only when the time for all of the work is over.
 */
async function within(seconds, what, work, page = null) {
  const timers = new Set();
  const wait = (ms) => new Promise((resolve) => {
    const timer = setTimeout(() => { timers.delete(timer); resolve(null); }, ms);
    timers.add(timer);
  });
  const late = wait(seconds * 1000).then(() => { throw new StuckPage(`${page ? '' : 'the page stopped answering: '}${what} did not finish within ${seconds} s`); });
  let over = false;
  const silent = async () => {
    while (!over) {
      const answers = await Promise.race([page.evaluate(() => true).catch(() => true), wait(SILENCE_S * 1000)]);
      if (!answers) throw new StuckPage(`the page stopped answering: ${what} got no word from it for ${SILENCE_S} s`);
      if (!over) await wait(5000);
    }
  };
  work.catch(() => {});
  try {
    return await Promise.race([work, late, ...(page ? [silent()] : [])]);
  } finally {
    over = true;
    for (const timer of timers) clearTimeout(timer);
  }
}
const split = (list, test) => [list.filter(test), list.filter((x) => !test(x))];

/**
 * Headers for a page behind a login go only to the scanned site, never to the
 * hosts of the counters and fonts it also loads.
 */
async function sendHeaders(context, url, given) {
  const { cookie, ...headers } = given;
  if (cookie && /^https?:/i.test(url)) {
    // Chromium manages Cookie itself and ignores it in a changed request, so
    // cookies go into the browser's jar, bound to the scanned host.
    const cookies = cookie.split(';').map((c) => c.trim()).filter(Boolean).map((c) => {
      const i = c.indexOf('=');
      return { name: c.slice(0, i).trim(), value: c.slice(i + 1).trim(), url };
    }).filter((c) => c.name);
    if (cookies.length) await context.addCookies(cookies);
  }
  if (!Object.keys(headers).length) return;
  const site = siteOf(url);
  await context.route('**/*', (route) => {
    const req = route.request();
    if (siteOf(req.url()) === site) return route.continue({ headers: { ...req.headers(), ...headers } });
    return route.continue();
  });
}

/** Which of these places stand in a part of the page that was to be left out. */
const inLeftOut = (page, selectors, exclude) => page.evaluate(({ selectors, exclude }) => {
  // " >>> " leads into a component, in the selectors of the findings and in those that were given.
  const find = (selector) => selector.split(' >>> ').reduce((root, step) => root && (root.shadowRoot ?? root).querySelector(step), document);
  const areas = exclude.flatMap((selector) => {
    const steps = selector.split(' >>> ');
    const last = steps.pop();
    const root = steps.length ? find(steps.join(' >>> '))?.shadowRoot : document;
    return root ? [...root.querySelectorAll(last)] : [];
  });
  return selectors.map((selector) => {
    let el = null;
    try { el = find(selector); } catch { /* not a place that can be found again: it stays */ }
    for (let n = el; n; n = n.parentElement ?? n.getRootNode().host) if (areas.includes(n)) return true;
    return false;
  });
}, { selectors, exclude });

/** One address, at every width. What went wrong is part of the answer; it does not throw. */
export async function scanPage(browser, url, opts, engine, index = 0) {
  const viewports = opts.viewports ?? DEFAULT_VIEWPORTS[opts.mode];
  const findings = [];
  const target = { requestedUrl: url, ...(opts.block.length && { heldBack: Object.fromEntries(opts.block.map((host) => [host, 0])) }) };
  let advisoryCount = 0;
  const screenshots = [];
  const contrastRecheck = {};
  const probes = {};
  const pictured = new Map();
  // The table of all criteria needs to know what is on the page, at every width.
  const wantFacts = opts.extraChecks && opts.mode === 'full';
  const facts = [];
  const rulesRun = [];
  let first = null;
  // A few letters more or less at another width: still the same doubt.
  const doubts = new Map();
  const doubt = (list, vp) => {
    for (const text of list) {
      const same = text.replace(/\d+/g, '#');
      const { viewports } = doubts.get(same) ?? doubts.set(same, { text, viewports: [] }).get(same);
      if (!viewports.includes(vpLabel(vp))) viewports.push(vpLabel(vp));
    }
  };
  // axe-core leaves out by itself what it was told to. This is for the checks that are not its own.
  const withoutLeftOut = async (page, list) => {
    const mine = opts.exclude.length ? list.filter((f) => f.source !== 'axe' && f.selector) : [];
    if (!mine.length) return list;
    const out = await inLeftOut(page, mine.map((f) => f.selector), opts.exclude);
    const gone = new Set(mine.filter((f, i) => out[i]));
    return list.filter((f) => !gone.has(f));
  };
  const addAdvice = (list) => {
    advisoryCount += list.length;
    if (opts.advisory || opts.mode === 'full') findings.push(...list);
  };

  let turnedDown = false;

  /** Everything at one width. Returns why the page was turned down there, or null. */
  const lookAtWidth = async (vp, isPrimary) => {
    const context = await browser.newContext({
      viewport: { width: vp.w, height: vp.h },
      reducedMotion: 'no-preference',
      ...(opts.signIns[new URL(url).origin] && { httpCredentials: opts.signIns[new URL(url).origin] }),
    });
    // Left alone the browser library answers an alert itself, and an answer that comes too late ends the whole run.
    context.on('dialog', (dialog) => { (dialog.type() === 'beforeunload' ? dialog.accept() : dialog.dismiss()).catch(() => {}); });
    await sendHeaders(context, url, opts.headers);
    // After the headers: of two that take a request the later one goes first.
    for (const host of opts.block) {
      await context.route((to) => to.hostname === host || to.hostname.endsWith(`.${host}`), (route) => {
        target.heldBack[host]++;
        return route.abort();
      });
    }
    const page = await context.newPage();
    enterOwnWorld(page);
    const armed = wantFacts ? await armFacts(context, page) : null;
    const seen = watchAnswers(page);
    // Watching what the page changes by itself costs a wait, so once per page.
    const watchMotion = isPrimary && opts.extraChecks && opts.probes && opts.mode === 'full';
    if (watchMotion) await armMotionWatch(page);

    try {
      doubt(await openPage(page, seen, url, opts.timeout), vp);
    } catch (err) {
      await context.close();
      return `navigation failed: ${firstLine(err)}`;
    }
    const inVain = opts.waitFor && await page.waitForSelector(opts.waitFor, { timeout: opts.timeout })
      .then(() => null, (err) => `waited in vain for "${opts.waitFor}": ${firstLine(err)}`);
    if (opts.wait) await page.waitForTimeout(opts.wait);

    // An error page explains why what was waited for did not come.
    const refusal = await within(90, 'a first look at it', (async () => {
      const facts = await waitForContent(page, seen);
      const reason = await whyNotThePage(page, seen, facts, url);
      turnedDown = reason !== null && !opts.allowErrorPages;
      if (turnedDown) return reason;
      if (reason) target.guardWarning ??= reason;
      return inVain;
    })());
    if (refusal) {
      await context.close();
      return refusal;
    }

    // First of all, before anything scrolls, moves focus or changes a style: the
    // record must hold only what the page did by itself.
    let motion = null;
    if (watchMotion) {
      motion = await within(90, 'watching it move', readMotion(page, { viewport: vp, url }));
      findings.push(...motion.findings);
    }

    const [shown, pageInfo] = await within(90, 'scrolling through it', (async () => {
      const left = await scrollThrough(page);
      if (left) doubt([left], vp);
      await renderSkipped(page);
      await openClosedRoots(page);
      await injectChecks(page);
      await page.evaluate(() => window.__wcagChecks.util.rememberScroll());
      return [
        await lookAt(page),
        await page.evaluate(() => ({
          htmlLang: document.documentElement.getAttribute('lang'),
          title: document.title,
        })),
      ];
    })());
    doubt(await doubtsAbout(page, seen, shown, url, { first, errorsAllowed: opts.allowErrorPages }), vp);
    first ??= { facts: shown, at: vpLabel(vp) };
    const atStart = { answers: seen.answers.length, url: page.url(), content: shown.content.text };

    if (isPrimary) {
      const answer = seen.answers.at(-1);
      Object.assign(target, {
        finalUrl: page.url(),
        httpStatus: answer?.status() ?? null,
        htmlLang: pageInfo.htmlLang,
        title: pageInfo.title,
        cspHeader: answer?.headers()['content-security-policy'] ?? null,
      });
    }

    // Before axe-core and the checks: what is listed here must be the page's own.
    let handlers = null;
    let factStats = null;
    if (armed) {
      const known = await within(90, 'reading what is on it', readFacts(page, armed, { viewport: vp, url, isPrimary }));
      findings.push(...known.findings);
      facts.push(known.facts);
      ({ handlers, stats: factStats } = known);
    }

    const locale = await loadLocale(engine.axeLocaleDir, opts.locale === 'auto' ? pageInfo.htmlLang : opts.locale);
    const { exclude } = opts;

    const conformance = await within(180, 'axe-core', runAxe(page, { source: engine.axeSource, tags: CONFORMANCE_TAGS, locale, exclude }));
    const [named, byAxe] = split(
      ['violation', 'incomplete'].flatMap((bucket) => normalizeAxe(conformance, { viewport: vpLabel(vp), url, bucket })),
      (f) => ASKED_RULES.includes(f.id),
    );
    const labels = await settleLabelInName(page, named).catch(() => ({ findings: named, stats: null }));
    findings.push(...labels.findings.map((f) => ({ ...f, bucket: 'incomplete', class: 'flag', severity: null })));
    findings.push(...(wantFacts ? await settleSilentVideos(page, byAxe, { viewport: vp, url }).catch(() => byAxe) : byAxe));
    rulesRun.push(...rulesRunOf(conformance));
    doubt(brokenOff(conformance).map((id) => `the rule ${id} of axe-core broke off, so nothing it looks at was checked`), vp);
    if (isPrimary) target.axeEngineVersion = conformance.engineVersion;

    let labelStats = null;
    if (isPrimary) {
      const second = await within(180, 'axe-core', runAxe(page, { source: engine.axeSource, tags: ADVISORY_TAGS, locale, exclude }));
      const at = { viewport: vpLabel(vp), url };
      // axe calls some rules for A and AA criteria experimental. What they name is
      // a candidate for a person, neither a verdict nor mere advice.
      const [trials, advice] = split(normalizeAxe(second, { ...at, bucket: 'violation' }), (f) => f.level !== null);
      trials.push(...normalizeAxe(second, { ...at, bucket: 'incomplete' }).filter((f) => f.level !== null));
      findings.push(...trials.map((f) => ({ ...f, bucket: 'incomplete', class: 'flag', severity: null })));
      rulesRun.push(...rulesRunOf(second));
      labelStats = labels.stats && { ...labels.stats, both: rulesRunOf(conformance).some((r) => ASKED_RULES.includes(r.id) && r.outcome !== 'inapplicable') };
      addAdvice(advice.map((f) => ({ ...f, bucket: 'advisory', class: 'advisory', severity: null })));
    }

    let contentStats = null;
    if (opts.extraChecks) {
      findings.push(...toFindings(await shownPdfs(page), { viewport: vp, url }));
      const { findings: extra, stats } = await within(180, 'reading its layout and focus', runExtraChecks(page, context, {
        viewport: vp, url, mode: opts.mode, isPrimary, probes: opts.probes,
      }));
      contentStats = stats;
      const settled = await settlePointerTargets(page, extra, handlers);
      if (settled.stats) factStats = { ...factStats, mouseOnly: settled.stats };
      const [advice, rest] = split(await withoutLeftOut(page, settled.findings), (f) => f.class === 'advisory');
      findings.push(...rest);
      addAdvice(advice);
      if (isPrimary) {
        const single = await dropDoubles(page, findings, { axeRule: 'p-as-heading', ownCheck: 'looks-like-heading' }).catch(() => findings);
        findings.splice(0, findings.length, ...single);
      }
    }

    // Once per page: the pictures are the same at every width, and reading them takes seconds.
    let pictureText = null;
    if (armed && isPrimary) {
      const started = Date.now();
      try {
        const read = await within(120, 'reading the words in its pictures', pictureTextChecks(page, armed.cdp));
        findings.push(...toFindings(read.checks, { viewport: vp, url }));
        pictureText = { ...read.stats, ms: Date.now() - started };
      } catch (err) {
        if (err instanceof StuckPage) throw err;
        findings.push(checkError(`text in pictures: ${firstLine(err)}`, { viewport: vp, url }));
        pictureText = { error: firstLine(err) };
      }
    }

    // Last, because it scrolls: every other check has seen the page as loaded.
    if (opts.contrastRecheck) {
      const passedOver = opts.extraChecks ? await within(60, 'looking for text axe-core passes over', overlookedText(page, byAxe, { viewport: vp, url })).catch((err) => {
        if (err instanceof StuckPage) throw err;
        findings.push(checkError(`text axe-core passes over: ${firstLine(err)}`, { viewport: vp, url }));
        return [];
      }) : [];
      contrastRecheck[vpLabel(vp)] = await within(240, 'measuring contrast', verifyContrastFindings(page, [...byAxe, ...passedOver]), page);
      findings.push(...passedOver.filter((f) => f.bucket !== 'cleared'));
    }

    const stem = `${shotStem(url, index)}-${vpLabel(vp)}`;
    // Places and pictures only help the reader. A finding stays without them.
    const pictures = opts.mode === 'full' && opts.outDir !== null;
    const illustrate = async (list) => {
      const aside = (seconds, what, work) => within(seconds, what, work).catch((err) => {
        if (err instanceof StuckPage) throw err;
        opts.onWarning?.(`${what} failed at ${vpLabel(vp)}: ${firstLine(err)}`);
      });
      await aside(60, 'placing what was found', placeFindings(page, list));
      if (pictures) await aside(120, 'taking pictures', takePictures(page, list, { outDir: opts.outDir, stem, taken: pictured }));
    };
    if (pictures) {
      const file = `screenshots/${stem}.png`;
      if (await page.screenshot({ path: path.join(opts.outDir, file), fullPage: true }).catch(() => null)) screenshots.push(file);
    }
    findings.splice(0, findings.length, ...await withoutLeftOut(page, findings));
    await illustrate(findings.filter((f) => f.viewport === vpLabel(vp)));

    // After the record of the page as loaded: these press keys and change styles.
    if (opts.extraChecks && opts.probes) {
      const probed = await within(720, 'pressing keys and moving the pointer', runProbes(page, { viewport: vp, url, mode: opts.mode, isPrimary }), page);
      const walk = probed.stats.tabWalk;
      if (walk?.tabStops > 0 && walk.stops === 0) {
        doubt([`Tab was pressed ${walk.presses} times and reached none of the ${plural(walk.tabStops, 'element')} that can take focus: try the keyboard by hand (2.1.1)`], vp);
      }
      // Tab stops that a script found hidden, and that stood there when real keys came to them.
      const shown = walk?.shownNow ?? [];
      if (shown.length) {
        const kept = findings.filter((f) => !(/^tab-stop-hidden(-unconfirmed)?$/.test(f.id) && f.viewport === vpLabel(vp) && shown.includes(f.selector)));
        findings.splice(0, findings.length, ...kept);
      }
      const told = handlers ? await settleHoverOnly(page, probed.findings, handlers).catch(() => null) : null;
      if (told?.stats) factStats = { ...factStats, hoverKeys: told.stats };
      // A box that hides lines as it is hides more of them with wider spacing: one question about it is enough.
      const cutAlready = findings.filter((f) => f.id === 'text-box-cut-off' && f.viewport === vpLabel(vp)).map((f) => f.selector);
      const pressed = await withoutLeftOut(page, (told ? told.findings : probed.findings).filter((f) => !(f.id === 'text-spacing-truncated' && cutAlready.includes(f.selector))));
      findings.push(...pressed);
      await illustrate(pressed);
      probes[vpLabel(vp)] = {
        ...(motion ? { motion: motion.stats } : {}), ...probed.stats, ...(pictureText ? { pictureText } : {}),
        ...(labelStats ? { labelInName: labelStats } : {}), ...(factStats ? { facts: factStats } : {}), content: contentStats,
        ...(conformance.heldBack ? { heldBack: conformance.heldBack } : {}),
      };
    }

    doubt(await within(60, 'a last look at it', whatChanged(page, seen, atStart)), vp);

    // Nothing is read from this page any more: its scripts may answer to the change.
    if (isPrimary && opts.mode === 'full' && opts.extraChecks && opts.probes && opts.contrastRecheck) {
      const started = Date.now();
      try {
        const dark = await within(150, 'looking at its dark theme', runDarkTheme(page, { source: engine.axeSource, locale, exclude, viewport: vp, url, known: findings }));
        findings.push(...dark.findings);
        await illustrate(dark.findings);
        probes[vpLabel(vp)].darkTheme = { ...dark.stats, ms: Date.now() - started };
      } catch (err) {
        if (err instanceof StuckPage) throw err;
        findings.push(checkError(`dark theme: ${firstLine(err)}`, { viewport: vp, url }));
        probes[vpLabel(vp)].darkTheme = { error: firstLine(err) };
      }
    }

    // Other pages of the same site, read for what they repeat. Nothing on them is scanned.
    const samplePages = opts.samplePages ?? (opts.mode === 'full' ? 2 : 0);
    if (isPrimary && opts.extraChecks && samplePages > 0) {
      const repeated = await within(240, 'comparing it with other pages', runConsistency(context, page, {
        viewport: vp, url, count: samplePages, timeout: opts.timeout,
      }));
      findings.push(...await withoutLeftOut(page, repeated.findings));
      probes[vpLabel(vp)] = { ...(probes[vpLabel(vp)] || {}), consistency: repeated.stats };
    }

    await context.close();
    return null;
  };

  const finished = [];
  for (const [i, vp] of viewports.entries()) {
    const label = vpLabel(vp);
    let refusal;
    let stuck = null;
    try {
      refusal = await lookAtWidth(vp, i === 0);
    } catch (err) {
      stuck = err;
      refusal = firstLine(err);
    }
    if (!refusal) {
      finished.push(label);
      continue;
    }
    // No result for the address. What the widths before had shown is kept and shown apart.
    const before = finished.length ? { viewports: finished, findings: mergeWidths(findings.filter((f) => finished.includes(f.viewport))) } : null;
    return {
      ok: false, url, error: i === 0 ? refusal : `at ${label} ${refusal}`,
      ...(turnedDown && { notScanned: true }), ...(before && { before }), ...(stuck && { stuck: true }),
    };
  }

  // Too wide at 320 px is settled; that it is too wide at 390 px as well adds nothing.
  const tooWide = (f) => f.id === 'reflow-horizontal-overflow';
  const settled = findings.some((f) => tooWide(f) && f.class === 'report');
  const kept = settled ? findings.filter((f) => !tooWide(f) || f.class === 'report') : findings;

  target.doubts = [...doubts.values()];

  const merged = mergeWidths(kept);
  const criteria = wantFacts ? criteriaTable({
    findings: merged.map((f) => ({ ...f, bucket: RECORD_BUCKET[bucketOf(f)] })), rulesRun, facts, probes: coverageOf(probes), usable: !doubts.size,
  }) : null;

  return {
    ok: true, url, target, screenshots, ...(criteria ? { criteria, facts } : {}),
    advisoryTotal: advisoryCount,
    contrastRecheck: opts.contrastRecheck ? contrastRecheck : null,
    probes: opts.extraChecks && Object.keys(probes).length ? probes : null,
    findings: merged,
  };
}
