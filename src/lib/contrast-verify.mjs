// Contrast measured independently of axe-core.
//
// axe picks the background from the geometry of the element stack at the moment
// it runs. That goes wrong whenever layout position and painted result differ -
// the measured case is content skipped by `content-visibility: auto`, whose links
// sit below the end of the document (axe reads the white page) or on top of the
// next section (axe reads that section's colour). And it gives up, as `incomplete`,
// wherever an image, a gradient or another layer lies behind the text.
//
// Everything axe reports or leaves undecided is therefore measured again, two ways
// that share nothing with axe's stack walk:
//   1. computed styles - text colour against the first opaque background up the
//      ancestor chain, with opacity and translucent layers composited;
//   2. rendered pixels - the element is scrolled into view and captured as painted
//      and with its glyphs made transparent. The pixels that differ are the glyphs;
//      the second capture at those pixels is the real background. It counts only if
//      the page held still, and if the glyphs have the colour the styles name.
//      Letters that have the colour of what they lie on differ in nothing: a third
//      capture, with the glyphs in a colour that stands out there, shows where they are.
//      Letters paler than their colour are captured once more with a heavy line around
//      them: thin ones then show it in full, those under something see-through do not.
//      A cookie bar or a sticky header over the text is hidden first: it says nothing
//      about the words under it.
//
// Both fail                    -> a violation, reported with the re-measured ratio.
// Both pass                    -> not a violation ("cleared", kept in the record).
// Only pixels can tell         -> an image or a layer that is not an ancestor lies
//                                 behind the text: they decide if every glyph pixel
//                                 passes, or every one fails. So they do where the two
//                                 disagree and such a layer was found.
// Paler than their colour      -> letters that lie under something see-through. That
//                                 they pass there proves nothing: needs-review.
// Anything else                -> needs-review with every number.
// Not measured again           -> needs-review: an element that is gone a moment
//                                 later was a loading screen or a slide on its way.

import { SEVERITY_FROM_IMPACT } from './axe.mjs';
import { decodePng } from './png.mjs';

// Where in the viewport the element is placed before capture. The second and
// third positions are only tried when the glyphs could not be found at the
// first, which is what a sticky header or a cookie bar on top of them looks like.
const POSITIONS = [0.5, 0.25, 0.78];
// Text that fades as one scrolls is looked at in two places more: at the lower edge, where one
// first sees all of it, and past the middle, where the last block has faded in.
const COMES_IN = 1;
const PAST_MIDDLE = 0.4;
const ELEMENT_TIMEOUT_MS = 12000;
const MAX_ELEMENTS = 400;
const PAGE_BUDGET_MS = 90000;    // all re-checks of one page at one viewport
const REST_MS = 200;             // two captures this far apart must be the same
const ROUNDING = 2;              // by so little a thing at rest may differ from one capture to the next,
const ROUNDED = 0.01;            // and in so few of its points.
const DRAWN_ANEW = 0.25;         // By one step more of them may: a gradient at rest comes out so in up to a fifth. A ground that changes slowly does so all over
const LOOKS = 3;                 // how often an element that will not hold still is tried
const GLYPH_DIFF_MIN = 12;       // per-channel change that counts as "a glyph was painted here"
const INK_MIN = 100;             // the same for the capture in a colour that stands out: the body of a letter, not its edge
const EDGE_MIN = 6;              // and its edge
const OWN_COLOUR = 64;           // text this close to the colour that stands out has it for its own
const SIGNALS = [[255, 0, 255], [0, 255, 0], [0, 0, 0], [255, 255, 255]];
const UNIFORM_MAX = 1.12;        // lightest vs darkest background under the glyphs
const PALE = 0.75;               // letters painted with less of their colour lie under a veil, or are thin
const HEAVY = 2;                 // px of a line around the letters that makes the thinnest of them wide enough to show its colour
const OTHER_GROUND = 8;          // by so much the painted background may differ from the one the styles name
const UNSEEN = 0.05;             // text with less opacity is not there to be read
const MAX_CLIP = { w: 1280, h: 400 };

/* ---------- colour maths ---------- */

