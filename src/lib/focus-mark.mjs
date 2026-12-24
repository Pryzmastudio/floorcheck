// How well the mark of keyboard focus stands out, read from two pictures of the
// window: focus on nothing, and focus on the element.
//
// WCAG 1.4.11 asks for 3:1 between the mark and the colour it lies next to. Two
// readings, and the better one counts:
//   - every pixel that changed against what was there before. For a ring on the page
//     that is the colour next to it;
//   - the same pixels against what lies right outside the changed area, for a control
//     that changes its fill or its border. Letters on such a fill change with it, a
//     little at their edges. They stood out before, so they are no mark. Neither is
//     what turns by a shade that nobody notices.
// Pixels that change by 3:1 or more count wherever they are in the window: a thin
// underline, or a line under the menu far above, is a mark too.

import { contrastRatio } from './contrast-verify.mjs';
import { decodePng } from './png.mjs';

export const NEEDED = 3;
const MOVED = 6;           // so far a channel has to go before a pixel counts as changed
const FEW = 40;            // pixels: less than the thinnest ring around the smallest icon has
const BEST = 0.95;         // edges of a line are blended, so the best few pixels speak for it
const PLAIN = 24;          // so far a channel has to go before anybody notices that a thing is gone
const FILL = 0.4;          // of the changed pixels: what turned from one and the same colour into another is a fill
const SQUARE = 32;         // pixels: the window in squares, to say where something moves
const ROW = 4096;          // squares, more than any window has beside each other
const PLENTY = 60;         // pixels: a stripe 3 px wide beside one line of text, however wide the row it stands for
const SOME = 12;           // pixels: a line under the shortest word

const pixel = ({ data, width, channels }, x, y) => { const i = (y * width + x) * channels; return [data[i], data[i + 1], data[i + 2]]; };
const hex = (c) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
const at = (sorted, share) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))];
const ascending = (list) => [...list].sort((a, b) => a - b);

/** A ratio for every pair of colours once: a ring has thousands of pixels and two or three colours. */
function ratios() {
  const known = new Map();
  return (a, b) => {
    const key = `${a}/${b}`;
    if (!known.has(key)) known.set(key, contrastRatio(a, b));
    return known.get(key);
  };
}

/** The places at which two pictures of one size differ. `box` = only there. */
function* changedIn(a, b, box = { x: 0, y: 0, width: a.width, height: a.height }) {
  const left = Math.max(0, Math.floor(box.x)), right = Math.min(a.width, Math.ceil(box.x + box.width));
  for (let y = Math.max(0, Math.floor(box.y)); y < Math.min(a.height, Math.ceil(box.y + box.height)); y++) {
    const row = (img) => img.data.subarray((y * img.width + left) * img.channels, (y * img.width + right) * img.channels);
    if (a.channels === b.channels && row(a).equals(row(b))) continue;
    for (let x = left; x < right; x++) {
      const [p, q] = [pixel(a, x, y), pixel(b, x, y)];
      if (p.some((v, c) => Math.abs(v - q[c]) >= MOVED)) yield [x, y, p, q];
    }
  }
}

const movedBy = (p, q) => Math.max(...p.map((v, c) => Math.abs(v - q[c])));

/**
 * Whether anybody could see the difference. A letter or a round corner that is drawn anew comes out
 * a shade paler at its edge, a few points here and there in the window: that is the same picture.
 */
function toBeSeen(places) {
  let many = 0;
  for (const [, , p, q] of places) if (++many >= FEW || movedBy(p, q) >= PLAIN) return true;
  return false;
}

/** The same for two captures as the browser hands them over. */
export const lookTheSame = (one, two) => one.equals(two) || !differIn(decodePng(one), decodePng(two));

/** Whether something plain to see is in one picture and not in the other. The rim of a shadow is not. */
export function plainlyDiffer(a, b) {
  let many = 0;
  for (const [, , p, q] of changedIn(a, b)) if (movedBy(p, q) >= PLAIN && ++many >= FEW) return true;
  return false;
}

/**
 * How well something can be made out that is in one picture and not in the other: the ratio that a dozen
 * of the places reach where they differ. 1 when nobody could see a difference.
 */
export function standsOut(a, b) {
  if (!differIn(a, b)) return 1;
  const ratio = ratios();
  const kinds = new Map();
  for (const [, , p, q] of changedIn(a, b)) kinds.set(ratio(p, q), (kinds.get(ratio(p, q)) ?? 0) + 1);
  const best = [...kinds].sort((x, y) => y[0] - x[0]);
  let left = SOME;
  return (best.find(([, count]) => { left -= count; return left <= 0; }) ?? best.at(-1))[0];
}

