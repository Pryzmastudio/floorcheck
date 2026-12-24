// A walk through the page with real Tab presses.
//
// Everything here is observed, not derived from the DOM: the keys go through the
// browser's own focus navigation, so :focus-visible, scripted focus handling and
// the scroll that brings a focused element into view all behave as they do for a
// keyboard user. One walk forward until focus comes round, one walk back.
//
// focus-obscured (report, 2.4.11), focus-obscured-unconfirmed (flag)
//   The focused element lies entirely under a fixed or sticky layer. Geometry
//   nominates it; captures decide. With the layer in place, taking the element
//   out changes nothing that could be seen; with the layer taken out, it does. A flag
//   where the layer lets something through and that reaches less than 3:1. Nothing is
//   reported when more shows, or when the element paints nothing.
//   It counts where the page comes to rest: at the moment of the key press a
//   header may still be tall, a section may still be unfolding, and the menu the
//   focus has just left may still be open. A minute in each direction goes into
//   this; the stops it does not reach are counted in the report.
//
// focus-indicator-missing (report, 2.4.7)
//   The viewport with focus on the element looks the same as the viewport with
//   focus nowhere: a few points a shade paler are the edge of a letter drawn
//   anew. Only elements whose own computed style does not change on focus are
//   captured; a ring drawn by a pseudo-element or by a parent differs in pixels
//   and is never reported. Text fields are left out: the caret marks them.
//
//   The same where the style does change and still no pixel does: a parent cuts the
//   ring off, or it has the colour of what it lies on.
//
//   With focus on nothing the window may show the mark all the same: one script leaves
//   it at the last element, another gives the focus back at once. So before an element
//   is said to have none, the window is held against one in which its mark cannot be:
//   as it was before the first key, or with the focus on another element. A mark that
//   pulses is looked at in several of its moments.
//
//   And where something does change, but elsewhere in the window, the item that opens
//   the menu for one, and stays as it is while focus goes on to the next link: then
//   the window looks the same with focus on the one and on the other.
//
//   A menu that closes when the focus is taken away is not the mark of the link in it.
//   It may be gone at once or within a second, taken away, put out of sight or folded up
//   step by step. In such a menu the neighbours are compared, and focus stays in it.
//
//   An element that cannot be seen itself, because a layer or a slide lies over it
//   at that moment, says nothing about its mark and is not judged. Nor does one that a
//   slide has carried away since the key. The first of each kind that shows nothing gets
//   a second look: a script may draw its mark a moment late.
//
//   What moves by itself is left out of the comparison: a line of text that types itself,
//   a film, a slide that has moved on. The same places change with every look while the
//   focus stays, or what changed stays as it is when the focus goes back.
//
// focus-indicator-unconfirmed (flag)
//   Same nomination, and the pictures do not settle it: something moves right at the
//   element, something else changed at the same moment, the element fills the window
//   and a ring around it lies outside, or the captures were over budget.
//
// focus-mark-faint (report, 1.4.11), focus-mark-faint-unconfirmed (flag)
//   Something is drawn, and no part of it, anywhere in the window, reaches 3:1
//   against what was there before or against the page beside it (focus-mark.mjs).
//   The ring of the browser itself is exempt, one whose colour the site has chosen is
//   not. A flag where the ground is a picture, where a small part of the mark does
//   reach 3:1, or where the page never rests.
//
// focus-mark-cut (flag, 2.4.7)
//   Something is drawn, and only a few pixels of it are left. Or a dot at either end
//   of an inline link with a block in it: Chrome draws its shadow around nothing else.
//
// keyboard-trap (report, 2.1.2)
//   Tab cycles through a set of elements that leaves out elements focused
//   earlier in the same walk, and neither Shift+Tab nor Escape followed by Tab
//   leads out. Not reported inside a dialog or another layer over the page. Tab that
//   goes from cell to cell while the focus stays on the table around them is a way
//   through, as long as every press shows something new.
//   The same when the loop holds everything focused so far, which is what a trap
//   at the first tab stop looks like: Tab came round without ever leaving the
//   document, and there are tab stops it has never been to. On a page that lets
//   go of focus, the press after the last stop puts it on nothing.
//
// focus-held-by-overlay, focus-loop, focus-stuck-in-embedded-content (flag)
//   The same observation where a person has to decide: a layer over the page without
//   dialog semantics, a loop that only Shift+Tab leaves, or 30 presses spent
//   inside content the walk cannot see into, a player or the browser's own
//   viewer around a PDF.
//
// focus-changes-context (report, 3.2.1)
//   Moving focus onto the element starts a page load or opens a window, and
//   does so again when focus is put on it a second time. The loads are
//   cancelled, so the walk stays on the page.

import {
  AROUND_A_BLOCK, NEEDED, NOT_SEEN, differBesides, differIn, differOutside, judgeMark, lookTheSame, measureMark, noMark, outlineRatio, placesThatDiffer, plainlyDiffer,
  squaresOf, standsOut,
} from './focus-mark.mjs';
import { inPdfViewer } from './pdf.mjs';
import { decodePng } from './png.mjs';

const MAX_PRESSES = 700;
const STUCK_PRESSES = 30;
const NOTHING_PRESSES = 5;     // after so many a page has nothing that takes focus
const WAY_MAX = 40;            // stops from the link that opens a menu to one in it
const UNREACHED_LIMIT = 40;
// Far above what a page of 700 stops needs on a computer with nothing else to do:
// a walk cut short says less, and which elements it leaves out is a matter of luck.
const WALK_BUDGET_MS = 180000;
const BACK_BUDGET_MS = 80000;
const WALK_MAX_MS = 300000;    // with everything it waits for
const COVER_BUDGET_MS = 60000; // in each direction, to look again at what a layer covers
const COVER_LOOKS = 4;         // whether anything of it shows is asked again when something moved there
const COVER_LASTS_MS = 1500;   // a menu may shut a second after the focus has left it, and a header shrink
const FIRST_SCROLLS = 3;       // after which it is known whether the page has a bar that leaves and comes back
const AGAIN_MAX = 8;           // stops to go back to the last one at which a page that glides stood elsewhere
const CAPTURE_LIMIT = 60;
const MARK_LIMIT = 80;
const PAIR_LIMIT = 80;         // stops whose picture is held against that of the stop before
const PAIR_PICTURES = 300;     // for all of them. Counted, not timed: a computer with much to do looks at as many
const PAIR_BUDGET_MS = 120000; // on top of the time for the walk, and far above what so many pictures need
const UNLIKE = 3;              // so often the window looked different with focus on the next one: marks of this kind go along with it
const LATE_MS = 400;           // a script may draw its mark this long after the focus has come
const CLOSES_MS = 1000;        // so long a menu may wait before it closes
const OPENS_MS = 600;          // and before it opens
const PHASES = 6;              // moments of a mark that pulses at which it is looked at
const NEAR_PX = 24;            // where a mark is looked for on a page that moves elsewhere
const CLOSE_PX = 12;           // and one that stays when the focus is taken away
const WATCH_LIMIT = 30;        // looks at what moves by itself, LATE_MS apart
const WATCH_ONCE = 4;          // and so many for one question
const PICTURES = 3;
const LAYER_WAIT_MS = 320;
const REST_MS = 300;
const REST_MAX_MS = 2000;
const CONTEXT_WAIT_MS = 600;

/** Whether a box, as far as it is in the picture, lies under several others without a gap. A pixel at its edges does not count. */
function liesUnder(box, covers, clip) {
  const middles = (from, size) => {
    const [start, end] = [Math.max(box[from], clip[from]) + 1, Math.min(box[from] + box[size], clip[from] + clip[size]) - 1];
    const cuts = [start, ...covers.flatMap((c) => [c[from], c[from] + c[size]]).filter((at) => at > start && at < end), end].sort((a, b) => a - b);
    return cuts.slice(1).map((at, i) => (at + cuts[i]) / 2);
  };
  const ys = middles('y', 'height');
  return middles('x', 'width').every((x) => ys.every((y) => covers.some((c) => x > c.x && x < c.x + c.width && y > c.y && y < c.y + c.height)));
}

const shoot = (page, clip) => page.screenshot({
  type: 'png', scale: 'css', caret: 'hide', animations: 'allow', ...(clip ? { clip } : {}),
});

const walkCall = (page, name, ...args) => page.evaluate(
  ([n, a]) => window.__wcagProbes.walk[n](...a),
  [name, args],
);

const mainId = (key) => parseInt(key, 10);