function channel(v) {
  const s = v / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function luminance(c) {
  return 0.2126 * channel(c[0]) + 0.7152 * channel(c[1]) + 0.0722 * channel(c[2]);
}

export function contrastRatio(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** WCAG 1.4.3: 3:1 for large text (18pt, or 14pt bold), 4.5:1 otherwise. */
export function requiredRatio(fontSizePx, fontWeight) {
  const pt = Math.ceil(fontSizePx * 72) / 96;
  return pt >= 18 || (fontWeight >= 700 && pt >= 14) ? 3 : 4.5;
}

const hex = (c) => `#${c.slice(0, 3).map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
const over = (top, alpha, bottom) => [0, 1, 2].map((i) => top[i] * alpha + bottom[i] * (1 - alpha));
const mix = (a, b, t) => [0, 1, 2].map((i) => a[i] * (1 - t) + b[i] * t);
const fmt = (n) => (Math.round(n * 100) / 100).toFixed(2);

/* ---------- in-page helpers (serialized, so each one is self-contained) ---------- */

async function inPageReveal(el, frac) {
  const frames = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
  const rendered = () => typeof el.checkVisibility !== 'function' || el.checkVisibility({ contentVisibilityAuto: true });
  let prevTop = null;
  // A header that stays in the window has no place on the page, and many turn white as soon as one scrolls.
  if (frac === 0.5) window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  for (let i = 0; i < 8; i++) {
    if (!rendered()) {
      // Skipped content only renders once its container comes near the viewport,
      // and the container can be far from where the element's layout box is.
      const skipping = [];
      for (let n = el.parentElement; n; n = n.parentElement) {
        if (getComputedStyle(n).contentVisibility === 'auto') skipping.unshift(n);
      }
      for (const box of skipping) {
        box.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'instant' });
        await frames();
      }
    }
    el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    const r = el.getBoundingClientRect();
    // What the page opens with is looked at as it opens: many a banner fades as soon as one scrolls.
    const opens = frac === 0.5 && r.bottom + window.scrollY <= window.innerHeight;
    const to = frac === 1 ? window.innerHeight - r.height / 2 - 4 : window.innerHeight * frac;
    window.scrollBy({ top: opens ? -window.scrollY : r.top + r.height / 2 - to, left: 0, behavior: 'instant' });
    await frames();
    const top = el.getBoundingClientRect().top;
    if (rendered() && prevTop !== null && Math.abs(top - prevTop) < 0.5) break;
    prevTop = top;
  }
  // Entrance transitions started by the scroll must finish before colours mean anything.
  const running = document.getAnimations().filter((a) => {
    const t = a.effect && a.effect.target;
    if (!t || !t.contains(el) || a.playState !== 'running') return false;
    // One that scrolling drives is as far as it gets at this place.
    return a.timeline instanceof DocumentTimeline && a.effect.getComputedTiming().endTime !== Infinity;
  });
  if (running.length) {
    await Promise.race([
      Promise.allSettled(running.map((a) => a.finished)),
      new Promise((res) => setTimeout(res, 1500)),
    ]);
    await frames();
  }
}

export function inPageMeasure(el) {
  let ctx = null;
  const toRgba = (str) => {
    const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(str || '');
    if (m) {
      const a = m[4] === undefined ? 1 : (m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]));
      return [Number(m[1]), Number(m[2]), Number(m[3]), a];
    }
    // Anything else (oklch, color(), lab ...) is resolved by the browser itself.
    if (!ctx) {
      const c = document.createElement('canvas');
      c.width = 1; c.height = 1;
      ctx = c.getContext('2d', { willReadFrequently: true });
    }
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = '#000';
    ctx.fillStyle = str;
    ctx.fillRect(0, 0, 1, 1);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    return [d[0], d[1], d[2], d[3] / 255];
  };
  const describe = (n) => {
    const cls = (n.getAttribute('class') || '').trim().split(/\s+/).filter(Boolean).slice(0, 2);
    const id = n.getAttribute('id');
    return n.localName + (id ? `#${id}` : '') + (cls.length ? `.${cls.join('.')}` : '');
  };
  const parentOf = (n) => n.parentElement || (n.getRootNode && n.getRootNode().host) || null;

  // An empty field shows its placeholder: that is the text on screen, with a colour of its own.
  const field = /^(input|textarea)$/.test(el.localName);
  const vacant = field && !el.value;
  const hint = vacant && !!el.placeholder;
  const cs = getComputedStyle(el, hint ? '::placeholder' : null);
  // Text in a drawing is painted with `fill`, at the scale of the drawing.
  const drawn = el instanceof SVGElement;
  const ctm = drawn && el.getScreenCTM ? el.getScreenCTM() : null;
  let written = hint ? el.placeholder : field ? el.value : '';
  const rects = [];
  for (const node of el.childNodes) {
    if (node.nodeType !== 3 || !node.nodeValue.trim()) continue;
    written += node.nodeValue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const r of range.getClientRects()) {
      if (r.width >= 1 && r.height >= 1) rects.push({ x: r.left, y: r.top, w: r.width, h: r.height });
    }
  }
  if (!rects.length) {
    // Form controls and replaced content keep their text outside child text nodes.
    const r = el.getBoundingClientRect();
    if (r.width >= 1 && r.height >= 1) rects.push({ x: r.left, y: r.top, w: r.width, h: r.height });
  }

  const chain = [];
  for (let n = el; n && n.nodeType === 1; n = parentOf(n)) {
    const c = getComputedStyle(n);
    chain.push({
      node: n,
      desc: describe(n),
      bg: toRgba(c.backgroundColor),
      image: c.backgroundImage === 'none' ? null : (/url\(/.test(c.backgroundImage) ? 'a background image' : 'a gradient'),
      opacity: parseFloat(c.opacity),
      blend: c.mixBlendMode !== 'normal',
      filter: c.filter !== 'none',
      backdrop: (c.backdropFilter || 'none') !== 'none',
    });
  }

  // What lies between the text and the background its parents name: an empty box or a
  // pseudo-element that holds the colour for the pointer, or a picture.
  const place = rects[0];
  const covers = (r) => place && r.left <= place.x + 1 && r.right >= place.x + place.w - 1 && r.top <= place.y + 1 && r.bottom >= place.y + place.h - 1;
  let between = null;
  let travels = false;
  for (let n = el; n && n.nodeType === 1 && !between; n = parentOf(n)) {
    const paints = (c) => (toRgba(c.backgroundColor)[3] > 0.02 || c.backgroundImage !== 'none') && parseFloat(c.opacity) > 0 && c.visibility === 'visible';
    for (const which of ['::before', '::after']) {
      const c = getComputedStyle(n, which);
      if (c.content !== 'none' && c.position === 'absolute' && paints(c)) between = `${which} of ${describe(n)}`;
    }
    // `n.children` is a field of that name where a form has one, and every booking form does.
    for (let box = n.firstElementChild; box; box = box.nextElementSibling) {
      if (box === el || box.contains(el) || (box.textContent || '').trim()) continue;
      const c = getComputedStyle(box);
      if (/absolute|fixed|sticky/.test(c.position) && (box.localName === 'img' || paints(c)) && covers(box.getBoundingClientRect())) {
        between = describe(box);
        travels = /fixed|sticky/.test(c.position);
      }
    }
    if (chain.find((c) => c.node === n).bg[3] >= 0.999) break;
  }
  // A picture that stays in the window while the words move over it: at every height another part of it is behind them.
  const opaque = chain.findIndex((c) => c.bg[3] >= 0.999);
  travels ||= chain.slice(0, opaque === -1 ? chain.length : opaque + 1).some((c) => c.image && /fixed/.test(getComputedStyle(c.node).backgroundAttachment));
  // What is fixed behind the page is painted over the ground of the window: that of html, or of body where html has none.
  const root = getComputedStyle(document.documentElement);
  const canvas = toRgba(root.backgroundColor)[3] > 0 || root.backgroundImage !== 'none' ? document.documentElement : document.body;
  if (!travels && place && (opaque === -1 || chain[opaque].node === canvas)) {
    const held = (n) => !!n && !n.contains(el) && (/fixed|sticky/.test(getComputedStyle(n).position) || held(parentOf(n)));
    travels = document.elementsFromPoint(place.x + place.w / 2, place.y + place.h / 2).some((n) => n.localName === 'img' && held(n));
  }
  for (const c of chain) delete c.node;

  const weight = parseFloat(cs.fontWeight);
  const paint = toRgba(drawn ? cs.fill : cs.webkitTextFillColor || cs.color);
  paint[3] *= drawn ? parseFloat(cs.fillOpacity) : (hint ? parseFloat(cs.opacity) : 1);
  return {
    rects,
    viewport: { w: window.innerWidth, h: window.innerHeight },
    own: (() => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top }; })(),
    fg: paint,
    fade: hint ? parseFloat(cs.opacity) : 1,
    hint,
    sign: /\S/.test(written) && !/[\p{L}\p{N}]/u.test(written),
    empty: vacant && !hint,
    drawn,
    pattern: drawn && /url\(/.test(cs.fill),
    // The name in a logo: the drawing, its link or the box around it is called so, or the link leads to the first page of the site.
    logo: drawn && (() => {
      let svg = el;
      while (svg.ownerSVGElement) svg = svg.ownerSVGElement;
      const link = svg.closest('a[href]');
      return [svg, svg.parentElement, link].some((n) => n && /(^|[\s_-])(logo|brand)/i.test(`${n.id} ${n.getAttribute('class') ?? ''}`))
        || (/^\/([a-z]:\/)?$/i.test(link?.pathname ?? '') && !link.getAttribute('href').startsWith('#')); // "/D:/" for a file on Windows
    })(),
    fontSize: parseFloat(cs.fontSize) * (ctm ? Math.hypot(ctm.a, ctm.b) : 1),
    fontWeight: Number.isFinite(weight) ? weight : (cs.fontWeight === 'bold' ? 700 : 400),
    textShadow: cs.textShadow !== 'none',
    stroke: drawn ? cs.stroke !== 'none' : parseFloat(cs.webkitTextStrokeWidth) > 0,
    clipText: /text/.test(`${cs.webkitBackgroundClip || ''} ${cs.backgroundClip || ''}`),
    rendered: typeof el.checkVisibility !== 'function'
      || el.checkVisibility({ visibilityProperty: true, contentVisibilityAuto: true }),
    between,
    travels,
    chain,
  };
}

async function inPagePaintGlyphs(el, { colour, line }) {
  if (!('__floorcheckStyle' in el)) el.__floorcheckStyle = el.getAttribute('style');
  const set = (name, value) => el.style.setProperty(name, value, 'important');
  // Only the glyph fill changes: underlines, borders and anything else drawn in
  // currentColor stay put, so they never count as text.
  set('transition', 'none');
  if (el instanceof SVGElement) {
    set('fill', colour);
    if (line) {
      const ctm = el.getScreenCTM?.();
      set('stroke', colour);
      set('stroke-opacity', '1');
      set('stroke-width', `${line / (ctm ? Math.hypot(ctm.a, ctm.b) || 1 : 1)}px`);
    }
  } else {
    set('-webkit-text-fill-color', colour);
    if (line) set('-webkit-text-stroke', `${line}px ${colour}`);
  }
  await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
}

/*
 * The same for the letters of many elements at once, without touching one of them; no colour gives them back their own.
 * Only theirs: a note that lies over them has letters of its own, and those would pass for theirs.
 */
