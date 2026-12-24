// A picture for a finding: the place it is about, as it looks when it is scrolled
// into view, with an outline around the element. Most items for review can be
// settled by looking, and a picture is quicker than finding the place on the site.
//
// Checks that see a defect only in passing (focus under a bar, a panel opened by
// the pointer) hand over the window as it was then; see `shot` in toFindings.

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { changeKey } from './causes.mjs';
import { bucketOf } from './record.mjs';
import { elementOf } from './contrast-verify.mjs';
import { cropped, decodePng, encodePng, outline } from './png.mjs';

const PER_CHANGE = 2;        // pictures of what one change would settle, over all viewports
const PER_RULE = 8;
const BUDGET_MS = 20000;     // for one viewport
const MIN = { w: 480, h: 200 };
const MARGIN = 48;

/* Serialized into the page. Null when the element cannot be brought to view. */
async function inPageShow(el) {
  const frames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const checks = window.__wcagChecks;
  // An embedded page holds none of the scanner's code.
  if (checks) await checks.util.bringToView(el); else el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  // Sticky headers and entrance animations answer to the scroll: wait until the element rests.
  let last = null;
  for (let calm = 0, i = 0; calm < 3 && i < 30; i++) {
    await frames();
    const r = el.getBoundingClientRect();
    const key = `${r.left} ${r.top} ${r.width} ${r.height}`;
    calm = key === last ? calm + 1 : 0;
    last = key;
  }
  return !checks?.util.hiddenState(el);
}

async function handleOf(page, finding) {
  if (finding.source === 'axe') return elementOf(page, finding);
  const found = await page.evaluateHandle((path) => {
    const util = window.__wcagChecks?.util;
    const el = util?.find(path) ?? null;
    // A link without a box is shown by what it holds, an empty one by the card it lies in.
    const boxless = el && (getComputedStyle(el).display === 'contents' || util.hiddenState(el)?.holds);
    return boxless ? el.firstElementChild ?? el.parentElement : el;
  }, finding.selector);
  return found.asElement();
}

/** The part of the window to capture around a box. */
function frameAround(box, view) {
  const side = (at, size, least, whole) => {
    const length = Math.min(whole, Math.max(least, size + 2 * MARGIN));
    // A box larger than the window is shown from its beginning.
    const start = size + 2 * MARGIN > length ? at - MARGIN : at + size / 2 - length / 2;
    return [Math.max(0, Math.min(start, whole - length)), length].map(Math.round);
  };
  const [x, width] = side(box.x, box.width, MIN.w, view.width);
  const [y, height] = side(box.y, box.height, MIN.h, view.height);
  return { x, y, width, height };
}

/** A window kept by a check, with the place outlined where there is one. `close` = only what is around it, and the outline at a distance. */
function framed({ png, box, close }) {
  if (!box) return png;
  const image = decodePng(png);
  if (!close) return encodePng(outline(image, box));
  const clip = frameAround(box, image);
  const away = 5;
  return encodePng(outline(cropped(image, clip), { x: box.x - clip.x - away, y: box.y - clip.y - away, width: box.width + 2 * away, height: box.height + 2 * away }));
}

async function capture(page, finding) {
  let handle = null;
  try {
    handle = await handleOf(page, finding);
    if (!handle || !await handle.evaluate(inPageShow)) return null;
    const box = await handle.boundingBox();
    const view = page.viewportSize();
    if (!box || box.width < 1 || box.height < 1 || box.x >= view.width || box.x + box.width <= 0
      || box.y >= view.height || box.y + box.height <= 0) return null;
    const clip = frameAround(box, view);
    const png = await page.screenshot({ type: 'png', clip, scale: 'css', caret: 'initial', animations: 'allow' });
    return encodePng(outline(decodePng(png), { ...box, x: box.x - clip.x, y: box.y - clip.y }));
  } catch {
    return null;
  } finally {
    await handle?.dispose().catch(() => {});
  }
}

/**
 * Give the first elements of every kind a picture. `taken` counts them across
 * the viewports of one address. Sets `picture`, relative to outDir.
 */
export async function takePictures(page, findings, { outDir, stem, taken }) {
  const started = Date.now();
  for (const f of findings) {
    if (f.picture || f.shot === null || !f.selector || !['conformance', 'review'].includes(bucketOf(f))) continue;
    const seen = taken.get(f.id) ?? new Map();
    const key = changeKey(f);
    const alike = [...seen.values()].filter((k) => k === key).length;
    if (seen.has(f.selector) || seen.size >= PER_RULE || alike >= PER_CHANGE) continue;
    if (Date.now() - started > BUDGET_MS) break;
    const png = f.shot ? framed(f.shot) : await capture(page, f);
    if (!png) continue;
    taken.set(f.id, seen.set(f.selector, key));
    f.picture = await savePicture(png, { outDir, stem, name: `${f.id}-${seen.size}` });
  }
  await page.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: 'instant' }));
}

async function savePicture(png, { outDir, stem, name }) {
  const file = `shots/${stem}-${name}.png`;
  await mkdir(path.join(outDir, 'shots'), { recursive: true });
  await writeFile(path.join(outDir, file), png);
  return file;
}
