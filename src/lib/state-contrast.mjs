// The words on links and buttons while the pointer is on them and while they have
// keyboard focus. axe-core and the re-check read the page at rest; the colours of
// these states come from rules of their own, often written for another background.
//
// 1. One link or button of every kind stands for all that are styled like it.
// 2. The browser is told to style it as if the pointer were on it, or as if it had
//    focus. No event reaches the page, nothing scrolls, and only styles are read.
// 3. What comes out too weak there, or stands on something no style names, is
//    measured the way all contrast is (contrast-verify.mjs).
// 4. What fails, and does not fail at rest as well, is done for real: the pointer is
//    moved onto it, or it takes focus, and it is measured once more. Nothing is
//    pressed.
// Words that get the colour of what they lie on fail like any other. Words that are
// taken away, by opacity or by a second label that rolls in, are not asked about.
// Words that are too weak in part only, over a gradient for example, are for review.
//
// state-contrast (report, 1.4.3)              fails there too
// state-contrast-unconfirmed (flag, 1.4.3)    the pointer or the focus did not get there

import { contrastNow, contrastRatio, goTo, inPageMeasure, requiredRatio, styleContrast } from './contrast-verify.mjs';
import { worldOf } from './world.mjs';

const MOST_KINDS = 60;
const MOST_MEASURED = 24;
const BUDGET_MS = 45000;
const SHOW_MS = 300;

// What the browser sets on the control itself, and on everything around it.
const STATES = {
  pointer: { self: ['hover'], around: ['hover'], says: 'under the pointer' },
  focus: { self: ['focus', 'focus-visible', 'focus-within'], around: ['focus-within'], says: 'with keyboard focus' },
};