async function inPageGlyphsOf({ selectors, colour, line }) {
  const frames = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
  const sheets = document.adoptedStyleSheets;
  if (colour) {
    const sheet = window.__wcagGlyphSheet || new CSSStyleSheet();
    sheet.replaceSync(selectors.map((s) => {
      const el = document.querySelector(s);
      const drawn = el instanceof SVGElement;
      const look = [`${drawn ? 'fill' : '-webkit-text-fill-color'}: ${colour}`];
      if (line && drawn) {
        const ctm = el.getScreenCTM?.();
        look.push(`stroke: ${colour}`, 'stroke-opacity: 1', `stroke-width: ${line / (ctm ? Math.hypot(ctm.a, ctm.b) || 1 : 1)}px`);
      } else if (line) {
        look.push(`-webkit-text-stroke: ${line}px ${colour}`);
      }
      return `${s}, ${s} *, ${s}::placeholder { transition: none !important; } ${s}, ${s}::placeholder { ${look.map((l) => `${l} !important;`).join(' ')} }`;
    }).join('\n'));
    if (!window.__wcagGlyphSheet) document.adoptedStyleSheets = [...sheets, sheet];
    window.__wcagGlyphSheet = sheet;
    await frames();
  } else if (window.__wcagGlyphSheet) {
    document.adoptedStyleSheets = sheets.filter((s) => s !== window.__wcagGlyphSheet);
    delete window.__wcagGlyphSheet;
    await frames();
    // What comes back may set off a transition of the page's own.
    for (const a of document.getAnimations()) {
      if (a instanceof CSSTransition && /^(-webkit-text-(fill|stroke)|fill$|stroke)/.test(a.transitionProperty)) a.finish();
    }
  }
}

/*
 * In two steps, or a transition of the page's own brings the letters back slowly and the
 * next picture shows them half way. Chrome leaves an empty attribute behind where nobody
 * has read the one to be removed. The same as putBack in injected-checks.js, which is not
 * in every frame.
 */
function inPageShowGlyphs(el) {
  if (!('__floorcheckStyle' in el)) return;
  const was = el.__floorcheckStyle;
  el.style.cssText = was ?? '';
  el.style.setProperty('transition', 'none', 'important');
  void getComputedStyle(el).color;
  if (was !== null) el.style.cssText = was;
  else if (el.getAttribute('style') !== null) el.removeAttribute('style');
  delete el.__floorcheckStyle;
}

/**
 * A cookie bar or sticky header drawn over the text hides it from the capture
 * without saying anything about its contrast. Such layers - fixed or sticky,
 * unrelated to the element - are made transparent for the measurement. A cover
 * that is part of the normal page flow is left alone: that text really is hidden.
 * With `lift` false they are only named.
 */
function inPageUncover(el, lift = true) {
  const points = [];
  const rects = [];
  for (const node of el.childNodes) {
    if (node.nodeType !== 3 || !node.nodeValue.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const r of range.getClientRects()) {
      if (r.width >= 1 && r.height >= 1) rects.push(r);
    }
  }
  if (!rects.length) rects.push(el.getBoundingClientRect());
  // Centre and both ends of each line, so a layer over part of the text counts.
  for (const r of rects.slice(0, 8)) {
    const y = r.top + r.height / 2;
    points.push([r.left + r.width / 2, y], [r.left + 1, y], [r.right - 1, y]);
  }
  const describe = (n) => {
    const cls = (n.getAttribute('class') || '').trim().split(/\s+/).filter(Boolean).slice(0, 2);
    const id = n.getAttribute('id');
    return n.localName + (id ? `#${id}` : '') + (cls.length ? `.${cls.join('.')}` : '');
  };
  // The button of a chat is often fixed inside a shadow tree, and the host of it is not.
  const inside = (top, x, y) => {
    const inner = top.shadowRoot?.elementFromPoint(x, y);
    return inner && top.shadowRoot.contains(inner) ? inside(inner, x, y) : top;
  };
  // Words the mouse goes through are not met where they stand, and what lies behind them would pass for a layer over them.
  const passes = getComputedStyle(el).pointerEvents === 'none';
  const was = el.getAttribute('style');
  if (passes) el.style.setProperty('pointer-events', 'auto', 'important');
  // A sheet over the page can be drawn by the page itself. Then the page is met first and its own text behind it.
  const drawn = new Set();
  const sheetsOf = (n) => ([document.documentElement, document.body].includes(n) ? ['::before', '::after'] : [])
    .filter((part) => getComputedStyle(n, part).position === 'fixed' && !(getComputedStyle(n, part).zIndex < 0))
    .map((part) => n.localName + part);
  const layers = [];
  for (const [x, y] of points) {
    const over = [];
    for (const outer of document.elementsFromPoint(x, y)) {
      const top = inside(outer, x, y);
      if (top === el || el.contains(top)) {
        over.forEach((sheet) => drawn.add(sheet));
        break;
      }
      if (top.contains(el)) {
        const sheets = sheetsOf(top);
        if (!sheets.length) break;
        over.push(...sheets);
        continue;
      }
      let floating = null;
      for (let n = top; n && n !== document.documentElement; n = n.parentElement ?? n.getRootNode().host) {
        const pos = getComputedStyle(n).position;
        if (pos === 'fixed' || pos === 'sticky') floating = n;
      }
      if (!floating || floating.contains(el)) break;
      if (!layers.includes(floating)) layers.push(floating);
    }
  }
  if (passes) {
    el.style.cssText = was ?? '';
    if (was === null && el.getAttribute('style') !== null) el.removeAttribute('style');
  }
  const names = [...layers.map(describe), ...drawn];
  if (!lift) return names;
  window.__floorcheckLayers = layers.map((n) => ({ n, style: n.getAttribute('style') }));
  for (const n of layers) {
    n.style.setProperty('transition', 'none', 'important');
    n.style.setProperty('opacity', '0', 'important');
  }
  // The sheet a browser draws behind an open dialog is no part of its box and takes no opacity from it. It obeys the
  // styles of the tree the dialog stands in, a shadow tree as a rule: behind one of the page itself axe-core reads nothing.
  const roots = drawn.size ? [document] : [];
  for (const n of layers.filter((one) => one.matches(':modal'))) {
    drawn.add('::backdrop');
    roots.push(n.getRootNode());
  }
  if (roots.length) {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`${[...drawn].join(', ')} { transition: none !important; opacity: 0 !important; }`);
    for (const root of roots) root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
    window.__floorcheckSheet = { sheet, roots };
  }
  return names;
}

function inPageRestoreLayers() {
  const layers = window.__floorcheckLayers || [];
  for (const { n, style } of layers) {
    n.style.cssText = style ?? '';
    n.style.setProperty('transition', 'none', 'important');
  }
  for (const { n, style } of layers) {
    void getComputedStyle(n).opacity;
    if (style !== null) n.style.cssText = style;
    else if (n.getAttribute('style') !== null) n.removeAttribute('style');
  }
  delete window.__floorcheckLayers;
  if (window.__floorcheckSheet) {
    const { sheet, roots } = window.__floorcheckSheet;
    for (const root of roots) root.adoptedStyleSheets = root.adoptedStyleSheets.filter((s) => s !== sheet);
    delete window.__floorcheckSheet;
  }
}

/* ---------- method 1: computed styles ---------- */

