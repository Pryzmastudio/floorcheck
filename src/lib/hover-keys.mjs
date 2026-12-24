// A second look at `hover-only-content` with the key handlers of the page in hand.
//
// The probe sees that a panel comes up under the pointer, stays closed when its
// trigger has keyboard focus, and that no button for it can be reached. What it
// cannot see without pressing more than Tab and Escape is a script that opens the
// panel on an arrow key. The handlers say so without a key press:
//
//   - one on the trigger, on something in it or on a box around it names the arrow
//     down, Enter or Space, or unfolds something itself, whatever key it asks for:
//     there is a way in, the finding goes and is counted;
//   - it listens for keys and names none of these: the finding stays and says so;
//   - nothing there listens for keys: the finding stays and says that.
//
// Handlers of body, document and window do not count: a search box or a tracking
// script listens there on almost every page.

import { PATH_OF, PLACE_OF, MOST_TARGETS } from './handlers.mjs';

const KEYS = /^key(down|up|press)$/;
const OPENS = new RegExp([
  /\bArrowDown\b|["'`](?:Down|Enter|Space|Spacebar)["'`]|\bEnter\s*:/,
  /(?:={2,3}|\bcase)\s*["'`] ["'`]|["'`] ["'`]\s*(?:={2,3}|:)/,
  /\.(?:(?:ARROW_?)?DOWN|ENTER|RETURN|SPACE(?:BAR)?)\b/,
  /(?:which|keyCode|code|key)\W{1,12}(?:40|13|32)\b|\b(?:40|13|32)\s*(?:={2,3}|:|\])/,
  /inArray\([^)]*\b(?:40|13|32)\b/,
  /\.slideDown\(|aria-expanded["'`]\s*,\s*(?:!0|true|["'`]true["'`])/,
].map((part) => part.source).join('|'));

/**
 * Pure. `chain` = the trigger, what can take focus in it, and the boxes around it,
 * each as { sel, at }. A handler that is handed down counts for what it is handed
 * down to; of a very long list only the first are known, and then the box decides.
 */
export function waysIn(chain, handlers) {
  const same = (el) => !!el && !el.framed && chain.some((c) => (el.sel && c.sel === el.sel) || (el.at && c.at === el.at));
  const mine = handlers.filter((h) => KEYS.test(h.type) && !h.root
    && (h.targets ? h.targets.some(same) || (h.targets.length >= MOST_TARGETS && same(h.el)) : same(h.el)));
  if (mine.some((h) => OPENS.test(h.src || ''))) return 'opens';
  return mine.length ? 'listens' : 'silent';
}

const SAYS = {
  listens: 'a script listens for keys here and names neither the arrow down nor Enter nor Space: try them',
  silent: 'no script on it or around it listens for keys',
};

export async function settleHoverOnly(page, findings, handlers) {
  const mine = findings.filter((f) => f.id === 'hover-only-content' && f.selector);
  if (!mine.length || !Array.isArray(handlers)) return { findings, stats: mine.length ? { asked: mine.length, unread: true } : null };
  const chains = await page.evaluate(`((selectors) => {
    const css = ${PATH_OF};
    const place = ${PLACE_OF};
    const FOCUSABLE = 'a[href], button, summary, [tabindex], [role="button"], [role="menuitem"]';
    return selectors.map((sel) => {
      const el = window.__wcagChecks.util.find(sel);
      const out = el ? [...el.querySelectorAll(FOCUSABLE)].slice(0, 4) : [];
      for (let n = el; n && n !== document.body && n !== document.documentElement; n = n.parentElement) out.push(n);
      return out.map((n) => ({ sel: css(n), at: place(n) }));
    });
  })(${JSON.stringify(mine.map((f) => f.selector))})`);
  const stats = { asked: mine.length, opens: 0, listens: 0, silent: 0 };
  const kept = mine.flatMap((f, i) => {
    const way = waysIn(chains[i], handlers);
    stats[way]++;
    return way === 'opens' ? [] : [{ ...f, detail: `${f.detail}; ${SAYS[way]}`, note: [f.note, SAYS[way]].filter(Boolean).join('; ') }];
  });
  return { findings: [...findings.filter((f) => !mine.includes(f)), ...kept], stats };
}
