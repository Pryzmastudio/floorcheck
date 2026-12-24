// Keyboard checks that need the browser to act, not just the DOM to be read.
//
// tab-stop-hidden (report, 2.4.7)
//   An element in the tab order that cannot be seen while it has focus. The
//   in-page code nominates candidates from geometry (no box, opacity 0, clipped,
//   outside the page). Each one is then focused for real, and the verdict comes
//   from two captures of the viewport: if the page with focus on the element
//   looks the same as the page without it, nothing on screen tells a keyboard
//   user where they are. Skip links, menus opened by :focus-within and custom
//   checkboxes whose label shows the ring all change the picture and are never
//   reported.
//
//   An element found hidden gets a second, patient look before it is reported:
//   one element per hiding ancestor is approached in steps down the page, the
//   way a keyboard user arrives, then focused and given time. This drops content
//   that only appears after scrolling: entrance animations, "back to top"
//   buttons, controls shown by a scroll-direction script.
//
//   The last look is one with a real Tab, from the stop before. Some pages turn
//   their marks on at the first key, some open a panel when the link above it gets
//   the focus, and some show the mark on another box or a moment later.
//
// focus-indicator-missing (report, 2.4.7)
//   The same, where what the element holds is in plain view: a link around a
//   picture that floats has no box of its own, and a ring is drawn around nothing.
//
// tab-stop-hidden-unconfirmed (flag)
//   Same candidates, but the page would not hold still for the comparison, or
//   there was no time left for the second look.
//
// tab-stop-hidden-not-looked-at (flag)
//   Candidates the time did not reach at all. Without this entry a long menu of
//   links that appear on focus would hide the broken ones behind it.
//
// link-not-focusable (report, 2.1.1)
//   A link with display: contents. What it holds is seen and can be clicked, the
//   link has no box, and Chrome gives it no focus, by Tab or by a script. Only
//   where no other link on the page leads to the same address.
//
// control-not-focusable (flag, 2.1.1)
//   The same for a button and for a link that has a double, and whatever has
//   tabindex="-1": something else may offer the same action.
//
// pointer-target-not-focusable (flag, 2.1.1)
//   Looks clickable, cannot be reached from the keyboard. A flag because the
//   same action may be offered by another control.

import { WITHOUT_A_BOX, lookTheSame, noMark } from './focus-mark.mjs';

// The time decides. The number only keeps a broken page from filling the memory.
const MAX_PROBES = 400;
const BUDGET_MS = 60000;
const CONFIRM_BUDGET_MS = 40000;
const KEY_BUDGET_MS = 40000;
const STEADY_MS = 1000;
const LATE_MS = 500;           // a mark that a script draws may take so long to come, and to go

const shoot = (page) => page.screenshot({ type: 'png', scale: 'css', caret: 'initial', animations: 'allow' });

/** Wait until two captures in a row are the same. Null when the page never rests. */
async function restingCapture(page, patienceMs) {
  const until = Date.now() + patienceMs;
  let prev = await shoot(page);
  for (;;) {
    const next = await shoot(page);
    if (lookTheSame(next, prev)) return next;
    if (Date.now() > until) return null;
    prev = next;
    await page.waitForTimeout(200);
  }
}

