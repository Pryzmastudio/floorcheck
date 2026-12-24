// Node-side driver for the in-page checks.
//
// Only fills criteria axe-core has no rule for. See injected-checks.js for the
// scope rule and the report/flag classification rule.

import { readFile } from 'node:fs/promises';

import { runKeyboardChecks } from './keyboard-checks.mjs';
import { linkTextChecks } from './link-text.mjs';
import { criterion } from './criteria.mjs';

let assets = null;
/** The three in-page files and the list of widgets. Without one of them the run stops: a check left out must not read as a clean page. */
function loadAssets() {
  const read = (file) => readFile(new URL(file, import.meta.url), 'utf8');
  assets ??= Promise.all([
    read('./injected-checks.js'),
    read('./injected-probes.js'),
    read('./injected-content.js'),
    read('./overlay-signatures.json').then((json) => JSON.parse(json).vendors),
  ]);
  return assets;
}

const SEVERITY_FROM_IMPACT = { critical: 'P0', serious: 'P1', moderate: 'P2', minor: 'P3' };

/**
 * Put the in-page files into the scanner's own world of the page (world.mjs).
 * Safe to repeat: each file guards itself.
 */
export async function injectChecks(page) {
  const [checks, probes, content] = await loadAssets();
  await page.evaluate(checks);
  await page.evaluate(probes);
  await page.evaluate(content);
}

const FIRST_ONLY = (listed, all) => `The first ${listed} of ${all} are listed.`;

/** The first findings of a long list, each saying that there are more. */
export const firstOf = (list, limit) => (list.length <= limit ? list : list.slice(0, limit).map((f) => {
  const about = `${f.ruleDetail} ${FIRST_ONLY(limit, list.length)}`;
  return { ...f, ruleDetail: about, detail: f.detail.replace(f.ruleDetail, () => about), cutShort: true };
}));

/** Check objects, as the in-page code and the Node-side checks produce them, to findings. */
export function toFindings(checks, { viewport, url }) {
  const findings = [];
  for (const check of checks) {
    const sc = criterion(check.sc);
    const nodes = check.nodes && check.nodes.length ? check.nodes : [{ selector: null, html: null, note: null }];
    // `found`: how many there are, where a check lists only the first of them.
    const cutShort = check.found > nodes.length;
    const about = [check.detail, cutShort && FIRST_ONLY(nodes.length, check.found)].filter(Boolean).join(' ') || null;
    for (const node of nodes) {
      findings.push({
        id: check.id,
        source: 'extra',
        bucket: 'violation',
        sc: check.sc ?? null,
        level: sc?.level ?? check.level ?? null,
        wcagVersion: sc?.since ?? check.wcagVersion ?? null,
        enClauses: sc?.enClause ? [sc.enClause] : [],
        class: check.cls,
        contextOnly: check.contextOnly === true,
        impact: check.impact ?? null,
        severity: check.cls === 'report' && !check.contextOnly ? (SEVERITY_FROM_IMPACT[check.impact] || 'P3') : null,
        selector: node.selector ?? null,
        ancestry: null,
        xpath: null,
        htmlSnippet: node.html ?? null,
        viewport: `${viewport.w}x${viewport.h}`,
        url,
        message: check.message,
        detail: [about, node.note].filter(Boolean).join(' | '),
        ruleDetail: about,
        note: node.note ?? null,
        ...(cutShort && { cutShort }),
        ...(node.sample && { sample: node.sample }),
        // What one change would settle, where the check has seen it.
        cause: node.cause ?? null,
        helpUrl: sc?.understanding ?? null,
        sourceLocation: null,
        // The window at the moment the check saw the defect; becomes `picture`.
        // Null when the defect could be seen only then and nobody took one.
        shot: node.shot,
      });
    }
  }
  return findings;
}

/**
 * axe-core and an own check may name the same element for the same reason. The
 * own entry says why, so it stays; axe's stays where the own check is silent.
 */
export async function dropDoubles(page, findings, { axeRule, ownCheck }) {
  const mine = findings.filter((f) => f.id === axeRule && f.axeTarget?.length === 1 && typeof f.axeTarget[0] === 'string');
  const own = findings.filter((f) => f.id === ownCheck && f.selector).map((f) => f.selector);
  if (!mine.length || !own.length) return findings;
  const twice = await page.evaluate(([targets, selectors]) => {
    const find = (s) => { try { return document.querySelector(s); } catch { return null; } };
    const named = new Set(selectors.map(find).filter(Boolean));
    return targets.map((t) => named.has(find(t)));
  }, [mine.map((f) => f.axeTarget[0]), own]);
  return findings.filter((f) => !twice[mine.indexOf(f)]);
}

export function checkError(detail, { viewport, url }) {
  return {
    id: 'extra-check-error', source: 'extra', bucket: 'violation', class: 'flag',
    sc: null, level: null, wcagVersion: null, enClauses: [], impact: 'minor', severity: null,
    selector: null, ancestry: null, xpath: null, htmlSnippet: null,
    viewport: `${viewport.w}x${viewport.h}`, url,
    message: 'A non-axe check errored.', detail, helpUrl: null, sourceLocation: null,
  };
}

/**
 * Evaluate the checks in the current page and normalize into the same finding
 * shape axe produces, so the report emitter and source mapper handle one format.
 */
export async function runExtraChecks(page, _context, { viewport, url, mode, isPrimary, probes }) {
  const [, , , vendors] = await loadAssets();

  const result = await page.evaluate(
    (opts) => window.__wcagChecks.run(opts),
    {
      isPrimary,
      includeFlags: mode === 'full',
      // The walk with real Tab presses settles focus visibility from captures.
      focusFlags: !probes,
      focusLimit: mode === 'full' ? 60 : 25,
      overlayVendors: vendors,
    }
  );

  const checks = [...(result.checks || [])];
  const errors = [...(result.errors || [])];

  // What the content says. Waits for a second, and only when words are cut off: a slide on its way is no lost text.
  const content = await page.evaluate((opts) => window.__wcagContent.run(opts), { isPrimary, includeFlags: mode === 'full' });
  checks.push(...content.checks);
  errors.push(...content.errors);

  if (mode === 'full' && isPrimary) {
    try {
      checks.push(...await linkTextChecks(page));
    } catch (err) {
      errors.push(`link text: ${String(err.message).split('\n')[0]}`);
    }
  }

  // After the DOM-only checks: these move focus and scroll, and put both back.
  try {
    checks.push(...await runKeyboardChecks(page));
  } catch (err) {
    errors.push(`keyboard: ${String(err.message).split('\n')[0]}`);
  }

  const findings = toFindings(checks, { viewport, url });
  for (const e of errors) findings.push(checkError(e, { viewport, url }));

  return { findings, stats: content.stats };
}