function* outside(places, boxes) {
  for (const place of places) {
    if (boxes.every(({ x, y, width, height }) => place[0] < x || place[1] < y || place[0] >= x + width || place[1] >= y + height)) yield place;
  }
}

/** Whether they differ in one part of the window, or anywhere. `but` = parts of it that are left out. */
export const differIn = (a, b, box, ...but) => toBeSeen(outside(changedIn(a, b, box), but));

/** Whether there is such a difference outside one part of the window, or outside several. */
export const differOutside = (a, b, ...boxes) => toBeSeen(outside(changedIn(a, b), boxes));

const squareAt = (x, y) => Math.floor(y / SQUARE) * ROW + Math.floor(x / SQUARE);

/** The squares of the window that a box lies in, and those within `by` pixels of it. */
export function squaresOf({ x, y, width, height }, size, by = 0) {
  const squares = [];
  const first = (from) => Math.max(0, Math.floor((from - by) / SQUARE)) * SQUARE;
  for (let top = first(y); top < Math.min(size.height, y + height + by); top += SQUARE) {
    for (let left = first(x); left < Math.min(size.width, x + width + by); left += SQUARE) squares.push(squareAt(left, top));
  }
  return squares;
}

/** The squares in which two pictures differ, each with one place where they do. */
export function placesThatDiffer(a, b) {
  const found = new Map();
  for (const [x, y] of changedIn(a, b)) if (!found.has(squareAt(x, y))) found.set(squareAt(x, y), [x, y]);
  return found;
}

function* besides(places, squares) {
  for (const place of places) if (!squares.has(squareAt(place[0], place[1]))) yield place;
}

/** Whether there is such a difference in any other square than these. `box` = only there. */
export const differBesides = (a, b, squares, box) => toBeSeen(besides(changedIn(a, b, box), squares));

/** Whether a place lies where the outline is drawn: `offset` away from the box and `width` thick, one pixel more on both sides for its blended edges. */
function onRing({ box, offset, width }, x, y) {
  const within = (by) => x >= box.x - by && x < box.x + box.width + by && y >= box.y - by && y < box.y + box.height + by;
  return within(offset + width + 1) && !within(offset - 1);
}

/** The kind at `share` of all pixels when they are put in the order of `value`. */
function topOf(kinds, value, share = BEST) {
  const sorted = kinds.map((k) => [value(k), k]).sort((a, b) => a[0] - b[0]);
  let left = Math.floor(kinds.reduce((n, k) => n + k.count, 0) * share);
  return sorted.find(([, k]) => { left -= k.count; return left < 0; }) ?? sorted.at(-1);
}

/** The colour of the ground `by` pixels outside the box, on the sides that are in the picture, and whether it is even. */
function groundAt(img, [x0, y0, x1, y1], by) {
  const seen = [];
  const look = (x, y) => { if (x >= 0 && y >= 0 && x < img.width && y < img.height) seen.push(pixel(img, x, y)); };
  for (let x = x0 - by; x <= x1 + by; x += 2) { look(x, y0 - by); look(x, y1 + by); }
  for (let y = y0 - by; y <= y1 + by; y += 2) { look(x0 - by, y); look(x1 + by, y); }
  if (!seen.length) return null;
  const colour = [0, 1, 2].map((c) => at(ascending(seen.map((g) => g[c])), 0.5));
  return { colour, flat: seen.filter((g) => g.every((v, c) => Math.abs(v - colour[c]) <= 10)).length >= seen.length * 0.9 };
}

/**
 * Both pictures as decodePng returns them. `ring` = the outline the style asks for, when it asks for one;
 * `ends` = where a link begins and ends in its line, when a block lies between; `within` = the part of the
 * window to look at, all of it by default.
 */
