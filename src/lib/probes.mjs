// Checks that act on the page: they press keys, move the pointer, change the
// viewport or add a stylesheet, and read what the page does in response.
//
// They run after everything that only reads the page, because they leave it in
// a different state. Each one reports through check objects, the same shape the
// in-page checks use; stats say how far each one got, so that a clean result
// can be told apart from a check that could not finish.

import { injectChecks, toFindings, checkError } from './extra-checks.mjs';
import { decodePng } from './png.mjs';
import { runStateContrast } from './state-contrast.mjs';
import { runTabWalk } from './tab-walk.mjs';
import { addOwnInitScript } from './world.mjs';

const shoot = (page) => page.screenshot({ type: 'png', scale: 'css', animations: 'allow' });

// text-spacing-clipped (report, 1.4.12)
//   With the four spacing values of the criterion applied, text that was fully
//   visible is cut off by a clipping ancestor. Measured in the page, twice with
//   the spacing and twice without.
//
// text-spacing-truncated (flag)
//   The same, where the element truncates by design: an ellipsis, a line clamp, or
//   a box that cut off other text before, as one that opens with "Show more" does.
//   That is a failure only if the full text cannot be reached another way.
async function runTextSpacing(page, { pictures }) {
  const out = await page.evaluate(() => window.__wcagProbes.spacing.run(15));
  // Without the spacing there is nothing to see, so the picture is taken here or not at all.
  const lists = [out.clipped, out.truncated, out.scripted];
  for (const node of lists.flat()) node.shot = null;
  const shown = pictures ? lists.flatMap((list) => list.slice(0, 4)) : [];
  try {
    for (const node of shown) {
      const box = await page.evaluate((path) => window.__wcagProbes.spacing.show(path), node.selector);
      if (box) node.shot = { png: await shoot(page), box };
    }
  } finally {
    if (shown.length) {
      await page.evaluate(async () => {
        await window.__wcagProbes.spacing.apply(false);
        window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      });
    }
  }
  const checks = [];
  if (out.clipped.length) {
    checks.push({
      id: 'text-spacing-clipped',
      cls: 'report',
      sc: '1.4.12',
      level: 'AA',
      wcagVersion: '2.1',
      impact: 'serious',
      message: 'Text is cut off when the user increases text spacing.',
      detail: 'With line height 1.5, letter spacing 0.12em, word spacing 0.16em and paragraph spacing 2em applied, '
        + 'text that was fully visible is clipped by the elements below: at least half a line is hidden vertically, '
        + 'or about a character horizontally. The spacing was applied and removed twice and the result was the same '
        + 'both times. The usual cause is a fixed height or width together with overflow: hidden; let the box grow '
        + 'with its content. WCAG 1.4.12 Text Spacing (failure F104).'
        + ' Text that is cut with an ellipsis or a line clamp, or by a box that never showed all of its text, is listed '
        + 'apart, as text-spacing-truncated, and a box whose size a script writes as text-spacing-clipped-unconfirmed.',
      nodes: out.clipped,
      found: out.found.clipped,
    });
  }
  if (out.scripted.length) {
    checks.push({
      id: 'text-spacing-clipped-unconfirmed',
      cls: 'flag',
      sc: '1.4.12',
      level: 'AA',
      wcagVersion: '2.1',
      impact: 'moderate',
      message: 'Text is cut off under increased text spacing by a box whose size is written by a script.',
      detail: 'Same measurement as text-spacing-clipped, but the box that cuts the text, or a box between it and '
        + 'the text, has its height or width in the style attribute, which is where a script that fits a box to '
        + 'its content writes it: a carousel sizing its slides, equal-height cards. Such a box usually follows the content the next time the script runs (the next '
        + 'slide, a resize) and does not cut at all when the spacing is in place while the page loads. The cut '
        + 'seen here may therefore not last. Apply the spacing, wait for the carousel to move on or resize the '
        + 'window, and report it under 1.4.12 only if the text is still cut.',
      nodes: out.scripted,
      found: out.found.scripted,
    });
  }
  if (out.truncated.length) {
    checks.push({
      id: 'text-spacing-truncated',
      cls: 'flag',
      sc: '1.4.12',
      level: 'AA',
      wcagVersion: '2.1',
      impact: 'moderate',
      message: 'Text that was shown in full becomes truncated when the user increases text spacing.',
      detail: 'Same measurement as text-spacing-clipped, but these elements truncate on purpose: with an ellipsis or '
        + 'a line clamp, or because the box never showed all of its text, like one that opens with "Show more" or a strip '
        + 'that moves with arrows. That passes 1.4.12 when the full text stays available, for example on focus, on activation '
        + 'or on the page the element links to, and fails when the truncated part cannot be reached. Check each one.',
      nodes: out.truncated,
      found: out.found.truncated,
    });
  }
  return { checks, stats: { textRuns: out.measured, cutOff: out.runs } };
}

