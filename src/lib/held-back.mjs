// What axe-core holds back while it believes that a dialog is open, asked again
// where none is, and what it catches in the middle of a movement.
//
// An open dialog takes the page behind it out of reach, so three rules say less
// then: aria-hidden-focus answers "cannot tell" at best, page-has-heading-one and
// landmark-one-main count as met. axe-core believes in a dialog when it sees any
// role="dialog", or a layer over three quarters of the window. A cookie bar at the
// lower edge is enough, and so is the picture behind the first heading. Here such
// a box is a dialog only when it calls itself modal or when the page around it
// cannot be pressed.
//
// A carousel marks the slide that leaves as hidden a moment before it takes the
// links out of it, and axe-core looks once. What aria-hidden-focus has found
// counts when it is still there a little later. By then the show may have moved on
// and hide another slide, and that one gets a later look of its own.

const HELD_BACK = ['aria-hidden-focus', 'page-has-heading-one', 'landmark-one-main'];
const LATER_MS = 1500;
const KINDS = ['violations', 'incomplete', 'passed', 'inapplicable'];

/**
 * Runs in the page. Names the boxes axe-core takes for an open dialog and that are
 * none, and makes it see past them until `window.__wcagPast.undo()`. The page's own
 * attributes stay as they are: what is changed is only how the scanner's world
 * reads them.
 */
function seePast() {
  const { util } = window.__wcagChecks;
  const { innerWidth: W, innerHeight: H } = window;
  const steps = [0.05, 0.28, 0.5, 0.72, 0.95];
  const onTop = steps.flatMap((x) => steps.map((y) => util.topAt(x * W, y * H))).filter(Boolean);
  const wordsIn = (el) => (el.innerText || '').trim().length;
  const covers = (el) => {
    const r = el.getBoundingClientRect();
    return r.width >= W * 0.75 && r.height >= H * 0.75 && /absolute|fixed/.test(getComputedStyle(el).position);
  };
  const seen = (el) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && el.getBoundingClientRect().height > 1;
  // Places next to the box where something of the page takes the press, not bare ground or an empty sheet over everything.
  const around = (box) => onTop.filter((el) => !util.drawnInside(box, el) && !/^(html|body)$/.test(el.localName) && !(covers(el) && !wordsIn(el))).length;

  // axe-core sees those in a shadow tree too, where many consent tools live.
  const dialogs = [];
  util.everyElement(document, (el) => { if (el.matches('dialog, [role="dialog"], [aria-modal="true"]')) dialogs.push(el); });
  if (dialogs.some((el) => seen(el) && (el.matches(':modal, [aria-modal="true"]') || around(el) < 8))) return [];
  const stacks = [[1, 1], [7, 1], [4, 4], [1, 7], [7, 7]].map(([x, y]) => document.elementsFromPoint((x * W) / 8, (y * H) / 8));
  const layers = stacks[0].filter((el) => covers(el) && getComputedStyle(el).pointerEvents !== 'none' && stacks.every((s) => s.includes(el)));
  // The page itself may stand in such a box, or on it.
  if (layers.some((el) => wordsIn(el) < wordsIn(document.body) / 2 && onTop.filter((t) => el.contains(t)).length > 12)) return [];

  const boxes = [...dialogs.filter(seen), ...layers];
  if (!boxes.length) return [];
  for (const el of dialogs) {
    el.getAttribute = (name) => (/^(role|aria-modal)$/.test(name) ? null : Element.prototype.getAttribute.call(el, name));
    if (el.localName === 'dialog') Object.defineProperty(el, 'nodeName', { value: 'DIV', configurable: true });
  }
  const before = Object.getOwnPropertyDescriptor(document, 'elementsFromPoint');
  document.elementsFromPoint = (x, y) => Document.prototype.elementsFromPoint.call(document, x, y).filter((el) => !layers.includes(el));
  window.__wcagPast = {
    undo() {
      for (const el of dialogs) { delete el.getAttribute; delete el.nodeName; }
      delete document.elementsFromPoint;
      if (before) Object.defineProperty(document, 'elementsFromPoint', before);
      delete window.__wcagPast;
    },
  };
  return boxes.map(util.describe);
}

const whole = (result) => KINDS.flatMap((kind) => result[kind]);
const replaced = (result, again, ids) => ({
  ...result, ...Object.fromEntries(KINDS.map((kind) => [kind, [...result[kind].filter((r) => !ids.includes(r.id)), ...again[kind]]])),
});
const placeOf = (node) => [node.ancestry].flat(2).join(' ');

/**
 * `result` is what a run of axe-core came to, `look` asks single rules again.
 * Returns the result with their answers and, when there was a reason to ask, what it was.
 */
export async function settleHeldBack(page, result, look) {
  const mine = HELD_BACK.filter((id) => whole(result).some((r) => r.id === id));
  if (!mine.length) return { result, stats: null };
  const past = await page.evaluate(seePast);
  try {
    let now = past.length ? replaced(result, await look(mine), mine) : result;
    let passing = 0;
    const hidden = now.violations.find((r) => r.id === 'aria-hidden-focus');
    if (hidden) {
      const lookLater = async () => {
        await page.waitForTimeout(LATER_MS);
        return (await look([hidden.id])).violations.flatMap((r) => r.nodes);
      };
      const amongThem = (nodes) => { const places = new Set(nodes.map(placeOf)); return (n) => places.has(placeOf(n)); };
      const later = await lookLater();
      const stayed = hidden.nodes.filter(amongThem(later));
      passing = hidden.nodes.length - stayed.length;
      // A show that has moved on meanwhile hides another slide now. That one counts when it stays so.
      const since = later.filter((n) => !amongThem(hidden.nodes)(n));
      const nodes = since.length ? [...stayed, ...since.filter(amongThem(await lookLater()))] : stayed;
      now = { ...now, violations: now.violations.flatMap((r) => (r !== hidden ? [r] : nodes.length ? [{ ...r, nodes }] : [])) };
      if (!whole(now).some((r) => r.id === hidden.id)) now.passed = [...now.passed, { id: hidden.id, tags: hidden.tags }];
    }
    return { result: now, stats: past.length || passing ? { noDialog: past, passing } : null };
  } finally {
    if (past.length) await page.evaluate(() => window.__wcagPast?.undo());
  }
}