export function styleContrast(m) {
  // chain[0] is the element, the last entry is <html>.
  const chain = m.chain;
  const blocked = [];
  if (m.textShadow) blocked.push('the text has a text-shadow');
  if (m.stroke) blocked.push('the text has a stroke');
  if (m.clipText) blocked.push('the text is filled through background-clip');
  const blend = chain.find((n) => n.blend);
  if (blend) blocked.push(`${blend.desc} uses mix-blend-mode`);
  const filter = chain.find((n) => n.filter);
  if (filter) blocked.push(`${filter.desc} has a filter`);

  let baseIdx = chain.findIndex((n) => n.bg[3] >= 0.999);
  const base = baseIdx === -1 ? null : chain[baseIdx];
  if (baseIdx === -1) baseIdx = chain.length - 1;
  // An image, a gradient, a drawing or a filtered backdrop behind the text hides
  // the background from this method only: it can still be read off the pixels.
  const effects = blocked.length;
  if (m.drawn) blocked.push('the text is part of a drawing');
  for (let i = 0; i <= baseIdx; i++) {
    if (chain[i].backdrop && chain[i].bg[3] < 0.999) { blocked.push(`${chain[i].desc} has a backdrop-filter`); break; }
  }
  for (let i = 0; i <= baseIdx; i++) {
    if (chain[i].image) { blocked.push(`${chain[i].desc} paints ${chain[i].image} behind the text`); break; }
  }

  // Paint from the outside in. An ancestor's opacity fades its whole subtree
  // into whatever was behind it, text included.
  const paint = (i, backdrop) => {
    const node = chain[i];
    const own = over(node.bg, node.bg[3], backdrop);
    const inner = i === 0
      ? { bg: own, fg: over(m.fg, m.fg[3], own) }
      : paint(i - 1, own);
    return { bg: mix(backdrop, inner.bg, node.opacity), fg: mix(backdrop, inner.fg, node.opacity) };
  };
  const { bg, fg } = paint(chain.length - 1, [255, 255, 255]);

  return {
    ok: blocked.length === 0,
    backgroundOnly: blocked.length > 0 && effects === 0,
    why: blocked.join('; ') || null,
    ratio: contrastRatio(fg, bg),
    fg,
    bg,
    backgroundFrom: base ? base.desc : 'the page canvas',
  };
}

/* ---------- method 2: rendered pixels ---------- */

function clipRects(rects, vp) {
  const out = [];
  for (const r of rects) {
    const x0 = Math.max(0, Math.floor(r.x));
    const y0 = Math.max(0, Math.floor(r.y));
    const x1 = Math.min(vp.w, Math.ceil(r.x + r.w));
    const y1 = Math.min(vp.h, Math.ceil(r.y + r.h));
    if (x1 - x0 >= 2 && y1 - y0 >= 2) out.push({ x0, y0, x1, y1 });
    if (out.length === 8) break;
  }
  return out;
}

// page.screenshot, not a raw CDP capture: a capture sent from a second CDP
// session drops the emulated viewport and the page reflows to the real window.
const shoot = (page, clip) => page.screenshot({ type: 'png', ...(clip ? { clip } : {}), scale: 'css', caret: 'initial', animations: 'allow' });

/** The visible parts of an element's text, in main-page viewport coordinates. */
function boxesOf(page, m, offset = { x: 0, y: 0 }) {
  // Captures are clipped in main-page coordinates, so the page's viewport bounds apply.
  const size = page.viewportSize();
  const vp = size ? { w: size.width, h: size.height } : m.viewport;
  return clipRects(m.rects.map((r) => ({ ...r, x: r.x + offset.x, y: r.y + offset.y })), vp);
}

/** Of a few colours the one that is farthest from everything behind the text. */
function signalFor(bare, boxes, clip = { x: 0, y: 0 }) {
  const nearest = SIGNALS.map(() => 255);
  for (const b of boxes) {
    for (let y = Math.max(0, b.y0 - clip.y); y < Math.min(bare.height, b.y1 - clip.y); y += 2) {
      for (let x = Math.max(0, b.x0 - clip.x); x < Math.min(bare.width, b.x1 - clip.x); x += 2) {
        const i = (y * bare.width + x) * bare.channels;
        SIGNALS.forEach((c, k) => { nearest[k] = Math.min(nearest[k], Math.max(...c.map((v, j) => Math.abs(v - bare.data[i + j])))); });
      }
    }
  }
  return SIGNALS[nearest.indexOf(Math.max(...nearest))];
}

async function pixelContrast(page, handle, m, offset) {
  if (!m.rendered) return { status: 'unavailable', why: 'the element is not rendered' };
  const boxes = boxesOf(page, m, offset);
  if (!boxes.length) return { status: 'unavailable', why: 'the text could not be brought into the viewport' };

  const clip = {
    x: Math.min(...boxes.map((b) => b.x0)),
    y: Math.min(...boxes.map((b) => b.y0)),
  };
  clip.width = Math.min(MAX_CLIP.w, Math.max(...boxes.map((b) => b.x1)) - clip.x);
  clip.height = Math.min(MAX_CLIP.h, Math.max(...boxes.map((b) => b.y1)) - clip.y);

  const first = await shoot(page, clip);
  await page.waitForTimeout(REST_MS);
  const painted = await shoot(page, clip);
  const views = { painted: decodePng(painted) };
  const letters = async (look) => {
    await handle.evaluate(inPagePaintGlyphs, look);
    return decodePng(await shoot(page, clip));
  };
  try {
    views.bare = await letters({ colour: 'transparent' });
    views.loud = signalFor(views.bare, boxes, clip);
    views.marked = await letters({ colour: hex(views.loud) });
    if (isPale(readPixels(views, boxes, clip, m))) views.heavy = await letters({ colour: hex(views.loud), line: HEAVY });
  } finally {
    await handle.evaluate(inPageShowGlyphs).catch(() => {});
  }
  const px = readPixels(views, boxes, clip, m);
  px.steady = first.equals(painted) || sameIn(decodePng(first), views.painted, boxes.map((b) => (
    { x0: b.x0 - clip.x, x1: b.x1 - clip.x, y0: b.y0 - clip.y, y1: b.y1 - clip.y })));
  return px;
}

/** Whether two captures are the same inside the given boxes. */
export function sameIn(one, two, boxes) {
  if (one.width !== two.width || one.height !== two.height) return false;
  let area = 0;
  let off = 0;
  let byOne = 0;
  for (const b of boxes) {
    const wide = Math.min(b.x1, one.width) - b.x0;
    for (let y = b.y0; y < Math.min(b.y1, one.height); y++) {
      const from = (y * one.width + b.x0) * one.channels;
      const to = from + wide * one.channels;
      area += wide;
      if (one.data.compare(two.data, from, to, from, to) === 0) continue;
      for (let i = from; i < to; i += one.channels) {
        const d = Math.max(Math.abs(one.data[i] - two.data[i]), Math.abs(one.data[i + 1] - two.data[i + 1]), Math.abs(one.data[i + 2] - two.data[i + 2]));
        if (d > ROUNDING) return false;
        if (d > 1) off++;
        else if (d) byOne++;
      }
    }
  }
  return off <= area * ROUNDED && byOne <= area * DRAWN_ANEW;
}

/**
 * The colour of the text on the screen, worked out from the colour that is seen
 * behind it. A see-through box fades its text and what it paints alike, so the
 * colour behind the text is a faded one already, and the text has to be laid over
 * what it was before that. Null when one see-through box stands in another, or on
 * a picture: then too much of it is a guess.
 */
export function textPainter({ fg, chain }) {
  const paints = (n) => n.image || n.bg[3] > 0.99;
  const found = chain.findIndex(paints);
  const ground = found === -1 ? chain.length : found;
  // Boxes between the text and its background paint nothing: they fade the text alone.
  const own = fg[3] * chain.slice(0, ground).reduce((a, n) => a * n.opacity, 1);
  const faded = chain.flatMap((n, i) => (i >= ground && n.opacity < 0.995 ? [i] : []));
  if (!faded.length) return (bg) => over(fg, own, bg);
  const under = chain.slice(faded[0] + 1).find(paints);
  if (faded.length > 1 || under?.image) return null;
  const { opacity } = chain[faded[0]];
  const page = under ? under.bg : [255, 255, 255];
  const limit = (v) => Math.max(0, Math.min(255, v));
  return (bg) => [0, 1, 2].map((i) => limit(bg[i] + own * opacity * (fg[i] - limit((bg[i] - (1 - opacity) * page[i]) / opacity))));
}

/**
 * Text colour against the background that was painted, read from a capture with
 * the glyphs and one without them. `clip` is where the captures begin.
 *
 * A glyph is what looks different when the letters get another colour, `loud`. The
 * round corner of a field, drawn a shade lighter once no letter is left in it, does
 * not, and neither does a little picture among the letters.
 *
 * Letters that come out paler than their colour are seen a fourth time, in that other
 * colour and with a heavy line around them: `heavy`. Thin ones then show it in full.
 */