// orientation-locked (report, 1.3.4)
//   The viewport is turned to the other orientation and back. Reported when the
//   root, the body or a wrapper that holds nearly all the text carries a quarter
//   turn in one orientation and not in the other, and the words in it lie on their
//   side: the page stays the way the author wants it while the device is turned.
//
// orientation-content-replaced (flag)
//   In one orientation only, a single layer with nothing to operate covers the
//   whole viewport, or nearly all the text is gone. Usually a "turn your device"
//   message; a person confirms.
async function runOrientation(page, viewport, { pictures }) {
  if (viewport.h <= viewport.w) return { checks: [], stats: { skipped: 'viewport is not portrait' } };
  const read = async () => {
    const seen = await page.evaluate(() => window.__wcagProbes.orientation.read());
    const telling = seen.turned.length || seen.blocker;
    // The whole window is the subject here, so nothing on it is outlined.
    seen.shot = pictures && telling ? { png: await shoot(page), box: null } : null;
    return seen;
  };
  const settle = async () => {
    await page.evaluate(() => window.__wcagChecks.util.frames(2));
    await page.waitForTimeout(250);
  };

  await page.evaluate(() => window.scrollTo(0, 0));
  await settle();
  const portrait = await read();
  let landscape;
  try {
    await page.setViewportSize({ width: viewport.h, height: viewport.w });
    await settle();
    landscape = await read();
    // A page that builds itself anew for the other width can put its loading screen
    // up again. A request to turn the device stays where it is.
    const lost = (o) => (o.blocker && !portrait.blocker) || (portrait.text >= 200 && o.text < portrait.text * 0.15);
    for (let i = 0; i < 8 && lost(landscape); i++) {
      await page.waitForTimeout(500);
      landscape = await read();
    }
  } finally {
    await page.setViewportSize({ width: viewport.w, height: viewport.h });
    await page.waitForTimeout(150);
  }

  const size = (o) => `${o.w} x ${o.h}`;
  const checks = [];
  const locked = [];
  for (const [here, there, name, other] of [[landscape, portrait, 'landscape', 'portrait'], [portrait, landscape, 'portrait', 'landscape']]) {
    for (const el of here.turned) {
      if (there.turned.some((t) => t.selector === el.selector)) continue;
      locked.push({ ...el, shot: here.shot, note: `turned a quarter turn in ${name} (${size(here)}), not in ${other} (${size(there)})` });
    }
  }
  if (locked.length) {
    checks.push({
      id: 'orientation-locked',
      cls: 'report',
      sc: '1.3.4',
      level: 'AA',
      wcagVersion: '2.1',
      impact: 'serious',
      message: 'The page is locked to one display orientation.',
      detail: 'The viewport was turned from portrait to landscape. The element below, which holds the page as a '
        + 'whole, is rotated by a quarter turn in one orientation only, so the content keeps its direction while '
        + 'the device is turned. A user whose device is mounted in a fixed position cannot read it. '
        + 'WCAG 1.3.4 Orientation (failure F97). The criterion allows a lock only where one orientation is '
        + 'essential, such as a bank cheque or a piano keyboard.',
      nodes: locked,
    });
  }

  const replaced = [];
  for (const [here, there, name, other] of [[landscape, portrait, 'landscape', 'portrait'], [portrait, landscape, 'portrait', 'landscape']]) {
    if (here.blocker && !there.blocker) {
      replaced.push({
        selector: here.blocker.selector,
        html: here.blocker.html,
        shot: here.shot,
        note: `covers the whole viewport in ${name} (${size(here)}) and not in ${other}; its text: "${here.blocker.text}"`,
      });
    } else if (there.text >= 200 && here.text < there.text * 0.15 && !locked.length) {
      replaced.push({
        selector: 'body',
        html: null,
        note: `${here.text} characters of text in ${name} (${size(here)}) against ${there.text} in ${other}`,
      });
    }
  }
  if (replaced.length) {
    checks.push({
      id: 'orientation-content-replaced',
      cls: 'flag',
      sc: '1.3.4',
      level: 'AA',
      wcagVersion: '2.1',
      impact: 'serious',
      message: 'In one display orientation the page content is covered or gone.',
      detail: 'The viewport was turned from portrait to landscape and back. In one orientation only, a layer with '
        + 'no control in it covers the whole viewport, or nearly all the text is no longer shown. That is how a '
        + '"please turn your device" message behaves, which fails 1.3.4 unless the orientation is essential (failure F100). '
        + 'Turn a phone or resize the window and look.',
      nodes: replaced,
    });
  }
  return { checks, stats: { turned: `${size(portrait)} to ${size(landscape)}`, locked: locked.length, replaced: replaced.length } };
}