export function measureMark(rest, focused, { ring, ends = [], within } = {}) {
  // Every pair of colours once: a ring has thousands of pixels and two or three of them.
  const kinds = new Map();
  let changed = 0;
  let drawn = 0;
  let [x0, y0, x1, y1] = [Infinity, Infinity, -1, -1];
  for (const [x, y, before, now] of changedIn(rest, focused, within)) {
    const key = `${before}/${now}`;
    if (!kinds.has(key)) kinds.set(key, { before, now, count: 0, drawn: 0, ratio: contrastRatio(now, before), moved: movedBy(now, before) });
    const kind = kinds.get(key);
    kind.count++;
    changed++;
    if (ring && onRing(ring, x, y)) { drawn++; kind.drawn++; }
    [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
  }
  const all = [...kinds.values()];
  const plain = all.reduce((n, k) => n + (k.moved >= PLAIN ? k.count : 0), 0);
  if (changed < FEW && !plain) return { changed: 0 };

  const fill = all.reduce((a, b) => (b.count > a.count ? b : a));
  const filled = fill.count >= changed * FILL;
  const noticed = plain >= FEW;
  const marks = all.filter((k) => (!filled || k === fill || k.moved > fill.moved + 2) && (!noticed || k.moved >= PLAIN));
  // The border of a field is one pixel away, the page around it two.
  const grounds = [1, 2].map((by) => groundAt(rest, [x0, y0, x1, y1], by)).filter(Boolean);
  const change = { from: topOf(all, (k) => k.ratio), on: null };
  const best = grounds.map(({ colour, flat }) => ({ from: topOf(marks, (k) => contrastRatio(k.now, colour)), on: colour, flat }))
    .reduce((a, b) => (b.from[0] > a.from[0] ? b : a), change);
  // That it stands out from the ground says nothing where only a shade has changed, or where a soft glow
  // lies half on a dark bar and half on the pale page below: the bar was dark before.
  const sure = best.from[0] < NEEDED || change.from[0] >= NEEDED || (noticed && (filled || best.flat));
  let { from: [ratio, kind], on } = sure ? best : change;
  // A faint mark is called by the colour of its outline, and not by that of a letter inside it that was drawn anew.
  const lines = all.filter((k) => k.drawn > k.count / 2);
  if (ratio < NEEDED && lines.length && drawn >= changed / 3) [[ratio, kind], on] = [topOf(lines, (k) => k.ratio), null];
  return {
    changed,
    plain,
    strong: all.reduce((n, k) => n + (k.ratio >= NEEDED ? k.count : 0), 0),
    ratio,
    colours: [hex(kind.now), hex(on ?? kind.before)],
    flat: sure && grounds.length > 0 && grounds.every((g) => g.flat),
    // What lies under an outline is all it lies next to, so the ground around it need not be even.
    outline: sure && drawn >= changed * 0.95,
    atEnds: ends.length > 0 && !differIn(rest, focused, within, ...ends),
    box: { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 },
  };
}

/**
 * missing: nothing is painted; cut: a few pixels of it are; faint: no part of it reaches 3:1;
 * partly: a small part of it does, a line under a short word on a pale ground; clear.
 * A dot at either end of a link around a block is all that is left of its ring, however dark it is.
 */
export function judgeMark({ changed, strong, ratio, atEnds }) {
  const good = atEnds ? 'cut' : 'clear';
  if (!changed) return 'missing';
  if (strong >= Math.max(SOME, Math.min(PLENTY, 0.02 * changed))) return good;
  if (changed < FEW) return 'cut';
  if (ratio >= NEEDED) return good;
  return strong >= SOME ? 'partly' : 'faint';
}

/** For a page that never rests: the colour of the outline on what the picture shows where it lies. Null when too little of it is in the window. */
export function outlineRatio(rest, { box, offset, width, colour: [r, g, b, alpha] }) {
  const ratio = ratios();
  const seen = [];
  const look = (x, y) => {
    const [px, py] = [Math.floor(x), Math.floor(y)];
    if (px < 0 || py < 0 || px >= rest.width || py >= rest.height) return;
    const under = pixel(rest, px, py);
    seen.push(ratio([r, g, b].map((v, c) => Math.round(v * alpha + under[c] * (1 - alpha))), under));
  };
  for (let d = offset + 0.5; d < offset + width; d++) {
    for (let x = box.x - d; x <= box.x + box.width + d; x += 2) { look(x, box.y - d); look(x, box.y + box.height + d); }
    for (let y = box.y - d; y <= box.y + box.height + d; y += 2) { look(box.x - d, y); look(box.x + box.width + d, y); }
  }
  return seen.length < 8 ? null : at(ascending(seen), BEST);
}

/** Why there may be no mark although the style sheet asks for one. */
export const AROUND_A_BLOCK = 'an inline link with a block in it';
export const WITHOUT_A_BOX = 'a link without a box of its own';
export const NOT_SEEN = 'an outline that is drawn and cannot be seen';

/** What is reported where nothing shows that an element has the focus. */
export const noMark = (nodes) => ({
  id: 'focus-indicator-missing',
  cls: 'report',
  sc: '2.4.7',
  level: 'AA',
  wcagVersion: '2.0',
  impact: 'serious',
  message: 'Elements show no focus indicator when reached with Tab.',
  detail: 'Observed with real key presses, so :focus-visible applies. For each element below the viewport with '
    + 'focus on it looks the same as the viewport with focus nowhere: no outline to be seen, no change of colour, '
    + 'nothing drawn by a parent or a pseudo-element. In a menu two links are compared: focus goes from one to '
    + 'the other and nothing in the viewport changes, even if the item that opens the menu is marked all the '
    + 'while. A keyboard user cannot tell where focus is. WCAG 2.4.7 Focus Visible.',
  nodes,
});