/** Identity of the focused element inside a frame, following nested frames. */
async function frameKey(frame, depth) {
  const st = await frame.evaluate(() => {
    const w = window;
    if (!w.__wcagWalkIds) w.__wcagWalkIds = { map: new WeakMap(), n: 0 };
    let a = document.activeElement;
    while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
    if (!a || a === document.body || a === document.documentElement) return { body: true };
    let id = w.__wcagWalkIds.map.get(a);
    if (!id) { id = ++w.__wcagWalkIds.n; w.__wcagWalkIds.map.set(a, id); }
    return { id, frame: /^i?frame$/.test(a.localName) };
  });
  if (st.body) return 'body';
  if (!st.frame || depth >= 3) return String(st.id);
  const handle = await frame.evaluateHandle(() => document.activeElement);
  const child = await handle.asElement().contentFrame();
  await handle.dispose();
  return child ? `${st.id}/${await frameKey(child, depth + 1)}` : String(st.id);
}

/** Null when the walk cannot see into the frame that holds focus. */
async function keyOf(page, st) {
  if (!st.frame) return { key: String(st.id), blind: st.opaque };
  try {
    const handle = await page.evaluateHandle(() => window.__wcagProbes.walk.active());
    const child = await handle.asElement().contentFrame();
    await handle.dispose();
    if (!child || inPdfViewer(child)) return { key: String(st.id), blind: true };
    return { key: `${st.id}/${await frameKey(child, 0)}`, blind: false };
  } catch {
    return { key: String(st.id), blind: true };
  }
}

const closeTo = ({ x, y, width, height }) => ({ x: x - CLOSE_PX, y: y - CLOSE_PX, width: width + 2 * CLOSE_PX, height: height + 2 * CLOSE_PX });