/* Serialized into the page. One link or button of every kind, and the words in it. */
function gatherKinds(most) {
  const u = window.__wcagChecks.util;
  const up = (n) => n.parentElement || n.getRootNode().host || null;
  const seen = (n) => {
    const r = n.getBoundingClientRect();
    return r.width >= 4 && r.height >= 4 && n.checkVisibility({ visibilityProperty: true, opacityProperty: true });
  };
  // An arrow or a cross is a sign and no word. It must not stand for the buttons with words that look like it.
  const hasWords = (n) => (n.localName === 'input' ? /^(submit|button|reset)$/.test(n.type) && /[\p{L}\p{N}]/u.test(n.value)
    : !/^(script|style|title|desc)$/.test(n.localName) && [...n.childNodes].some((c) => c.nodeType === 3 && /[\p{L}\p{N}]/u.test(c.nodeValue)));
  const look = (n) => { const c = getComputedStyle(n); return [c.color, c.fontSize, c.fontWeight, c.backgroundColor, c.backgroundImage].join(); };
  // An id that a rule for one of these states names sets a control apart from others that look like it at rest.
  const named = new Set();
  const read = (rules, outer) => {
    for (const rule of rules) {
      const said = `${outer} ${rule.selectorText ?? ''}`;
      if (rule.selectorText && /:(?:hover|focus)/.test(said)) for (const [, id] of said.matchAll(/#([\w-]+)/g)) named.add(id);
      if (rule.cssRules?.length) read(rule.cssRules, said);
    }
  };
  for (const sheet of [...document.styleSheets, ...document.adoptedStyleSheets]) {
    try { read(sheet.cssRules, ''); } catch { /* a sheet from another site keeps its rules to itself */ }
  }
  const nodes = [];
  const places = new Map();
  const place = (n) => { if (!places.has(n)) places.set(n, nodes.push(n) - 1); return places.get(n); };

  const kinds = new Map();
  for (const el of u.tabStops()) {
    if (!/^(a|button|summary|input)$/.test(el.localName) && !/^(button|link|tab|menuitem)$/.test(el.getAttribute('role') ?? '')) continue;
    if (el.matches('[aria-disabled="true"]') || !seen(el) || u.hiddenState(el)) continue;
    const texts = [el, ...el.querySelectorAll('*')].filter(hasWords).filter((n) => {
      for (let p = n; p !== el; p = p.parentElement) if (!seen(p)) return false;
      return true;
    }).slice(0, 4);
    if (!texts.length) continue;
    const path = [];
    for (let n = el; n && path.length < 12; n = up(n)) {
      const id = n.getAttribute('id');
      path.push(`${n.localName}.${[...n.classList].sort().join('.')}${named.has(id) ? `#${id}` : ''}`);
    }
    let ground = el;
    while (up(ground) && /, 0\)$/.test(getComputedStyle(ground).backgroundColor) && getComputedStyle(ground).backgroundImage === 'none') ground = up(ground);
    const key = [...path, look(ground), ...texts.map(look)].join(' ');
    const known = kinds.get(key);
    if (known) known.count++; else kinds.set(key, { el, texts, count: 1 });
  }
  const all = [...kinds.values()];
  window.__wcagStates = { kinds: all.slice(0, most), nodes };
  return {
    left: Math.max(0, all.length - most),
    kinds: window.__wcagStates.kinds.map(({ el, texts, count }) => {
      const around = [];
      for (let n = up(el); n; n = up(n)) around.push(place(n));
      return { self: place(el), around, texts: texts.length, count, selector: u.cssPath(el), html: u.snippet(el) };
    }),
  };
}

/* Serialized into the page. No change of style takes time while this is on. */
function holdStill(on) {
  const s = window.__wcagStates;
  if (on) {
    s.sheet = new CSSStyleSheet();
    s.sheet.replaceSync('*, *::before, *::after { transition: none !important; }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, s.sheet];
  } else if (s?.sheet) {
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((x) => x !== s.sheet);
    delete window.__wcagStates;
  }
}

/*
 * Serialized into the page. What is painted around the words and is not in the
 * measurement: pseudo-elements, boxes inside the control, which picture stands behind.
 */
function lookOf(i) {
  const { el, texts } = window.__wcagStates.kinds[i];
  const out = [];
  for (let n = el; n; n = n.parentElement || n.getRootNode().host) {
    const { backgroundImage } = getComputedStyle(n);
    if (backgroundImage !== 'none') out.push(backgroundImage);
  }
  const take = (n, pseudo) => {
    const c = getComputedStyle(n, pseudo);
    if (pseudo && /^(none|normal)$/.test(c.content)) return;
    // A line under the words is no background.
    if ((/, 0\)$/.test(c.backgroundColor) && c.backgroundImage === 'none') || parseFloat(c.height) <= 4) return;
    out.push([c.backgroundColor, c.backgroundImage, c.backgroundPosition, c.backgroundSize, c.opacity, c.visibility, c.transform, c.clipPath,
      c.width, c.height, c.top, c.left, c.zIndex, c.filter].join(' '));
  };
  for (const n of [el.parentElement, el, ...[...el.querySelectorAll('*')].slice(0, 40)].filter(Boolean)) {
    if (n !== el && n !== el.parentElement && !texts.some((t) => n.contains(t))) take(n, null);
    take(n, '::before');
    take(n, '::after');
  }
  return out.join('\n');
}

/* Serialized into the page. A point where a pointer would really be on the control, or null. */
function pointOn(i) {
  const { el } = window.__wcagStates.kinds[i];
  for (const r of el.getClientRects()) {
    for (const [fx, fy] of [[0.5, 0.5], [0.25, 0.5], [0.75, 0.5], [0.5, 0.25], [0.5, 0.75]]) {
      const at = { x: r.left + r.width * fx, y: r.top + r.height * fy };
      const top = window.__wcagChecks.util.topAt(at.x, at.y);
      if (top && (top === el || el.contains(top))) return at;
    }
  }
  return null;
}

/** Puts one control, and nothing else on the page, into a state; null lets go of all. Only what differs from the call before is sent. */
async function stateSetter(page, cdp, kinds) {
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  await cdp.send('DOM.getDocument', { depth: 0 });
  const { contextId } = await worldOf(page.mainFrame());
  const { result } = await cdp.send('Runtime.evaluate', { expression: 'window.__wcagStates.nodes', contextId });
  const listed = await cdp.send('Runtime.getProperties', { objectId: result.objectId, ownProperties: true });
  const ids = await Promise.all(listed.result.filter((p) => /^\d+$/.test(p.name))
    .map(async (p) => (await cdp.send('DOM.requestNode', { objectId: p.value.objectId })).nodeId));
  const set = new Map();
  return async (i, state) => {
    const want = new Map(i === null ? [] : [...kinds[i].around.map((n) => [ids[n], STATES[state].around]), [ids[kinds[i].self], STATES[state].self]]);
    const jobs = [];
    // An element that has left the page meanwhile has no state any more.
    const send = (nodeId, forcedPseudoClasses) => jobs.push(cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses }).catch(() => {}));
    for (const nodeId of [...set.keys()]) if (!want.has(nodeId)) { set.delete(nodeId); send(nodeId, []); }
    for (const [nodeId, classes] of want) if (set.get(nodeId) !== classes) { set.set(nodeId, classes); send(nodeId, classes); }
    await Promise.all(jobs);
  };
}

