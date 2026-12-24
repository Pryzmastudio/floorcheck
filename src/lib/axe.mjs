// axe-core driving: injection, the conformance/advisory firewall, and tag parsing.

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { settleHeldBack } from './held-back.mjs';
import { inPdfViewer } from './pdf.mjs';
import { canRun, orNull, FRAME_WAIT_MS } from './world.mjs';

// Only these can count as a failure of WCAG A or AA. Everything else is advice.
export const CONFORMANCE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'];

// Real findings, but not conformance failures. They get their own section, so that a
// report never mixes "no landmark around this" with a failure of WCAG A or AA.
export const ADVISORY_TAGS = ['best-practice', 'wcag2aaa', 'wcag21aaa', 'experimental'];

const LEVEL_FROM_TAG = {
  wcag2a: { level: 'A', version: '2.0' },
  wcag2aa: { level: 'AA', version: '2.0' },
  wcag21a: { level: 'A', version: '2.1' },
  wcag21aa: { level: 'AA', version: '2.1' },
  wcag22a: { level: 'A', version: '2.2' },
  wcag22aa: { level: 'AA', version: '2.2' },
};

const SEVERITY_FROM_IMPACT = { critical: 'P0', serious: 'P1', moderate: 'P2', minor: 'P3' };

/**
 * Put axe into every frame that does not hold it yet: an embedded page can come
 * at any time. Evaluated in the scanner's own world (world.mjs), never added as
 * a <script>, which a strict CSP would refuse without a word.
 *
 * axe answers only to frames of its own origin unless told otherwise, and says
 * nothing about the ones it left out; an embedded form or map from another host
 * is part of the page. The browser's own viewer around a PDF is not.
 */
export async function putAxe(page, source) {
  const put = async (frame) => {
    if (await frame.evaluate(() => typeof window.axe === 'object')) return;
    await frame.evaluate(source);
    await frame.evaluate(() => window.axe.configure({ allowedOrigins: ['<unsafe_all_origins>'] }));
  };
  const [main, ...embedded] = page.frames();
  await put(main);
  // The ones that are left out are named in the report (lookAt in page-check.mjs).
  await Promise.all(embedded.filter((frame) => !inPdfViewer(frame)).map(async (frame) => await canRun(frame) && orNull(put(frame), FRAME_WAIT_MS)));
}

/** Load an axe locale bundle. Returns null for English, which is built in, and for a language axe does not have. */
export async function loadLocale(axeLocaleDir, locale) {
  const [lang, region] = String(locale ?? 'en').toLowerCase().split(/[-_]/);
  if (!/^[a-z]{2,3}$/.test(lang) || lang === 'en') return null;
  // axe ships pl.json, pt_BR.json, zh_CN.json and so on.
  const names = /^[a-z]{2}$/.test(region ?? '') ? [`${lang}_${region.toUpperCase()}`, lang] : [lang];
  for (const name of names) {
    try {
      return JSON.parse(await readFile(path.join(axeLocaleDir, `${name}.json`), 'utf8'));
    } catch { /* try the next spelling */ }
  }
  return null;
}

// axe reads the style sheets and looks for a rotation. The scanner turns the page
// and looks at the result (orientation-locked in probes.mjs).
export const REPLACED_RULES = ['css-orientation-lock'];

// Whether the words shown on a control are its label, a person sees at a glance and a
// rule does not. What axe says here is read once more (label-in-name.mjs) and stays a question.
export const ASKED_RULES = ['label-content-name-mismatch'];

/**
 * One run of axe over the rules of a tag set. Kept as two separate runs (conformance
 * and advisory) so the results can never be accidentally merged downstream.
 */
export async function runAxe(page, { source, tags, locale = null, exclude = [] }) {
  await putAxe(page, source);
  const look = (type, values) => askAxe(page, { runOnly: { type, values }, locale, exclude, off: REPLACED_RULES });
  const { result, stats } = await settleHeldBack(page, await look('tag', tags), (ids) => look('rule', ids));
  return { ...result, heldBack: stats };
}

/** Single rules, asked again when the page has changed since. */
export async function askRules(page, { source, ids, locale = null, exclude = [] }) {
  await putAxe(page, source);
  return askAxe(page, { runOnly: { type: 'rule', values: ids }, locale, exclude, off: [] });
}

