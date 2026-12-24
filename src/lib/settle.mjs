// Bringing the page to where a visitor would have it before anything is judged.

import { FRAME_WAIT_MS, orNull, worldOf } from './world.mjs';

const SCREENS_MAX = 60;
const SCROLL_MAX_MS = 30000;
const QUIET_MS = 400;
const QUIET_WAIT_MS = 3000;

/* Serialized into the page. Scrolls what scrolls, a screen at a time, and comes back. */
async function inPageScrollThrough({ screensMax, scrollMaxMs, quietMs, quietWaitMs }) {
  const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
  // Whoever waits for an element to come into view is told when a frame is drawn.
  const drawn = () => Promise.race([
    new Promise((resolve) => { requestAnimationFrame(() => requestAnimationFrame(resolve)); }),
    pause(500),
  ]);
  const spare = (el) => el.scrollHeight - el.clientHeight;
  // Many an app keeps the window still and scrolls a box inside it.
  let box = document.scrollingElement ?? document.documentElement;
  if (spare(box) < 50) {
    const inner = [...document.querySelectorAll('body, body *')].filter((el) => spare(el) > 50
      && el.clientHeight > innerHeight * 0.6 && el.clientWidth > innerWidth * 0.6
      && /^(auto|scroll|overlay)$/.test(getComputedStyle(el).overflowY));
    if (inner.length) box = inner[0];
  }
  const from = { left: box.scrollLeft, top: box.scrollTop };
  const step = Math.max(200, Math.floor(box.clientHeight * 0.85));
  let screens = 0;
  // A long page is read to its end. What it loads on the way down may add so many screens again: one that goes on growing may have no end.
  const tall = spare(box);
  const most = Math.ceil(tall / step) + screensMax;
  const began = performance.now();
  while (box.scrollTop < spare(box) - 1 && screens < most && (screens < screensMax || performance.now() - began < scrollMaxMs)) {
    const before = box.scrollTop;
    box.scrollTo({ top: before + step, behavior: 'instant' });
    await drawn();
    await pause(40);
    screens++;
    if (box.scrollTop <= before) break;
  }
  const left = box.scrollTop >= spare(box) - 1 ? null : { grows: spare(box) > tall * 1.25, height: box.scrollHeight };

  // What scrolling asked for may still be on its way, or coming into view.
  let changedAt = performance.now();
  const until = changedAt + quietWaitMs;
  const watch = new MutationObserver(() => { changedAt = performance.now(); });
  if (screens) {
    watch.observe(document.documentElement, {
      childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'],
    });
    const busy = () => performance.now() - changedAt < quietMs
      || document.getAnimations().some((a) => a.playState === 'running' && Number.isFinite(a.effect?.getComputedTiming().endTime));
    while (busy() && performance.now() < until) await pause(100);
    watch.disconnect();
  }
  box.scrollTo({ ...from, behavior: 'instant' });
  await pause(screens ? 300 : 0);
  return left;
}

/**
 * Go down the page once and come back. Much of a page is loaded, or made
 * visible, only when a visitor gets to it; rules run on the first screen alone
 * pass text that is not there yet. Returns why the end was not reached, or null.
 */
export async function scrollThrough(page) {
  const left = await page.evaluate(inPageScrollThrough, { screensMax: SCREENS_MAX, scrollMaxMs: SCROLL_MAX_MS, quietMs: QUIET_MS, quietWaitMs: QUIET_WAIT_MS });
  if (!left) return null;
  return `${left.grows ? 'the page kept growing while it was scrolled through' : `the page is ${left.height} pixels high, too long to be scrolled through to its end`}: what loads further down was not there to check`;
}

/* Serialized into each frame. Returns how many blocks were rendered. */
function inPageRenderSkipped() {
  const KEEPS = { strict: 'size layout style paint', content: 'layout style paint', none: '' };
  let rendered = 0;
  const walk = (root) => {
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) walk(el.shadowRoot);
      const cs = getComputedStyle(el);
      if (cs.contentVisibility !== 'auto') continue;
      const contain = new Set(`${KEEPS[cs.contain] ?? cs.contain} layout style paint`.trim().split(/\s+/));
      el.style.setProperty('contain', [...contain].join(' '), 'important');
      el.style.setProperty('content-visibility', 'visible', 'important');
      rendered++;
    }
  };
  walk(document);
  return rendered;
}

/**
 * `content-visibility: auto` leaves a block unrendered, with a guessed height,
 * while it is far from the window. Boxes inside have no true place on the page:
 * text is compared with the colour of some other section, and controls seem to
 * overlap. A visitor who scrolls there gets the same content rendered, so it is
 * rendered before anything is measured. The containment that `auto` brings along
 * - it cuts off what sticks out, a focus outline for one - stays.
 */
export async function renderSkipped(page) {
  // A frame whose server never answers says nothing either, and the page around it is there.
  const counts = await Promise.all(page.frames().map((frame) => orNull(frame.evaluate(inPageRenderSkipped), FRAME_WAIT_MS)));
  const rendered = counts.reduce((a, b) => a + b, 0);
  if (rendered) await page.waitForTimeout(200);
  return rendered;
}

/**
 * A component can keep its content closed to scripts. A visitor sees it like
 * any other, and the browser can name it, so each such root is handed to its
 * element under the name an open one has, in the scanner's world only.
 */
export async function openClosedRoots(page) {
  const context = page.context();
  let opened = 0;
  const open = async (session, frame) => {
    const { root } = await session.send('DOM.getDocument', { depth: -1, pierce: true });
    const closed = [];
    const nodes = [{ node: root, frameId: (await worldOf(frame)).frameId }];
    for (let at = nodes.pop(); at; at = nodes.pop()) {
      const { node, frameId } = at;
      for (const shadow of node.shadowRoots ?? []) {
        if (shadow.shadowRootType === 'closed') closed.push({ backendNodeId: shadow.backendNodeId, frameId });
        nodes.push({ node: shadow, frameId });
      }
      if (node.contentDocument) nodes.push({ node: node.contentDocument, frameId: node.frameId });
      for (const child of node.children ?? []) nodes.push({ node: child, frameId });
    }
    if (!closed.length) return;
    const worlds = new Map((await Promise.all(page.frames().map((one) => orNull(worldOf(one), FRAME_WAIT_MS)))).filter(Boolean).map((w) => [w.frameId, w.contextId]));
    for (const { backendNodeId, frameId } of closed) {
      if (!worlds.has(frameId)) continue;
      const { object } = await session.send('DOM.resolveNode', { backendNodeId, executionContextId: worlds.get(frameId) });
      await session.send('Runtime.callFunctionOn', {
        objectId: object.objectId,
        functionDeclaration: "function () { Object.defineProperty(this.host, 'shadowRoot', { value: this, configurable: true }); }",
      });
      opened++;
    }
  };
  for (const frame of page.frames()) {
    // Only a frame that runs in a process of its own has a session of its own;
    // the others were reached through the page.
    const session = await context.newCDPSession(frame === page.mainFrame() ? page : frame).catch(() => null);
    if (!session) continue;
    // The page itself may hold thousands of parts, so it gets the time it needs.
    await (frame === page.mainFrame() ? open(session, frame).catch(() => {}) : orNull(open(session, frame), FRAME_WAIT_MS));
    await session.detach().catch(() => {});
  }
  return opened;
}
