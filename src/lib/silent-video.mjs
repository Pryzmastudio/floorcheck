// 1.2.2 Captions, on top of the axe-core rule video-caption.
//
// The rule asks a person to check the captions of every <video> without a track.
// A background loop has nothing to caption: it starts by itself or runs in a loop,
// is muted, shows no controls and has no button for sound, so nobody ever hears it. The question for such a video
// is another one, 1.2.1: does it show anything the text of the page does not say?

import { toFindings } from './extra-checks.mjs';

const SOUND = 'mute|sound|volume|audio|wycisz|d\\u017awi\\u0119k|\\bson\\b|sonido|\\u0437\\u0432\\u0443\\u043a';

export async function settleSilentVideos(page, findings, ctx) {
  const mine = findings.filter((f) => f.id === 'video-caption' && f.bucket === 'incomplete');
  if (!mine.length) return findings;
  const never = await page.evaluate(({ targets, sound }) => targets.map((t) => {
    if (!t || t.length !== 1 || typeof t[0] !== 'string') return false; // inside a frame or a shadow root: left as it is
    const v = document.querySelector(t[0]);
    if (!v || !v.muted || v.controls || !(v.autoplay || v.loop)) return false; // one that waits for a click may well come with sound
    let block = v;
    for (let i = 0; i < 4 && block.parentElement && block.parentElement !== document.body; i++) block = block.parentElement;
    const words = (b) => [b.getAttribute('aria-label'), b.title, b.getAttribute('class'), b.id, b.textContent].join(' ');
    return ![...block.querySelectorAll('button, a, input, [role="button"]')].some((b) => new RegExp(sound, 'i').test(words(b)));
  }), { targets: mine.map((f) => f.axeTarget), sound: SOUND });
  const silent = mine.filter((f, i) => never[i]);
  if (!silent.length) return findings;
  return [...findings.filter((f) => !silent.includes(f)), ...toFindings([{
    id: 'silent-video',
    cls: 'flag',
    sc: '1.2.1',
    level: 'A',
    wcagVersion: '2.0',
    impact: 'moderate',
    message: 'A video without sound: does it show anything the text does not say?',
    detail: 'It is muted, has no controls and no button for sound, so there is nothing to caption. If it only sets a mood, nothing '
      + 'is missing. If it shows something a visitor needs, WCAG 1.2.1 asks for a text or a sound track that says the same.',
    nodes: silent.map((f) => ({ selector: f.selector, html: f.htmlSnippet, note: null })),
  }], ctx)];
}
