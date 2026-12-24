// A second look at `pointer-target-not-focusable` with the click handlers of the page in hand.
//
// The check itself goes by the cursor: something looks clickable and no keyboard
// can land on it. That finds the right elements, and with them two kinds of noise:
//
//   - a card or a picture that a mouse may click as well, whose handler goes to one
//     written address, while a link to the same address stands on the page where
//     Tab leads to it. Nobody is kept out: the finding goes, and is counted;
//   - something that only looks clickable: a pointer cursor from the stylesheet and
//     no handler. That cannot be proven, because a handler higher up may answer for
//     it, so the finding stays, says so, and stands last.
//
// Everything else gets the proof: which handler, in which file and line.

import { firstOf } from './extra-checks.mjs';
import { PATH_OF, PLACE_OF } from './handlers.mjs';

const PRESS = /^(click|mousedown|mouseup|pointerdown|pointerup|touchstart|touchend)$/;
const EMPTY = /^\s*(async\s+)?(function\s*\w*\s*\([^)]*\)\s*\{\s*\}|\(?[\w\s,]*\)?\s*=>\s*\{\s*\})\s*$/;

/** The one address a handler goes to, when that is all it does; null when it does anything else or the address depends on something. */
export function fixedAddress(src) {
  const body = src.replace(/^[^{]*\{/, '').replace(/\}\s*$/, '').trim() || src;
  const m = /^(?:\s*(?:event|e|evt)\.(?:preventDefault|stopPropagation)\(\);?)*\s*(?:(?:window|document|self|top|parent)\.)?location(?:\.href)?\s*=\s*(["'`])([^"'`]+)\1\s*;?\s*(?:return\s+(?:false|true)\s*;?)?\s*$/.exec(body)
    || /^(?:\s*(?:event|e|evt)\.(?:preventDefault|stopPropagation)\(\);?)*\s*(?:(?:window|self|top|parent)\.)?(?:location\.(?:assign|replace)|open)\(\s*(["'`])([^"'`]+)\1[^)]*\)\s*;?\s*(?:return\s+(?:false|true)\s*;?)?\s*$/.exec(body);
  return m ? m[2] : null;
}
const plain = (u, base) => { try { return new URL(u, base).href.replace(/#.*$/, '').replace(/\/$/, ''); } catch { return null; } };

/**
 * Pure. chain = the element and the ancestors that hold nothing focusable, each
 * as { sel, at }; links = addresses of the links that Tab reaches. An element counts
 * as the same by its path or by its place in the tree: a carousel moves its
 * classes, a script may put something in front.
 */
export function verdictOf(chain, handlers, links, base) {
  const same = (el) => !!el && !el.framed && chain.some((c) => (el.sel && c.sel === el.sel) || (el.at && c.at === el.at));
  const mine = handlers.filter((h) => PRESS.test(h.type) && !h.root && !EMPTY.test(h.src || '') && (h.targets ? h.targets.some(same) : same(h.el)));
  if (!mine.length) return { verdict: 'none', handler: null };
  const to = mine.map((h) => fixedAddress(h.src || ''));
  const linked = new Set(links.map((l) => plain(l, base)));
  if (to.every((a) => a && linked.has(plain(a, base)))) return { verdict: 'linked', handler: mine[0], to: to[0] };
  return { verdict: 'proven', handler: mine[0] };
}

/** So many are listed. The harmless ones go first: fifteen of those would hide what comes after them. */
const LISTED = 15;

export async function settlePointerTargets(page, findings, handlers) {
  const mine = findings.filter((f) => f.id === 'pointer-target-not-focusable' && f.selector);
  const rest = findings.filter((f) => !mine.includes(f));
  if (!mine.length) return { findings, stats: null };
  const unread = { findings: [...rest, ...firstOf(mine, LISTED)], stats: { asked: mine.length, unread: true } };
  if (!Array.isArray(handlers)) return unread;
  const read = await linksAndChains(page, mine.map((f) => f.selector)).catch(() => null);
  if (!read) return unread;
  const { chains, links } = read;

  const stats = { asked: mine.length, proven: 0, linked: 0, none: 0 };
  const proven = [];
  const none = [];
  mine.forEach((f, i) => {
    const v = verdictOf(chains[i], handlers, links, page.url());
    stats[v.verdict]++;
    if (v.verdict === 'linked') return;
    const h = v.handler;
    const at = h ? (h.file && h.file !== 'inline' ? `${h.file}${h.line ? `:${h.line}` : ''}` : h.via === 'inline' ? 'an attribute of the element' : `a script in the page${h.line ? `, line ${h.line}` : ''}`) : null;
    const proof = h ? `it does act on ${h.type}: ${h.via.startsWith('jquery') ? 'jQuery handler' : at}, ${(h.src || '').replace(/\s+/g, ' ').slice(0, 140)}`
      : 'no handler of its own was found, it may only look clickable';
    (h ? proven : none).push({ ...f, detail: `${f.detail} | ${proof}`, note: `${f.note ?? ''}; ${proof}`.replace(/^; /, '') });
  });
  return { findings: [...rest, ...firstOf([...proven, ...none], LISTED)], stats };
}

/** The boxes around each element that hold nothing else to press, and the addresses of the links that Tab reaches. */
function linksAndChains(page, selectors) {
  // One expression rather than a function with a string in it: a strict content security policy forbids eval() in the page.
  return page.evaluate(`((selectors) => {
    const css = ${PATH_OF};
    const place = ${PLACE_OF};
    const FOCUSABLE = 'a[href], area[href], button, input:not([type="hidden"]), select, textarea, summary, iframe, [tabindex], [contenteditable=""], [contenteditable="true"]';
    const chainOf = (sel) => {
      let el = null;
      try { el = document.querySelector(sel); } catch { /* not a selector this page understands */ }
      const out = [];
      for (let n = el; n && n !== document.body && n !== document.documentElement && (n === el || !n.querySelector(FOCUSABLE)); n = n.parentElement) out.push({ sel: css(n), at: place(n) });
      return out;
    };
    return { chains: selectors.map(chainOf), links: window.__wcagChecks.util.linksReached() };
  })(${JSON.stringify(selectors)})`);
}
