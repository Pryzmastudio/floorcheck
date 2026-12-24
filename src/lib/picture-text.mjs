// Words that exist only inside a picture. For review, never a violation: whether
// a picture may hold text is a judgement.
//
// text-in-decorative-picture (flag, 1.1.1)
//   Marked as decoration (alt="", aria-hidden, a background), yet it holds three
//   or more real words that stand nowhere on the page as text. Only lines shown
//   at least 9 px tall count: the thumbnail of a poster or of another website
//   holds words nobody can read, so nobody loses them.
//
// text-only-in-picture (flag, 1.4.5)
//   Has an alternative text, yet six or more real words of the picture are
//   neither in it nor on the page.
//
// The words are read by the recogniser that is part of macOS, and checked against
// its spelling dictionaries: nothing is installed and nothing leaves the machine.
// On another system the check says that it did not run. A sign in a photograph
// comes out as broken words, so three words in four must be real ones.

import { execFile } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HELPER = fileURLToPath(new URL('./picture-text.jxa.js', import.meta.url));
const MIN_SIDE = 16; // the recogniser crashes on pictures one pixel wide or high
const LIMIT = 40; // pictures per page
const REAL_SHARE = 0.75;
const WORDS_DECORATIVE = 3;
const WORDS_DESCRIBED = 6;
const READABLE_PX = 9;

/** [width, height] from the header of the file, or null. */
function sizeOf(buf) {
  const text = (a, b) => buf.toString('latin1', a, b);
  if (buf[0] === 0x89 && text(1, 4) === 'PNG') return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
  if (text(0, 4) === 'GIF8') return [buf.readUInt16LE(6), buf.readUInt16LE(8)];
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') {
    const kind = text(12, 16);
    if (kind === 'VP8X') return [buf.readUIntLE(24, 3) + 1, buf.readUIntLE(27, 3) + 1];
    if (kind === 'VP8L') {
      const bits = buf.readUInt32LE(21);
      return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
    }
    return [buf.readUInt16LE(26) & 0x3fff, buf.readUInt16LE(28) & 0x3fff];
  }
  if (buf[0] === 0xff && buf[1] === 0xd8) { // JPEG: the first start-of-frame segment
    for (let i = 2; i + 9 < buf.length;) {
      if (buf[i] !== 0xff) { i++; continue; }
      const marker = buf[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return [buf.readUInt16BE(i + 7), buf.readUInt16BE(i + 5)];
      i += 2 + buf.readUInt16BE(i + 2);
    }
  }
  const at = buf.indexOf('ispe', 0, 'latin1'); // AVIF, HEIC
  return at > 0 && at + 16 < buf.length ? [buf.readUInt32BE(at + 8), buf.readUInt32BE(at + 12)] : null;
}

/** How tall the whole picture is drawn, in CSS px, from its own size, its box and how it is fitted into it. */
export function drawnHeight([w, h], [boxW, boxH], fit) {
  if (fit === 'cover') return h * Math.max(boxW / w, boxH / h);
  if (fit === 'contain') return h * Math.min(boxW / w, boxH / h);
  if (fit === 'scale-down') return h * Math.min(1, boxW / w, boxH / h);
  if (fit === 'none' || fit === 'auto') return h;
  return boxH;
}

/* ---------- words ---------- */

