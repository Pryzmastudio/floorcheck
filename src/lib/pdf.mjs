// PDFs that a page shows in itself.
//
// The browser puts a viewer of its own around each: an extension page in a frame
// of its own, with buttons, a page number box and a list of pages. None of that is
// part of the site, and the document inside has rules of its own (EN 301 549
// clause 10, PDF/UA) that nothing here looks at.
//
// embedded-pdf (flag)
//   One entry for each PDF shown in the page: it was not checked.

const EXTENSION = 'chrome-extension:';
const isViewer = (frame) => frame.url().startsWith(EXTENSION);

/** Whether a frame shows a PDF, or is a part of the viewer around one. */
export const inPdfViewer = (frame) => isViewer(frame) || frame.childFrames().some(isViewer)
  || (frame.parentFrame()?.parentFrame() != null && inPdfViewer(frame.parentFrame()));

export async function shownPdfs(page) {
  const shown = page.frames().filter((f) => f.childFrames().some(isViewer));
  const nodes = await Promise.all(shown.map(async (frame) => {
    const node = await frame.frameElement().then((element) => frame.parentFrame().evaluate((el) => {
      const { util } = window.__wcagChecks ?? {};
      const from = el.getAttribute('src') ?? el.getAttribute('data');
      return { selector: util?.cssPath(el) ?? `${el.localName}[src="${from}"], ${el.localName}[data="${from}"]`, html: el.outerHTML.slice(0, 240) };
    }, element)).catch(() => null);
    return { selector: null, html: null, ...node, note: frame.url() };
  }));
  return nodes.length ? [{
    id: 'embedded-pdf',
    cls: 'flag',
    sc: null,
    impact: 'moderate',
    message: 'A PDF is shown inside the page, and nothing in it was checked.',
    detail: 'A PDF has rules of its own: tags, reading order, language, title, text instead of scanned pictures (EN 301 549 clause 10, '
      + 'PDF/UA). Check it with a PDF checker, or offer the same content as a web page.',
    nodes,
  }] : [];
}