// hover-content (flag, 1.4.13)
//   The pointer is moved onto items of the navigation that have a hidden panel
//   of links, and onto elements described by a hidden tooltip. Where a panel
//   appears, two things are tried: Escape, and moving the pointer onto the
//   panel. Listed when Escape leaves it open or when it goes away under the
//   pointer. The next item is tried when the panel before it has closed. Nothing is
//   clicked.
const HOVER_LIMIT = 4;
const HOVER_SHOW_MS = 400;
const HOVER_STAY_MS = 700;
const MENU_CLOSES_MS = 1000;
const MENU_WAIT_MS = 1500;

async function runHover(page) {
  const call = (name, ...args) => page.evaluate(([n, a]) => window.__wcagProbes.hover[n](...a), [name, args]);
  const park = async () => {
    await page.mouse.move(1, 1);
    await page.waitForTimeout(250);
  };

  await page.evaluate(() => {
    const a = document.activeElement;
    if (a && a !== document.body && a.blur) a.blur();
    window.scrollTo(0, 0);
  });
  await park();
  // A menu the walk with Tab has just left may take its time to close, and only closed ones are asked.
  await page.waitForTimeout(MENU_CLOSES_MS);
  const { targets, found } = await call('targets', HOVER_LIMIT);
  const nodes = [];
  const pointerOnly = [];
  const ways = [];
  let revealed = 0;
  let coveringNothing = 0;
  let stayedOpen = 0;
  /** Whether the panel goes away now that the pointer has left. Many menus wait most of a second. */
  const closes = async (id) => {
    for (const from = Date.now(); (await call('state', id)).shown; await page.waitForTimeout(250)) {
      if (Date.now() - from > MENU_WAIT_MS) return false;
    }
    return true;
  };

  try {
    let last = null;
    for (const target of targets) {
      await park();
      // While the panel before is open its links count as covered by the next one.
      if (last !== null) await closes(last);
      last = target.id;
      const at = await call('place', target.id);
      if (!at) continue;
      const point = async () => {
        await page.mouse.move(at.x, at.y, { steps: 4 });
        await page.waitForTimeout(HOVER_SHOW_MS);
        return call('state', target.id);
      };
      await park();
      if ((await call('state', target.id)).shown) continue;
      let state = await point();
      if (!state.shown) continue;
      revealed++;
      const { panel, covers, first } = state;
      const shot = { png: await shoot(page), box: state.box };

      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
      const escapeCloses = !(await call('state', target.id)).shown;
      if (escapeCloses) {
        await park();
        state = await point();
      }

      let stays = null;
      if (state.shown) {
        await page.mouse.move(state.x, state.y, { steps: 6 });
        await page.waitForTimeout(HOVER_STAY_MS);
        stays = (await call('state', target.id)).shown;
      }

      const notes = [];
      // A panel that covers nothing may stay open: 1.4.13 asks for a way to
      // dismiss only what lies over other content.
      if (!escapeCloses && covers) notes.push('Escape does not close it');
      else if (!escapeCloses) coveringNothing++;
      if (stays === false) notes.push('it goes away when the pointer moves onto it');
      const what = notes.join('; ');
      const alike = what && target.menu && nodes.find((n) => n.menu === target.menu && n.what === what);
      if (alike) alike.count++;
      else if (what) {
        const over = covers ? `, over ${covers} other ${covers === 1 ? 'element' : 'elements'}${first ? ` such as "${first}"` : ''}` : '';
        nodes.push({ selector: target.selector, html: target.html, shot, menu: target.menu, what, count: 1, shows: `hover shows ${panel}${over}; ${what}` });
      }

      // The same panel without a pointer.
      await park();
      if (!await closes(target.id)) { stayedOpen++; continue; }
      const way = await call('keyboard', target.id);
      ways.push(way.keyboard);
      if (way.keyboard === null) {
        pointerOnly.push({ selector: target.selector, html: target.html, note: `hover shows ${panel} ("${way.text}")`
          + `${way.controls ? ` with ${way.controls} control(s), ${way.lost} of them nowhere else on the page` : ''}; `
          + `${way.stops ? 'it stays closed when the trigger has keyboard focus' : 'the trigger cannot take keyboard focus'}, and `
          + `${way.unreachable ? `the button for it (${way.unreachable}) is left out of the Tab order` : 'there is no button for it'}`, shot });
      }
    }
  } finally {
    await park().catch(() => {});
  }
  // One entry for a menu whose items all behave alike.
  for (const n of nodes) n.note = n.shows + (n.count > 1 ? `; the same on ${n.count} of the ${targets.length} items tried` : '');

  const checks = [];
  if (nodes.length) {
    checks.push({
      id: 'hover-content',
      cls: 'flag',
      sc: '1.4.13',
      level: 'AA',
      wcagVersion: '2.1',
      impact: 'moderate',
      message: 'Content that appears on pointer hover may not be dismissible or hoverable.',
      detail: 'The pointer was moved onto each element below and a panel appeared; nothing was clicked. WCAG 1.4.13 '
        + 'asks three things of such content: that it can be dismissed without moving the pointer, usually with '
        + 'Escape, unless it covers nothing else; that the pointer can move onto it without it going away; and '
        + 'that it stays until the user leaves or dismisses it. The note says which of these the panel did not '
        + 'do here. A user who enlarges the page has to move the pointer across such panels to read them. '
        + 'Confirm by hand, and check the same on keyboard focus.',
      nodes,
    });
  }
  if (pointerOnly.length) {
    checks.push({
      id: 'hover-only-content',
      cls: 'flag',
      sc: '2.1.1',
      level: 'A',
      wcagVersion: '2.0',
      impact: 'serious',
      message: 'Content that a mouse pointer brings up cannot be reached with the keyboard.',
      detail: 'The pointer was moved onto each element below and a panel appeared. The same panel never took part in the walk with '
        + 'Tab, it does not come up when the element has keyboard focus, and no button for it was found. People who use a keyboard, '
        + 'a switch or a touch screen do not get this content. A menu whose links are all on the page the menu item leads to is '
        + 'the one case to check by hand (WCAG 2.1.1 Keyboard; show the panel on :focus-within, or give it a button).',
      nodes: pointerOnly,
    });
  }
  return { checks, stats: { tried: targets.length, found, revealed, coveringNothing, stayedOpen, listed: nodes.length, pointerOnly: pointerOnly.length, ways } };
}