const plain = (s) => (s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[\u2019`]/g, "'");
const tokens = (s) => (plain(s).match(/[\p{L}\p{N}]+/gu) || []).filter((t) => t.length >= 3);

/** One letter more, less or different: the recogniser misreads that much. */
function oneOff(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let wrong = 0;
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++wrong > 1) return false;
    if (a.length >= b.length) i++;
    if (a.length <= b.length) j++;
  }
  return true;
}

/** The verdict on one picture. Pure, so it can be tested without a browser. */
export function judge(all, { decorative, alt, pageText, height }) {
  const lines = decorative && height ? all.filter((l) => l.height * height >= READABLE_PX) : all;
  const words = lines.flatMap((l) => l.words);
  const real = words.filter(([, known]) => known).map(([word]) => plain(word));
  const share = words.length ? real.length / words.length : 0;
  const numbers = lines.flatMap((l) => l.text.match(/\d[\d.,:]*\d/g) || []).filter((n) => n.replace(/\D/g, '').length >= 3);

  const said = new Set([...tokens(pageText), ...tokens(alt)]);
  const isSaid = (t) => said.has(t) || (t.length >= 5 && [...said].some((x) => oneOff(t, x)));
  const allSaid = plain(`${pageText} ${alt}`);
  const lost = [...new Set([...real.filter((t) => !isSaid(t)), ...numbers.filter((n) => !allSaid.includes(n))])];

  let kind = null;
  if (share >= REAL_SHARE) {
    if (decorative && lost.length >= WORDS_DECORATIVE) kind = 'decorative';
    if (!decorative && lost.length >= WORDS_DESCRIBED) kind = 'described';
  }
  return { kind, lost, share: Math.round(share * 100) / 100, words: words.length };
}

/* ---------- pictures ---------- */

/** Runs IN THE PAGE: every picture that is shown, each file once, and all the words the page says. */
function listPictures() {
  const { cssPath, snippet } = window.__wcagChecks.util;
  const list = [];
  const seen = new Set();
  const add = (el, src, more) => {
    const { width, height } = el.getBoundingClientRect();
    if (!src || seen.has(src) || width < 40 || height < 16) return;
    if (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return;
    seen.add(src);
    list.push({ src, box: [width, height], selector: cssPath(el), html: snippet(el), ...more });
  };
  const hidden = (el) => !!el.closest('[aria-hidden="true"]') || /^(none|presentation)$/.test(el.getAttribute('role') || '');
  for (const el of document.querySelectorAll('img, input[type="image"]')) {
    const named = el.getAttribute('aria-label') || el.getAttribute('title') || '';
    add(el, el.currentSrc || el.src, {
      alt: `${el.alt || ''} ${named}`.trim(),
      decorative: hidden(el) || (el.hasAttribute('alt') && !el.alt.trim() && !named),
      fit: getComputedStyle(el).objectFit,
    });
  }
  for (const el of document.querySelectorAll('body *')) {
    const style = getComputedStyle(el);
    const file = /url\("([^"]+)"\)/.exec(style.backgroundImage);
    if (!file) continue;
    const alt = el.getAttribute('aria-label') || '';
    add(el, file[1], { alt, decorative: hidden(el) || !(alt && el.getAttribute('role') === 'img'), background: true, fit: style.backgroundSize });
  }
  const names = [...document.querySelectorAll('[aria-label], [alt], [title]')]
    .flatMap((el) => ['aria-label', 'alt', 'title'].map((a) => el.getAttribute(a) || ''));
  return { list, text: [document.body.innerText, ...names].join(' ') };
}

const nameOf = (src) => (src.startsWith('data:') ? 'inline picture' : src.split(/[?#]/)[0].split('/').pop());

async function bytesOf(src, cdp, frameId) {
  if (src.startsWith('data:')) {
    const comma = src.indexOf(',');
    return Buffer.from(src.slice(comma + 1), /;base64$/i.test(src.slice(0, comma)) ? 'base64' : 'utf8');
  }
  const { content, base64Encoded } = await cdp.send('Page.getResourceContent', { frameId, url: src });
  return Buffer.from(content, base64Encoded ? 'base64' : 'utf8');
}

/** What the recogniser says about each file, or null when it gave no answer. */
const recognise = (files) => new Promise((resolve) => {
  const limits = { timeout: 20000 + files.length * 3000, maxBuffer: 1 << 26 };
  execFile('osascript', ['-l', 'JavaScript', HELPER, ...files], limits, (err, out) => {
    resolve(err || !out.trim() ? null : out.trim().split('\n').map((line) => JSON.parse(line)));
  });
});

async function pictureText(page, cdp) {
  if (process.platform !== 'darwin') return { stats: { skipped: 'text in pictures is only read on macOS' }, items: [] };
  const { list, text } = await page.evaluate(listPictures);
  await cdp.send('Page.enable').catch(() => {});
  const { frameTree } = await cdp.send('Page.getResourceTree');
  const types = new Map((frameTree.resources || []).map((r) => [r.url, r.mimeType]));

  // `wordy` names the pictures that hold six words or more, whether or not the page says them too.
  const stats = { shown: list.length, read: 0, tooSmall: 0, vector: 0, unread: 0, overLimit: 0, wordy: [] };
  const items = [];
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wcag-pictures-'));
  try {
    const files = [];
    for (const [i, picture] of list.entries()) {
      if (/svg/.test(types.get(picture.src) || '') || picture.src.startsWith('data:image/svg')) { stats.vector++; continue; }
      if (files.length >= LIMIT) { stats.overLimit++; continue; }
      const buf = await bytesOf(picture.src, cdp, frameTree.frame.id).catch(() => null);
      const size = buf && sizeOf(buf);
      if (!size) { stats.unread++; continue; }
      if (Math.min(...size) < MIN_SIDE) { stats.tooSmall++; continue; }
      const file = path.join(dir, String(i));
      await writeFile(file, buf);
      files.push({ file, picture, size });
    }

    let answers = files.length ? await recognise(files.map((x) => x.file)) : [];
    if (!answers) { // one bad file must not take the others with it
      answers = [];
      for (const { file } of files) answers.push(...(await recognise([file]) ?? []));
    }
    const byFile = new Map(answers.map((a) => [a.file, a]));
    for (const { file, picture, size } of files) {
      const answer = byFile.get(file);
      if (!answer || answer.error) { stats.unread++; continue; }
      stats.read++;
      const { decorative, alt, box, fit } = picture;
      const verdict = judge(answer.lines, { decorative, alt, pageText: text, height: drawnHeight(size, box, fit) });
      if (verdict.share >= REAL_SHARE && verdict.words >= WORDS_DESCRIBED) stats.wordy.push(nameOf(picture.src).slice(0, 60));
      if (verdict.kind) items.push({ ...picture, ...verdict });
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  return { items, stats: { ...stats, found: items.length } };
}

/** Check objects for extra-checks.mjs. */
export async function pictureTextChecks(page, cdp) {
  const { items, stats } = await pictureText(page, cdp);
  const nodes = (kind) => items.filter((i) => i.kind === kind).map((i) => {
    const words = `${i.lost.slice(0, 14).join(' ')}${i.lost.length > 14 ? ' ...' : ''}`;
    const alt = i.alt ? `; its alternative text is "${i.alt.slice(0, 120)}"` : '';
    return { selector: i.selector, html: i.html, note: `${i.background ? 'background ' : ''}${nameOf(i.src).slice(0, 80)}: words found nowhere else: ${words}${alt}` };
  });
  const decorative = nodes('decorative');
  const described = nodes('described');
  return {
    checks: [
      decorative.length && {
        id: 'text-in-decorative-picture', cls: 'flag', sc: '1.1.1', level: 'A', wcagVersion: '2.0', impact: 'serious',
        message: 'A picture marked as decoration holds words that stand nowhere else on the page.',
        detail: 'The picture has an empty alternative text (or is a background), so a screen reader skips it, but text recognition read '
          + 'words in it that the page does not say anywhere. If they matter, put them into the page as text (WCAG 1.1.1, 1.4.5). '
          + 'A logo, a photograph of a screen or a street sign may be left as it is.',
        nodes: decorative,
      },
      described.length && {
        id: 'text-only-in-picture', cls: 'flag', sc: '1.4.5', level: 'AA', wcagVersion: '2.0', impact: 'moderate',
        message: 'A picture holds text that neither its alternative nor the page says.',
        detail: 'Text recognition read words in the picture that are not in the alternative text and not on the page: often a poster whose '
          + 'alternative gives the title and leaves out date, time and place. WCAG 1.4.5 Images of Text asks for real text; at the '
          + 'least the page has to say the same (1.1.1). A photograph that happens to show writing may be left as it is.',
        nodes: described,
      },
    ].filter(Boolean),
    stats,
  };
}