async function probeTabStops(page, candidates) {
  let hidden = [];
  const unstable = [];
  let leftOver = 0;
  // The page as it looks with nothing focused and nothing scrolled by a probe.
  let base = null;

  const probe = async (i) => {
    try {
      const st = await page.evaluate((n) => window.__wcagChecks.keyboard.focus(n), i);
      // Not focusable after all, or visible once focused: nothing to report.
      if (!st.focused || !st.hidden) return null;

      const focused = await shoot(page);
      let verdict;
      if (base && !st.scrolled && lookTheSame(focused, base)) {
        verdict = 'hidden';
      } else {
        await page.evaluate((n) => window.__wcagChecks.keyboard.blur(n), i);
        const blurred = await shoot(page);
        if (lookTheSame(focused, blurred)) verdict = 'hidden';
        else if (!lookTheSame(blurred, await shoot(page))) verdict = 'unstable';
        else {
          // Something came up with the focus, or moved by itself in between. With the focus it comes up again.
          await page.evaluate((n) => window.__wcagChecks.keyboard.focus(n), i);
          verdict = lookTheSame(focused, await shoot(page)) ? 'shown' : 'unstable';
        }
        if (verdict !== 'unstable' && !st.scrolled) base = blurred;
      }
      if (verdict === 'hidden' && !st.settled) verdict = 'unstable';
      const note = !st.holds ? `stays hidden when focused: ${st.hidden}`
        : `the viewport looks the same with and without focus${st.holds === 'placed' ? ': the element has no box of its own, so no outline is drawn around what it holds' : ''}`;
      return { verdict, note, cause: st.hiddenBy, holds: st.holds };
    } finally {
      await page.evaluate(() => window.__wcagChecks.keyboard.restore()).catch(() => {});
    }
  };

  /** Reached with a real Tab from the stop before it: null when Tab leads elsewhere. */
  const arrive = async (i) => {
    if (!await page.evaluate((n) => window.__wcagChecks.keyboard.before(n), i)) return null;
    await page.keyboard.press('Tab');
    await page.waitForTimeout(LATE_MS);
    const at = await page.evaluate((n) => window.__wcagChecks.keyboard.at(n), i);
    return at.on ? at : null;
  };

  const byKey = async (i) => {
    try {
      const at = await arrive(i);
      if (!at) return 'hidden';
      if (!at.hidden) return 'shown';
      const focused = await shoot(page);
      await page.evaluate((n) => window.__wcagChecks.keyboard.blur(n), i);
      await page.waitForTimeout(LATE_MS);
      if (lookTheSame(focused, await shoot(page))) return 'hidden';
      // What came up with the focus comes up again. What changed by itself in between does not.
      await page.evaluate(() => window.__wcagChecks.keyboard.restore());
      return await arrive(i) && lookTheSame(focused, await shoot(page)) ? 'shown' : 'hidden';
    } finally {
      await page.evaluate(() => window.__wcagChecks.keyboard.restore()).catch(() => {});
    }
  };

  // Script focus only matches :focus-visible when the last input was the
  // keyboard. A bare modifier sets that without acting on the page.
  await page.keyboard.press('Shift').catch(() => {});
  await page.evaluate(() => window.__wcagChecks.keyboard.begin());

  try {
    base = await restingCapture(page, 1500);
    const started = Date.now();

    for (let i = 0; i < candidates.length; i++) {
      if (Date.now() - started > BUDGET_MS) { leftOver = candidates.length - i; break; }
      let result = await probe(i);
      if (result && result.verdict === 'unstable') {
        // Something moved on its own. Let it finish, then ask once more.
        base = await restingCapture(page, 3000);
        if (base) result = await probe(i);
      }
      if (!result) continue;
      const node = { ...candidates[i], note: result.note, cause: result.cause, holds: result.holds, index: i };
      if (result.verdict === 'hidden') hidden.push(node);
      else if (result.verdict === 'unstable') unstable.push(node);
    }

    if (hidden.length) {
      const second = await page.evaluate(
        ({ indices, budget }) => window.__wcagChecks.keyboard.confirm(indices, budget),
        { indices: hidden.map((n) => n.index), budget: CONFIRM_BUDGET_MS },
      );
      const shown = new Set(second.shown);
      const unchecked = new Set(second.unchecked);
      unstable.push(...hidden.filter((n) => unchecked.has(n.index)));
      hidden = hidden.filter((n) => !shown.has(n.index) && !unchecked.has(n.index));

      const until = Date.now() + KEY_BUDGET_MS;
      const surely = new Set();      // the kinds of which one stayed hidden
      const still = [];
      for (const n of hidden) {
        const kind = n.cause ?? await page.evaluate((i) => window.__wcagChecks.keyboard.kind(i), n.index);
        const verdict = surely.has(kind) ? 'hidden' : Date.now() > until ? 'unstable' : await byKey(n.index);
        if (verdict === 'hidden') { surely.add(kind); still.push(n); } else if (verdict === 'unstable') unstable.push(n);
      }
      hidden = still;
    }
    if (unstable.length) {
      // On a page that moves, a slide on its way in is a hidden tab stop for
      // an instant. Only what stays one for a full second is worth a flag.
      const steady = new Set(await page.evaluate(
        ({ indices, ms }) => window.__wcagChecks.keyboard.steady(indices, ms),
        { indices: unstable.map((n) => n.index), ms: STEADY_MS },
      ));
      for (let k = unstable.length - 1; k >= 0; k--) if (!steady.has(unstable[k].index)) unstable.splice(k, 1);
    }
    // The walk that comes later gets there the way a visitor does, through every stop before it.
    await page.evaluate((list) => window.__wcagChecks.keyboard.remember(list), [...hidden, ...unstable].map(({ index, selector }) => ({ index, selector })));
  } finally {
    await page.evaluate(() => window.__wcagChecks.keyboard.end()).catch(() => {});
  }
  const strip = ({ index, holds, ...node }) => (holds ? { ...node, cause: holds === 'placed' ? WITHOUT_A_BOX : null } : node);
  return { hidden: hidden.filter((n) => !n.holds).map(strip), bare: hidden.filter((n) => n.holds).map(strip), unstable: unstable.map(strip), leftOver };
}

/**
 * Returns check objects in the shape injected-checks.js produces, so
 * extra-checks.mjs turns them into findings the same way.
 */