// Keeps a record of what the page changes by itself, from the moment the
// document is created: for every element, the times at which its class, style
// or content changed. Passive; added to the context before the page opens.
const MOTION_WATCH = `(() => {
  if (window.top !== window || window.__wcagMotion) return;
  const rec = { t0: performance.now(), seen: new Map(), dropped: 0, back: new Set() };
  window.__wcagMotion = rec;
  // What loads does not go back to a value it had, and a picture that loads gets one new address. A show does both.
  const had = new Map();
  const comesBack = (el, m) => {
    if (m.type !== 'attributes' || rec.back.has(el)) return;
    const key = m.attributeName;
    // An empty class is no class. An empty hidden is hidden.
    const plain = (value) => (key === 'hidden' ? value : !value ? '' : value.length > 2000 ? value.length + value.slice(0, 2000) : value);
    if (!had.has(el)) had.set(el, {});
    const values = had.get(el)[key] ||= new Set();
    if (values.size < 20) values.add(plain(m.oldValue));
    const addresses = key === 'src' ? [...values].filter(Boolean).length : 0;
    if (values.has(plain(el.getAttribute(key))) || addresses > 1) rec.back.add(el);
  };
  // A script that writes the value that is already there, or swaps a node for
  // its twin, changes nothing on screen.
  const same = (m) => {
    if (m.type === 'attributes') return m.target.getAttribute(m.attributeName) === m.oldValue;
    if (m.type === 'characterData') return m.target.data === m.oldValue;
    const added = m.addedNodes, removed = m.removedNodes;
    if (added.length !== removed.length || added.length > 20) return false;
    for (let i = 0; i < added.length; i++) if (!added[i].isEqualNode(removed[i])) return false;
    return true;
  };
  const note = (list) => {
    const now = performance.now();
    const arriving = document.readyState === 'loading';
    for (const m of list) {
      const el = m.target.nodeType === 1 ? m.target : m.target.parentElement;
      // What the page itself brings along while it is read is no change.
      if (!el || same(m) || (arriving && m.type === 'childList' && !m.removedNodes.length)) continue;
      let times = rec.seen.get(el);
      if (!times) {
        if (rec.seen.size >= 2000) { rec.dropped++; continue; }
        rec.seen.set(el, times = []);
      }
      if (!times.length || now - times[times.length - 1] >= 100) times.push(now);
      comesBack(el, m);
    }
  };
  const obs = new MutationObserver(note);
  obs.observe(document, {
    subtree: true, childList: true, characterData: true, characterDataOldValue: true,
    attributes: true, attributeOldValue: true, attributeFilter: ['class', 'style', 'src', 'hidden'],
  });
  rec.stop = () => obs.disconnect();
})();`;