export function readPixels({ painted, bare, marked, loud, heavy }, boxes, clip, m) {
  if ([bare, marked, heavy ?? bare].some((img) => painted.width !== img.width || painted.height !== img.height)) {
    return { status: 'unavailable', why: 'the captures differ in size' };
  }

  const ch = painted.channels;
  const glyphs = [];             // { d, i, bgL }
  const lost = [];               // the same, for letters that differ in nothing from what they lie on
  const wide = [];               // all of these points, as they are with the heavy line
  const theirs = loud.every((v, k) => Math.abs(v - m.fg[k]) < OWN_COLOUR);
  let changed = 0;
  let area = 0;
  const seen = new Uint8Array(painted.width * painted.height);
  for (const b of boxes) {
    const xa = Math.max(0, b.x0 - clip.x);
    const xb = Math.min(painted.width, b.x1 - clip.x);
    const ya = Math.max(0, b.y0 - clip.y);
    const yb = Math.min(painted.height, b.y1 - clip.y);
    for (let y = ya; y < yb; y++) {
      for (let x = xa; x < xb; x++) {
        const p = y * painted.width + x;
        if (seen[p]) continue;
        seen[p] = 1;
        area++;
        const i = p * ch;
        const apart = (one, two) => Math.max(
          Math.abs(one.data[i] - two.data[i]),
          Math.abs(one.data[i + 1] - two.data[i + 1]),
          Math.abs(one.data[i + 2] - two.data[i + 2]),
        );
        const d = apart(painted, bare);
        const ink = apart(marked, bare);
        if (d >= GLYPH_DIFF_MIN) changed++;
        if (ink < EDGE_MIN || (!theirs && apart(marked, painted) <= ROUNDING)) continue;
        if (heavy) wide.push({ d: apart(heavy, bare), i });
        const list = d >= GLYPH_DIFF_MIN ? glyphs : ink >= INK_MIN ? lost : null;
        list?.push({ d, i, bgL: luminance([bare.data[i], bare.data[i + 1], bare.data[i + 2]]) });
      }
    }
  }
  const seenOnly = glyphs.length;
  if (seenOnly < 6) {
    if (lost.length < 6) return { status: 'no-glyphs', why: m.empty ? 'nothing is written in the field' : 'no painted text was found (covered or transparent)' };
    const { i } = lost.sort((a, b) => a.bgL - b.bgL)[lost.length >> 1];
    return { status: 'no-glyphs', alike: [bare.data[i], bare.data[i + 1], bare.data[i + 2]], why: 'the text has the colour of what it lies on' };
  }
  // A few such points are the soft edges of letters that can be seen.
  if (lost.length > seenOnly * 0.02) glyphs.push(...lost);
  if (changed / area > 0.75) return { status: 'unavailable', why: 'the area behind the text keeps changing (animation or video)' };

  const colourAt = (img, i) => [img.data[i], img.data[i + 1], img.data[i + 2]];
  const byL = [...glyphs].sort((a, b) => a.bgL - b.bgL);
  const trim = Math.floor(byL.length * 0.005);
  const dark = colourAt(bare, byL[trim].i);
  const light = colourAt(bare, byL[byL.length - 1 - trim].i);
  const mid = colourAt(bare, byL[byL.length >> 1].i);
  const uniform = contrastRatio(light, dark) < UNIFORM_MAX;

  if (m.pattern) return { status: 'unavailable', why: 'the text is filled with a gradient or a pattern' };
  // Glyph colour = computed colour laid over the background that was actually
  // painted. Antialiasing makes raw glyph pixels unreliable at 1x, so they are
  // only used to check that this prediction matches what is on screen.
  const textOn = textPainter(m);
  if (!textOn) return { status: 'unavailable', why: 'one see-through box stands in another, so the colour of the text is a guess' };
  const ratios = [dark, mid, light].map((bg) => contrastRatio(textOn(bg), bg));
  let ratioMin = Math.min(...ratios);
  const ratioMax = Math.max(...ratios);
  let failing = 0;               // share of the glyph pixels whose background is too close to the text
  if (!uniform) {
    const lf = luminance(textOn(mid));
    if (lf >= luminance(dark) && lf <= luminance(light)) ratioMin = 1;
    const required = requiredRatio(m.fontSize, m.fontWeight);
    failing = glyphs.filter((g) => {
      const bg = colourAt(bare, g.i);
      return contrastRatio(textOn(bg), bg) < required;
    }).length / glyphs.length;
  }

  // How far the strongest points have gone from what lies behind them towards the colour they should have, and how far off that way.
  const reach = (points, img, colourOn) => {
    const strongest = [...points].sort((a, b) => b.d - a.d).slice(0, Math.max(3, Math.ceil(points.length * 0.05)));
    const avg = (from) => [0, 1, 2].map((k) => strongest.reduce((s, g) => s + from.data[g.i + k], 0) / strongest.length);
    const seen = avg(img);
    const ground = avg(bare);
    const want = colourOn(ground).map((v, k) => v - ground[k]);
    const got = seen.map((v, k) => v - ground[k]);
    const whole = Math.hypot(...want);
    const t = (got[0] * want[0] + got[1] * want[1] + got[2] * want[2]) / (whole * whole);
    return { seen, whole, t, off: Math.hypot(...got.map((v, k) => v - t * want[k])), gone: Math.hypot(...got) };
  };
  const { seen: seenText, whole, t, off, gone } = reach(glyphs, painted, textOn);
  const tooClose = whole < 14;   // text and ground differ so little that nothing more can be told
  const consistent = tooClose ? gone < 40 : t >= 0.3 && t <= 1.1 && off <= 32;
  let share = tooClose ? 1 : t;  // how much of its colour the text is painted with
  if (heavy && share < PALE) share = Math.max(share, reach(wide, heavy, textPainter({ ...m, fg: [...loud, m.fade ?? 1] })).t);

  return {
    status: 'ok',
    uniform,
    consistent,
    share,
    failing,
    ratioMin,
    ratioMax,
    ratio: contrastRatio(textOn(mid), mid),
    fg: textOn(mid),
    bg: mid,
    bgDark: dark,
    bgLight: light,
    seenText,
    samples: glyphs.length,
  };
}

/** Whether letters look paler than their colour: under a veil, or because they are thin. */
const isPale = (px) => px.status === 'ok' && px.consistent && px.share < PALE;

/* ---------- putting the two together ---------- */

function axeSummary(data) {
  if (!data || typeof data.contrastRatio !== 'number') return null;
  return { ratio: data.contrastRatio, text: data.fgColor || null, background: data.bgColor || null };
}

/**
 * `undecided` says axe itself gave no verdict: then only a complete measurement
 * makes a violation. Where axe reported one, computed styles that agree suffice.
 */