export async function runKeyboardChecks(page) {
  const checks = [];

  const found = await page.evaluate((limit) => window.__wcagChecks.keyboard.collect(limit), MAX_PROBES);
  const { hidden, bare, unstable, leftOver } = found.candidates.length
    ? await probeTabStops(page, found.candidates) : { hidden: [], bare: [], unstable: [], leftOver: 0 };
  const inTime = found.notProbed + leftOver;
  const notLookedAt = inTime + found.notJudged;

  if (hidden.length) {
    checks.push({
      id: 'tab-stop-hidden',
      cls: 'report',
      sc: '2.4.7',
      level: 'AA',
      wcagVersion: '2.0',
      impact: 'serious',
      message: 'Elements in the tab order stay invisible while they have keyboard focus.',
      detail: 'Each element below is reached with Tab, stays hidden while it has focus, and the page looks exactly '
        + 'the same with and without focus on it (two captures of the viewport, compared point by point). A keyboard user '
        + 'loses track of focus on every one of them. What belongs to a closed menu or panel leaves the tab order while it is '
        + 'closed (hidden attribute, display:none, visibility:hidden or inert). Anything else stays in it and is shown when it receives '
        + 'focus: a skip link comes into view, a box or switch drawn in place of a hidden field gets the outline. '
        + 'WCAG 2.4.7 Focus Visible; the detour also bears on 2.4.3 Focus Order.',
      nodes: hidden,
    });
  }
  if (bare.length) checks.push(noMark(bare));
  if (unstable.length) {
    checks.push({
      id: 'tab-stop-hidden-unconfirmed',
      cls: 'flag',
      sc: '2.4.7',
      level: 'AA',
      wcagVersion: '2.0',
      impact: 'serious',
      message: 'Elements in the tab order look hidden while focused, but that could not be confirmed.',
      detail: 'Geometry says these stay invisible when focused. The check that would confirm it was not '
        + 'conclusive: either something on the page moves on its own (a carousel, an animated image, a late '
        + 'transition), or there were too many hidden groups to give each a second look. '
        + 'Tab to each one and check whether focus can be seen.',
      nodes: unstable.slice(0, 20),
      found: unstable.length,
    });
  }
  if (notLookedAt) {
    checks.push({
      id: 'tab-stop-hidden-not-looked-at',
      cls: 'flag',
      sc: '2.4.7',
      level: 'AA',
      wcagVersion: '2.0',
      impact: 'serious',
      message: `${notLookedAt} tab stops were not looked at.`,
      detail: [
        inTime && `${inTime} of them are hidden at rest, and the time for this page ran out before their turn came: it is not known whether they `
          + 'show up when they get the focus. The first of them are listed: press Tab from there on.',
        found.notJudged && `${found.notJudged} of them stand in a part of the page that the browser had not laid out (content-visibility), so nothing can be said about them.`,
      ].filter(Boolean).join(' '),
      nodes: found.candidates.slice(found.candidates.length - leftOver).slice(0, 10),
    });
  }

  const passed = await page.evaluate(() => window.__wcagChecks.keyboard.passedByTab());
  const closed = { sc: '2.1.1', level: 'A', wcagVersion: '2.0', impact: 'serious' };
  if (passed.links.length) {
    checks.push({
      id: 'link-not-focusable',
      cls: 'report',
      ...closed,
      message: 'Links in plain view cannot get the keyboard focus.',
      detail: 'Each has display: contents, which takes the box of the link away and leaves what it holds. The mouse can '
        + 'press it. Chrome gives a link without a box no focus, neither with Tab nor from a script (tried on each), and '
        + 'no other link on the page leads to the same address.',
      nodes: passed.links,
    });
  }
  if (passed.asked.length) {
    checks.push({
      id: 'control-not-focusable',
      cls: 'flag',
      ...closed,
      message: 'Links, buttons or fields in plain view are left out by the Tab key.',
      detail: 'Each has tabindex="-1", or display: contents, with which Chrome gives a control no focus at all. Links to an '
        + 'address that Tab reaches elsewhere on the page are left out, and so are parts of a menu, a row of tabs or another '
        + 'widget the arrow keys lead through. A 2.1.1 failure unless something that Tab reaches does the same.',
      nodes: passed.asked.slice(0, 20),
      found: passed.asked.length,
    });
  }

  // All of them: which are harmless comes out only with the handlers in hand (pointer-handlers.mjs), and there the list is cut.
  const pointer = await page.evaluate(() => window.__wcagChecks.keyboard.pointerTargets(1000));
  if (pointer.length) {
    checks.push({
      id: 'pointer-target-not-focusable',
      cls: 'flag',
      sc: '2.1.1',
      level: 'A',
      wcagVersion: '2.0',
      impact: 'serious',
      message: 'Elements that look clickable cannot be reached from the keyboard.',
      detail: 'Each has cursor:pointer or the role of a control, takes no focus, and Tab stops at nothing around or inside it, so if it '
        + 'does something on click, a keyboard user cannot trigger it. Candidate 2.1.1 Keyboard failures: confirm that '
        + 'the element really acts on click and that no other control offers the same action. Fix by using a real '
        + '<button> or <a href>.',
      nodes: pointer,
    });
  }

  return checks;
}