const MOTION_WATCH_MS = 8500;
const MOTION_WATCH_MAX_MS = 16000;

export const armMotionWatch = (page) => addOwnInitScript(page, MOTION_WATCH);

const CANVAS_LOOK_FROM_MS = 5000;

/** Whether a box of the page looks different in two captures: more pixels than a blinking cursor has. */
function boxChanged(a, b, { x, y, width, height }) {
  const right = Math.min(a.width, Math.ceil(x + width));
  const bottom = Math.min(a.height, Math.ceil(y + height));
  let changed = 0;
  for (let row = Math.max(0, Math.floor(y)); row < bottom; row++) {
    for (let col = Math.max(0, Math.floor(x)); col < right; col++) {
      const i = (row * a.width + col) * a.channels;
      const apart = [0, 1, 2].reduce((sum, c) => sum + Math.abs(a.data[i + c] - b.data[i + c]), 0);
      if (apart > 12 && ++changed > 60) return true;
    }
  }
  return false;
}

/** Canvases whose picture still changes, twice in a row, when the page has been up for five seconds. */
async function movingCanvases(page, watched) {
  const boxes = await page.evaluate(() => window.__wcagProbes.motion.canvases());
  if (!boxes.length) return [];
  await page.waitForTimeout(Math.max(0, CANVAS_LOOK_FROM_MS - watched));
  const looks = [];
  for (let i = 0; i < 3; i++) {
    if (i) await page.waitForTimeout(700);
    // Hiding the caret writes a style on every text field, and the record would take that for movement.
    looks.push(decodePng(await page.screenshot({ type: 'png', scale: 'css', caret: 'initial', animations: 'allow' })));
  }
  return boxes.flatMap((box, i) => (boxChanged(looks[0], looks[1], box) && boxChanged(looks[1], looks[2], box) ? [i] : []));
}