export function decide(axeData, m, style, px, undecided) {
  const required = requiredRatio(m.fontSize, m.fontWeight);
  const painted = px.status === 'ok';
  const rec = {
    outcome: null,
    method: null,
    ratio: null,
    required,
    text: null,
    background: null,
    font: `${Math.round(m.fontSize * 10) / 10}px${m.fontWeight >= 700 ? ' bold' : ''}${m.hint ? ', placeholder' : ''}`,
    axe: axeSummary(axeData),
    computed: style.ok
      ? { ratio: Number(fmt(style.ratio)), text: hex(style.fg), background: hex(style.bg), backgroundFrom: style.backgroundFrom }
      : { undetermined: style.why },
    ...(m.textShadow && { shadow: true }),
    pixels: painted
      ? {
        ratio: px.uniform ? Number(fmt(px.ratio)) : [Number(fmt(px.ratioMin)), Number(fmt(px.ratioMax))],
        text: hex(px.fg),
        background: px.uniform ? hex(px.bg) : [hex(px.bgDark), hex(px.bgLight)],
        textAsPainted: hex(px.seenText),
        samples: px.samples,
        steady: px.steady,
        ...(px.uniform ? {} : { shareTooLow: Number(px.failing.toFixed(3)) }),
        ...(px.uncovered ? { layersHiddenForCapture: px.uncovered } : {}),
      }
      : { unavailable: px.why, ...(px.alike && { alike: hex(px.alike) }) },
    reason: null,
  };

  const set = (outcome, method, ratio, textC, bgC, reason = null) => {
    Object.assign(rec, { outcome, method, ratio: ratio === null ? null : Number(fmt(ratio)), text: textC, background: bgC, reason });
  };
  const BOTH = 'computed styles + rendered pixels';
  const styleFails = style.ratio < required;
  const pxFails = painted && px.ratioMax < required;
  const pxPasses = painted && px.ratioMin >= required;
  const span = painted && !px.uniform
    ? `the background behind the text is not one colour (${hex(px.bgDark)} to ${hex(px.bgLight)}), so contrast runs from ${fmt(px.ratioMin)}:1 to ${fmt(px.ratioMax)}:1`
    : null;

  const elsewhere = style.ok
    ? `computed styles name another background (${hex(style.bg)}, from ${style.backgroundFrom}), which is not the one painted behind the text` : null;

  // Letters paler than their colour lie under something see-through. That they pass there says nothing.
  if (painted && (!px.consistent || (px.share < PALE && !pxFails))) {
    set('ambiguous', 'rendered pixels', null, null, hex(px.bg),
      `the text as painted (${hex(px.seenText)}) does not match its computed colour (${hex(px.fg)})`);
  } else if (painted && style.ok && px.uniform && styleFails === pxFails && pxFails !== pxPasses) {
    const outcome = pxFails ? 'confirmed' : 'cleared';
    if ([0, 1, 2].every((k) => Math.abs(style.bg[k] - px.bg[k]) <= OTHER_GROUND)) set(outcome, BOTH, style.ratio, hex(style.fg), hex(style.bg));
    else set(outcome, 'rendered pixels', px.ratio, hex(px.fg), hex(px.bg), elsewhere);
  } else if (painted && !px.steady) {
    set('ambiguous', 'rendered pixels', null, hex(px.fg), null,
      `what is behind the text keeps moving; ${px.looks ? `over ${px.looks} looks contrast ran` : 'in the last capture contrast runs'} from ${fmt(px.ratioMin)}:1 to ${fmt(px.ratioMax)}:1`);
  } else if (painted && pxPasses) {
    // Every glyph pixel stands out enough from what is really behind it.
    const why = elsewhere ?? `computed styles cannot name the background (${style.why})`;
    set('cleared', 'rendered pixels', px.uniform ? px.ratio : px.ratioMin, hex(px.fg), px.uniform ? hex(px.bg) : null,
      span ? `${span}, passing over every part of it` : why);
  } else if (painted && pxFails && !style.ok && style.backgroundOnly) {
    set('confirmed', 'rendered pixels', px.uniform ? px.ratio : px.ratioMax, hex(px.fg), px.uniform ? hex(px.bg) : null,
      span ? `${span}, failing over every part of it` : `computed styles cannot name the background (${style.why})`);
  } else if (painted && span) {
    set('ambiguous', 'rendered pixels', null, hex(px.fg), null,
      `${span}${pxFails ? ', failing over every part of it' : `; ${Math.max(1, Math.round(px.failing * 100))}% of the text lies on a part that is too close`}`);
  } else if (painted && !pxFails) {
    set('ambiguous', BOTH, null, hex(px.fg), null,
      `what lies behind the text is not quite one colour: contrast runs from ${fmt(px.ratioMin)}:1 to ${fmt(px.ratioMax)}:1, and the limit lies between`);
  } else if (painted && style.ok && m.between) {
    set('confirmed', 'rendered pixels', px.ratio, hex(px.fg), hex(px.bg),
      `computed styles name another background (${hex(style.bg)}, from ${style.backgroundFrom}): ${m.between} lies between it and the text`);
  } else if (painted && style.ok) {
    set('ambiguous', BOTH, null, null, null,
      `the two measurements disagree: computed styles ${fmt(style.ratio)}:1 (${hex(style.fg)} on ${hex(style.bg)}), rendered pixels ${fmt(px.ratio)}:1 (${hex(px.fg)} on ${hex(px.bg)})`);
  } else if (painted) {
    set('ambiguous', 'rendered pixels', null, hex(px.fg), hex(px.bg),
      `computed styles cannot settle it (${style.why}); rendered pixels give ${fmt(px.ratio)}:1`);
  } else if (m.empty && px.status === 'no-glyphs' && style.ok && !styleFails && !m.between) {
    set('cleared', 'computed styles', style.ratio, hex(style.fg), hex(style.bg), 'nothing is written in the field yet');
  } else if (style.ok && styleFails && !undecided) {
    set('confirmed', 'computed styles', style.ratio, hex(style.fg), hex(style.bg), `pixel check unavailable: ${px.why}`);
  } else if (style.ok) {
    set('ambiguous', 'computed styles', null, hex(style.fg), hex(style.bg),
      `computed styles give ${fmt(style.ratio)}:1, which ${styleFails ? 'fails' : 'passes'}, but it could not be checked on rendered pixels: ${px.why}`);
  } else {
    set('ambiguous', 'none', null, null, null, `computed styles cannot settle it (${style.why}) and ${px.why}`);
  }

  // A star, a tick, an arrow, the mark between two links: 1.4.3 is about words, and what is there for looks alone is exempt.
  if (rec.outcome === 'confirmed' && m.sign) {
    rec.sign = true;
    set('ambiguous', rec.method, null, rec.text, rec.background,
      `it has ${fmt(rec.ratio)}:1${rec.background ? ` (${rec.text} on ${rec.background})` : ''}, but it is a sign and no word. 1.4.3 is about words; where a sign tells something that no words beside it say, it needs 3:1 (1.4.11)`);
  } else if (rec.outcome === 'confirmed' && m.logo) {
    set('ambiguous', rec.method, null, rec.text, rec.background,
      `it stands out by ${fmt(rec.ratio)}:1 and looks like the name in a logo, for which 1.4.3 sets no limit`);
  }

  rec.summary = summarize(rec);
  return rec;
}

function summarize(rec) {
  const axe = rec.axe?.ratio && rec.axe.background
    ? ` axe-core measured ${rec.axe.ratio}:1 (${rec.axe.text} on ${rec.axe.background}).` : '';
  const hidden = rec.pixels?.layersHiddenForCapture
    ? ` ${rec.pixels.layersHiddenForCapture.join(', ')} covered the text and was hidden for the capture.` : '';
  const measured = () => `${rec.background ? `${rec.text} on ${rec.background}` : rec.text}, ${rec.font}. `
    + `Measured from ${rec.method}${rec.reason ? `: ${rec.reason}` : ''}.${hidden}${axe}`;
  switch (rec.outcome) {
    case 'confirmed': return `${fmt(rec.ratio)}:1, needs ${rec.required}:1 - ${measured()}`;
    case 'cleared': return `passes at ${fmt(rec.ratio)}:1, needs ${rec.required}:1 - ${measured()}`;
    case 'ambiguous': return `needs ${rec.required}:1 (${rec.font}): ${rec.reason}.${hidden}${axe}`;
    default: return `not measured again: ${rec.reason}.`;
  }
}

function notVerified(reason, axeData) {
  const rec = {
    outcome: 'not-verified', method: 'none', ratio: null, required: null, text: null, background: null,
    axe: axeSummary(axeData), computed: null, pixels: null, reason,
  };
  rec.summary = summarize(rec);
  return rec;
}

