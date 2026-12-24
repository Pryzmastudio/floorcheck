// One thing to fix is one entry of the report.
//
// The checks name elements, a person repairs causes: one cookie panel covers
// twenty links, one line of a style sheet takes the focus ring off a whole site.
// Here every finding learns where it stands on its page, and what one change
// settles is put together, over all widths and all pages of a run.

import { isForeign } from './record.mjs';

/** Sets `place`: the part of the page, the component, the name a person would call the element by. */
export async function placeFindings(page, findings) {
  // What axe names is looked up by the element it saw; an element in an embedded page cannot be.
  const placeable = findings.filter((f) => f.selector && !f.embedded && (f.source !== 'axe' || f.axeRef !== null));
  const places = await page.evaluate(
    (wanted) => wanted.map((w) => window.__wcagChecks.util.placeOf(...w)),
    placeable.map((f) => [f.axeRef ?? null, f.selector, f.id]),
  );
  placeable.forEach((f, i) => { f.place = places[i]; });
}

const COOKIE_PANEL = 'cookie panel';
/** Parts that every page of a site carries. */
const SHARED_PARTS = new Set([COOKIE_PANEL, 'header', 'footer', 'menu']);

export const causeOf = (f) => f.cause ?? f.place?.cause ?? null;

/* ---------- two colours ---------- */

const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
/** One brand colour is read from the captures as #4b9a14 on one page and as #4b9a15 on the next. */
const sameColour = (a, b, by = 3) => channels(a).every((v, i) => Math.abs(v - channels(b)[i]) <= by);
/** One ring is one line of the style sheet. It lies on many grounds, and its thin edge is read a little differently on each. */
const RING_SHADES = 16;
const pairIn = (cause) => /^(#[0-9a-f]{6}) on (#[0-9a-f]{6})$/i.exec(cause ?? '')?.slice(1) ?? null;

function coloursOf(f) {
  const { text, background } = f.verification ?? {};
  return [text, background].every((c) => /^#[0-9a-f]{6}$/i.test(c)) ? [text, background] : null;
}
/** White on green and green on white are one decision: the green. */
const samePair = (p, q) => (sameColour(p[0], q[0]) && sameColour(p[1], q[1])) || (sameColour(p[0], q[1]) && sameColour(p[1], q[0]));

/* ---------- things ---------- */

/** Findings with the same key are settled by the same change. */
export function changeKey(f) {
  // A map or a video of another site is one decision, whatever is wrong in it.
  if (isForeign(f)) return [f.id, 'embedded', hostOf(f)].join('\0');
  const cause = causeOf(f);
  if (cause) return [f.id, cause.replace(/\d+/g, '#')].join('\0');
  const { part = '', component = f.selector } = f.place ?? {};
  return [f.id, part, component].join('\0');
}

const hostOf = (f) => new URL(f.embedded.address).host;
/** The colours of a bought cookie panel are changed in its settings, those of the site in its style sheet. */
const ownerOf = (f) => (isForeign(f) ? hostOf(f) : f.place?.part === COOKIE_PANEL ? COOKIE_PANEL : 'site');

/**
 * `pages` are { address, findings }, the findings of one bucket. Returns the
 * things to fix: the most severe first, then what the whole site shares. What a
 * person has to decide is put together by the question instead: it is looked at
 * in one go.
 */
export function thingsIn(pages, isVerdict) {
  const keyOf = isVerdict ? changeKey : (f) => f.id;
  const things = [];
  const byKey = new Map();
  const matching = (f, colours, address) => {
    const pair = isVerdict && !isForeign(f) ? pairIn(causeOf(f)) : null;
    if (pair) {
      return things.find((t) => t.id === f.id && t.owner === ownerOf(f) && t.pair
        && (f.id === 'focus-mark-faint' ? sameColour(t.pair[0], pair[0], RING_SHADES) : samePair(t.pair, pair)));
    }
    if (f.id !== 'color-contrast') return byKey.get(keyOf(f));
    // A heading over a photo has other colours behind it at every width. It is one heading.
    const sameText = things.find((t) => t.id === f.id && t.perPage.get(address)?.has(f.selector));
    return sameText ?? (colours
      ? things.find((t) => t.id === f.id && t.colours && t.owner === ownerOf(f) && samePair(t.colours, colours))
      : byKey.get(keyOf(f)));
  };
  for (const { address, findings } of pages) {
    for (const f of findings) {
      const colours = isVerdict && f.id === 'color-contrast' ? coloursOf(f) : null;
      let thing = matching(f, colours, address);
      if (!thing) {
        thing = { id: f.id, colours, pair: pairIn(causeOf(f)), owner: ownerOf(f), cause: causeOf(f), findings: [], perPage: new Map() };
        things.push(thing);
        if (!colours) byKey.set(keyOf(f), thing);
      }
      thing.findings.push(f);
      if (!thing.perPage.has(address)) thing.perPage.set(address, new Set());
      thing.perPage.get(address).add(f.selector);
    }
  }
  for (const thing of things) {
    const shared = thing.findings.some((f) => SHARED_PARTS.has(f.place?.part)) || thing.id.startsWith('focus-obscured');
    const everywhere = thing.perPage.size === pages.length;
    thing.places = [...thing.perPage.values()].reduce((sum, set) => sum + set.size, 0);
    thing.scope = everywhere && (shared || pages.length > 2) ? 'site' : thing.perPage.size > 1 ? 'block' : 'page';
  }
  const scopes = ['site', 'block', 'page'];
  const severity = (t) => t.findings[0].severity ?? 'P9';
  return things.sort((a, b) => severity(a).localeCompare(severity(b))
    || scopes.indexOf(a.scope) - scopes.indexOf(b.scope)
    || b.perPage.size - a.perPage.size
    || b.places - a.places);
}
