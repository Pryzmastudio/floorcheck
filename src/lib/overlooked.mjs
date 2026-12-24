// Text whose contrast axe-core does not judge, or judges by the wrong colour:
//   - the hint in an empty field. axe-core reads the colour a value would have;
//   - the end of a line that runs out of the box behind it. axe-core takes the
//     colour of that box for the background of all of it;
//   - words that pass over a picture which stays while the page scrolls. axe-core
//     sees the page as it stands at the top, with the picture somewhere else.
// They are only named here. They are measured with everything else in
// contrast-verify.mjs, and only what fails there, or cannot be settled, is kept.

import { toFindings } from './extra-checks.mjs';

const MOST = 100;

/* Serialized into the page. `named` are axe-core's own entries for contrast, by their place in the list it keeps. */
function nameOverlooked({ most, named }) {
  const u = window.__wcagChecks.util;
  const held = (window.__wcagAxeNodes ||= []);
  const known = new Set(named.map((i) => held[i]));
  const seen = (el) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true, contentVisibilityAuto: true })
    && !el.closest('[aria-hidden="true"], [inert]');
  const found = [];

  for (const el of document.querySelectorAll('input:placeholder-shown, textarea:placeholder-shown')) {
    if (known.has(el) || !el.placeholder.trim() || el.matches(':disabled, [aria-disabled="true"]') || !seen(el)) continue;
    const cs = getComputedStyle(el, '::placeholder');
    // One that shows only with focus stands under a label that moves away.
    if (parseFloat(cs.opacity) === 0 || /^(transparent|rgba\(.*, 0\))$/.test(cs.color)) continue;
    found.push([el, 'This is the hint in the field; axe-core reads only the colour of what is typed.']);
  }

  const rgb = (colour) => /^rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)$/.exec(colour)?.slice(1).map((v) => (v === undefined ? 1 : Number(v))) ?? null;
  const light = (c) => c.slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const apart = (a, b) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
  /** The nearest box from `from` upwards that covers what is behind it; a picture on the way ends the search. */
  const ground = (from) => {
    for (let n = from; n; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.backgroundImage !== 'none') return null;
      const colour = rgb(cs.backgroundColor);
      if (!colour || colour[3] > 0.9) return { box: n, colour };
    }
    return { box: null, colour: [255, 255, 255, 1] };
  };
  /** The part of a line that stands outside of the box and can be seen there. */
  const outside = (r, b, size, el) => {
    const parts = [
      b.left - r.left > 2 && { l: r.left, t: r.top, r: b.left, b: r.bottom },
      r.right - b.right > 2 && { l: b.right, t: r.top, r: r.right, b: r.bottom },
      b.top - r.top > size / 3 && { l: r.left, t: r.top, r: r.right, b: b.top },
      r.bottom - b.bottom > size / 3 && { l: r.left, t: b.bottom, r: r.right, b: r.bottom },
    ].filter(Boolean);
    return parts.some((p) => {
      p.l = Math.max(p.l, 0);
      p.r = Math.min(p.r, document.documentElement.clientWidth);
      for (let n = el; n; n = n.parentElement) {
        const cs = getComputedStyle(n);
        if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
        const c = n.getBoundingClientRect();
        if (cs.overflowX !== 'visible') { p.l = Math.max(p.l, c.left); p.r = Math.min(p.r, c.right); }
        if (cs.overflowY !== 'visible') { p.t = Math.max(p.t, c.top); p.b = Math.min(p.b, c.bottom); }
      }
      return p.r - p.l > 2 && p.b - p.t > 2;
    });
  };
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const asked = new Set();
  const spans = [];
  while (texts.nextNode() && asked.size < 3000) {
    const el = texts.currentNode.parentElement;
    if (!texts.currentNode.nodeValue.trim() || asked.has(el)) continue;
    asked.add(el);
    if (known.has(el) || /^(script|style|noscript|template|option|textarea|title)$/.test(el.localName)) continue;
    const line = document.createRange();
    line.selectNodeContents(texts.currentNode);
    spans.push([el, line]);
    const own = ground(el);
    if (!own?.box || /^(body|html)$/.test(own.box.localName) || getComputedStyle(own.box).display === 'inline') continue;
    const cs = getComputedStyle(el);
    const size = parseFloat(cs.fontSize);
    const range = document.createRange();
    range.selectNodeContents(texts.currentNode);
    const b = own.box.getBoundingClientRect();
    if (![...range.getClientRects()].some((r) => r.width > 2 && outside(r, b, size, el)) || !seen(el)) continue;
    const behind = own.box.parentElement && ground(own.box.parentElement);
    const colour = rgb(cs.color);
    const large = size >= 24 || (size >= 18.66 && parseFloat(cs.fontWeight) >= 700);
    if (behind && behind.colour && colour && apart(colour, behind.colour) >= (large ? 3 : 4.5)) continue;
    found.push([el, `The text runs out of ${u.describe(own.box)}, the box whose colour axe-core takes for the background.`]);
  }

  /** The layer that stays in the window and does not hold the element, if `n` is in one. */
  const stays = (n, el) => {
    for (let x = n; x && !x.contains(el); x = x.parentElement) if (/fixed|sticky/.test(getComputedStyle(x).position)) return x;
    return null;
  };
  const shows = (n) => {
    const cs = getComputedStyle(n);
    if (/^(img|video|canvas|svg|iframe)$/.test(n.localName) || cs.backgroundImage !== 'none') return true;
    return (rgb(cs.backgroundColor)?.[3] ?? 1) > 0.1;
  };
  const covers = (n) => (rgb(getComputedStyle(n).backgroundColor)?.[3] ?? 1) > 0.9 || getComputedStyle(n).backgroundImage !== 'none';
  const large = (n) => n.offsetHeight > window.innerHeight / 4 && n.offsetWidth > window.innerWidth / 4;
  if ([...document.body.querySelectorAll('*')].some((n) => large(n) && /fixed|sticky/.test(getComputedStyle(n).position) && seen(n))) {
    const [left, top] = [window.scrollX, window.scrollY];
    const sheets = Array.from(document.adoptedStyleSheets);
    const met = new CSSStyleSheet();
    met.replaceSync('*, *::before, *::after { pointer-events: auto !important; }');
    document.adoptedStyleSheets = [...sheets, met];
    for (const [el, line] of spans) {
      const place = () => [...line.getClientRects()].find((r) => r.width > 2 && r.height > 2);
      const from = place();
      if (!from || !seen(el) || found.some(([one]) => one === el)) continue;
      window.scrollTo({ left, top: window.scrollY + from.top - window.innerHeight / 2, behavior: 'instant' });
      const r = place();
      const pile = r ? document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2) : [];
      const behind = pile.includes(el) && pile.slice(pile.indexOf(el)).find((n) => (n.contains(el) ? covers(n) : shows(n)));
      const layer = behind && stays(behind, el);
      if (layer) found.push([el, `The text passes over ${u.describe(layer)}, which stays while the page scrolls. axe-core sees the page as it stands at the top.`]);
    }
    document.adoptedStyleSheets = sheets;
    window.scrollTo({ left, top, behavior: 'instant' });
  }
  return found.slice(0, most).map(([el, note]) => ({ selector: u.cssPath(el), html: u.snippet(el), note, ref: held.push(el) - 1 }));
}

/** Entries of the kind axe-core leaves undecided, for contrast-verify.mjs to settle. */
export async function overlookedText(page, findings, { viewport, url }) {
  const named = findings.filter((f) => f.id === 'color-contrast' && Number.isInteger(f.axeRef)).map((f) => f.axeRef);
  const nodes = await page.evaluate(nameOverlooked, { most: MOST, named });
  if (!nodes.length) return [];
  return toFindings([{
    id: 'color-contrast',
    cls: 'flag',
    sc: '1.4.3',
    impact: 'serious',
    message: 'Text must stand out from its background.',
    detail: 'Text axe-core does not judge, measured from the styles and from the picture. WCAG 1.4.3 Contrast (Minimum).',
    nodes,
  }], { viewport, url }).map((f, i) => ({ ...f, bucket: 'incomplete', axeRef: nodes[i].ref, axeTarget: [f.selector], axeData: null }));
}
