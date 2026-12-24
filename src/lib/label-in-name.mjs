// 2.5.3 Label in Name, on top of the axe-core rule label-content-name-mismatch.
//
// The rule is marked experimental, so it ran among the advisory ones and a real
// barrier for people who dictate ("click Ask") was printed next to house style.
// It also compares the name with all the text inside a control, which is wrong for
// a card: a link around a title and a summary, named with the title, is fine.
//
// So each hit is read once more. If the name holds one whole line of the visible
// text, or is the beginning of it, the label is in the name and the hit goes. What
// is left is for review: a person sees at a glance whether the words on the
// control are its label.

const norm = (t) => (t || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Pure: is the visible label part of the name? `lines` are the lines of text shown on the control. */
export function labelIsSaid(lines, name) {
  const said = ` ${norm(name)} `;
  const shown = lines.map(norm).filter(Boolean);
  return !shown.length || shown.some((l) => said.includes(` ${l} `)) || (said.trim().length > 0 && `${shown.join(' ')} `.startsWith(said.trimStart()));
}

export async function settleLabelInName(page, findings) {
  const mine = findings.filter((f) => f.id === 'label-content-name-mismatch');
  if (!mine.length) return { findings, stats: { differ: 0, cleared: 0 } };
  const read = await page.evaluate((targets) => targets.map((t) => {
    if (!t || t.length !== 1 || typeof t[0] !== 'string') return null; // inside a frame or a shadow root: not read again
    const el = document.querySelector(t[0]);
    if (!el) return null;
    const by = (el.getAttribute('aria-labelledby') || '').split(/\s+/).map((id) => document.getElementById(id)).filter(Boolean).map((e) => e.textContent).join(' ');
    return { lines: (el.innerText || '').split(/\n+/), name: by.trim() || el.getAttribute('aria-label') || el.title || '' };
  }), mine.map((f) => f.axeTarget));
  const out = findings.filter((f) => !mine.includes(f));
  let cleared = 0;
  mine.forEach((f, i) => {
    const r = read[i];
    if (r && labelIsSaid(r.lines, r.name)) { cleared++; return; }
    const shown = r ? r.lines.join(' ').replace(/\s+/g, ' ').trim().slice(0, 120) : null;
    out.push({
      ...f, class: 'flag', bucket: 'incomplete', severity: null,
      message: 'The spoken name of a control does not contain the words shown on it.',
      detail: `${r ? `Shown: "${shown}". Name: "${r.name.replace(/\s+/g, ' ').trim().slice(0, 120)}". ` : ''}Someone who dictates says what they see, and nothing happens. `
        + 'WCAG 2.5.3 asks for a name that contains the visible label, best at its beginning.',
    });
  });
  return { findings: out, stats: { differ: mine.length, cleared } };
}