const colours = ({ fg, chain }) => JSON.stringify([fg, chain.map(({ bg, image, opacity, filter, blend }) => [bg, image, opacity, filter, blend])]);

const shows = ({ fg, chain }) => fg[3] * chain.reduce((a, n) => a * n.opacity, 1);

/** Whether a state may leave the words too weak, by all that styles can tell. */
export function mayFail(rest, now) {
  // Words that go away are not hard to read.
  if (shows(now.m) < 0.1) return false;
  const elsewhere = rest.around !== now.around;
  if (!elsewhere && colours(rest.m) === colours(now.m)) return false;
  const style = styleContrast(now.m);
  return elsewhere || !style.ok || style.ratio < requiredRatio(now.m.fontSize, now.m.fontWeight);
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/**
 * The verdict for a state. Words in the colour of what they lie on are left open where
 * they stand like that at rest: they may be hidden on purpose. Here they could be read
 * a moment ago.
 */
export function inState(rec) {
  const ground = rec.pixels?.alike;
  if (rec.outcome !== 'ambiguous' || !ground || !rec.computed?.text) return rec;
  const ratio = contrastRatio(rgb(rec.computed.text), rgb(ground));
  return ratio < 1.3 ? { ...rec, outcome: 'confirmed', ratio: Number(ratio.toFixed(2)), text: rec.computed.text, background: ground } : rec;
}

/** A quarter or more of the letters is too weak, and it held still: a person should look. */
const partly = (rec) => rec.outcome === 'ambiguous' && rec.pixels?.steady === true && rec.pixels.shareTooLow >= 0.25;
const fails = (rec) => rec.outcome === 'confirmed' || partly(rec);

const number = (rec) => (partly(rec)
  ? `${rec.pixels.ratio.map((r) => r.toFixed(2)).join(':1 to ')}:1, too weak for ${Math.round(rec.pixels.shareTooLow * 100)}% of the letters${rec.shadow ? ', where their own shadow counts as what they lie on' : ''}`
  : `${rec.ratio.toFixed(2)}:1${rec.background ? ` (${rec.text} on ${rec.background})` : ''}`);

export async function runStateContrast(page) {
  const started = Date.now();
  const late = () => Date.now() - started > BUDGET_MS;
  const { kinds, left } = await page.evaluate(gatherKinds, MOST_KINDS);
  const stats = { kinds: kinds.length, left, measured: 0, unsettled: 0, notReached: 0 };
  if (!kinds.length) return { checks: [], stats };
  const cdp = await page.context().newCDPSession(page);
  const found = new Map();
  try {
    await page.evaluate(holdStill, true);
    const setState = await stateSetter(page, cdp, kinds);
    const words = await Promise.all(kinds.map((k, i) => Promise.all(Array.from({ length: k.texts }, (_, t) => (
      page.evaluateHandle(([a, b]) => window.__wcagStates.kinds[a].texts[b], [i, t]))))));
    const read = async (i) => {
      const around = await page.evaluate(lookOf, i);
      return Promise.all(words[i].map(async (handle) => ({ around, m: await handle.evaluate(inPageMeasure) })));
    };
    const rest = [];
    for (const i of kinds.keys()) rest.push(await read(i));
    const asked = [];
    for (const state of Object.keys(STATES)) {
      for (const i of kinds.keys()) {
        if (late()) { stats.stopped = 'time budget reached'; break; }
        await setState(i, state);
        (await read(i)).forEach((now, t) => { if (mayFail(rest[i][t], now)) asked.push({ i, t, state, look: JSON.stringify([now.around, now.m.fg, now.m.chain]) }); });
      }
    }
    await setState(null);

    const control = (i) => page.evaluateHandle((n) => window.__wcagStates.kinds[n].el, i);
    /** The same measurement with a real pointer or real focus. Null when it did not get there. */
    const forReal = async ({ i, state }, handle) => {
      const el = await control(i);
      await goTo(handle);
      try {
        if (state === 'pointer') {
          let at = await page.evaluate(pointOn, i);
          if (!at) {
            // A bar may lie over it here.
            await el.evaluate((n) => window.__wcagChecks.util.bringToView(n));
            at = await page.evaluate(pointOn, i);
          }
          if (!at) return null;
          await page.mouse.move(at.x, at.y, { steps: 3 });
        } else {
          await el.evaluate((n) => n.focus({ preventScroll: true }));
        }
        await page.waitForTimeout(SHOW_MS);
        if (!await el.evaluate((n, wanted) => n.matches(wanted), state === 'pointer' ? ':hover' : ':focus-visible')) return null;
        const rec = inState(await contrastNow(page, handle, { positions: [null] }));
        const shot = fails(rec) && await el.boundingBox().then(async (box) => box && { png: await page.screenshot({ type: 'png', scale: 'css', animations: 'allow' }), box, close: true });
        return { ...rec, shot: shot || undefined };
      } finally {
        if (state === 'pointer') await page.mouse.move(1, 1); else await el.evaluate((n) => n.blur());
      }
    };

    // Most controls look the same under the pointer and with focus, and at rest they are measured once.
    const known = new Map();
    const once = async (key, look) => known.get(key) ?? known.set(key, await look()).get(key);
    for (const [n, a] of asked.entries()) {
      if (late() || n >= MOST_MEASURED) { stats.notMeasured = asked.length - n; break; }
      const handle = words[a.i][a.t];
      const then = await once(`${a.i} ${a.t} ${a.look}`, async () => {
        await setState(a.i, a.state);
        const rec = inState(await contrastNow(page, handle));
        await setState(null);
        return rec;
      });
      stats.measured++;
      if (!fails(then)) { if (then.outcome === 'ambiguous') stats.unsettled++; continue; }
      // What fails at rest too is told by the rule for text at rest, and so is what is open at rest.
      const atRest = await once(`${a.i} ${a.t} rest`, () => contrastNow(page, handle));
      if (atRest.outcome === 'confirmed' || (partly(then) && atRest.outcome === 'ambiguous')) continue;
      const real = await forReal(a, handle);
      // A script of the page has its say as well: under a real pointer it is readable.
      if (real && !fails(real)) continue;
      if (!real) stats.notReached++;
      // Both are too weak. Where the page fades on its way, the better number is the one at its place.
      const rec = !real || (real.outcome === then.outcome && then.ratio > real.ratio) ? then : real;
      const entry = found.get(a.i) ?? found.set(a.i, { said: [], settled: false, reached: false, shot: undefined, cause: null }).get(a.i);
      const said = `${number(rec)}, needs ${rec.required}:1, ${rec.font}${atRest.ratio ? `; at rest ${number(atRest)}` : ''}`;
      const same = entry.said.find((s) => s.said === said);
      if (same) { if (!same.when.includes(STATES[a.state].says)) same.when.push(STATES[a.state].says); } else entry.said.push({ when: [STATES[a.state].says], said });
      entry.settled ||= real?.outcome === 'confirmed';
      entry.reached ||= real !== null;
      entry.shot ??= real?.shot;
      entry.cause ??= rec.background && `${rec.text} on ${rec.background}`;
    }
  } finally {
    await cdp.detach().catch(() => {});
    await page.evaluate(holdStill, false).catch(() => {});
  }

  const nodes = (settled) => [...found].filter(([, e]) => e.settled === settled).map(([i, e]) => ({
    selector: kinds[i].selector,
    html: kinds[i].html,
    cause: e.cause,
    shot: e.shot,
    note: `${e.said.map((s) => `${s.when.join(' and ')} ${s.said}`).join('. ')}.`
      + `${e.reached ? '' : ' That is how it is styled; the scan could not get there itself.'}`
      + `${kinds[i].count > 1 ? ` ${kinds[i].count - 1} more ${kinds[i].count === 2 ? 'is' : 'are'} styled the same way.` : ''}`,
  }));
  const checks = [
    ['state-contrast', 'report', 'The pointer was really on each of them, or it really had focus, when it was measured.'],
    ['state-contrast-unconfirmed', 'flag', 'The scan could not settle these: move the pointer onto them, or go there with Tab, and look.'],
  ].flatMap(([id, cls, how]) => {
    const list = nodes(cls === 'report');
    return list.length ? [{
      id,
      cls,
      sc: '1.4.3',
      impact: 'serious',
      message: 'The words on a link or button are too weak under the pointer or with keyboard focus.',
      detail: `They can be read at rest and cannot be read well enough at the moment somebody is about to press. ${how} WCAG 1.4.3 Contrast (Minimum) counts in every state of a control that can be used.`,
      nodes: list,
    }] : [];
  });
  return { checks, stats };
}