/** One question to axe-core, answered in the page and stripped to what the scan goes on with. */
const askAxe = (page, question) => page.evaluate(
  async ({ runOnly, locale, exclude, off }) => {
    const { axe } = window;
    if (locale) {
      try { axe.configure({ locale }); } catch { /* keep English rather than fail the run */ }
    }
    // " >>> " leads into a component, as in the selectors of the report.
    const parts = exclude.map((selector) => selector.split(' >>> '));
    const context = parts.length ? { exclude: parts.map((p) => (p.length > 1 ? { fromShadowDom: p } : p)) } : document;
    const r = await axe.run(context, {
      runOnly,
      rules: Object.fromEntries(off.map((id) => [id, { enabled: false }])),
      resultTypes: ['violations', 'incomplete'],
      iframes: true,
      ancestry: true,
      xpath: true,
      selectors: true,
      elementRef: true,
    });
    // Elements are kept as well as named: by the time a finding is looked at
    // again, a carousel may have moved the class its selector relies on.
    const held = (window.__wcagAxeNodes ||= []);
    // The colours and ratio axe measured are kept for color-contrast only: the
    // re-check in contrast-verify.mjs reports them next to its own numbers.
    const contrastData = (n) => {
      const check = (n.any || []).find((c) => c.id === 'color-contrast');
      const d = check && check.data;
      if (!d || typeof d !== 'object') return null;
      return { fgColor: d.fgColor, bgColor: d.bgColor, contrastRatio: d.contrastRatio, messageKey: d.messageKey || null };
    };
    // target-size cuts out of a target whatever other control lies over it. Where
    // that control is a part of the target, a press on either lands inside the
    // target, and 2.5.8 counts the overlap when both do the same thing. Whether
    // they do is nothing the rule looks at.
    const cutFromWithin = (n) => {
      const check = (n.any || []).find((c) => c.id === 'target-size');
      if (check?.data?.messageKey !== 'partiallyObscured' || !n.element) return null;
      const over = (check.relatedNodes || []).map((r) => r.element).filter(Boolean);
      if (!over.length || !over.every((e) => e !== n.element && n.element.contains(e))) return null;
      const box = n.element.getBoundingClientRect();
      return { width: Math.round(box.width), height: Math.round(box.height), over: check.relatedNodes.map((r) => [r.target].flat(2).join(' ')) };
    };
    // A control the pointer never gets to is no target: something lies over every
    // point of it, or it lets the pointer through. Often on purpose: the whole
    // menu item opens on hover, and the button in it is there for the keyboard.
    // A fixed or sticky layer proves nothing, the page scrolls under it.
    const pressOn = (el) => {
      const held = [];
      for (let p = el.parentElement; p; p = p.parentElement ?? p.getRootNode().host) held.push([p, p.scrollLeft, p.scrollTop]);
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      const r = el.getBoundingClientRect();
      const from = el.getRootNode().elementFromPoint ? el.getRootNode() : document;
      const floats = (e) => {
        for (let x = e; x; x = x.parentElement) if (/fixed|sticky/.test(getComputedStyle(x).position)) return !x.contains(el);
        return false;
      };
      let tried = 0;
      let over = null;
      let reached = false;
      for (const fx of [0.1, 0.3, 0.5, 0.7, 0.9]) {
        for (const fy of [0.1, 0.3, 0.5, 0.7, 0.9]) {
          const top = from.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
          if (!top) continue;
          tried++;
          if (top === el || el.contains(top) || floats(top) || [...(el.labels || [])].some((l) => l.contains(top))) reached = true;
          else over ??= top;
        }
      }
      for (const [p, left, top] of held) p.scrollTo({ left, top, behavior: 'instant' });
      return { reached, over: tried < 15 ? null : over };
    };
    const outOfReach = ({ element }) => {
      const { reached, over } = element?.isConnected ? pressOn(element) : {};
      if (reached || !over) return null;
      const [cls] = (over.getAttribute('class') || '').trim().split(/\s+/);
      return `${over.tagName.toLowerCase()}${over.id ? `#${over.id}` : cls ? `.${cls}` : ''}`;
    };
    // 2.5.8 exempts a small target when another control on the page does the same and is no failure itself: a second link
    // to its address that this rule does not name. What a link to "#" or to a script does nobody can tell from its address.
    const small = new Set([...r.violations, ...r.incomplete].flatMap((rule) => (rule.id === 'target-size' ? rule.nodes.map((n) => n.element) : [])));
    const sameAddress = (el) => (/^\s*(#|$|javascript:)/i.test(el?.getAttribute('href') ?? '') ? []
      : [...el.getRootNode().querySelectorAll('a[href]')].filter((other) => other.href === el.href && !small.has(other)));
    const inView = (el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    // More than one step in a target: the element is in an embedded page. A
    // step has parts of its own where the frame stands in a shadow root.
    // booking.city.ca on a page of city.ca or services.city.ca is the city's own:
    // the last two names decide. That takes library.on.ca for a part of
    // city.on.ca, which errs on the side of reporting it as the site's own.
    const siteOf = (address) => new URL(address, location.href).hostname.split('.').slice(-2).join('.');
    const embeddedIn = ([step, ...inside]) => {
      if (!inside.length) return null;
      const frame = [step].flat().reduce((el, part) => (el?.shadowRoot ?? document).querySelector(part), null);
      const address = frame?.src || null;
      const site = address ? siteOf(address) : '';
      return { address, foreign: site !== '' && site !== siteOf(location.href) };
    };
    // A question that the page itself answers is none. axe-core asks where aria-controls leads whenever aria-haspopup
    // stands next to it, though the part is there. It counts every label that names an id, and the browser gives them all
    // to the first field that has it. It takes a price in large print for a heading. And it calls the small links of a
    // footer a failure when the menu holds the same ones.
    const pointsAt = ['aria-controls', 'aria-owns', 'aria-labelledby', 'aria-describedby'];
    const answered = {
      'aria-valid-attr-value': (el, n) => [n.any, n.all, n.none].flat().every((c) => c.data?.messageKey === 'controlsWithinPopup')
        && pointsAt.every((name) => (el.getAttribute(name) ?? '').split(/\s+/).every((id) => !id || el.getRootNode().getElementById(id))),
      'form-field-multiple-labels': (el) => !!el.labels && el.labels.length < 2,
      'p-as-heading': (el) => /\d/.test(el.textContent) && !/\p{L}{3}/u.test(el.textContent),
      'target-size': (el) => sameAddress(el).some((other) => inView(other) && pressOn(other).reached),
    };
    const asked = [r.violations, r.incomplete].map((list) => list.map((rule) => (
      { ...rule, nodes: rule.nodes.filter((n) => !n.element?.isConnected || !answered[rule.id]?.(n.element, n)) })));
    const [violations, incomplete] = asked.map((list) => list.filter((rule) => rule.nodes.length));
    const settled = asked.flat().filter((rule) => !rule.nodes.length);
    const strip = (ruleId, nodes) => nodes.map((n) => ({
      target: n.target,
      ancestry: n.ancestry,
      xpath: n.xpath,
      html: n.html,
      failureSummary: n.failureSummary,
      contrast: ruleId === 'color-contrast' ? contrastData(n) : null,
      cut: ruleId === 'target-size' ? cutFromWithin(n) : null,
      behind: ruleId === 'target-size' ? outOfReach(n) : null,
      shut: ruleId === 'target-size' && sameAddress(n.element).some((other) => !inView(other)),
      ref: n.element ? held.push(n.element) - 1 : null,
      embedded: embeddedIn(n.target),
      // When a rule throws, axe puts one entry of this kind in the place of all its results.
      brokeOff: [n.none, n.any, n.all].flat().some((c) => c?.id === 'error-occurred'),
    }));
    const pick = (list) => list.map((v) => ({
      id: v.id,
      impact: v.impact,
      tags: v.tags,
      help: v.help,
      description: v.description,
      helpUrl: v.helpUrl,
      nodes: strip(v.id, v.nodes),
    }));
    // Which rules had something to look at, and which found nothing on the page
    // to apply to. The report says so per criterion.
    const names = (list) => list.map((v) => ({ id: v.id, tags: v.tags }));
    return {
      engineVersion: r.testEngine.version,
      violations: pick(violations),
      incomplete: pick(incomplete),
      passed: names([...r.passes, ...settled]),
      inapplicable: names(r.inapplicable),
    };
  },
  question
);

/**
 * Derive the success criterion, level and EN 301 549 clause straight from axe's
 * own tags. There is deliberately no hand-written rule->SC map: axe already
 * carries `wcag143`, `wcag2aa` and `EN-9.1.4.3` per rule, and a second map
 * would rot on every axe upgrade and then disagree with the engine that
 * produced the finding.
 *
 * Note: WCAG 2.2-only criteria (e.g. 2.5.8) legitimately have no EN clause,
 * because EN 301 549 references WCAG 2.1.
 */
export function parseTags(tags = []) {
  // A link without a name fails 2.4.4 and 4.1.2: the first is the criterion of the finding, the others go with it.
  const [sc = null, ...alsoSc] = tags.map((t) => /^wcag(\d)(\d)(\d+)$/.exec(t)).filter(Boolean).map((m) => m.slice(1).join('.'));
  let level = null;
  let version = null;
  for (const t of tags) {
    if (LEVEL_FROM_TAG[t]) {
      const cand = LEVEL_FROM_TAG[t];
      // Keep the earliest WCAG version that introduced the criterion.
      if (!version || parseFloat(cand.version) < parseFloat(version)) {
        level = cand.level;
        version = cand.version;
      }
    }
  }
  return {
    sc,
    alsoSc,
    level,
    wcagVersion: version,
    // axe names clauses of the draft of version 4 as well. The version that counts holds WCAG 2.1.
    enClauses: tags.includes('EN-301-549') ? tags.filter((t) => /^EN-9(\.\d+)+$/.test(t)) : [],
    isConformance: tags.some((t) => CONFORMANCE_TAGS.includes(t)),
    isAdvisory: tags.some((t) => ADVISORY_TAGS.includes(t)),
    isDeprecated: tags.includes('deprecated'),
  };
}

/** The rules that threw: nothing they look at was checked. */
export const brokenOff = (axeResult) => [...axeResult.violations, ...axeResult.incomplete].filter((rule) => rule.nodes.some((n) => n.brokeOff)).map((rule) => rule.id);

/** axe's summary is an indented list over several lines. */
const oneLine = (summary) => summary.trim().split(/\n{2,}/).map((group) => {
  const [head, ...items] = group.split('\n').map((l) => l.trim()).filter(Boolean);
  return [head, items.join('; ')].filter(Boolean).join(' ');
}).join('. ');

/** Why a target that axe calls too small is a question for a person all the same, or null. */
function whyUnsettled({ behind, cut, shut }) {
  if (behind) {
    return `The pointer never gets to this control: ${behind} takes the press at every point tried. 2.5.8 is about targets that can be `
      + 'pressed, so its size does not matter. It is in the Tab order all the same: press Enter on it and see that it does what its '
      + 'name says (2.1.1, 4.1.2).';
  }
  if (cut) {
    return `The target is ${cut.width} x ${cut.height} px. axe-core took the area of a control inside it away (${cut.over.join(', ')}). When `
      + 'both do the same thing the whole box counts, and it is large enough. When they do not, what is left of the outer one has '
      + 'to be 24 x 24 px or stand clear of the others. A control inside a control is worth undoing either way.';
  }
  if (shut) {
    return 'A second link to the same address is on the page and cannot be seen now, in a closed menu for one. 2.5.8 exempts a small target '
      + 'when another control on the page does the same and is 24 x 24 px or stands clear of the others. Open the menu and look at that one.';
  }
  return null;
}

/**
 * Flatten axe output into the shared finding shape also used by extra-checks,
 * so the report emitter and source mapper need to understand only one format.
 *
 * `bucket` is one of: violation | incomplete.
 * `incomplete` means axe could not decide and a human must. It is never simply
 * promoted to a violation: doing that silently is the most common way an automated
 * accessibility report becomes indefensible. Undecided contrast is the one kind
 * that may still become one, after contrast-verify.mjs has measured it itself.
 */
export function normalizeAxe(axeResult, { viewport, url, bucket = 'violation' }) {
  const list = bucket === 'incomplete' ? axeResult.incomplete : axeResult.violations;
  const out = [];
  for (const rule of list) {
    const meta = parseTags(rule.tags);
    for (const node of rule.nodes.filter((n) => !n.brokeOff)) {
      const unsettled = bucket === 'violation' ? whyUnsettled(node) : null;
      const flag = bucket === 'incomplete' || unsettled !== null;
      out.push({
        id: rule.id,
        source: 'axe',
        bucket: unsettled ? 'incomplete' : bucket,
        sc: meta.sc,
        ...(meta.alsoSc.length && { alsoSc: meta.alsoSc }),
        level: meta.level,
        wcagVersion: meta.wcagVersion,
        enClauses: meta.enClauses,
        class: flag ? 'flag' : 'report',
        impact: rule.impact,
        severity: flag ? null : (SEVERITY_FROM_IMPACT[rule.impact] || 'P3'),
        selector: Array.isArray(node.target) ? node.target.join(' , ') : String(node.target ?? ''),
        ancestry: Array.isArray(node.ancestry) ? node.ancestry.join(' , ') : null,
        xpath: Array.isArray(node.xpath) ? node.xpath.join(' , ') : null,
        htmlSnippet: node.html,
        viewport,
        url,
        message: rule.help,
        detail: unsettled ?? (node.failureSummary ? oneLine(node.failureSummary) : rule.description),
        helpUrl: rule.helpUrl,
        embedded: node.embedded,
        sourceLocation: null,
        // Working fields for the contrast re-check and the pictures; dropped before the report.
        axeRef: node.ref ?? null,
        axeTarget: Array.isArray(node.target) ? node.target : null,
        axeData: node.contrast || null,
      });
    }
  }
  return out;
}

export { SEVERITY_FROM_IMPACT };
