// The world inside a page in which everything of the scanner runs.
//
// A page can replace anything the language offers. Old script libraries bring
// their own Array.from, reduce and bind; others wrap getComputedStyle, add keys
// to every object or load an axe of their own. Rules that run among them miss
// defects without a word. So the scanner runs the way a browser extension does,
// in a world of its own: the same document and the same layout, with built-ins
// that no script of the page has touched, and none of its globals.
//
// playwright-core keeps such a world in every frame for its own use and offers
// no public way in. Its version is pinned (browser.mjs); should another one lack
// what is used here, the run stops instead of going on in the page's world.

const WORLD = 'utility';

const inside = (object) => object._connection.toImpl(object);

/** From here on evaluate and evaluateHandle, of any page and frame, run in the scanner's world. */
export function enterOwnWorld(page) {
  const frames = Object.getPrototypeOf(inside(page.mainFrame()));
  if (frames.ownWorld) return;
  for (const name of ['evaluateExpression', 'evaluateExpressionHandle']) {
    const original = frames[name];
    if (typeof original !== 'function') throw new Error(`playwright-core has no ${name}: the scanner's own world cannot be entered`);
    frames[name] = function evaluateInOwnWorld(progress, expression, options, arg) {
      return original.call(this, progress, expression, { ...options, world: WORLD }, arg);
    };
  }
  frames.ownWorld = true;
}

/** Like page.addInitScript, in the scanner's world. */
export const addOwnInitScript = (page, source) => inside(page).delegate.addInitScript({ source }, WORLD);

export const FRAME_WAIT_MS = 3000;

/** What `work` comes to, or null when it fails or takes longer. */
export function orNull(work, ms) {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, ms, null); });
  return Promise.race([work.catch(() => null), late]).finally(() => clearTimeout(timer));
}

/** An embedded page whose frame, or a frame around it, says that it may not run scripts. */
async function sandboxed(frame) {
  for (let f = frame; f.parentFrame(); f = f.parentFrame()) {
    const element = await f.frameElement();
    if (await element.evaluate((el) => el.hasAttribute('sandbox') && !el.sandbox.contains('allow-scripts'))) return true;
  }
  return false;
}

/**
 * Whether rules can run in an embedded page. In one that did not load there is
 * only the browser's own error page; in one that may not run scripts no timer
 * ever comes back, and axe would wait for it for a minute and give up.
 */
export const canRun = async (frame) => !await orNull(sandboxed(frame), FRAME_WAIT_MS) && await orNull(frame.evaluate(() => (
  location.protocol === 'chrome-error:' ? false : new Promise((resolve) => { setTimeout(resolve, 0, true); }))), FRAME_WAIT_MS) === true;

/** A frame and the scanner's world in it, by the names the browser's own protocol uses. */
export async function worldOf(frame) {
  const own = inside(frame);
  return { frameId: own._id, contextId: (await own.context(WORLD)).delegate._contextId };
}