async function queryPart(frame, part) {
  const handle = Array.isArray(part)
    ? await frame.evaluateHandle((sels) => {
      let root = document;
      let el = null;
      for (const s of sels) {
        el = root.querySelector(s);
        if (!el) return null;
        root = el.shadowRoot || el;
      }
      return el;
    }, part)
    : await frame.evaluateHandle((s) => document.querySelector(s), part);
  const el = handle.asElement();
  if (!el) await handle.dispose().catch(() => {});
  return el;
}

/**
 * The element an axe finding is about: the one axe saw where it can be handed
 * over, otherwise by its path - one selector per frame, a nested array per
 * shadow root.
 */
export async function elementOf(page, { axeRef, axeTarget }) {
  if (axeRef !== null) {
    const held = await page.evaluateHandle((i) => {
      const el = window.__wcagAxeNodes?.[i];
      return el?.isConnected ? el : null;
    }, axeRef);
    const el = held.asElement();
    if (el) return el;
    await held.dispose().catch(() => {});
  }
  if (!axeTarget?.length) return null;
  let frame = page.mainFrame();
  let handle = null;
  for (let i = 0; i < axeTarget.length; i++) {
    handle = await queryPart(frame, axeTarget[i]);
    if (!handle) return null;
    if (i < axeTarget.length - 1) {
      frame = await handle.contentFrame();
      await handle.dispose().catch(() => {});
      if (!frame) return null;
    }
  }
  return handle;
}

const nextFrames = (page) => page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))));

/** Scrolls to an element and lets it come to rest. */
export const goTo = (handle) => handle.evaluate(inPageReveal, POSITIONS[0]);

/** How much of an element is left by the opacity of its parents and its own. */
const opacityOf = (m) => m.chain.reduce((all, c) => all * c.opacity, 1);

/** The contrast of one element, both ways. `positions`: where in the window to look at it; null leaves the page as it stands. */
export async function contrastNow(page, handle, { positions = POSITIONS, axeData = null, undecided = true } = {}) {
  const at = await lookAt(page, handle, positions);
  const rec = decide(axeData, at.m, styleContrast(at.m), at.px, undecided);
  for (const frac of at.m.travels && positions.length > 1 && ['confirmed', 'cleared'].includes(rec.outcome) ? positions.slice(1) : []) {
    const { m, px } = await lookAt(page, handle, [frac]);
    const other = decide(axeData, m, styleContrast(m), px, undecided);
    if (other.outcome === 'ambiguous') return other;
    if (other.outcome !== rec.outcome) {
      Object.assign(rec, {
        outcome: 'ambiguous',
        ratio: null,
        background: null,
        reason: `the words pass over a picture that stays while the page scrolls: ${fmt(rec.ratio)}:1 at one height of the window, ${fmt(other.ratio)}:1 at another`,
      });
      rec.summary = summarize(rec);
      return rec;
    }
  }
  if (rec.outcome === 'cleared' || positions[0] === null || opacityOf(at.m) > 0.99) return rec;
  // It is see-through. Where that comes from the scrolling, the text counts as it is where one sees it best.
  let best = { frac: null, opacity: opacityOf(at.m) + 0.02 };
  for (const frac of [COMES_IN, PAST_MIDDLE]) {
    await handle.evaluate(inPageReveal, frac);
    const opacity = opacityOf(await handle.evaluate(inPageMeasure));
    if (opacity > best.opacity) best = { frac, opacity };
  }
  // The controls of a film that fade when nobody touches it, for one: there is nothing to measure now.
  if (best.opacity < UNSEEN) return notVerified('the text has become transparent since the rules ran', axeData);
  if (best.frac === null) return rec;
  const { m, px } = await lookAt(page, handle, [best.frac]);
  return decide(axeData, m, styleContrast(m), px, undecided);
}

async function lookAt(page, handle, positions) {
  const inMainFrame = (await handle.ownerFrame()) === page.mainFrame();
  let m;
  let px;
  let firstTop = null;
  let looks = 0;
  for (const frac of positions) {
    if (frac !== null) await handle.evaluate(inPageReveal, frac);
    const seen = [];
    for (;;) {
      m = await handle.evaluate(inPageMeasure);
      let offset = { x: 0, y: 0 };
      if (!inMainFrame) {
        const box = await handle.boundingBox();
        if (!box) { px = { status: 'unavailable', why: 'the element has no box in the page' }; break; }
        offset = { x: box.x - m.own.x, y: box.y - m.own.y };
      }
      // A floating layer over the text hides it or dims it, and says nothing about its contrast.
      try {
        const layers = inMainFrame ? await handle.evaluate(inPageUncover) : [];
        if (layers.length) await nextFrames(page);
        px = await pixelContrast(page, handle, m, offset);
        if (layers.length) px.uncovered = layers;
      } finally {
        if (inMainFrame) await page.evaluate(inPageRestoreLayers).catch(() => {});
      }
      // Something was still moving: give it time and look again.
      if (px.steady !== false) break;
      if (px.status === 'ok' && px.consistent) seen.push(px);
      if (++looks >= LOOKS) {
        if (seen.length === LOOKS) px = widest(seen);
        break;
      }
      await page.waitForTimeout(500 * looks);
    }

    if (px.status !== 'no-glyphs') break;
    // The element did not move: it is fixed, or the page cannot scroll further.
    if (firstTop !== null && Math.abs(firstTop - m.own.y) < 1) break;
    firstTop = m.own.y;
  }
  return { m, px };
}

async function verifyOne(page, finding, undecided) {
  const handle = await elementOf(page, finding);
  if (!handle) return notVerified('the element is no longer on the page', finding.axeData);
  try {
    return await contrastNow(page, handle, { axeData: finding.axeData, undecided });
  } finally {
    await handle.dispose().catch(() => {});
  }
}

/* ---------- many at once ---------- */

/* Scroll so that a part of the page is in the middle, or stay at the top where all of it is seen there, and let it rest. */
async function inPageGoTo({ from, to, els }) {
  const frames = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
  window.scrollTo({ left: 0, top: to <= window.innerHeight ? 0 : (from + to - window.innerHeight) / 2, behavior: 'instant' });
  await frames();
  const until = performance.now() + 1500;
  const moving = () => document.getAnimations().some((a) => {
    const t = a.effect && a.effect.target;
    return a.playState === 'running' && t && a.timeline instanceof DocumentTimeline && a.effect.getComputedTiming().endTime !== Infinity
      && els.some((el) => t.contains(el));
  });
  while (moving() && performance.now() < until) await new Promise((res) => setTimeout(res, 50));
  await frames();
}

/** Whether two texts lie in one place. More than rounding, or lines set close would count. */
const meet = (a, b) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 2 && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 2;

/** What the window shows, twice, once more without the letters of the group, and with those in a colour that stands out where they are. */
async function lookAtWindow(page, group) {
  const selectors = group.map((item) => item.f.axeTarget[0]);
  const boxes = group.flatMap((item) => item.boxes);
  const first = decodePng(await shoot(page));
  await page.waitForTimeout(REST_MS);
  const painted = decodePng(await shoot(page));
  try {
    await page.evaluate(inPageGlyphsOf, { selectors, colour: 'transparent' });
    const bare = decodePng(await shoot(page));
    const loud = signalFor(bare, boxes);
    await page.evaluate(inPageGlyphsOf, { selectors, colour: hex(loud) });
    const views = { first, painted, bare, marked: decodePng(await shoot(page)), loud };
    if (group.some((item) => item.boxes.length && isPale(readPixels(views, item.boxes, { x: 0, y: 0 }, item.m)))) {
      await page.evaluate(inPageGlyphsOf, { selectors, colour: hex(loud), line: HEAVY });
      views.heavy = decodePng(await shoot(page));
    }
    return views;
  } finally {
    await page.evaluate(inPageGlyphsOf, {}).catch(() => {});
  }
}