// auto-motion (flag, 2.2.2)
//   Content that moves or changes by itself for more than five seconds: an
//   element that changed on its own at least three times, or twice after the
//   page had started up (a picture only when it came back to what it was: one that
//   loads late changes twice as well), or without a break for five seconds; an animation that
//   has no end; a canvas whose picture keeps changing; a video that plays
//   without controls. Read before any check has touched the page, so every change
//   in the record is the page's own. Whether it can be paused and whether it is
//   essential is left to a person.
export async function readMotion(page, { viewport, url }) {
  const ctx = { viewport, url };
  const started = Date.now();
  try {
    await injectChecks(page);
    const peek = () => page.evaluate(() => window.__wcagProbes.motion.peek());
    let state = await peek();
    let moving = [];
    if (state.watched !== null && state.scripted) {
      moving = await movingCanvases(page, state.watched);
      state = await peek();
      if (state.watched < MOTION_WATCH_MS) {
        await page.waitForTimeout(MOTION_WATCH_MS - state.watched);
        state = await peek();
      }
      // One change after start-up may be the first of a series: wait for the next.
      const until = Math.min(MOTION_WATCH_MAX_MS, state.waitUntil + 1000);
      if (state.waitUntil && until > state.watched) await page.waitForTimeout(until - state.watched);
    }
    const out = await page.evaluate((which) => window.__wcagProbes.motion.read(which), moving);
    const checks = [];
    if (out.nodes.length) {
      checks.push({
        id: 'auto-motion',
        cls: 'flag',
        sc: '2.2.2',
        level: 'A',
        wcagVersion: '2.0',
        impact: 'serious',
        message: 'Content moves or changes on its own for more than five seconds.',
        detail: 'Nothing had touched the page when this was read. The elements below changed by themselves again '
          + 'and again, run an animation that has no end, are drawn anew on a canvas, or play a video without controls. WCAG 2.2.2 Pause, '
          + 'Stop, Hide asks for a way to pause, stop or hide such content when it starts automatically, lasts '
          + 'more than five seconds and is shown next to other content, unless the movement is essential. '
          + 'Check that a control does that and that a keyboard reaches it. The note says whether a control with '
          + 'pause or stop in its name was found nearby; that is a hint, not a verdict.'
          + (out.watched !== null ? ` The page was watched for ${(out.watched / 1000).toFixed(1)} s.` : ''),
        nodes: out.nodes,
        found: out.changing + out.animated + out.canvases + out.videos,
      });
    }
    return {
      findings: toFindings(checks, ctx),
      stats: { watchedMs: out.watched, changing: out.changing, stirred: out.stirred, animated: out.animated, canvases: out.canvases, videos: out.videos, ms: Date.now() - started },
    };
  } catch (err) {
    const first = String(err.message).split('\n')[0];
    return { findings: [checkError(`motion: ${first}`, ctx)], stats: { error: first, ms: Date.now() - started } };
  }
}

export async function runProbes(page, { viewport, url, mode, isPrimary }) {
  const ctx = { viewport, url };
  const findings = [];
  const stats = {};

  try {
    await injectChecks(page);
  } catch (err) {
    return { findings: [checkError(`probes: ${String(err.message).split('\n')[0]}`, ctx)], stats };
  }

  const run = async (name, fn) => {
    const started = Date.now();
    try {
      // What the check before set going comes to its end first: a menu that still fades out would count as open.
      await page.evaluate(() => {
        window.__wcagChecks.util.restoreScroll();
        return window.__wcagProbes.walk.settle();
      });
      const out = await fn();
      findings.push(...toFindings(out.checks || [], ctx));
      stats[name] = { ...(out.stats || {}), ms: Date.now() - started };
    } catch (err) {
      const first = String(err.message).split('\n')[0];
      findings.push(checkError(`${name}: ${first}`, ctx));
      stats[name] = { error: first, ms: Date.now() - started };
      // A probe that failed half way may have left the in-page files behind a reload.
      await injectChecks(page).catch(() => {});
    }
  };

  const pictures = mode === 'full';
  await run('textSpacing', () => runTextSpacing(page, { pictures }));
  // How a site marks focus seldom depends on the width, and it takes pictures to see it.
  await run('tabWalk', () => runTabWalk(page, { marks: isPrimary || mode === 'full' }));
  // Flags only, and a pointer matters on a wide screen: once per page, full mode.
  if (isPrimary && mode === 'full') await run('hover', () => runHover(page));
  if (isPrimary && mode === 'full') await run('states', () => runStateContrast(page));
  // Last: it resizes the viewport, and the page may not come back the same.
  await run('orientation', () => runOrientation(page, viewport, { pictures }));

  return { findings, stats };
}
