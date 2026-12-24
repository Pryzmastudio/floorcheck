// Every event handler of the page, read through the debugging protocol, with the wrappers of jQuery and React taken off.
// Passive: nothing on the page is touched, nothing is injected into the page's own objects.
//
// What comes back, per handler: type, where it sits (window, document, body, element), how it was found
// (listener, inline, jquery, jquery-delegated, react, delegated-prop), the selector of a delegated one, the source text,
// file and line, and facts about the element or, for a delegated handler, about the elements its selector matches now.

const WRAPPER_JQ = /event\.(triggered|dispatch|handle)\b[\s\S]{0,120}\.apply\(/;
const TYPES = /^(click|dblclick|auxclick|mousedown|mouseup|pointerdown|pointerup|pointercancel|touchstart|touchend|touchmove|pointermove|mousemove|gesturestart|gesturechange|keydown|keypress|keyup|paste|copy|cut|beforeinput|contextmenu|dragstart|drag|dragend|drop|devicemotion|deviceorientation|deviceorientationabsolute|focus|focusin|shake)$/;

// Of the elements a handler is handed down to, so many are listed.
export const MOST_TARGETS = 80;

// How an element is written down here. Shared, so that a finding can be matched with the handlers of the same element.
// On a form `form.id` and `form.children` are its fields of that name, where it has them.
export const PATH_OF = `(el, depth = 5) => {
    const parts = []; let n = el; let d = 0;
    while (n && n.nodeType === 1 && d < depth) {
      let p = n.tagName.toLowerCase();
      if (n.getAttribute('id')) { parts.unshift(p + '#' + n.getAttribute('id')); break; }
      const c = (n.getAttribute('class') || '').trim().split(/\\s+/).filter(Boolean).slice(0, 2);
      if (c.length) p += '.' + c.join('.');
      const par = n.parentElement;
      if (par) { const same = [...par.childNodes].filter((x) => x.tagName === n.tagName); if (same.length > 1) p += ':nth-of-type(' + (same.indexOf(n) + 1) + ')'; }
      parts.unshift(p); n = n.parentElement; d++;
    }
    return parts.join(' > ');
  }`;

// The place in the tree, by numbers only: it stays the same when a carousel moves its "active" class from one dot to the next.
export const PLACE_OF = `(el) => {
    const steps = [];
    for (let n = el; n && n.nodeType === 1; n = n.parentElement || (n.parentNode && n.parentNode.host)) steps.push((n.parentNode && n.parentNode.host ? 's' : '') + (n.parentNode ? [...n.parentNode.childNodes].filter((x) => x.nodeType === 1).indexOf(n) : 0));
    return steps.reverse().join('/');
  }`;

// Runs in the page's own world: React keeps props and jQuery keeps its handler table on objects only that world can see.
const PAGE_SIDE = `(() => {
  const FOCUSABLE = 'a[href], area[href], button, input:not([type="hidden"]), select, textarea, summary, iframe, [tabindex], [contenteditable=""], [contenteditable="true"], audio[controls], video[controls]';
  const css = ${PATH_OF};
  const place = ${PLACE_OF};
  const cache = new Map();
  const fact = (el) => {
    if (el === window) return { tag: '#window' };
    if (el === document) return { tag: '#document' };
    if (!el || el.nodeType !== 1) return { tag: '#other' };
    if (cache.has(el)) return cache.get(el);
    const cs = getComputedStyle(el); const r = el.getBoundingClientRect();
    const shown = (typeof el.checkVisibility !== 'function' || el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) && r.width >= 4 && r.height >= 4;
    const foc = el.matches(FOCUSABLE);
    const f = {
      tag: el.tagName.toLowerCase(), sel: css(el), at: place(el), html: el.outerHTML.replace(/\\s+/g, ' ').slice(0, 240), role: el.getAttribute('role'), shown, foc, tabindex: el.getAttribute('tabindex'),
      up: !foc && !!el.closest(FOCUSABLE), label: !!el.closest('label'), down: el.querySelectorAll(FOCUSABLE).length, cursor: cs.cursor,
      share: Math.round((r.width * r.height) / (innerWidth * innerHeight) * 1000) / 1000, rect: [r.left + scrollX, r.top + scrollY, r.width, r.height].map(Math.round),
      off: !!el.closest('[aria-hidden="true"], [inert], [aria-disabled="true"], [disabled]'),
      text: (el.innerText || el.getAttribute('aria-label') || el.getAttribute('title') || '').replace(/\\s+/g, ' ').trim().slice(0, 80),
    };
    cache.set(el, f);
    return f;
  };
  const TYPES = ${TYPES.toString()};
  const inFrameworks = () => {
    const out = []; let react = 0;
    const jq = [window.jQuery, window.$, window.jQuery && window.jQuery.fn && window.jQuery].filter((f, i, a) => typeof f === 'function' && f._data && a.indexOf(f) === i);
    for (const el of [window, document, ...document.querySelectorAll('*')]) {
      for (const $ of jq) {
        let ev = null; try { ev = $._data(el, 'events'); } catch {}
        if (ev) for (const t of Object.keys(ev)) for (const h of ev[t] || []) {
          const type = h && (h.origType || t);
          if (!h || !h.handler || !TYPES.test(type)) continue;
          let targets = null;
          if (h.selector) { try { targets = [...(el === window ? document : el).querySelectorAll(h.selector)].slice(0, ${MOST_TARGETS}).map(fact); } catch { targets = []; } }
          out.push({ via: h.selector ? 'jquery-delegated' : 'jquery', type, selector: h.selector || null, src: String(h.handler).slice(0, 4000), el: fact(el), targets });
        }
      }
      if (el.nodeType !== 1) continue;
      for (const k of Object.keys(el)) {
        if (k.startsWith('__reactProps$') || k.startsWith('__reactEventHandlers$')) {
          react++;
          const p = el[k] || {};
          for (const n of Object.keys(p)) {
            if (typeof p[n] !== 'function' || !/^on[A-Z]/.test(n)) continue;
            const type = n.replace(/Capture$/, '').slice(2).toLowerCase().replace('doubleclick', 'dblclick');
            if (TYPES.test(type)) out.push({ via: 'react', type, selector: null, src: String(p[n]).slice(0, 4000), el: fact(el), targets: null });
          }
        } else if (/^(__|\\$\\$)(click|mousedown|pointerdown|touchstart|keydown|pointermove)$/.test(k) && el[k]) {
          out.push({ via: 'delegated-prop', type: k.replace(/^(__|\\$\\$)/, ''), selector: null, src: String(el[k]).slice(0, 4000), el: fact(el), targets: null });
        }
      }
    }
    return { out, jquery: jq.length, react };
  };
  return { fact, inFrameworks };
})()`;

export async function collectHandlers(cdp) {
  const t0 = Date.now();
  const group = 'wcag-handlers';
  const scripts = new Map();
  const onScript = (s) => scripts.set(s.scriptId, s.url || 'inline');
  // Names of the script files. A page may hold a debugger statement: never stop on it.
  cdp.on('Debugger.scriptParsed', onScript);
  try { await cdp.send('Debugger.enable'); await cdp.send('Debugger.setSkipAllPauses', { skip: true }); await cdp.send('Debugger.disable'); } catch {}
  cdp.off('Debugger.scriptParsed', onScript);

  const evalIn = async (expression) => (await cdp.send('Runtime.evaluate', { expression, objectGroup: group })).result.objectId;
  const doc = await evalIn('document');
  const win = await evalIn('window');
  const raw = [
    ...(await cdp.send('DOMDebugger.getEventListeners', { objectId: win })).listeners.map((l) => ({ ...l, atWindow: true })),
    ...(await cdp.send('DOMDebugger.getEventListeners', { objectId: doc, depth: -1, pierce: true })).listeners,
  ];
  const t1 = Date.now();
  const wanted = raw.filter((l) => TYPES.test(l.type));
  let wrappedJq = 0;
  const own = wanted.filter((l) => {
    if (!WRAPPER_JQ.test((l.handler?.description || '').slice(0, 400))) return true;
    wrappedJq++;
    return false;
  });
  // The root of a framework: one node that listens to everything with the same two or three functions and hands each event on.
  // What it hands them on to is read from the framework's own tables below; the root itself says nothing about the page.
  const nodes = new Map();
  for (const l of raw) {
    const id = l.atWindow ? 'window' : l.backendNodeId;
    if (!nodes.has(id)) nodes.set(id, { types: new Set(), bySource: new Map() });
    const at = nodes.get(id);
    const src = l.handler?.description || '';
    at.types.add(l.type);
    at.bySource.set(src, (at.bySource.get(src) || new Set()).add(l.type));
  }
  const atRoot = (l) => {
    const at = nodes.get(l.atWindow ? 'window' : l.backendNodeId);
    return at.types.size >= 20 && at.bySource.get(l.handler?.description || '').size >= 5;
  };
  const helper = await evalIn(PAGE_SIDE);
  const ids = [...new Set(own.filter((l) => !l.atWindow).map((l) => l.backendNodeId))];
  const objects = new Map();
  for (const id of ids) {
    try { objects.set(id, (await cdp.send('DOM.resolveNode', { backendNodeId: id, objectGroup: group })).object.objectId); } catch { /* gone */ }
  }
  const idList = [...objects.keys()];
  const facts = new Map();
  let inFrames = 0;
  if (idList.length) {
    try {
      const { result } = await cdp.send('Runtime.callFunctionOn', {
        functionDeclaration: 'function(...els) { return els.map((e) => this.fact(e)); }', objectId: helper,
        arguments: idList.map((id) => ({ objectId: objects.get(id) })), returnByValue: true,
      });
      idList.forEach((id, i) => facts.set(id, (result.value || [])[i]));
    } catch {
      // A listener inside an iframe lives in another world and spoils the whole call: ask each node in its own world.
      for (const id of idList) {
        try { facts.set(id, (await cdp.send('Runtime.callFunctionOn', { functionDeclaration: `function() { const v = (${PAGE_SIDE}).fact(this); v.framed = this.ownerDocument !== window.top.document; return v; }`, objectId: objects.get(id), returnByValue: true })).result.value); } catch { /* gone, or a frame that is closed to us */ }
        if (facts.get(id)?.framed) inFrames++;
      }
    }
  }
  const fw = (await cdp.send('Runtime.callFunctionOn', { functionDeclaration: 'function() { return this.inFrameworks(); }', objectId: helper, returnByValue: true })).result.value || { out: [], jquery: 0, react: 0 };
  await cdp.send('Runtime.releaseObjectGroup', { objectGroup: group }).catch(() => {});

  const handlers = own.map((l) => ({
    via: /^function on\w+\(event\)/.test(l.handler?.description || '') ? 'inline' : 'listener',
    type: l.type, selector: null, src: (l.handler?.description || '').slice(0, 4000), passive: l.passive, once: l.once,
    file: scripts.get(l.scriptId) ?? null, line: l.lineNumber + 1, col: l.columnNumber + 1,
    el: l.atWindow ? { tag: '#window' } : (facts.get(l.backendNodeId) || { tag: '#other' }), targets: null, root: fw.react > 0 && atRoot(l),
  }));
  return {
    handlers: [...handlers, ...fw.out],
    stats: { all: raw.length, looked: wanted.length, jqueryWrappers: wrappedJq, jquery: fw.jquery, reactNodes: fw.react, inFrames, msList: t1 - t0, ms: Date.now() - t0 },
    types: raw.reduce((m, l) => { m[l.type] = (m[l.type] || 0) + 1; return m; }, {}),
  };
}