/** Several looks at text over a background that never rests, as one: the widest range seen. */
function widest(looks) {
  // The words themselves change, as in a hint that is typed anew all the time. What they lie on does not.
  const [one] = looks;
  if (looks.every((l) => l.uniform && [...l.bg, ...l.fg].every((v, i) => Math.abs(v - [...one.bg, ...one.fg][i]) <= 2))) return { ...one, steady: true };
  const low = looks.reduce((a, b) => (b.ratioMin < a.ratioMin ? b : a));
  const high = looks.reduce((a, b) => (b.ratioMax > a.ratioMax ? b : a));
  return {
    ...low,
    uniform: false,
    looks: looks.length,
    ratioMax: high.ratioMax,
    failing: Math.max(...looks.map((l) => l.failing)),
    bgDark: looks.reduce((a, b) => (luminance(b.bgDark) < luminance(a) ? b.bgDark : a), low.bgDark),
    bgLight: looks.reduce((a, b) => (luminance(b.bgLight) > luminance(a) ? b.bgLight : a), low.bgLight),
  };
}

/**
 * The plain cases, a windowful at a time: four or five captures for all the text in view
 * instead of as many for every element. Returns the records of those it settles, and
 * of those over a background that does not rest. Everything else - text under a floating
 * layer or where another one lies, text that does not look as its styles say - is left to
 * verifyOne, which takes its time.
 */
async function settlePlain(page, findings, undecided, deadline) {
  const settled = new Map();
  const items = [];
  for (const f of findings) {
    if (f.axeTarget?.length !== 1 || Array.isArray(f.axeTarget[0])) continue;   // in a frame or a shadow root
    const handle = await elementOf(page, f);
    if (handle) items.push({ f, handle, looks: [] });
  }
  const all = [...items];
  try {
    const tops = await page.evaluate((els) => els.map((el) => {
      const r = el.getBoundingClientRect();
      return { top: r.top + window.scrollY, bottom: r.bottom + window.scrollY };
    }), items.map((i) => i.handle));
    items.forEach((item, i) => Object.assign(item, tops[i]));
    items.sort((a, b) => a.top - b.top);

    // What the page opens with is looked at as it opens, and never together with what lies further down.
    const height = page.viewportSize()?.height ?? 800;
    const opens = items.filter((i) => i.bottom <= height);
    const below = items.filter((i) => i.bottom > height);
    while (opens.length + below.length && Date.now() < deadline) {
      let group = opens.splice(0);
      if (!group.length) {
        group = [below.shift()];
        while (below.length && below[0].bottom - group[0].top <= height * 0.7) group.push(below.shift());
      }
      const from = group[0].top;
      await page.evaluate(inPageGoTo, { from, to: Math.max(...group.map((g) => g.bottom)), els: group.map((g) => g.handle) });

      for (let look = 1; group.length && look <= LOOKS; look++) {
        if (look > 1) await page.waitForTimeout(500 * (look - 1));
        for (const item of group) {
          item.m = await item.handle.evaluate(inPageMeasure);
          const plain = item.m.rendered && !(await item.handle.evaluate(inPageUncover, false)).length;
          item.boxes = plain ? boxesOf(page, item.m) : [];
        }
        // Two of them in one place: a picture does not say whose letters are whose.
        const mixed = group.filter((one) => group.some((other) => other !== one && one.boxes.some((a) => other.boxes.some((b) => meet(a, b)))));
        for (const item of mixed) item.boxes = [];
        const { first, ...views } = await lookAtWindow(page, group);
        group = group.filter((item) => {
          const { f, m, boxes } = item;
          if (!boxes.length) return false;
          const steady = sameIn(first, views.painted, boxes);
          const px = { ...readPixels(views, boxes, { x: 0, y: 0 }, m), steady };
          if (px.status === 'ok' && px.consistent) {
            const rec = decide(f.axeData, m, styleContrast(m), px, undecided(f));
            // One that fails while it is see-through is looked at once more, at another place.
            if ((rec.outcome === 'confirmed' || rec.sign) && opacityOf(m) <= 0.99) return false;
            // One height of the window does not settle what passes over a picture that stays.
            if (m.travels) return false;
            if (['confirmed', 'cleared'].includes(rec.outcome) || rec.sign) { settled.set(f, rec); return false; }
            if (!steady) item.looks.push(px);
          }
          return !steady;
        });
      }
      for (const { f, m, looks } of group) {
        if (looks.length === LOOKS) settled.set(f, decide(f.axeData, m, styleContrast(m), widest(looks), undecided(f)));
      }
    }
  } finally {
    for (const { handle } of all) handle.dispose().catch(() => {});
  }
  return settled;
}

/* ---------- findings ---------- */

function apply(finding, rec, undecided) {
  finding.verification = rec;
  const mine = finding.source === 'extra';
  if (rec.outcome === 'confirmed') {
    Object.assign(finding, { bucket: 'violation', class: 'report', severity: SEVERITY_FROM_IMPACT[finding.impact] || 'P1' });
    finding.detail = `Contrast ${rec.summary}${mine ? ` ${finding.note}` : undecided ? ' axe-core left this one undecided.' : ''}`;
  } else if (rec.outcome === 'cleared') {
    // Out of the violations in the raw record too, so that a consumer counting
    // `bucket === 'violation'` does not count what the re-check dropped.
    Object.assign(finding, { bucket: 'cleared', class: 'cleared', severity: null });
    finding.detail = `Not a violation: ${rec.summary}`;
  } else if (rec.outcome === 'ambiguous') {
    // Same bucket as axe's own "incomplete": a human decides, it is never a violation.
    Object.assign(finding, { bucket: 'incomplete', class: 'flag', severity: null });
    finding.detail = `Not settled, ${rec.summary}${mine ? ` ${finding.note}` : ''}`;
  } else {
    Object.assign(finding, { bucket: 'incomplete', class: 'flag', severity: null });
    finding.detail = `${mine ? finding.note : `${finding.detail}.`} Not measured${mine ? '' : ' again'}: ${rec.reason}.`;
  }
  if (mine) finding.note = finding.detail;
}

/**
 * Measure every color-contrast entry among `findings` that is a violation or
 * undecided, axe-core's and those of overlooked.mjs (one viewport's worth, the page
 * still open in that viewport), and rewrite each in place.
 */
export async function verifyContrastFindings(page, findings) {
  const targets = findings.filter((f) => f.id === 'color-contrast' && ['violation', 'incomplete'].includes(f.bucket));
  const tally = { checked: 0, confirmed: 0, cleared: 0, ambiguous: 0, 'not-verified': 0 };
  if (!targets.length) return tally;
  const undecided = (f) => f.bucket === 'incomplete';
  // Violations first: if time runs out, it runs out on what axe did not call wrong.
  targets.sort((a, b) => undecided(a) - undecided(b));
  const deadline = Date.now() + PAGE_BUDGET_MS;

  const plain = await settlePlain(page, targets.slice(0, MAX_ELEMENTS), undecided, deadline).catch(() => new Map());
  for (const f of targets) {
    let rec = plain.get(f);
    if (rec) {
      // settled above
    } else if (tally.checked >= MAX_ELEMENTS) {
      rec = notVerified(`more than ${MAX_ELEMENTS} contrast findings on this page`, f.axeData);
    } else if (Date.now() > deadline) {
      rec = notVerified('the time allowed for re-checks on this page ran out', f.axeData);
    } else {
      const work = verifyOne(page, f, undecided(f));
      let timer;
      const timeout = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('timed out')), ELEMENT_TIMEOUT_MS); });
      try {
        rec = await Promise.race([work, timeout]);
      } catch (err) {
        rec = notVerified(`re-check failed (${String(err.message).split('\n')[0]})`, f.axeData);
        // Let the abandoned attempt put the page back before the next element.
        await Promise.race([work.catch(() => {}), new Promise((res) => setTimeout(res, 4000))]);
      } finally {
        clearTimeout(timer);
      }
    }
    tally.checked++;
    tally[rec.outcome]++;
    apply(f, rec, undecided(f));
  }
  await page.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: 'instant' })).catch(() => {});
  return tally;
}