/** What a picture of a focus mark has to frame: the element, and what changed close to it. Other things may have changed further away. */
function withMark(el, changed) {
  const left = Math.min(el.x, Math.max(changed.x, el.x - NEAR_PX));
  const top = Math.min(el.y, Math.max(changed.y, el.y - NEAR_PX));
  const right = Math.max(el.x + el.width, Math.min(changed.x + changed.width, el.x + el.width + NEAR_PX));
  const bottom = Math.max(el.y + el.height, Math.min(changed.y + changed.height, el.y + el.height + NEAR_PX));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export async function runTabWalk(page, { marks = true } = {}) {
  const stats = { tabStops: 0, presses: 0, stops: 0, compared: 0, carets: 0, unseen: 0, inFrames: 0, players: 0, complete: false, backPresses: 0, stopped: null, heldBy: null };
  const obscured = new Map();
  const dimmed = new Map();
  const coversLeft = new Set();
  const missing = new Map();
  const unconfirmed = [];
  const tooTall = new Set();
  let skippedCaptures = 0;
  // What the style says on focus -> how often a mark of that kind was seen well enough.
  const clear = new Map();
  const weak = [];
  // A load started by focus reaches this side while the press that caused it is
  // still being read, so it is tied to that press and to the stops just before
  // it. Every suspect is put to the test again after the walk.
  const loads = [];
  const trail = [];
  let press = 0;
  const arrived = (id) => {
    if (trail[trail.length - 1] !== id) trail.push(id);
    if (trail.length > 3) trail.shift();
    for (const load of loads) if (load.press === press && !load.ids.includes(id)) load.ids.push(id);
  };
  const noteLoad = (to) => loads.push({ press, ids: trail.slice(-2), to });

  const onRoute = (route) => {
    const req = route.request();
    if (req.isNavigationRequest() && req.frame() === page.mainFrame()) {
      noteLoad(req.url());
      return route.abort('aborted').catch(() => {});
    }
    // Not `continue`: whoever holds back requests to a host is asked next.
    return route.fallback().catch(() => {});
  };
  const onPopup = (popup) => {
    noteLoad('a new window');
    popup.close().catch(() => {});
  };

  await page.route('**/*', onRoute);
  page.context().on('page', onPopup);
  await page.evaluate(() => window.__wcagChecks.keyboard.begin());

  const checks = [];
  try {
    const { tabStops, smooth } = await walkCall(page, 'begin');
    stats.tabStops = tabStops;

    let captures = 0;
    let base = null;
    // The window before the first key.
    await walkCall(page, 'settle');
    const start = { scroll: '0,0', png: await shoot(page), on: (await walkCall(page, 'where')).id };

    // A layer that hides on scroll comes back a moment after the scroll that
    // calls for it, and one that is still there may be about to go. Only then is
    // it worth waiting: once that moment has passed, all stays as it is until the
    // page scrolls again.
    let lastScroll = start.scroll;
    let scrolledAt = Date.now();
    let moved = false;
    // Where the page stood before it came to stand as it does, null as long as it has not moved, and how many stops ago that was.
    let stood = null;
    let stopsHere = 0;
    // A bar that leaves on the way down and comes back on the way up. The first scrolls tell.
    let slides = false;
    let scrolls = 0;
    const noteScroll = (st) => {
      stopsHere++;
      slides ||= st.slides;
      if (st.scroll === lastScroll) return;
      [stood, stopsHere, lastScroll] = [lastScroll, 1, st.scroll];
      scrolls++;
      scrolledAt = Date.now();
      moved = true;
    };
    // The stop each stop was reached from, where both are elements of the page itself.
    const cameBy = new Map();
    let firstStop;
    /**
     * Focus on an element once more: 'there', 'elsewhere', or false when it cannot be. One in a menu
     * that has closed by now is reached the way the walk came, from the last stop before it that is
     * still in place. `nearly` is called before the last step.
     */
    const focusAgain = async (id, nearly = () => {}) => {
      const way = [id];
      nearly();
      press++;
      while (!await walkCall(page, 'refocus', way[0])) {
        if (way.length === WAY_MAX || !cameBy.has(way[0])) return false;
        way.unshift(cameBy.get(way[0]));
      }
      for (let i = 1; i < way.length; i++) {
        await walkCall(page, 'settle');
        await walkCall(page, 'opens', OPENS_MS);
        if (i === way.length - 1) nearly();
        press++;
        await page.keyboard.press('Tab');
      }
      return way.length === 1 || (await walkCall(page, 'where')).id === id ? 'there' : 'elsewhere';
    };
    // Keys come faster here than a page is drawn, and a page hears of a scroll
    // with the next frame. Without that frame a header that hides on the way down
    // and comes back on the way up would take ten steps for one. The script of such
    // a header may look only a few times a second, and where the next link comes to
    // stand depends on whether the header is there.
    // The key belongs to the element that had the focus when the pictures took it
    // away: it may be the one whose script does not let go.
    let taken = null;
    // Waiting for the page is no part of the walk, so it is kept out of its budget.
    let waited = 0;
    const pressNext = async (keys) => {
      const back = taken;
      taken = null;
      // Where the way back leads instead is the next stop.
      if (back !== null && await focusAgain(back).catch(() => false) === 'elsewhere') return;
      if (moved) {
        const from = Date.now();
        const more = slides || scrolls <= FIRST_SCROLLS ? LAYER_WAIT_MS - (from - scrolledAt) : 0;
        await walkCall(page, more > 0 ? 'pause' : 'settle', more).catch(() => {});
        if (more > 0) waited += Date.now() - from;
      }
      moved = false;
      if (keys === 'Tab') await walkCall(page, 'opens', OPENS_MS).catch(() => {});
      press++;
      await page.keyboard.press(keys);
    };

    /** Repeats `read` until it says the same for a while; false as soon as it says nothing. */
    const rests = async (read) => {
      const from = Date.now();
      for (let last = null, since = from; Date.now() - from < REST_MAX_MS;) {
        const now = await read();
        if (!now) return false;
        if (now !== last) { last = now; since = Date.now(); } else if (Date.now() - since >= REST_MS) return true;
        await page.waitForTimeout(60);
      }
      return false;
    };
    const staysCovered = () => rests(async () => {
      const c = await walkCall(page, 'cover');
      return c.covered && `${c.id} ${JSON.stringify(c.clip)}`;
    });
    // The walk jumps where the page itself would glide, and a jump can end
    // somewhere else: sections open as they are scrolled past. Before such a page
    // is blamed, the element is reached once more with the page's own scrolling:
    // from the last stop at which the page stood elsewhere. Where it has not moved
    // yet, a visitor finds it as the walk did.
    const coveredAgain = async (id, keys) => {
      const stops = stopsHere;
      if (stood === null || stops > AGAIN_MAX) return true;
      const hit = async (key) => { press++; await page.keyboard.press(key); };
      for (let i = 0; i < stops; i++) await hit(keys === 'Tab' ? 'Shift+Tab' : 'Tab');
      // Beyond the first and the last element lies the browser, and the page stays as it is.
      await walkCall(page, 'scrollTo', ...stood.split('|')[0].split(',').map(Number));
      await walkCall(page, 'ownScroll', true);
      try {
        for (let i = 0; i < stops; i++) {
          await hit(keys);
          await rests(async () => (await walkCall(page, 'where')).place);
        }
        // The way back may lead elsewhere; then the first look has to do.
        return (await walkCall(page, 'where')).id !== id || (await walkCall(page, 'cover')).covered;
      } finally {
        await walkCall(page, 'ownScroll', false);
      }
    };

    // A panel over half of a telephone covers one link after the other, and each of them takes a while.
    let onCovers = 0;
    const spent = (from) => { waited += Date.now() - from; onCovers += Date.now() - from; };
    // What was seen to stay for so long. A header that stands still while the page does may shrink after a scroll.
    const lasting = new Set();
    /**
     * How well the element and its mark can be made out in this part of the window with the layers over them: `ratio` is 1 when
     * nothing of them is to be seen, `beside` when that is no more than a strip that sticks out. The mark is no part of the element,
     * so one that sticks out leaves an element hidden that lies under the layers with its whole box (Understanding 2.4.11).
     * null where the layers are not to blame, undefined when something moved there in between.
     */
    const whatShows = async ({ clip, box, places }) => {
      const shot = async (...hide) => {
        await walkCall(page, 'toggle', ...hide);
        return shoot(page, clip);
      };
      // A pixel less on every side: the edge of a box may lie in the middle of one.
      const inClip = (b) => ({ x: b.x - clip.x + 1, y: b.y - clip.y + 1, width: b.width - 2, height: b.height - 2 });
      const withAll = await shot(false, false);
      const without = await shot(true, false);
      let ratio = 1;
      let beside = false;
      if (!withAll.equals(without)) {
        // Drawn anew, a soft shadow comes out a shade different now and then.
        if (!lookTheSame(withAll, await shot(false, false))) return undefined;
        const [all, none] = [decodePng(withAll), decodePng(without)];
        ratio = standsOut(all, none);
        // A panel with round corners shows a bit of the ring in them, inside its own box.
        beside = ratio > 1 && (!places.some((p) => differIn(all, none, inClip(p))) || !differIn(all, none, inClip(box)));
        if (beside && liesUnder(box, places, clip) && !differIn(decodePng(await shot(false, false, true)), none)) ratio = 1;
        if (ratio >= NEEDED) return null;
      }
      // With the layers gone the shadow is there as a whole. Only what is plain to see counts here.
      const bare = decodePng(await shot(false, true));
      if (plainlyDiffer(bare, decodePng(await shoot(page, clip)))) return undefined;
      const there = decodePng(await shot(true, true));
      return plainlyDiffer(bare, there) && (ratio === 1 || standsOut(bare, there) >= NEEDED) ? { ratio, beside } : null;
    };
    const lookForCover = async (st, keys) => {
      noteScroll(st);
      if (!st.covered && !st.near) return;
      if (obscured.has(st.id)) return;
      if (onCovers > COVER_BUDGET_MS) { if (st.covered) coversLeft.add(st.id); return; }
      const from = Date.now();
      const soon = LAYER_WAIT_MS - (from - scrolledAt);
      if (soon > 0) await walkCall(page, 'pause', soon);
      else if (!st.covered) return;
      const cover = await walkCall(page, 'cover');
      if (!cover.covered || cover.clip.width < 2 || cover.clip.height < 2) { spent(from); return; }
      let seen;
      try {
        for (let go = 0; go < COVER_LOOKS && seen === undefined; go++) {
          if (go) await walkCall(page, 'pause', LAYER_WAIT_MS);
          seen = await whatShows(cover);
        }
      } finally {
        await walkCall(page, 'toggle', false, false);
      }
      // Where something moves at every look nothing can be said of the element, and that is said.
      if (seen === undefined) coversLeft.add(cover.id);
      const under = seen?.ratio === 1 ? obscured : dimmed;
      const lasts = Boolean(seen) && await staysCovered() && (!smooth || await coveredAgain(cover.id, keys));
      const panels = `${moved} ${cover.panels}`;
      if (lasts && !lasting.has(panels)) await walkCall(page, 'pause', Math.max(0, COVER_LASTS_MS - (smooth ? 0 : Date.now() - from)));
      const png = lasts && under.size < PICTURES && !under.has(cover.id) ? await shoot(page) : null;
      // Asked last of all, so that the picture shows what is said.
      const over = lasts ? await walkCall(page, 'cover') : { covered: false };
      spent(from);
      if (!over.covered || over.id !== cover.id) return;
      lasting.add(panels);
      if (under.has(cover.id)) return;
      const [layers, ratio] = [over.layers.join(', '), `${seen.ratio.toFixed(2)}:1`];
      let how = `entirely covered by ${layers}`;
      if (under === obscured && seen.beside) how += '; a strip of the ring or shadow around it sticks out';
      else if (under === dimmed) how = seen.beside ? `under ${layers} but for a strip that reaches no more than ${ratio}` : `no more than ${ratio} of it comes through ${layers}`;
      under.set(cover.id, { note: `reached with ${keys}: ${how}`, cause: over.cause, shot: png && { png, box: over.box } });
    };

    const looks = { kinds: 0, measured: 0, moving: 0, left: 0, under: 0, menu: 0, menuLinks: 0, pairs: 0 };
    const size = page.viewportSize();
    // A page scrolls by whole pixels, and its lines are not that high.
    const fillsWindow = ({ x, y, width, height }) => x < 1 && y < 1 && x + width > size.width - 1 && y + height > size.height - 1;
    // Why there is nothing to see although an outline was asked for.
    const why = new Map();
    const unmarked = ({ id, box, plain, notDrawn, ring, browsers }, png) => {
      // The ring of a card that is taller than the window lies outside of it on every side.
      if (!plain && fillsWindow(box)) { tooTall.add(id); unconfirmed.push(id); return; }
      if (notDrawn) why.set(id, AROUND_A_BLOCK); else if (ring || browsers) why.set(id, NOT_SEEN);
      if (!missing.has(id)) missing.set(id, missing.size < PICTURES ? { png, box, close: true } : null);
    };
    /** With the window as it is and focus on nothing: whether the element is to be seen in it at all. */
    const canBeSeen = async (st, without) => {
      if (st.onTop) return true;
      try {
        await walkCall(page, 'takeOut', st.id);
        return plainlyDiffer(decodePng(await shoot(page)), decodePng(without));
      } finally {
        await walkCall(page, 'takeOut', null);
      }
    };
    /** Nobody can judge the mark of an element that a layer lies over. */
    const leftUnder = () => { looks.under++; stats.compared--; };
    /**
     * A panel over a part of a card may lie over the title that is underlined with focus. What the mark is
     * like with every such layer out of the picture, null where there is none. The focus comes twice and the
     * worse of the two counts: what changes once only was a slide that moved on, and no mark.
     */
    const markUnder = async (st, near) => {
      if (!st.partly) return null;
      try {
        await walkCall(page, 'lift', st.id);
        const first = await onceMore(st);
        await walkCall(page, 'settle');
        const without = decodePng(await look());
        const second = first && await onceMore(st);
        if (!second) return 'clear';
        const verdicts = [first, second].map((png) => judgeMark(measureMark(without, png, { ring: st.ring, ends: st.ends, within: near })));
        return ['missing', 'cut', 'faint', 'partly'].find((v) => verdicts.includes(v)) ?? 'clear';
      } finally {
        await walkCall(page, 'lift', null);
      }
    };
    /**
     * The window with focus on the element and with focus on nothing. What changes far away from
     * the element may be its mark, or a slide that moved on in between: a mark comes back with the
     * focus. If it was a slide, once more from the start. `own`: what differs is the doing of the focus;
     * `same`: nothing differs that could be seen.
     */
    const withAndWithout = async (st, near) => {
      for (let go = 1; ; go++) {
        await walkCall(page, 'settle');
        const focused = await shoot(page);
        taken = await walkCall(page, 'takeFocus');
        if (st.home && await walkCall(page, 'goes', st.id, CLOSES_MS)) return { focused, gone: true };
        await walkCall(page, 'settle');
        const blurred = await shoot(page);
        let again = blurred;
        const still = (base?.scroll === st.scroll && blurred.equals(base.png)) || lookTheSame(blurred, again = await shoot(page));
        if (still) base = { scroll: st.scroll, png: blurred };
        if (await walkCall(page, 'gone', st.id)) return { focused, gone: true };
        const seen = { focused, blurred, still, own: still, same: focused.equals(blurred) };
        if (seen.same && still) return seen;
        Object.assign(seen, { rest: decodePng(blurred), now: decodePng(focused), later: still ? null : decodePng(again) });
        seen.same = !differIn(seen.rest, seen.now);
        if (seen.same || !still || !differOutside(seen.rest, seen.now, near) || !await walkCall(page, 'refocus', st.id)) return seen;
        await walkCall(page, 'settle');
        const same = !differIn(seen.now, decodePng(await shoot(page)));
        if (!same && go === 1) continue;
        await walkCall(page, 'takeFocus');
        return { ...seen, own: same };
      }
    };
    const kindOf = (st) => st.mark ?? st.like;
    let pictures = 0;
    const look = () => { pictures++; return shoot(page); };
    /** The window with the focus back on the element, which then loses it again. Null when it does not take it. */
    const onceMore = async (st) => {
      if (!await walkCall(page, 'refocus', st.id)) return null;
      await walkCall(page, 'settle');
      const again = decodePng(await look());
      await walkCall(page, 'takeFocus');
      return again;
    };
    /**
     * The same once more a while after the focus has gone, or null where nothing changes at the element in that
     * time. A menu may wait before it closes, and the item that opens it keeps its mark as long. What goes then
     * and comes back with the focus is the doing of the focus. Asked for the first of each kind, and for the
     * others of a kind that is like that.
     */
    const goesLate = new Map();
    const afterAWhile = async (st, near, { focused }) => {
      if (goesLate.get(kindOf(st)) === false) return null;
      goesLate.set(kindOf(st), false);
      await walkCall(page, 'pause', CLOSES_MS);
      const blurred = await look();
      const [rest, now] = [blurred, focused].map(decodePng);
      const again = differIn(rest, now, near) && await onceMore(st);
      if (!again || differIn(now, again, near)) return null;
      goesLate.set(kindOf(st), true);
      return { focused, blurred, still: true, own: !differIn(now, again), same: false, rest, now, later: null };
    };
    /** The stop before this one may leave its menu or its mark behind for a while. Waited for before the first picture. */
    let passed = null;
    let leaving = null;
    const untilItHasLeft = async (st, from = leaving) => {
      leaving = null;
      if (!from) return;
      if (from.home && from.home !== st.home) await walkCall(page, 'goes', from.id, CLOSES_MS);
      else if (goesLate.get(kindOf(from))) await walkCall(page, 'pause', CLOSES_MS);
    };
    /**
     * Whether the mark of the element comes only a moment after the focus. Asked for the first of each
     * kind, and for all once one was late. `without`: the window while the mark is not there yet.
     */
    const asked = new Set();
    let late = false;
    const comesLate = async (st, without, near, putAway) => {
      if (!late && asked.has(kindOf(st))) return false;
      asked.add(kindOf(st));
      if (!await walkCall(page, 'refocus', st.id, true)) return false;
      const after = async () => {
        await walkCall(page, 'pause', LATE_MS);
        await walkCall(page, 'settle');
        return decodePng(await look());
      };
      const now = await after();
      if (!differIn(decodePng(without), now, near)) return false;
      // Or the menu beside it was on its way out. A mark goes when the focus goes.
      await putAway();
      const drawn = differIn(now, await after(), near);
      await walkCall(page, 'refocus', st.id, true);
      late ||= drawn;
      return drawn;
    };
    /**
     * With focus on nothing the window may show the mark all the same: one script moves its ring from
     * element to element and leaves it at the last, another gives the focus back at once. Such a mark was
     * not there before the first key. Further down the page it goes away when the focus goes to an
     * element whose mark is known to be of that sort, and stays away when that one loses the focus too.
     * It lies close to the element, and nothing changes around it: what does is a slide or a panel.
     * Returns a picture without the mark, null when there is none. Asked for the first of each kind, and
     * for all once one was like that.
     */
    const askedToStay = new Set();
    let stays = null;
    const withoutIt = async (st, near, close, without) => {
      if (stays === null && askedToStay.has(kindOf(st))) return null;
      askedToStay.add(kindOf(st));
      const left = decodePng(without);
      const last = cameBy.get(st.id);
      const isMark = async (picture, other) => {
        // The ring of the element beside it is not its own.
        const beside = (await walkCall(page, 'boxes', [last, other])).map(closeTo);
        return differIn(picture, left, close, ...beside) && !differIn(picture, left, near, close, ...beside);
      };
      const found = (picture) => { stays = st.id; return picture; };
      if (st.scroll === start.scroll && st.id !== start.on) {
        const first = decodePng(start.png);
        return await isMark(first, start.on) ? found(first) : null;
      }
      for (const id of new Set([stays, last, firstStop])) {
        if (id === null || id === undefined || id === st.id || !await walkCall(page, 'refocus', id, true)) continue;
        await walkCall(page, 'settle');
        const there = decodePng(await look());
        if (!await isMark(there, id)) continue;
        await walkCall(page, 'takeFocus');
        await walkCall(page, 'settle');
        if (await isMark(decodePng(await look()), id)) return found(there);
      }
      return null;
    };
    /** A mark that pulses may be nothing at all in the moment of the picture. Whether it can be made out in another. */
    const atItsBest = async (st, near, without) => {
      if (!await walkCall(page, 'refocus', st.id)) return false;
      for (let i = 0; i < PHASES && await walkCall(page, 'pulses', st.id, (i + 0.5) / PHASES); i++) {
        if (judgeMark(measureMark(without, decodePng(await look()), { within: near })) === 'clear') return true;
      }
      return false;
    };
    // Where something moves by itself, a line of text that types itself or a film: how often each
    // square of the window was seen to change while the focus stayed. A menu that closes, or a slide
    // that moves on, does so once.
    let watched = { scroll: null, looks: 0, changed: new Map() };
    let looksTaken = 0;
    const watch = async (one, two) => {
      const places = [...placesThatDiffer(one, two).values()];
      const blocks = await walkCall(page, 'blocksAt', places);
      const window = squaresOf({ x: 0, y: 0, ...one }, one).length;
      // A paragraph moves as a whole. What takes a good part of the window may have a mark in it as well.
      const squares = new Set(places.flatMap(([x, y], i) => {
        const block = squaresOf(blocks[i], one);
        return block.length * 4 <= window ? block : squaresOf({ x, y, width: 1, height: 1 }, one, NEAR_PX);
      }));
      watched.looks++;
      for (const square of squares) watched.changed.set(square, (watched.changed.get(square) ?? 0) + 1);
    };
    /** The squares that changed in more than half of the looks, or would if they changed in so many `more`. */
    const restless = (more = 0) => new Set([...watched.changed].filter(([, times]) => (times + more) * 2 > watched.looks + more).map(([square]) => square));
    /** Whether two pictures of the window differ only there, and none of the elements lies there. */
    const onlyRestless = (was, now, scroll, boxes) => {
      if (watched.scroll !== scroll || watched.looks < 2) return false;
      const squares = restless();
      return !boxes.some((box) => squaresOf(box, was).some((square) => squares.has(square))) && !differBesides(was, now, squares);
    };
    /** The same after watching the window for a while, if need be. `last`: a picture of it as it is now. */
    const watchedOnly = async (was, now, scroll, boxes, last) => {
      if (watched.scroll !== scroll) watched = { scroll, looks: 0, changed: new Map() };
      for (let tries = 0; !onlyRestless(was, now, scroll, boxes); tries++) {
        const left = Math.min(WATCH_ONCE - tries, WATCH_LIMIT - looksTaken);
        // What has been at rest so often stays out of it, however the rest of the looks turn out.
        if (left <= 0 || (left <= watched.looks && differBesides(was, now, restless(left)))) return false;
        looksTaken++;
        await walkCall(page, 'pause', LATE_MS);
        const next = decodePng(await look());
        await watch(last, next);
        last = next;
      }
      return true;
    };
    /**
     * Whether what differs around an element lies only where the window changes by itself, or does not come back
     * with the focus. Then nobody can tell a mark from the film that runs there.
     */
    const movesAlone = async (st, was, now, near, last) => {
      if (watched.scroll !== st.scroll) watched = { scroll: st.scroll, looks: 0, changed: new Map() };
      const more = () => differBesides(was, now, watched.changed, near);
      for (let tries = 0; tries < WATCH_ONCE && looksTaken < WATCH_LIMIT && more(); tries++) {
        looksTaken++;
        await walkCall(page, 'pause', LATE_MS);
        const next = decodePng(await look());
        await watch(last, next);
        last = next;
      }
      const again = more() && await onceMore(st);
      return !again || differBesides(now, again, watched.changed, near);
    };
    // Focus goes from one element to the next, and the window looks the same: nobody can tell which
    // of the two has it. That is asked where one element alone gives no answer:
    // - in a menu that is open only while focus is in it. It closes when the focus is taken away for
    //   a picture; that happens once, and from then on the focus stays where it is;
    // - on a page that moves by itself;
    // - where what changes lies elsewhere: the item that opens the menu is underlined all the while.
    //   It may lie so close that its line passes for the mark of the first link in the menu. So where
    //   what changes is neither on the element nor its outline, the next stop is asked as well.
    let menu = null;
    let before = null;
    let [pairTime, pairPictures] = [0, 0];
    const inMenus = new Map();
    const paired = new Set();
    // Kind of mark -> how often in a row the window looked different with focus on the next one.
    const unlike = new Map();
    const count = (st, same) => unlike.set(kindOf(st), same ? 0 : (unlike.get(kindOf(st)) ?? 0) + 1);
    const goesAlong = (st) => unlike.get(kindOf(st)) >= UNLIKE;
    const keep = (st, near, png, seen) => { before = st.onTop ? { ...st, near, png, ...seen } : null; };
    /** A picture after each key. Null when the focus is not on the element that goes with the key. */
    const keyedOn = async (keys) => {
      const seen = [];
      for (const [key, id] of keys) {
        press++;
        await page.keyboard.press(key);
        await walkCall(page, 'settle');
        if (id !== null && (await walkCall(page, 'where')).id !== id) return null;
        seen.push(await look());
      }
      return seen;
    };
    /** With focus on the element and with focus on the one before: whether the window looks the same. Null when that cannot be told. */
    const nothingNew = async (last, st, near, png) => {
      const boxes = [last.near, near];
      const same = (one, two) => lookTheSame(one, two) || onlyRestless(decodePng(one), decodePng(two), st.scroll, boxes);
      const goTo = (one) => walkCall(page, 'refocus', one.id, true);
      // Nothing to be seen so far, with focus on either of the two.
      const nothingLater = async (now) => {
        const drawn = await comesLate(st, now, near, () => goTo(last)) || await comesLate(last, now, last.near, () => goTo(st));
        await goTo(st);
        return !drawn;
      };
      if (same(last.png, png)) return nothingLater(png);
      if (last.scroll !== st.scroll) return null;
      const nearBoth = (a, b) => boxes.some((box) => differIn(a, b, box));
      const withFocusOn = async (id) => {
        press++;
        if (!await walkCall(page, 'refocus', id, true)) return null;
        taken = id === st.id ? null : st.id;
        await untilItHasLeft(st, id === st.id ? last : st);
        await walkCall(page, 'settle');
        return look();
      };
      // Some scripts mark what a key has brought the focus to, and not what gets it in another way.
      const sameByKey = async () => {
        if (!nearBoth(...[last.png, png].map(decodePng))) return true;
        const seen = await keyedOn([['Shift+Tab', last.id], ['Tab', st.id]]);
        if (!seen) await withFocusOn(st.id);
        return seen !== null && !nearBoth(...seen.map(decodePng));
      };
      // A slide may have moved on since the last picture. So both anew, one right after the other.
      for (let go = 1; go <= 2; go++) {
        const one = await withFocusOn(last.id);
        const two = one && await withFocusOn(st.id);
        if (!two) return null;
        const [was, now] = [one, two].map(decodePng);
        const marked = nearBoth(was, now);
        if (same(one, two) || (!marked && await watchedOnly(was, now, st.scroll, boxes, now))) return await sameByKey() ? nothingLater(two) : null;
        if (marked && last.marked) return false;
        // What the focus does is undone when it goes back. A slide that has moved on stays where it is.
        const again = await withFocusOn(last.id);
        if (!again || !await withFocusOn(st.id)) return null;
        if (same(one, again)) return false;
      }
      return null;
    };
    /** A slide may take its link away between the key and the picture, and then the picture says nothing about the mark. */
    const standsThere = (st) => walkCall(page, 'inPlace', st.id, st.box, st.onTop);
    const sameAsBefore = async (st, near, last) => {
      // Two links to one address do the same, whichever has the focus.
      const other = last && !last.mine && !(st.to && st.to === last.to);
      if (!(other || menu) || !st.onTop) return false;
      if (looks.pairs >= PAIR_LIMIT || pairPictures >= PAIR_PICTURES || pairTime > PAIR_BUDGET_MS) { if (!menu) looks.left++; return false; }
      looks.pairs++;
      const [from, first] = [Date.now(), pictures];
      await untilItHasLeft(st);
      await walkCall(page, 'settle');
      const png = await look();
      // And so do a card that takes the focus and the link in it.
      let answer = other && !await walkCall(page, 'nested', last.id, st.id) ? await nothingNew(last, st, near, png) : null;
      if (answer && !(await standsThere(st) && (last.scroll !== st.scroll || await standsThere(last)))) answer = null;
      const same = answer === true;
      if (answer !== null) count(last, same);
      if (same) {
        for (const one of [last, { ...st, png }]) {
          // The second of three has been counted with the first.
          const known = paired.has(one.id);
          paired.add(one.id);
          if (clear.has(one.mark)) clear.set(one.mark, 0);
          if (!one.partly) unmarked(one, one.png); else if (!known) leftUnder();
        }
      }
      if (same || menu) keep(st, near, png);
      pairPictures += pictures - first;
      pairTime += Date.now() - from;
      waited += Date.now() - from;
      return same;
    };
    /**
     * On a page that never rests: whether something plain to see comes and goes with the focus further away
     * as well, a ring around the whole card or an arrow beside the line. A slide does not come back with it.
     */
    const comesAlong = async (st, near, { rest, later, now }) => {
      const still = [...squaresOf(near, rest), ...placesThatDiffer(rest, later ?? rest).keys()];
      const again = differBesides(rest, now, new Set(still)) && await onceMore(st);
      return Boolean(again) && differBesides(rest, now, new Set([...still, ...placesThatDiffer(now, again).keys()]));
    };
    const doubt = (st, near, png) => { unconfirmed.push(st.id); keep(st, near, png); };
    const closes = (st, near, png) => { inMenus.set(st.id, st.home); menu = st.home; keep(st, near, png); };
    /** `unsure`: why a pale one has to be looked at, where that is so. `more`: it is not all there is of the mark. */
    const tooWeak = (st, mark, png, unsure, more = false) => {
      if (weak.some((w) => w.id === st.id)) return;
      const verdict = judgeMark(mark);
      // What lies exactly on the outline the style asks for is the outline, whatever moves elsewhere.
      const settled = !more && verdict !== 'partly' && (mark.outline || (!unsure && mark.flat));
      weak.push({
        id: st.id,
        kind: st.mark,
        verdict,
        settled,
        note: (verdict === 'cut' ? `${mark.plain} pixel(s) of the window change${mark.atEnds ? ', where the link begins and ends in its line: a block stands in it, and no ring is drawn around that' : ''}`
          : `${verdict === 'partly' ? `${mark.strong} pixel(s) of it reach 3:1, the rest is ` : ''}${mark.colours[0]} on ${mark.colours[1]}: ${(Math.floor(mark.ratio * 100) / 100).toFixed(2)}:1, needed 3:1`) + (unsure && !settled ? `; ${unsure}, so look` : ''),
        cause: verdict === 'cut' ? null : `${mark.colours[0]} on ${mark.colours[1]}`,
        shot: weak.length < 2 * PICTURES ? { png, box: withMark(st.box, mark.box), close: true } : null,
      });
    };
    let neverOver = null;
    const lookForIndicator = async (st) => {
      leaving = passed;
      passed = st;
      const { x, y, width, height } = st.box ?? {};
      const near = { x: x - NEAR_PX, y: y - NEAR_PX, width: width + 2 * NEAR_PX, height: height + 2 * NEAR_PX };
      const inside = { x: x + 1, y: y + 1, width: width - 2, height: height - 2 };
      if (menu) inMenus.set(st.id, menu);
      if (obscured.has(st.id) || !(st.plain || (marks && st.mark))) return;
      if (st.covered) { if (!menu) looks.under++; return; }
      stats.compared++;
      if (menu && goesAlong(st)) return;
      const last = before;
      before = null;
      if ((!goesAlong(st) && await sameAsBefore(st, near, last)) || menu) return;
      if (st.plain) {
        if (captures >= CAPTURE_LIMIT) { skippedCaptures++; stats.compared--; return; }
        captures++;
      } else {
        // One that can be made out speaks for all that look like it, three where each lies on another part of a picture.
        if ((clear.get(st.mark) ?? 0) >= (st.picture ? 3 : 1)) return;
        if (looks.measured >= MARK_LIMIT) { looks.left++; return; }
      }
      await untilItHasLeft(st);
      let seen = await withAndWithout(st, near);
      const moves = () => !!seen.later && differIn(seen.rest, seen.later, near);
      // Right at the element something else changed, a menu beside it on its way out for one. That is over in a moment.
      // Where it is not, there is a film or the like, and the next element here is not asked twice.
      if (moves() && neverOver !== st.scroll && await walkCall(page, 'refocus', st.id)) {
        await walkCall(page, 'pause', LATE_MS);
        if (await keyedOn([['Shift+Tab', null], ['Tab', st.id]])) seen = await withAndWithout(st, near);
        else await walkCall(page, 'refocus', st.id);
        if (moves()) neverOver = st.scroll;
      }
      if (seen.same || (!seen.gone && !seen.own && !moves() && !differIn(seen.rest, seen.now, near))) seen = await afterAWhile(st, near, seen) ?? seen;
      const { focused, blurred, still, own, same: alike, rest, now, later, gone } = seen;
      if (gone) { closes(st, near, focused); return; }
      if (!st.plain) {
        looks.measured++;
        if (!clear.has(st.mark)) { looks.kinds++; clear.set(st.mark, 0); }
      }
      const speaksForAll = () => { if (st.mark) clear.set(st.mark, clear.get(st.mark) + 1); };
      const measured = (a, b, within) => measureMark(a, b, { ring: st.ring, ends: st.ends, within });
      if (st.pulses && await walkCall(page, 'pulses', st.id) < st.pulses) {
        if (await atItsBest(st, near, rest ?? decodePng(blurred))) speaksForAll(); else doubt(st, near, focused);
        return;
      }
      const nothing = async () => {
        if (!await canBeSeen(st, blurred)) { leftUnder(); return; }
        if (!await standsThere(st)) { looks.moving++; doubt(st, near, focused); return; }
        if (await comesLate(st, blurred, near, () => walkCall(page, 'takeFocus'))) return;
        const close = closeTo(st.box);
        const without = await withoutIt(st, near, close, blurred);
        if (!without) { if ((await markUnder(st, near) ?? 'missing') !== 'missing') leftUnder(); else unmarked(st, focused); return; }
        if (!marks) return;
        const mark = measured(without, decodePng(focused), close);
        if (judgeMark(mark) === 'clear') speaksForAll(); else tooWeak(st, mark, focused, 'a script leaves it there when the focus goes');
      };
      if (alike) {
        // What moves by itself may have looked the same twice and otherwise the third time.
        if (still || (!moves() && await watchedOnly(rest, now, st.scroll, [near], later))) await nothing(); else doubt(st, near, focused);
        return;
      }
      // Where something on the page moves by itself, only what lies around the element is looked at, if that is at rest.
      const around = own ? null : near;
      if (around) {
        looks.moving++;
        const here = moves();
        const nothingHere = (st.plain || !here) && !differIn(rest, now, near);
        if (nothingHere && await watchedOnly(rest, now, st.scroll, [near], later ?? rest)) { await nothing(); return; }
        if (nothingHere || (st.plain && await movesAlone(st, rest, now, near, later ?? rest))) doubt(st, near, focused);
        else if (st.plain && !differIn(rest, now, inside)) keep(st, near, focused, { marked: true });
        if (nothingHere || st.plain) return;
        if (here) {
          const ratio = st.ring ? outlineRatio(rest, st.ring) : null;
          if (ratio >= 3) clear.set(st.mark, clear.get(st.mark) + 1);
          else if (ratio !== null && st.ring.alone) weak.push({ id: st.id, verdict: 'faint', settled: false, note: `the colour of the outline reaches ${ratio.toFixed(2)}:1 on what lies under it; the page never rests, so look`,
            shot: weak.length < 2 * PICTURES ? { png: focused, box: near, close: true } : null });
          // A shadow or a new ground, or a line that nobody sees: that takes a picture at rest.
          else if (!st.browsers) doubt(st, near, focused);
          return;
        }
      }
      // Nothing changes at the element, something does elsewhere. The next stop tells whether that goes along with the focus.
      if (own && !differIn(rest, now, near)) {
        if (goesAlong(st)) speaksForAll(); else keep(st, near, focused);
        return;
      }
      if (!marks) return;
      const mark = measured(rest, now, around ?? undefined);
      const verdict = judgeMark(mark);
      if (verdict === 'clear' || (st.browsers && (verdict === 'faint' || verdict === 'partly'))) {
        // The same question where the element has a mark of its own, but a poor one.
        const mine = around || st.browsers ? null : measured(rest, now, near);
        if (!mine || judgeMark(mine) === 'clear' || goesAlong(st)) {
          // A panel that opens with the element is no mark of the others that look like it.
          if (around || st.browsers || !differOutside(rest, now, near)) speaksForAll();
          const itsOwn = st.browsers || mark.outline || goesAlong(st) || judgeMark(measured(rest, now, inside)) === 'clear';
          if (!itsOwn) keep(st, near, focused, { marked: true });
          return;
        }
        if (last?.mine) {
          const same = !differOutside(last.now, now, last.near, near);
          count(last, same);
          if (same) for (const one of [last, { ...st, mine, png: focused }]) tooWeak(one, one.mine, one.png);
        }
        keep(st, near, focused, { now, mine });
        return;
      }
      // Something moved, and it was not this element.
      if (verdict === 'missing') { doubt(st, near, focused); return; }
      if (await markUnder(st, near) === 'clear') { leftUnder(); return; }
      const more = around !== null && await comesAlong(st, near, seen);
      tooWeak(st, mark, focused, more ? 'something further away changes with it' : around && 'other parts of the page move', more);
    };

    // ---- forward ----------------------------------------------------------
    const seq = [];
    const position = new Map();
    let last = null;
    let same = 0;
    let loop = null;
    let loopFrom = -1;
    // How many stops were known when focus was last on nothing in the page.
    let outsideAt = -1;
    let blindLoop = false;
    // What the stop has shown while Tab stayed on it.
    let shown = new Set();
    let movedInside = 0;
    // The stop the walk is in and cannot see into.
    let inside = null;
    let cameFrom = null;
    const started = Date.now();

    // What opens on the way brings stops along that were none at the start.
    const pressesMax = () => Math.min(MAX_PRESSES, Math.round(Math.max(stats.tabStops, seq.length) * 1.5) + 80 + movedInside);
    for (let n = 0; n < pressesMax(); n++) {
      if (Date.now() - started - waited > WALK_BUDGET_MS || Date.now() - started > WALK_MAX_MS) { stats.stopped = 'time budget'; break; }
      await pressNext('Tab');
      stats.presses++;
      let st;
      try { st = await walkCall(page, 'step'); } catch { st = null; }
      if (!st) { stats.stopped = 'the page went away'; break; }
      if (st.body) {
        // A text to read and nothing to press: a few more presses would find what is hidden in a frame or a component.
        if (!seq.length && !stats.tabStops && n + 1 >= NOTHING_PRESSES) { stats.complete = true; break; }
        last = cameFrom = null; outsideAt = seq.length;
        if (!inside) same = 0;
        continue;
      }

      const { key, blind } = await keyOf(page, st);
      // Between two buttons of a PDF viewer focus may be on nothing in the page.
      if (key === last || key === inside) {
        const now = blind || st.frame ? null : await walkCall(page, 'shows', st.id);
        // Not more often than it has parts: a clock in it shows something new for ever.
        if (now && last === key && !shown.has(now.sum) && shown.size <= now.parts + 1) { shown.add(now.sum); same = 0; movedInside++; continue; }
        last = key;
        if (++same >= STUCK_PRESSES) { loop = [key]; loopFrom = position.get(key); blindLoop = blind; break; }
        continue;
      }
      same = 0;
      last = key;
      shown = new Set();
      inside = blind ? key : null;
      arrived(st.id);
      if (position.has(key)) { loopFrom = position.get(key); loop = seq.slice(loopFrom); break; }
      position.set(key, seq.length);
      seq.push(key);
      const apart = st.frame ? 'inFrames' : st.opaque ? 'players' : st.covered ? null : st.caret ? 'carets' : st.unseen && 'unseen';
      if (apart) stats[apart]++;
      if (!blind && !st.frame) firstStop ??= st.id;
      if (cameFrom !== null && !blind && !st.frame) cameBy.set(st.id, cameFrom);
      cameFrom = blind || st.frame ? null : st.id;
      if (st.home !== menu) menu = null;
      if ((st.inView || st.covered) && !st.frame) {
        await lookForCover(st, 'Tab');
        await lookForIndicator(st);
      } else {
        noteScroll(st);
      }
    }
    stats.stops = seq.length;
    if (!loop && !stats.complete && !stats.stopped) stats.stopped = 'press limit';

    // ---- a loop that leaves part of the page out ---------------------------
    let trapped = false;
    if (loop) {
      const loopSet = new Set(loop);
      const facts = await walkCall(page, 'loop', [...new Set(loop.map(mainId))], [...new Set(seq.map(mainId))]);
      // Elements focused earlier in this walk and still there, yet outside the loop.
      const strays = !facts.gone && facts.left > 0;
      // No stray, but the loop sits in a dialog or fixed layer and controls behind it refuse focus.
      const held = !facts.gone && !strays && !!(facts.dialog || facts.overlay) && facts.blocked > 0 && facts.others >= 3;
      // Nothing left behind because the loop began at the first stop: focus never left the page, and part of it was never reached.
      const early = !facts.gone && !strays && !held && outsideAt <= loopFrom && facts.unvisited > 0;
      stats.complete = !strays && !held && !early;
      if (early) stats.unvisited = facts.unvisited;
      let atEnd = false;

      if ((strays || held || early) && facts.dialog) {
        // A dialog is meant to hold focus until one of its controls closes it.
        trapped = true;
        stats.heldBy = `dialog ${facts.dialog}`;
      } else if (strays || held || early) {
        trapped = true;
        const tries = blindLoop ? STUCK_PRESSES : loop.length + 2 + shown.size;
        const leaves = async (keys) => {
          for (let i = 0; i < tries; i++) {
            await page.keyboard.press(keys);
            const st = await walkCall(page, 'step').catch(() => null);
            if (!st) return true;
            // From a loop at the start of the page, "nothing focused" is the way out to the browser itself.
            if (st.body) { if (early) return true; continue; }
            const { key } = await keyOf(page, st);
            if (!loopSet.has(key)) return true;
          }
          return false;
        };
        const back = await leaves('Shift+Tab');
        let escape = false;
        if (!back) {
          await page.keyboard.press('Escape');
          await page.waitForTimeout(150);
          escape = await leaves('Tab');
        }

        // Leaving an embedded page that ends the document leads to the browser's
        // own controls. There are none here, so focus goes back into that page.
        atEnd = back && facts.lastFrame;

        const where = facts.holder ? ` inside ${facts.holder}` : '';
        const note = `Tab cycles through ${loop.length} element(s)${where}; Shift+Tab and Escape do not lead out`;
        if (atEnd) {
          stats.complete = true;
          trapped = false;
        } else if (back && !blindLoop) {
          if (strays || early) {
            checks.push({
              id: 'focus-loop',
              cls: 'flag',
              sc: '2.1.2',
              level: 'A',
              wcagVersion: '2.0',
              impact: 'moderate',
              message: 'Tab keeps cycling through part of the page.',
              detail: 'Tab reached the elements below and then went round them again '
                + (strays ? 'without visiting elements that had focus earlier in the walk. '
                  : `and never came to ${facts.unvisited} other tab stop(s) on the page. `) + 'Shift+Tab does lead out, so this is not a full keyboard trap, but '
                + 'content after the loop can only be reached backwards. Check the order by hand (2.1.2, 2.4.3).',
              nodes: facts.nodes.map((nd) => ({ ...nd, note: `loop of ${loop.length} element(s)` })),
            });
          }
        } else if (escape && !blindLoop) {
          stats.heldBy = `${facts.overlay || facts.holder || 'a group of elements'} until Escape`;
        } else if ((facts.overlay || held) && !blindLoop) {
          stats.heldBy = `layer ${facts.overlay || facts.holder}`;
          checks.push({
            id: 'focus-held-by-overlay',
            cls: 'flag',
            sc: '2.1.2',
            level: 'A',
            wcagVersion: '2.0',
            impact: 'serious',
            message: 'Keyboard focus is held inside a layer that is not marked up as a dialog.',
            detail: 'Tab and Shift+Tab stay inside the layer and Escape does not release focus. That is fine for a '
              + 'dialog that one of its own controls closes, and a keyboard trap otherwise. The layer carries no '
              + 'dialog role, so assistive technology is not told the rest of the page is unavailable. Confirm that '
              + 'a control inside closes it. The page behind the layer was not walked.',
            nodes: facts.nodes.map((nd) => ({ ...nd, note })),
          });
        } else if (blindLoop) {
          checks.push({
            id: 'focus-stuck-in-embedded-content',
            cls: 'flag',
            sc: '2.1.2',
            level: 'A',
            wcagVersion: '2.0',
            impact: 'serious',
            message: 'Keyboard focus did not leave embedded content.',
            detail: `${STUCK_PRESSES} Tab presses left focus on the same embedded element${back || escape ? '' : ', and so did Shift+Tab and Escape after them'}. `
              + 'The walk cannot see inside it, so this may be a long run of controls or a keyboard trap. '
              + 'Tab through it by hand.',
            nodes: facts.nodes.map((nd) => ({ ...nd, note: 'focus stayed here' })),
          });
        } else {
          checks.push({
            id: 'keyboard-trap',
            cls: 'report',
            sc: '2.1.2',
            level: 'A',
            wcagVersion: '2.0',
            impact: 'critical',
            message: 'Keyboard focus enters a part of the page and cannot leave it.',
            detail: 'Observed with real key presses. Tab reached the elements below and then kept cycling through '
              + 'them; Shift+Tab stayed inside, and so did Tab after Escape. '
              + (strays
                ? `${facts.left} element(s) that had focus earlier in the same walk are still on the page and can no `
                  + `longer be reached${facts.leftSample.length ? ` (for example ${facts.leftSample.join(', ')})` : ''}. `
                : `${facts.unvisited} other tab stop(s) on the page were never reached`
                  + `${facts.unvisitedSample.length ? ` (for example ${facts.unvisitedSample.join(', ')})` : ''}. `)
              + 'WCAG 2.1.2 No Keyboard Trap. The one case this cannot rule out is an exit key the page documents '
              + 'in its own text.',
            nodes: facts.nodes.map((nd) => ({ ...nd, note })),
          });
        }
      }
    }

    // ---- backward: the direction in which a bar at the top covers focus -----
    if (stats.complete && !trapped) {
      const backStarted = Date.now();
      waited = 0;
      onCovers = 0;
      const presses = Math.min(stats.presses, MAX_PRESSES);
      for (let n = 0; n < presses; n++) {
        if (Date.now() - backStarted - waited > BACK_BUDGET_MS) break;
        await pressNext('Shift+Tab');
        stats.backPresses++;
        const st = await walkCall(page, 'step').catch(() => null);
        if (!st) break;
        if (st.body) continue;
        arrived(st.id);
        if (!(st.inView || st.covered) || st.frame) { noteScroll(st); continue; }
        await lookForCover(st, 'Shift+Tab');
      }
    }

    // ---- page loads started by focus ----------------------------------------
    const suspects = [...new Set(loads.flatMap((load) => load.ids))];
    const changing = [];
    for (const id of suspects.slice(-8)) {
      // It may have been the field before that sends the visitor away when the focus leaves it.
      await walkCall(page, 'takeFocus').catch(() => {});
      await page.waitForTimeout(CONTEXT_WAIT_MS);
      if (await focusAgain(id, () => { loads.length = 0; }).catch(() => false) !== 'there') continue;
      await page.waitForTimeout(CONTEXT_WAIT_MS);
      if (loads.length) changing.push({ id, to: loads[0].to });
    }

    // ---- tab stops that never held focus -------------------------------------
    let removed = [];
    if (stats.complete && !trapped) {
      const rest = await walkCall(page, 'unreached', UNREACHED_LIMIT).catch(() => null);
      stats.missed = rest ? rest.missed : null;
      removed = rest ? rest.removed : [];
    }

    stats.shownNow = await walkCall(page, 'shownNow').catch(() => []);
    for (const id of [...obscured.keys(), ...dimmed.keys()]) coversLeft.delete(id);
    if (coversLeft.size) stats.coversLeft = coversLeft.size;

    // ---- findings ------------------------------------------------------------
    looks.menu = [...inMenus.keys()].filter((id) => !missing.has(id)).length;
    // A slide that turned away by itself has one link, and how many do so is chance. A menu has more.
    const homes = [...inMenus.values()];
    looks.menuLinks = homes.filter((home) => homes.indexOf(home) !== homes.lastIndexOf(home)).length;
    if (marks) stats.marks = looks;
    const unclear = unconfirmed.filter((id) => !missing.has(id));
    const ids = [...new Set([...obscured.keys(), ...dimmed.keys(), ...missing.keys(), ...unclear, ...weak.map((w) => w.id), ...changing.map((c) => c.id), ...removed])];
    const info = new Map((await walkCall(page, 'info', ids)).map((i) => [i.id, i]));
    const node = (id, seen) => ({ selector: info.get(id)?.selector ?? null, html: info.get(id)?.html ?? null, ...seen });

    if (removed.length) {
      checks.push({
        id: 'focus-removed',
        cls: 'report',
        sc: '2.1.1',
        level: 'A',
        wcagVersion: '2.0',
        impact: 'critical',
        message: 'A script takes keyboard focus away from elements the moment they receive it.',
        detail: 'Tab went once round the page without ever resting on the elements below. Each was then given focus '
          + 'twice: the focus event arrived both times and focus was on nothing right after, with the element still '
          + 'in place and visible. Enter and Space therefore never reach it, and nothing shows where focus is. '
          + 'Look for blur() in a focus handler, often added to hide the outline. WCAG 2.1.1 Keyboard, also 2.4.7 '
          + 'and 3.2.1 (failure F55).',
        nodes: removed.map((id) => node(id, { note: 'focus arrived and was removed, twice' })),
      });
    }
    if (obscured.size) {
      checks.push({
        id: 'focus-obscured',
        cls: 'report',
        sc: '2.4.11',
        level: 'AA',
        wcagVersion: '2.2',
        impact: 'serious',
        message: 'Elements are entirely covered by a fixed or sticky layer when they receive keyboard focus.',
        detail: 'Observed with real key presses in this viewport. Each element below took focus while lying under '
          + 'the layer named in its note. Captures confirm both halves: with the layer in place, removing the element '
          + 'changes nothing that could be seen; with the layer removed, the element is there. A keyboard user cannot see '
          + 'what they are about to activate. A focus ring that sticks out beside the layer does not change that: it is no part '
          + 'of the element (Understanding 2.4.11). Give the page scroll-padding that matches the layer, or stop the layer '
          + 'from overlapping content. WCAG 2.4.11 Focus Not Obscured (Minimum); it applies to layers the page '
          + 'shows on its own, including ones that can be dismissed (failure F110; technique C43 for the fix).',
        nodes: [...obscured].map(([id, seen]) => node(id, seen)),
      });
    }
    if (dimmed.size) {
      checks.push({
        id: 'focus-obscured-unconfirmed',
        cls: 'flag',
        sc: '2.4.11',
        level: 'AA',
        wcagVersion: '2.2',
        impact: 'serious',
        message: 'Elements lie under a layer when they receive keyboard focus, and little of them can be made out.',
        detail: 'Observed with real key presses. Each element below took focus while lying under the layer named in its note. '
          + 'Something of it comes through the layer or sticks out beside it, but that reaches less than 3:1; without the layer it '
          + 'reaches more. The element is not entirely hidden (WCAG 2.4.11), yet the mark of keyboard focus has to be visible (2.4.7) '
          + 'and to reach 3:1 with the layer over it (1.4.11). Scroll-padding that matches the layer settles all three.',
        nodes: [...dimmed].map(([id, seen]) => node(id, seen)),
      });
    }
    const bare = [...missing].filter(([id]) => !obscured.has(id));
    if (bare.length) {
      const check = noMark(bare.map(([id, shot]) => node(id, {
        note: `the viewport looks the same with ${paired.has(id) ? 'focus on it and on the link next to it' : 'and without focus'}`,
        cause: why.get(id) ?? null,
        shot,
      })));
      if (skippedCaptures) check.detail += ` ${skippedCaptures} more candidate(s) were not captured; see focus-indicator-unconfirmed.`;
      checks.push(check);
    }
    if (unclear.length || skippedCaptures) {
      checks.push({
        id: 'focus-indicator-unconfirmed',
        cls: 'flag',
        sc: '2.4.7',
        level: 'AA',
        wcagVersion: '2.0',
        impact: 'serious',
        message: 'Some elements may show no focus indicator; the captures were not conclusive.',
        detail: 'No picture tells whether anything marks these elements when they take focus: the page kept moving '
          + 'there, the element fills the window, or the limit on captures per viewport was reached'
          + (skippedCaptures ? ` (${skippedCaptures} element(s) over the limit of ${CAPTURE_LIMIT}, not listed)` : '')
          + '. Tab to them and look.',
        nodes: unclear.slice(0, 20).map((id) => node(id, {
          note: tooTall.has(id) ? 'it fills the window, and its mark may lie outside: scroll to its edge and look' : 'page did not hold still for the comparison',
        })),
        found: unclear.length,
      });
    }
    const seen = (list) => list.map(({ id, note, cause, shot }) => node(id, { note, cause, shot }));
    // What can be made out under a longer word can be made out under a short one.
    const faint = weak.filter((w) => !obscured.has(w.id) && (w.verdict === 'faint' || (w.verdict === 'partly' && !clear.get(w.kind))));
    for (const [id, cls, list] of [
      ['focus-mark-faint', 'report', faint.filter((w) => w.settled)],
      ['focus-mark-faint-unconfirmed', 'flag', faint.filter((w) => !w.settled)],
    ]) {
      if (!list.length) continue;
      checks.push({
        id,
        cls,
        sc: '1.4.11',
        level: 'AA',
        wcagVersion: '2.1',
        impact: 'serious',
        message: 'What marks the keyboard focus stands out from its surroundings by less than 3:1.',
        detail: 'Observed with real key presses. The window with focus on the element and with focus nowhere were compared pixel by pixel: '
          + 'something is drawn, and no part of it, anywhere in the window, reaches 3:1 against the colour that was there before or against '
          + 'the page beside it. The ring a browser draws by itself is exempt and is not listed, one whose colour the site has chosen is. WCAG 1.4.11 Non-text Contrast.'
          + (cls === 'flag' ? ' The pictures do not settle these: the element changes its colours on uneven ground, a small part of the mark does reach 3:1, or the page never rests.' : ''),
        nodes: seen(list),
      });
    }
    const cut = weak.filter((w) => w.verdict === 'cut' && !obscured.has(w.id));
    if (cut.length) {
      checks.push({
        id: 'focus-mark-cut',
        cls: 'flag',
        sc: '2.4.7',
        level: 'AA',
        wcagVersion: '2.0',
        impact: 'serious',
        message: 'Of the mark of keyboard focus next to nothing is painted.',
        detail: 'Observed with real key presses. The style of the element changes on focus, and the window with focus and without it differ '
          + 'in a few pixels only. Usually a box around it with overflow: hidden cuts the ring off. An inline link that holds a block gets no '
          + 'ring around the block at all: display: inline-block or block on the link repairs that. WCAG 2.4.7 Focus Visible.',
        nodes: seen(cut),
      });
    }
    if (changing.length) {
      checks.push({
        id: 'focus-changes-context',
        cls: 'report',
        sc: '3.2.1',
        level: 'A',
        wcagVersion: '2.0',
        impact: 'serious',
        message: 'Moving keyboard focus onto an element loads another page or opens a window.',
        detail: 'Observed twice: once during the walk with Tab, once more when focus was put on the element again. '
          + 'Nothing was activated; receiving focus alone started the change. The loads were cancelled so the scan '
          + 'could stay on the page. WCAG 3.2.1 On Focus.',
        nodes: changing.map((c) => node(c.id, { note: `receiving focus started a load of ${c.to}` })),
      });
    }
  } finally {
    await page.unroute('**/*', onRoute).catch(() => {});
    page.context().off('page', onPopup);
    await walkCall(page, 'end').catch(() => {});
    await page.evaluate(() => window.__wcagChecks.keyboard.end()).catch(() => {});
  }

  return { checks, stats };
}
