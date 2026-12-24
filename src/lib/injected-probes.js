/*
 * Runs IN THE PAGE, after injected-checks.js. Plain browser JS, no imports.
 *
 * In-page half of the checks that need the browser to act: the walk with real
 * Tab presses, the text spacing test, the orientation test and the hover test.
 * This file only gathers facts and applies changes that are undone again; every
 * verdict is reached on the Node side, in tab-walk.mjs and probes.mjs.
 */
(function () {
  if (window.__wcagProbes || !window.__wcagChecks) return;
  var u = window.__wcagChecks.util;

  /* Parent across shadow boundaries. */
  function up(n) {
    var p = n.parentNode;
    if (!p) return null;
    if (p.nodeType === 11) return p.host || null;
    return p.nodeType === 1 ? p : null;
  }

  function within(outer, el) {
    for (var n = el; n; n = up(n)) if (n === outer) return true;
    return false;
  }

  function deepActive() {
    var a = document.activeElement;
    while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
    return a;
  }

  /* Jump every transition and finite animation to its end state. */
  function finishFinite() {
    var anims = document.getAnimations();
    for (var i = 0; i < anims.length; i++) {
      var a = anims[i];
      if (a.playState === 'running' && u.finite(a)) { try { a.finish(); } catch (e) {} }
    }
  }

  /* ---- Walk with real Tab presses -------------------------------------------
   * The keys are pressed from the Node side. After each press this reports which
   * element holds focus and what can be read about it without waiting.
   */
  var walk = null;
  // A menu that a script moves step by step rests once it has stood still for so long, in so many looks.
  var CALM_MS = 100;
  var CALM_LOOKS = 3;
  var CALM_MAX_MS = 1500;
  // Whether a menu closes is waited for until so many have stayed open.
  var STAY_LIMIT = 8;
  var SEE_THROUGH = /^rgba\(.*, 0?(\.\d+)?\)$/;
  // So far around the end of a line a ring is a dot and no more.
  var END_PX = 8;
  // A frame is higher than the field in it by so much at the most. What is higher is a part of the page.
  var FRAME_PX = 48;

  function idOf(el) {
    var id = walk.ids.get(el);
    if (!id) { walk.els.push(el); id = walk.els.length - 1; walk.ids.set(el, id); }
    return id;
  }

  function refreshLayers() {
    var all = document.body ? document.body.querySelectorAll('*') : [];
    var out = [];
    for (var i = 0; i < all.length && out.length < 60; i++) {
      var pos = getComputedStyle(all[i]).position;
      if (pos === 'fixed' || pos === 'sticky') out.push(all[i]);
    }
    walk.layers = out;
    walk.layersAt = performance.now();
  }

  function inViewport(r) {
    var l = Math.max(0, r.left);
    var t = Math.max(0, r.top);
    var rt = Math.min(window.innerWidth, r.right);
    var b = Math.min(window.innerHeight, r.bottom);
    return rt - l >= 2 && b - t >= 2 ? { l: l, t: t, r: rt, b: b } : null;
  }

  /* What stands in the lines of an element, and in those of what stands there. What is placed elsewhere does not belong to them. */
  function eachInLine(el, visit) {
    Array.prototype.forEach.call(el.children, function (c) {
      var cs = getComputedStyle(c);
      if (/^(absolute|fixed)$/.test(cs.position) || cs.display === 'none') return;
      visit(c, cs);
      if (/^(inline|contents)$/.test(cs.display)) eachInLine(c, visit);
    });
  }

  /*
   * The box of an element together with what stands in it. A link is no higher than its line, and a picture in
   * the line may be: the ring goes around both, and the link is not hidden while the picture can be seen.
   */
  function boxOf(el) {
    var r = el.getBoundingClientRect();
    if (getComputedStyle(el).display !== 'inline') return r;
    var out = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    eachInLine(el, function (c) {
      var q = c.getBoundingClientRect();
      if (!q.width || !q.height) return;
      out.left = Math.min(out.left, q.left);
      out.top = Math.min(out.top, q.top);
      out.right = Math.max(out.right, q.right);
      out.bottom = Math.max(out.bottom, q.bottom);
    });
    return new DOMRect(out.left, out.top, out.right - out.left, out.bottom - out.top);
  }

  /* A block breaks the line it stands in, and an outline of that line is drawn around nothing then. */
  function brokenByBlock(el, cs) {
    var broken = false;
    if (cs.display === 'inline') eachInLine(el, function (c, k) { broken = broken || !/^(inline|contents)/.test(k.display); });
    return broken;
  }

  /*
   * A fixed layer that slides away on scroll is remembered at the place where it
   * was last seen in full, so that focus landing there can wait for it to return.
   */
  function trackLayers() {
    for (var i = 0; i < walk.layers.length; i++) {
      var el = walk.layers[i];
      if (!el.isConnected) continue;
      var cs = getComputedStyle(el);
      if (cs.position !== 'fixed') continue;
      var v = cs.visibility === 'hidden' || cs.opacity === '0' ? null : inViewport(el.getBoundingClientRect());
      var area = v ? (v.r - v.l) * (v.b - v.t) : 0;
      var seen = walk.shown.get(el);
      if (!seen || area > seen.area) walk.shown.set(el, { area: area, box: v, now: area });
      else seen.now = area;
      seen = walk.shown.get(el);
      if (slidAway(seen)) walk.slides = true;
    }
  }

  function slidAway(seen) { return !!seen.box && seen.area >= 400 && seen.now < seen.area * 0.5; }

  function nearAbsentLayer(r) {
    var hit = false;
    walk.shown.forEach(function (seen, el) {
      if (hit || !slidAway(seen) || !el.isConnected) return;
      var b = seen.box;
      if (r.left < b.r && r.right > b.l && r.top < b.b && r.bottom > b.t) hit = true;
    });
    return hit;
  }

  function layerOf(el) {
    for (var n = el; n && n !== document.body && n !== document.documentElement; n = up(n)) {
      var pos = getComputedStyle(n).position;
      if (pos === 'fixed' || pos === 'sticky') return n;
    }
    return null;
  }

  /* What hangs from a layer is a panel of its own: a menu opens and shuts while its header stays. */
  function panelOf(top, layer) {
    for (var n = top; n && n !== layer; n = up(n)) if (getComputedStyle(n).position === 'absolute') return n;
    return layer;
  }

  /* Whether an element paints a box of its own: a ground, a border or a shadow. */
  function paintsBox(el) {
    var cs = getComputedStyle(el);
    return cs.backgroundImage !== 'none' || cs.boxShadow !== 'none' || !SEE_THROUGH.test(cs.backgroundColor)
      || ['Top', 'Right', 'Bottom', 'Left'].some(function (side) {
        return parseFloat(cs['border' + side + 'Width']) > 0 && !SEE_THROUGH.test(cs['border' + side + 'Color']);
      });
  }

  /* Whether a box is drawn around a field here: by an element that holds it, or by one that lies beside it in the same place. */
  function frames(holder, field) {
    if (paintsBox(holder)) return true;
    var f = field.getBoundingClientRect();
    return Array.prototype.some.call(holder.children, function (c) {
      var r = c.getBoundingClientRect();
      return !within(c, field) && r.left <= f.left && r.top <= f.top && r.right >= f.right && r.bottom >= f.bottom && paintsBox(c);
    });
  }

  /*
   * What a person takes for the control: for a link that a pseudo-element of its own spreads over a card that card, for a
   * field that is hidden behind its label the label, and for a text field that paints no box the frame it stands in.
   */
  function seenAs(el) {
    var n;
    var spread = ['::before', '::after'].some(function (part) {
      var cs = getComputedStyle(el, part);
      return cs.content !== 'none' && cs.position === 'absolute'
        && [cs.top, cs.right, cs.bottom, cs.left].every(function (v) { return parseFloat(v) <= 0; });
    });
    if (spread) for (n = el; n && n !== document.body; n = up(n)) if (getComputedStyle(n).position !== 'static') return n;
    if (el.labels && el.labels.length && u.hiddenState(el)) return el.labels[0];
    if (takesText(el) && !paintsBox(el)) {
      var most = el.getBoundingClientRect().height + FRAME_PX;
      for (n = up(el); n && n.getBoundingClientRect().height <= most; n = up(n)) if (frames(n, el)) return n;
    }
    return el;
  }

  /*
   * The fixed or sticky layers that sit on top of every sampled point of the
   * element, and the panels of them, or null as soon as one point shows the element
   * itself, something inside it, one of its ancestors, or content that is not such a layer.
   */
  function coverOf(el) {
    el = seenAs(el);
    if (getComputedStyle(el).pointerEvents === 'none') return null;
    var v = inViewport(boxOf(el));
    if (!v) return null;
    var steps = [0.1, 0.3, 0.5, 0.7, 0.9];
    var layers = [];
    var panels = [];
    for (var i = 0; i < steps.length; i++) {
      for (var j = 0; j < steps.length; j++) {
        var x = v.l + (v.r - v.l) * steps[i];
        var y = v.t + (v.b - v.t) * steps[j];
        var top = u.topAt(x, y);
        if (!top) return null;
        if (within(el, top) || within(top, el)) return null;
        var layer = layerOf(top);
        if (!layer || within(layer, el)) return null;
        if (layers.indexOf(layer) === -1) layers.push(layer);
        var panel = panelOf(top, layer);
        if (panels.indexOf(panel) === -1) panels.push(panel);
      }
    }
    return { layers: layers, panels: panels };
  }

  /* Whether any sampled point of the element shows it, or something inside it. */
  function showsAnywhere(el) {
    var v = inViewport(boxOf(el));
    if (!v) return false;
    for (var i = 1; i < 10; i += 2) {
      for (var j = 1; j < 10; j += 2) {
        var top = u.topAt(v.l + (v.r - v.l) * i / 10, v.t + (v.b - v.t) * j / 10);
        // A shadow tree that could not be opened answers with its host.
        if (top && (within(el, top) || (top.shadowRoot && within(top, el)))) return true;
      }
    }
    return false;
  }

  /* The fixed and sticky layers that lie over some part of the element. Its mark may be drawn there. */
  function layersOver(el) {
    var v = inViewport(boxOf(el));
    var over = new Set();
    for (var i = 1; v && i < 10; i++) {
      for (var j = 1; j < 10; j++) {
        var top = u.topAt(v.l + (v.r - v.l) * i / 10, v.t + (v.b - v.t) * j / 10);
        var layer = top && !within(el, top) && !within(top, el) ? layerOf(top) : null;
        if (layer && !within(layer, el)) over.add(layer);
      }
    }
    return Array.from(over);
  }

  function scrollKey(el) {
    var key = window.scrollX + ',' + window.scrollY;
    for (var n = up(el); n; n = up(n)) {
      if (n.scrollLeft || n.scrollTop) key += '|' + n.scrollLeft + ',' + n.scrollTop;
    }
    return key;
  }

  /* A text caret is itself a focus indicator, and so is the part of a date the browser lights up. These are never judged. */
  function takesText(el) {
    if (el.isContentEditable || el.localName === 'textarea') return true;
    // The property, not the attribute: a type that is written TEXT or that no browser knows is a text field too.
    return el.localName === 'input' && /^(text|search|email|url|tel|password|number|date|datetime-local|month|week|time)$/.test(el.type);
  }

  /*
   * Start where a person starts: at the top of the page, before its first
   * control. The browser goes on from the element that had focus last, and the
   * checks before this one leave that at some link further down. Where the walk
   * begins decides how far the page is scrolled at each stop, and with it what a
   * fixed layer covers.
   */
  function fromTheTop() {
    var a = deepActive();
    if (a && a !== document.body && a.blur) a.blur();
    var body = document.body;
    var had = body.getAttribute('tabindex');
    body.setAttribute('tabindex', '-1');
    body.focus({ preventScroll: true });
    body.blur();
    if (had === null) body.removeAttribute('tabindex'); else body.setAttribute('tabindex', had);
    window.scrollTo({ left: 0, top: 0, behavior: 'instant' });
  }

  /* The colours the browser gives its own focus ring, on a light page and on a dark one. */
  function ringsOfBrowser() {
    // A copy: the list itself changes with what it is given.
    var before = Array.from(document.adoptedStyleSheets);
    try {
      var sheet = new CSSStyleSheet();
      document.adoptedStyleSheets = before.concat([sheet]);
      return ['light', 'dark'].map(function (scheme) {
        sheet.replaceSync(':root:root:root::before { color-scheme: only ' + scheme + ' !important; outline: 1px auto -webkit-focus-ring-color !important; }');
        return getComputedStyle(document.documentElement, '::before').outlineColor;
      });
    } finally {
      document.adoptedStyleSheets = before;
    }
  }

  function walkBegin() {
    var smooth = getComputedStyle(document.scrollingElement || document.documentElement).scrollBehavior === 'smooth';
    var sheet = null;
    try {
      sheet = new CSSStyleSheet();
      sheet.replaceSync('*, *::before, *::after { scroll-behavior: auto !important; }');
      document.adoptedStyleSheets = document.adoptedStyleSheets.concat([sheet]);
    } catch (e) { sheet = null; }

    if (document.body) fromTheTop();
    var stops = u.tabStops();
    var sig = new WeakMap();
    for (var i = 0; i < stops.length; i++) sig.set(stops[i], u.focusSignature(getComputedStyle(stops[i])));

    walk = {
      ids: new WeakMap(), els: [null], sheet: sheet, sig: sig, rings: ringsOfBrowser(),
      // Those in a closed menu are out of sight with it, in whatever way it is hidden.
      first: new Set(stops.filter(function (el) { return !awayWithParent(el); })),
      layers: [], layersAt: 0, shown: new Map(), cover: null, toggled: [],
      homes: new WeakMap(), homeCount: 0, housed: new WeakSet(), stay: new WeakSet(), stays: 0,
      calm: null, restless: new WeakSet(), opens: new WeakMap(), shownNow: new Set(),
    };
    refreshLayers();
    trackLayers();
    return { tabStops: stops.length, smooth: smooth };
  }

  /* Give the page its own way of scrolling back for a moment, or take it away again. */
  function walkOwnScroll(on) {
    if (!walk || !walk.sheet) return;
    var others = document.adoptedStyleSheets.filter(function (s) { return s !== walk.sheet; });
    document.adoptedStyleSheets = on ? others : others.concat([walk.sheet]);
  }

  /* Two frames, so that the scripts of the page hear of it before the next key. */
  function walkScrollTo(x, y) {
    window.scrollTo({ left: x, top: y, behavior: 'instant' });
    return u.frames(2);
  }

  /* Which element holds focus, and where it is just now. */
  function walkWhere() {
    var a = deepActive();
    if (!walk || !a || a === document.body) return { id: null, place: '' };
    var r = a.getBoundingClientRect();
    return { id: idOf(a), place: scrollKey(a) + ' ' + Math.round(r.left) + ',' + Math.round(r.top) };
  }

  /* The address behind a link, null where only a script knows. */
  function leadsTo(el) {
    var raw = (el.getAttribute('href') || '#').trim();
    return raw !== '#' && !/^javascript:/i.test(raw) ? u.hrefOf(el) || null : null;
  }

  function awayWithParent(el) { return !!up(el) && !!u.hiddenState(el) && !!u.hiddenState(up(el)); }

  /* It was no tab stop when the walk began, or out of sight with what it lies in: something has opened since. */
  function isLate(el) { return !walk.first.has(el); }

  /* The whole of what came into sight together with a late element: a menu, a panel, a banner. */
  function homeOf(el) {
    var firsts = Array.from(walk.first);
    var home = el;
    for (var n = up(el); n && n !== document.body && !firsts.some(function (stop) { return within(n, stop); }); n = up(n)) home = n;
    return home;
  }

  /* A number for it: links with the same one open and close together. Null for what was there from the start. */
  function homeNumber(el) {
    if (!isLate(el)) return null;
    var home = homeOf(el);
    if (!walk.homes.has(home)) walk.homes.set(home, ++walk.homeCount);
    return walk.homes.get(home);
  }

  /* Where an element and all it lies in are just now. */
  function standing(el) {
    var parts = [];
    for (var n = el; n && n !== document.body; n = up(n)) {
      var r = n.getBoundingClientRect();
      parts.push(Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height), getComputedStyle(n).opacity);
    }
    return parts.join();
  }

  /*
   * Where a script slides a menu open or shut step by step, no style says when that is over. So this
   * reads how it stands until that has been the same for a moment, and either `ms` are over or what it
   * reads is `enough`. Several looks, because on a busy computer one frame takes as long as a moment.
   * Null where it never rests.
   */
  async function whenStill(read, ms, enough) {
    var from = performance.now();
    var since = from;
    var looks = 0;
    for (var was = read(); ;) {
      await u.frames(2);
      finishFinite();
      var now = read();
      var past = performance.now();
      if (now === was) looks++; else { was = now; since = past; looks = 0; }
      if (looks >= CALM_LOOKS && past - since >= CALM_MS && (past - from >= ms || enough(was))) return was;
      if (past - from >= ms + CALM_MAX_MS) return null;
    }
  }

  /* A link in a menu that is just opening is looked at once the menu stands still. One that was open already does. */
  async function calm(el) {
    var home = homeOf(el);
    var was = standing(el);
    if (walk.calm === home) await u.frames(2);
    if (walk.calm === home && standing(el) === was) return;
    walk.calm = home;
    if (!walk.restless.has(home) && await whenStill(function () { return standing(el); }, 0) === null) walk.restless.add(home);
  }

  async function walkStep() {
    if (!walk) return null;
    // A listener that takes focus away again often waits one tick to do so.
    await new Promise(function (done) { setTimeout(done, 0); });
    var a = deepActive();
    if (a && a !== document.body && a !== document.documentElement) {
      finishFinite();
      if (isLate(a)) { await calm(a); a = deepActive(); } else walk.calm = null;
    }
    if (!a || a === document.body || a === document.documentElement) return { body: true };
    if (!awayWithParent(a)) walk.housed.add(a);
    var reported = u.stayedHidden.get(a);
    if (reported !== undefined && inViewport(a.getBoundingClientRect()) && !u.hiddenState(a)) walk.shownNow.add(reported);
    if (performance.now() - walk.layersAt > 2000) refreshLayers();
    trackLayers();

    var tag = a.tagName.toLowerCase();
    var r = boxOf(a);
    var out = {
      id: idOf(a),
      frame: tag === 'iframe' || tag === 'frame',
      opaque: /^(embed|object|video|audio)$/.test(tag),
      inView: !!inViewport(r),
      scroll: scrollKey(a),
      slides: !!walk.slides,
      home: homeNumber(a),
      to: leadsTo(a),
      pulses: endless(a).length,
    };
    // What cannot be seen itself has something drawn in its place, or nothing. The caret marks a text field.
    var apart = out.frame || out.opaque;
    out.unseen = !apart && !!u.hiddenState(a);
    out.caret = !apart && !out.unseen && takesText(a);
    out.covered = !!coverOf(a);
    if (!out.inView) return out;
    out.near = !out.covered && nearAbsentLayer(r);

    if (!apart && !out.unseen && !out.caret) {
      var before = walk.sig.get(a);
      var cs = getComputedStyle(a);
      // No painted change in the element's own style: only pixels can tell. An
      // element that was not there when the walk began has no "before"; one
      // that carries an outline or a shadow now is taken to show its focus.
      out.plain = before === undefined
        ? !(cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) && cs.boxShadow === 'none'
        : before === u.focusSignature(cs);
      out.box = { x: r.left, y: r.top, width: r.width, height: r.height };
      out.onTop = showsAnywhere(a);
      out.partly = layersOver(a).length > 0;
      if (out.plain) out.like = builtLike(a); else markOf(a, r, cs, out);
    }
    return out;
  }

  /* Its name and class, and those of what it lies in: a row or a pseudo-element marks all that are built alike in one way. */
  function builtLike(a) {
    var names = [];
    for (var n = a; n && names.length < 5; n = up(n)) names.push(n.localName + '.' + (n.getAttribute('class') || ''));
    return names.join(' < ');
  }

  /* A photo or a film can lie under an element without being around it: a slide under its arrows. */
  function liesOnPicture(a, r) {
    var root = a.getRootNode().elementsFromPoint ? a.getRootNode() : document;
    return [[0.5, 0.5], [0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]].some(function (at) {
      var pile = root.elementsFromPoint(r.left + r.width * at[0], r.top + r.height * at[1]);
      for (var i = pile.indexOf(a) + 1; i < pile.length; i++) {
        if (within(a, pile[i])) continue;
        if (/^(img|video|canvas|svg|iframe|object|embed)$/.test(pile[i].localName)) return true;
        var c = getComputedStyle(pile[i]);
        if (c.backgroundImage !== 'none') return true;
        if (!SEE_THROUGH.test(c.backgroundColor)) return false;
      }
      return false;
    });
  }

  /*
   * How an element says in its style that it has focus, and on what ground. Where
   * all of that is the same, the picture is too, and one of them is measured.
   */
  function markOf(a, r, cs, out) {
    function ground(el) {
      for (var n = el; n; n = up(n)) {
        var c = getComputedStyle(n);
        if (c.backgroundImage !== 'none') return 'picture';
        if (!SEE_THROUGH.test(c.backgroundColor)) return c.backgroundColor;
      }
      return 'canvas';
    }
    var width = cs.outlineStyle === 'none' ? 0 : parseFloat(cs.outlineWidth) || 0;
    var offset = parseFloat(cs.outlineOffset) || 0;
    // The style "auto" is drawn two pixels wide whatever width it has, one on either side of the line.
    if (width && cs.outlineStyle === 'auto') { width = 2; offset -= 1; }
    var reach = width ? width + offset : 0;
    var cut = false;
    for (var p = up(a); p && p !== document.body && p !== document.documentElement && !cut; p = up(p)) {
      var pc = getComputedStyle(p);
      if (pc.overflowX === 'visible' && pc.overflowY === 'visible') continue;
      var q = p.getBoundingClientRect();
      cut = r.left - reach < q.left - 0.5 || r.right + reach > q.right + 0.5 || r.top - reach < q.top - 0.5 || r.bottom + reach > q.bottom + 0.5;
    }
    var grounds = [ground(a), ground(up(a))];
    out.picture = grounds.indexOf('picture') !== -1 || liesOnPicture(a, r);
    // One part of what the style says, now and before the focus came.
    var now = u.focusSignature(cs).split(' | ');
    var before = (walk.sig.get(a) || '').split(' | ');
    // The ring of the browser is exempt from 1.4.11. One whose colour the site has chosen is not, nor one with a shadow added to it.
    out.browsers = cs.outlineStyle === 'auto' && walk.rings.indexOf(cs.outlineColor) !== -1 && (cs.boxShadow === 'none' || now[1] === before[1]);
    var aroundBlock = brokenByBlock(a, cs);
    if (aroundBlock) {
      // Outline, shadow, border and ground go along the lines of a link, and beside a block those are two empty ends.
      out.notDrawn = [0, 1, 2, 3].some(function (i) { return now[i] !== before[i]; });
      out.ends = Array.from(a.getClientRects()).filter(function (q) { return !q.width || !q.height; }).map(function (q) {
        return { x: q.left - END_PX, y: q.top - END_PX, width: q.width + 2 * END_PX, height: q.height + 2 * END_PX };
      });
    }
    // One that pulses may be nothing yet, and then all that do so are alike.
    out.mark = [u.focusSignature(cs), cs.outlineOffset, grounds.join('/'), out.picture, cut, aroundBlock, out.pulses ? builtLike(a) : ''].join('|');
    var colour = /^rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)$/.exec(cs.outlineColor);
    // One that cannot be seen is there for the colour schemes of Windows, and something else is the mark.
    if (width && !out.browsers && colour && colour[4] !== '0') {
      out.ring = { box: out.box, offset: offset, width: width, colour: [+colour[1], +colour[2], +colour[3], colour[4] === undefined ? 1 : +colour[4]] };
      out.ring.alone = now.slice(1).join() === before.slice(1).join();
    }
  }

  /* For each place the box of the paragraph, the tile or the like that lies on top there. */
  function walkBlocksAt(places) {
    return places.map(function (at) {
      var el = u.topAt(at[0], at[1]);
      // A film or a drawing is a tile of its own, a word is not.
      while (el && !/^(canvas|video|img|svg|iframe)$/.test(el.localName) && /^(inline|contents)/.test(getComputedStyle(el).display)) el = up(el);
      var r = el ? el.getBoundingClientRect() : { left: at[0], top: at[1], width: 1, height: 1 };
      return { x: r.left, y: r.top, width: r.width, height: r.height };
    });
  }

  function walkBoxes(ids) {
    return ids.map(function (id) { return walk.els[id]; }).filter(function (el) { return !lost(el); }).map(function (el) {
      var r = boxOf(el);
      return { x: r.left, y: r.top, width: r.width, height: r.height };
    });
  }

  /* One of the two lies inside the other. */
  function walkNested(one, two) {
    var a = walk.els[one];
    var b = walk.els[two];
    return !!a && !!b && (within(a, b) || within(b, a));
  }

  /*
   * Some menus open only a while after the focus has come to the link above them, and a key pressed
   * sooner goes past. Whether a list of such links is of that sort is seen at the first one. And one
   * that is about to close, or half open, is no place for the next key either.
   */
  async function walkOpens(ms) {
    var a = deepActive();
    var item = a && a.closest('li');
    var list = item && item.parentElement;
    if (!list) return;
    var inside = Array.from(item.querySelectorAll('a[href], button')).filter(function (el) { return el !== a && isLate(el); });
    var open = function () {
      var seen = inside.find(function (el) { return u.isTabStop(el) && !u.hiddenState(el); });
      return seen ? standing(seen) : '';
    };
    if (!inside.length || (walk.opens.get(list) === false && !open())) return;
    var now = await whenStill(open, ms, Boolean);
    if (!walk.opens.get(list)) walk.opens.set(list, now !== '');
  }

  /* Changes of style to their end, and two frames for the picture. */
  function walkSettle() {
    finishFinite();
    return u.frames(2).then(finishFinite);
  }

  /* A while on the page's own clock: on a busy computer its scripts come late, and so does the end of this. */
  async function walkPause(ms) {
    await u.frames(1);
    await new Promise(function (done) { setTimeout(done, ms); });
    return walkSettle();
  }

  function walkCover() {
    if (!walk) return { covered: false };
    finishFinite();
    var a = deepActive();
    var over = a && a !== document.body ? coverOf(a) : null;
    walk.cover = null;
    if (!over) return { covered: false };
    var layers = over.layers;
    var whole = seenAs(a);
    walk.cover = { el: whole, own: a, layers: layers };

    var r = boxOf(whole);
    var rings = [whole, a].map(function (el) {
      var cs = getComputedStyle(el);
      return cs.outlineStyle !== 'none' ? parseFloat(cs.outlineWidth) + Math.max(0, parseFloat(cs.outlineOffset)) : 0;
    });
    var pad = Math.min(12, Math.ceil(Math.max(rings[0], rings[1]) || 0) + 4);
    var x = Math.max(0, Math.floor(r.left - pad));
    var y = Math.max(0, Math.floor(r.top - pad));
    var x2 = Math.min(window.innerWidth, Math.ceil(r.right + pad));
    var y2 = Math.min(window.innerHeight, Math.ceil(r.bottom + pad));
    return {
      covered: true,
      id: idOf(a),
      clip: { x: x, y: y, width: x2 - x, height: y2 - y },
      box: { x: r.left, y: r.top, width: r.width, height: r.height },
      places: layers.map(function (l) {
        var b = l.getBoundingClientRect();
        return { x: b.left, y: b.top, width: b.width, height: b.height };
      }),
      layers: layers.map(function (l) { return u.describe(l) + ' (position: ' + getComputedStyle(l).position + ')'; }),
      cause: (u.partOf(layers[0]) === 'cookie panel' ? 'the cookie panel, ' : '') + u.describe(layers[0]),
      // Each with its place: one that has grown or slid away is another one.
      panels: over.panels.map(function (p) {
        var b = p.getBoundingClientRect();
        return u.describe(p) + ' ' + [b.left, b.top, b.width, b.height].map(Math.round).join();
      }).sort().join(' + '),
    };
  }

  /* The last one first: an element stands in the list once for every change. */
  function restoreToggles() {
    while (walk.toggled.length) {
      var t = walk.toggled.pop();
      u.putBack(t[0], t[1]);
    }
  }

  function force(el, prop, value) {
    walk.toggled.push([el, el.getAttribute('style')]);
    el.style.setProperty(prop, value, 'important');
  }

  /* Take the focused element, the layers over it, or both out of the picture, or no more than the ring around the element. */
  function walkToggle(hideElement, hideLayers, hideRing) {
    if (!walk) return false;
    restoreToggles();
    var c = walk.cover;
    if (!c) return false;
    if (hideLayers) c.layers.forEach(function (l) { force(l, 'transition', 'none'); force(l, 'opacity', '0'); });
    if (hideElement) { force(c.el, 'transition', 'none'); force(c.el, 'opacity', '0'); }
    if (hideRing) [c.el, c.own].forEach(function (el) { force(el, 'transition', 'none'); force(el, 'outline', 'none'); force(el, 'box-shadow', 'none'); });
    return true;
  }

  /* The layers over a part of an element out of the picture, or all of them back in it. */
  function walkLift(id) {
    restoreToggles();
    var el = walk.els[id];
    if (!lost(el)) layersOver(el).forEach(function (l) { force(l, 'opacity', '0'); });
  }

  function walkBlur() {
    var a = deepActive();
    if (a && a !== document.body && a.blur) a.blur();
    if (walk) walk.calm = null;
  }

  /* What moves on the element, in it and around its words for as long as it is there. */
  function endless(el) {
    return el.getAnimations({ subtree: true }).filter(function (a) { return u.onClock(a) && !u.finite(a); });
  }

  /* How much of that there is just now, and with `share` all of it held at that share of its round. */
  function walkPulses(id, share) {
    var el = walk.els[id];
    if (lost(el)) return 0;
    var all = endless(el);
    if (share !== undefined) {
      all.forEach(function (a) {
        var t = a.effect.getComputedTiming();
        a.pause();
        a.currentTime = t.delay + share * t.duration;
      });
    }
    return all.length;
  }

  /* The same for a picture, and which element had the focus: before the next key it gets it back. */
  function walkTakeFocus() {
    var a = deepActive();
    walkBlur();
    return a && a !== document.body && a !== document.documentElement ? idOf(a) : null;
  }

  /* Whether nothing can give it the focus. */
  function lost(el) {
    return !el || !el.isConnected || !el.getClientRects().length || getComputedStyle(el).visibility !== 'visible';
  }

  /*
   * Whether an element that had the focus until now went away with it, taken out, or out of sight
   * with what it lies in. A skip link goes by itself: that it comes is its mark, and that is measured.
   */
  function walkGone(id) {
    var el = walk && walk.els[id];
    return lost(el) || (walk.housed.has(el) && awayWithParent(el));
  }

  /* Whether an element still stands where the focus found it, and can still be seen there. */
  function walkInPlace(id, box, onTop) {
    var el = walk.els[id];
    if (lost(el)) return false;
    var r = boxOf(el);
    return Math.abs(r.left - box.x) < 2 && Math.abs(r.top - box.y) < 2 && (!onTop || showsAnywhere(el));
  }

  /*
   * The same for a late element within `ms`: some menus wait most of a second before they close, and
   * many fold up step by step. What has stayed open once is not asked again.
   */
  async function walkGoes(id, ms) {
    var el = walk.els[id];
    if (lost(el)) return true;
    var home = homeOf(el);
    if (walk.stay.has(home)) return false;
    // Folded up is not closed yet: the last thing the script does may take the focus away again.
    await whenStill(function () { return lost(el) ? '' : standing(el); }, walk.stays < STAY_LIMIT ? ms : 0, function () { return walkGone(id); });
    if (walkGone(id)) return true;
    walk.stay.add(home);
    walk.stays++;
    return false;
  }

  /* Takes one element out of the picture, or puts it back: nothing around it moves. */
  function walkTakeOut(id) {
    restoreToggles();
    if (id === null) return;
    force(walk.els[id], 'transition', 'none');
    force(walk.els[id], 'opacity', '0');
  }

  function walkActive() {
    return document.activeElement;
  }

  function walkInfo(ids) {
    return ids.map(function (id) {
      var el = walk && walk.els[id];
      return el ? { id: id, selector: u.cssPath(el), html: u.snippet(el) } : { id: id, selector: null, html: null };
    });
  }

  function reachable(el) {
    return el.isConnected && u.isTabStop(el) && !el.matches(':disabled') && !u.hiddenState(el);
  }

  /*
   * What the element shows, as a number, and how many parts it has. In a table that
   * a script draws Tab may go from cell to cell while focus stays on the table: a way
   * through and no standstill, as long as every press shows something new.
   */
  function walkShows(id) {
    var el = walk.els[id];
    if (lost(el)) return null;
    var html = el.outerHTML;
    var sum = 0;
    for (var i = 0; i < html.length; i++) sum = (sum * 31 + html.charCodeAt(i)) | 0;
    return { sum: sum, parts: el.querySelectorAll('*').length };
  }

  /*
   * A layer over the page: it is fixed, or it lies on most of the window with
   * something else beneath. What holds the rest of the page as well is the page.
   */
  function isLayer(el, others) {
    if (others.length && others.every(function (o) { return within(el, o); })) return false;
    if (getComputedStyle(el).position === 'fixed') return true;
    var steps = [0.1, 0.3, 0.5, 0.7, 0.9];
    var on = 0;
    var over = false;
    steps.forEach(function (x) {
      steps.forEach(function (y) {
        var pile = document.elementsFromPoint(window.innerWidth * x, window.innerHeight * y);
        if (!pile.length || !within(el, pile[0])) return;
        on++;
        over = over || pile.some(function (e) { return !within(el, e) && !within(e, el); });
      });
    });
    return over && on >= 0.6 * steps.length * steps.length;
  }

  /*
   * Facts about a set of elements that Tab keeps cycling through: what holds
   * them, and which elements focused earlier in the walk are left outside.
   */
  function walkLoop(loopIds, visitedIds) {
    var els = loopIds.map(function (id) { return walk.els[id]; }).filter(function (el) { return el && el.isConnected; });
    if (!els.length) return { gone: true };

    var holder = els[0];
    while (holder && !els.every(function (el) { return within(holder, el); })) holder = up(holder);

    var left = visitedIds.map(function (id) { return walk.els[id]; }).filter(function (el) {
      return el && els.indexOf(el) === -1 && reachable(el);
    });
    var others = u.tabStops().filter(function (el) {
      return els.indexOf(el) === -1 && !(el.localName === 'input' && el.type === 'radio')
        && !el.matches(':disabled') && !u.hiddenState(el);
    });

    var dialog = null;
    var overlay = null;
    for (var n = holder; n && n !== document.body && n !== document.documentElement; n = up(n)) {
      if (!dialog && n.matches('dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]')) dialog = n;
      if (!overlay && isLayer(n, others)) overlay = n;
    }

    // Tab stops this walk has never been to.
    var visited = visitedIds.map(function (id) { return walk.els[id]; });
    var unvisited = others.filter(function (el) { return visited.indexOf(el) === -1; });

    // Behind a layer that holds focus, a visible control refuses scripted focus too.
    var blocked = 0;
    if (!left.length && (dialog || overlay)) {
      var probe = others.slice(0, 5);
      for (var i = 0; i < probe.length; i++) {
        try { probe[i].focus({ preventScroll: true }); } catch (e) {}
        if (deepActive() !== probe[i]) blocked++;
      }
      try { els[0].focus({ preventScroll: true }); } catch (e) {}
    }

    return {
      holder: holder && holder !== document.body && holder !== document.documentElement ? u.cssPath(holder) : null,
      dialog: dialog ? u.cssPath(dialog) : null,
      overlay: overlay ? u.cssPath(overlay) : null,
      left: left.length,
      leftSample: left.slice(0, 3).map(function (el) { return u.cssPath(el); }),
      others: others.length,
      unvisited: unvisited.length,
      unvisitedSample: unvisited.slice(0, 3).map(function (el) { return u.cssPath(el); }),
      blocked: blocked,
      lastFrame: els.length === 1 && /^i?frame$/.test(els[0].localName) && !others.some(function (el) {
        return els[0].compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING;
      }),
      nodes: els.slice(0, 10).map(function (el) { return { selector: u.cssPath(el), html: u.snippet(el) }; }),
    };
  }

  /* Take focus away and put it on the element once more. */
  function walkRefocus(id, straight) {
    var el = walk.els[id];
    if (lost(el)) return false;
    // Straight from the one that has it now, as a key does: a menu stays open.
    if (!straight) walkBlur();
    try { el.focus({ preventScroll: true }); } catch (e) { return false; }
    return true;
  }

  /*
   * Tab stops that never held focus while the walk went round. A radio group
   * is one stop, so its other members belong here and are left out. Each of the
   * rest is given focus twice while a listener notes whether the focus event
   * reached it. "Removed" means: the event arrived, the element is still there
   * and still visible, and focus is on nothing afterwards. Focus that moves on
   * to another element, or never arrives, proves nothing and is only counted.
   */
  async function walkUnreached(limit) {
    if (!walk) return { missed: 0, removed: [] };
    var reached = walk.els.filter(Boolean);
    var missed = u.tabStops().filter(function (el) {
      if (reached.indexOf(el) !== -1 || el.matches(':disabled') || el.localName === 'iframe' || u.hiddenState(el)) return false;
      if (el.localName === 'input' && el.type === 'radio' && el.name) {
        return !reached.some(function (x) { return x.localName === 'input' && x.type === 'radio' && x.name === el.name && x.form === el.form; });
      }
      return true;
    });
    var removed = [];
    for (var i = 0; i < missed.length && i < limit; i++) {
      var el = missed[i];
      var lost = 0;
      for (var round = 0; round < 2 && lost === round; round++) {
        walkBlur();
        var got = false;
        var on = function () { got = true; };
        el.addEventListener('focus', on, true);
        try { el.focus({ preventScroll: true }); } catch (e) {}
        await u.frames(2);
        el.removeEventListener('focus', on, true);
        var now = deepActive();
        if (got && (!now || now === document.body) && el.isConnected && !u.hiddenState(el)) lost++;
      }
      if (lost === 2) removed.push(idOf(el));
    }
    walkBlur();
    return { missed: missed.length, tried: Math.min(missed.length, limit), removed: removed };
  }

  function walkEnd() {
    if (walk) window.__wcagWalked = new WeakSet(walk.els.filter(Boolean));
    if (!walk) return;
    restoreToggles();
    if (walk.sheet) {
      var sheet = walk.sheet;
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(function (s) { return s !== sheet; });
    }
    walkBlur();
    walk = null;
  }

  /* ---- 1.4.12 Text spacing ---------------------------------------------------
   * axe only looks for inline styles that would stop a user from overriding
   * spacing. This applies the spacing itself, the four values the criterion
   * names, and looks for text that was fully visible before and is cut off
   * after. "Cut off" means a clipping ancestor (overflow hidden or clip) hides
   * at least half a line vertically or about a character horizontally.
   *
   * The spacing goes on and off twice. Only text that is whole both times
   * without it and cut both times with it is reported, which keeps a carousel
   * that happens to turn between two measurements out of the result.
   */
  var SPACING_CSS = '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; }'
    + ' p { margin-bottom: 2em !important; }';
  var ICON_FONT = /icon|awesome|glyph|symbol|material|fontello|icomoon|dashicons/i;

  /* The ancestors that clip an element's text, innermost first, per axis. */
  function clippers(el, cache) {
    if (cache.has(el)) return cache.get(el);
    var out = [];
    var xOpen = true;
    var yOpen = true;
    var escapes = false;
    var needsPositioned = false;
    for (var n = el; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      var cs = getComputedStyle(n);
      if (n !== el) {
        if (escapes) break;
        var positioned = cs.position !== 'static' || cs.transform !== 'none';
        if (needsPositioned && !positioned) continue;
      }
      var cx = xOpen && /hidden|clip/.test(cs.overflowX);
      var cy = yOpen && /hidden|clip/.test(cs.overflowY);
      if (cx || cy) out.push({ el: n, x: cx, y: cy });
      // Past a scroll container the text can be scrolled to on that axis.
      if (/auto|scroll/.test(cs.overflowX)) xOpen = false;
      if (/auto|scroll/.test(cs.overflowY)) yOpen = false;
      if (!xOpen && !yOpen) break;
      needsPositioned = cs.position === 'absolute';
      if (cs.position === 'fixed') escapes = true;
    }
    cache.set(el, out);
    return out;
  }

  function paddingBox(el, cache) {
    if (cache.has(el)) return cache.get(el);
    var r = el.getBoundingClientRect();
    var box = { l: r.left + el.clientLeft, t: r.top + el.clientTop };
    box.r = box.l + el.clientWidth;
    box.b = box.t + el.clientHeight;
    cache.set(el, box);
    return box;
  }

  /* Lines that keep moving by themselves: where such a line is cut is a matter of the moment. */
  function movingLines() {
    var out = Array.prototype.slice.call(document.querySelectorAll('marquee'));
    document.getAnimations().forEach(function (a) {
      var target = a.effect && a.effect.target;
      if (!target || a.playState !== 'running' || !u.onClock(a) || u.finite(a)) return;
      if (a.effect.getKeyframes().some(function (k) { return k.transform || k.translate || k.left || k.right || k.marginLeft; })) out.push(target);
    });
    return out;
  }

  /*
   * For every visible run of text: null when all of it shows, else the clipper.
   * state.axis says, per run that is cut, on which axis. A line counts as shown
   * when half of its height is inside the box: in a box folded up to nothing no
   * line ever is.
   */
  function measureText() {
    var state = new Map();
    var moving = movingLines();
    state.axis = new Map();
    var chains = new Map();
    var boxes = new Map();
    var shown = new Map();
    var range = document.createRange();
    var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    var node;
    while ((node = walker.nextNode())) {
      if (!/\S/.test(node.nodeValue)) continue;
      var parent = node.parentElement;
      if (!parent || /^(script|style|noscript|template|option|textarea|title)$/.test(parent.localName)) continue;
      var ok = shown.get(parent);
      if (ok === undefined) {
        ok = (typeof parent.checkVisibility !== 'function'
            || parent.checkVisibility({ visibilityProperty: true, opacityProperty: true, contentVisibilityAuto: true }))
          && !parent.closest('[aria-hidden="true"]')
          && !ICON_FONT.test(getComputedStyle(parent).fontFamily)
          && !moving.some(function (m) { return m.contains(parent); });
        shown.set(parent, ok);
      }
      if (!ok) continue;
      var chain = clippers(parent, chains);
      if (!chain.length) { state.set(node, null); continue; }

      range.selectNodeContents(node);
      var rects = range.getClientRects();
      if (!rects.length) continue;
      var slack = Math.max(4, parseFloat(getComputedStyle(parent).fontSize) * 0.5);
      var cut = null;
      for (var i = 0; i < rects.length && !cut; i++) {
        var r = rects[i];
        if (r.width < 1 || r.height < 1) continue;
        for (var j = 0; j < chain.length && !cut; j++) {
          var box = paddingBox(chain[j].el, boxes);
          var axis = null;
          if (chain[j].y && Math.min(r.bottom, box.b) - Math.max(r.top, box.t) < (r.bottom - r.top) / 2 - 0.5) axis = 'y';
          else if (chain[j].x && (r.right > box.r + slack || r.left < box.l - slack)) axis = 'x';
          if (!axis) continue;
          cut = chain[j];
          state.axis.set(node, axis);
        }
      }
      state.set(node, cut ? cut.el : null);
    }
    return state;
  }

  /*
   * A size in the style attribute, on the box that cuts or on a box between it
   * and the text, on the axis of the cut. That is where a script that fits
   * boxes to their content writes it: a carousel sizing its slides, cards made
   * equal in height.
   */
  function sizedByScript(from, clipper, axis) {
    for (var n = from; n; n = n.parentElement) {
      var st = n.style;
      if (axis === 'y' && (st.height || st.maxHeight || st.minHeight)) return 'height';
      if (axis === 'x' && (st.width || st.maxWidth || st.minWidth)) return 'width';
      if (n === clipper) break;
    }
    return null;
  }

  var spacingSheet = null;
  async function space(on) {
    if (!spacingSheet) { spacingSheet = new CSSStyleSheet(); spacingSheet.replaceSync(SPACING_CSS); }
    var others = document.adoptedStyleSheets.filter(function (s) { return s !== spacingSheet; });
    document.adoptedStyleSheets = on ? others.concat([spacingSheet]) : others;
    // Scripts that size boxes to their content get a moment to do so.
    await u.frames(2);
    finishFinite();
    await u.frames(1);
  }

  /* What each box cuts, by the box's path: kept for the pictures. */
  var cutBy = new Map();

  /*
   * The page with the spacing on, at the place where a box cuts its text, and
   * where on the window that is. space(false) ends it. The box itself is never
   * scrolled: that would bring out what a visitor does not get to see.
   */
  async function spacingShow(path) {
    var cut = cutBy.get(path);
    if (!cut || !cut.box.isConnected || !cut.text.isConnected) return null;
    await space(true);
    var target = cut.box.clientHeight > window.innerHeight * 0.8 ? cut.text : cut.box;
    var held = [];
    for (var n = target.parentElement; n && n !== document.body; n = n.parentElement) held.push([n, n.scrollLeft, n.scrollTop]);
    await u.bringToView(target);
    held.forEach(function (h) { h[0].scrollTo({ left: h[1], top: h[2], behavior: 'instant' }); });
    await u.frames(2);
    var r = target.getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height };
  }

  async function spacingRun(limit) {
    if (!document.body) return { clipped: [], truncated: [], scripted: [] };
    // A menu that had focus a moment ago may still be fading out.
    await space(false);
    var plain1 = measureText();
    await space(true);
    var spaced1 = measureText();
    await space(false);
    var plain2 = measureText();
    await space(true);
    var spaced2 = measureText();
    await space(false);

    // A box that opens with "Show more" and a strip with arrows cut off other text in the same
    // direction as they are. With the spacing it is a line or a word more, and as easy to get to.
    var atRest = new Map();
    plain1.forEach(function (clipper, node) {
      if (!clipper || plain2.get(node) !== clipper) return;
      if (!atRest.has(clipper)) atRest.set(clipper, new Set());
      atRest.get(clipper).add(plain2.axis.get(node));
    });
    var byClipper = new Map();
    var runs = 0;
    spaced1.forEach(function (clipper, node) {
      if (!clipper || spaced2.get(node) !== clipper) return;
      if (plain1.get(node) !== null || plain2.get(node) !== null) return;
      runs++;
      var entry = byClipper.get(clipper);
      if (!entry) {
        entry = { count: 0, sample: node.nodeValue.replace(/\s+/g, ' ').trim().slice(0, 60), where: node.parentElement, sized: [], unsized: 0, whole: 0 };
        byClipper.set(clipper, entry);
      }
      entry.count++;
      var axis = spaced2.axis.get(node) || spaced1.axis.get(node);
      if (!atRest.has(clipper) || !atRest.get(clipper).has(axis)) entry.whole++;
      var sized = sizedByScript(node.parentElement, clipper, axis);
      if (!sized) entry.unsized++;
      else if (entry.sized.indexOf(sized) === -1) entry.sized.push(sized);
    });

    // An ellipsis or a line clamp is a designed truncation, and so is a box that
    // never showed all of its text: whether the rest is offered elsewhere is for
    // a person to check. A bare cut is not.
    // Where every run a box cuts sits in a box sized by a script, the cut may
    // not last: such a box follows the content the next time the script runs,
    // and never cuts when the spacing is there from the start.
    var clipped = [];
    var truncated = [];
    var scripted = [];
    byClipper.forEach(function (entry, el) {
      var cs = getComputedStyle(el);
      var clamp = cs.webkitLineClamp || cs.getPropertyValue('-webkit-line-clamp');
      var written = cs.textOverflow !== 'clip' ? 'text-overflow ' + cs.textOverflow : (clamp && clamp !== 'none' ? 'line clamp ' + clamp : '');
      var designed = written || (entry.whole ? '' : 'other text is cut off here without the spacing too');
      var inline = entry.unsized ? [] : entry.sized;
      var list = designed ? truncated : (inline.length ? scripted : clipped);
      list.found = (list.found || 0) + 1;
      if (list.length >= limit) return;
      var where = entry.where && entry.where !== el ? u.cssPath(entry.where) : '';
      var path = u.cssPath(el);
      cutBy.set(path, { box: el, text: entry.where });
      list.push({
        selector: path,
        html: u.snippet(el),
        sample: entry.sample,
        note: entry.count + (entry.count === 1 ? ' run' : ' runs') + ' of text cut off, for example "' + entry.sample + '"'
          + (where ? ' in ' + where.split(' > ').slice(-2).join(' > ') : '')
          + '; overflow ' + cs.overflowX + ' / ' + cs.overflowY
          + (designed ? ', ' + designed : '')
          + (inline.length ? ', ' + inline.join(' and ') + ' set in a style attribute on the way to the text' : '')
          + ', box ' + el.clientWidth + ' x ' + el.clientHeight + ' px',
      });
    });
    var found = { clipped: clipped.found, truncated: truncated.found, scripted: scripted.found };
    return { clipped: clipped, truncated: truncated, scripted: scripted, found: found, runs: runs, measured: plain1.size };
  }

  /* ---- 1.3.4 Orientation ------------------------------------------------------
   * Read once in each orientation; the Node side turns the viewport in between.
   * A lock shows as a quarter turn applied to the page as a whole in one
   * orientation only. A message that replaces the page shows as one layer over
   * the whole viewport, or as nearly all the text gone.
   */
  /* By how many degrees an element is turned by its own style. */
  function turnOf(cs) {
    var turn = 0;
    var m = /^matrix\(([^)]+)\)$/.exec(cs.transform || '');
    if (m) {
      var p = m[1].split(',').map(parseFloat);
      if (p[0] * p[0] + p[1] * p[1] > 0.0001) turn = Math.atan2(p[1], p[0]) * 180 / Math.PI;
    }
    var d = /^(?:z\s+)?(-?[\d.]+)deg$/.exec(cs.rotate || '');
    return d ? turn + parseFloat(d[1]) : turn;
  }
  function onItsSide(degrees) { return Math.abs(Math.abs(degrees) % 180 - 90) < 3; }

  /* Most of the words in it lie on their side. A page that is made to scroll sideways turns the whole and turns each part back. */
  function textOnItsSide(el) {
    var turns = new Map();
    var standing = function (n) {
      if (!n || n.nodeType !== 1) return 0;
      if (!turns.has(n)) turns.set(n, standing(up(n)) + turnOf(getComputedStyle(n)));
      return turns.get(n);
    };
    var words = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    var all = 0; var side = 0;
    for (var t = words.nextNode(); t; t = words.nextNode()) {
      var size = t.data.trim().length;
      if (!size || !t.parentElement || !t.parentElement.checkVisibility({ visibilityProperty: true })) continue;
      all += size;
      if (onItsSide(standing(t.parentElement))) side += size;
    }
    return side * 2 > all;
  }

  function textLength(el) {
    return (el.innerText || '').replace(/\s+/g, ' ').trim().length;
  }

  function orientationRead() {
    var body = document.body;
    if (!body) return { w: window.innerWidth, h: window.innerHeight, text: 0, turned: [], blocker: null };
    var total = textLength(body);

    // The page as a whole: the root, the body, and wrappers that hold nearly all its text.
    var turned = [];
    var level = [document.documentElement, body];
    var depth = 0;
    while (level.length && depth < 5) {
      var next = [];
      for (var i = 0; i < level.length; i++) {
        var el = level[i];
        if (onItsSide(turnOf(getComputedStyle(el))) && textOnItsSide(el)) turned.push({ selector: u.cssPath(el), html: u.snippet(el) });
        if (el === document.documentElement) continue;
        for (var c = el.firstElementChild; c; c = c.nextElementSibling) {
          if (total > 0 && textLength(c) >= total * 0.9) next.push(c);
        }
      }
      level = next;
      depth++;
    }

    // One fixed layer on top of every sampled point, with nothing in it to operate.
    var blocker = null;
    var steps = [0.1, 0.3, 0.5, 0.7, 0.9];
    var same = true;
    for (var a = 0; a < steps.length && same; a++) {
      for (var b = 0; b < steps.length && same; b++) {
        var top = u.topAt(window.innerWidth * steps[a], window.innerHeight * steps[b]);
        var layer = null;
        for (var n = top; n && n !== body && n !== document.documentElement; n = up(n)) {
          if (getComputedStyle(n).position === 'fixed') layer = n;
        }
        if (!layer || (blocker && layer !== blocker)) same = false; else blocker = layer;
      }
    }
    var block = null;
    if (same && blocker && !blocker.querySelector('a[href], button, input, select, textarea, [tabindex], [role="button"]')) {
      block = {
        selector: u.cssPath(blocker),
        html: u.snippet(blocker),
        text: (blocker.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 100),
      };
    }
    return { w: window.innerWidth, h: window.innerHeight, text: total, turned: turned, blocker: block };
  }

  /* ---- 2.2.2 Pause, Stop, Hide ------------------------------------------------
   * What changes on its own is read from three places: a record of DOM changes
   * kept since the document was created (see MOTION_WATCH in probes.mjs), the
   * animations that are running now, and the videos that are playing now.
   * Whether a way to pause it exists, and whether the motion is essential, is
   * for a person: everything here is a flag.
   */
  var EPISODE_GAP_MS = 800;
  var STARTUP_MS = 2000;
  var PAUSE_NAME = /pause|pauza|pausa|stop|wstrzymaj|zatrzymaj|arr[êe]t/i;

  function episodesOf(times) {
    var out = [];
    var start = times[0];
    var prev = times[0];
    for (var i = 1; i < times.length; i++) {
      if (times[i] - prev >= EPISODE_GAP_MS) { out.push({ start: start, end: prev }); start = times[i]; }
      prev = times[i];
    }
    out.push({ start: start, end: prev });
    return out;
  }

  function motionCandidates() {
    var rec = window.__wcagMotion;
    var out = [];
    if (!rec) return out;
    rec.seen.forEach(function (times, el) {
      if (!el.isConnected || el === document.body || el === document.documentElement) return;
      if (document.head && document.head.contains(el)) return;
      var eps = episodesOf(times);
      var late = eps.filter(function (e) { return e.start - rec.t0 >= STARTUP_MS; });
      var longest = 0;
      for (var i = 0; i < eps.length; i++) longest = Math.max(longest, eps[i].end - eps[i].start);
      var lastEp = eps[eps.length - 1];
      var prevStart = eps.length > 1 ? eps[eps.length - 2].start : rec.t0;
      out.push({
        el: el,
        episodes: eps.length,
        late: late.length,
        // A picture that comes late changes twice, when a script asks for it and
        // when it is there. That is loading, not motion.
        proven: eps.length >= 3 || longest >= 5000 || (late.length >= 2 && (rec.back.has(el) || !/^(img|source|iframe)$/.test(el.localName))),
        // When the next change is due if this one is periodic.
        nextDue: late.length ? lastEp.start + (lastEp.start - prevStart) - rec.t0 : null,
        period: eps.length > 1 ? Math.round((lastEp.start - eps[0].start) / (eps.length - 1)) : null,
        running: longest >= 5000,
      });
    });
    return out;
  }

  /* How long the record is, and until when it is worth watching for a repeat. */
  function motionPeek() {
    var rec = window.__wcagMotion;
    if (!rec) return { watched: null };
    var open = motionCandidates().filter(function (c) { return !c.proven && c.nextDue !== null; });
    var due = 0;
    for (var i = 0; i < open.length; i++) due = Math.max(due, open[i].nextDue);
    return {
      watched: Math.round(performance.now() - rec.t0),
      scripted: document.scripts.length > 0 || !!document.querySelector('body[onload]'),
      waitUntil: open.length ? Math.round(due) : 0,
    };
  }

  function visibleBox(el) {
    if (typeof el.checkVisibility === 'function' && !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false;
    var r = el.getBoundingClientRect();
    return r.width >= 4 && r.height >= 4;
  }

  /* Motion nobody can see is not motion: a live region moved off screen, a clipped counter. */
  function seen(el) {
    return visibleBox(el) && !u.hiddenState(el);
  }

  /* A control with pause or stop in its name, in the element or in the block right around it. */
  function pauseControlNear(el) {
    var area = function (n) { var r = n.getBoundingClientRect(); return r.width * r.height; };
    var own = Math.max(1, area(el));
    var scope = el;
    for (var i = 0; i < 3; i++) {
      var p = scope.parentElement;
      if (!p || p === document.body || area(p) > own * 3) break;
      scope = p;
    }
    var controls = scope.querySelectorAll('button, a[href], [role="button"], input[type="button"]');
    for (var j = 0; j < controls.length; j++) {
      var c = controls[j];
      var name = [c.getAttribute('aria-label'), c.getAttribute('title'), c.textContent, c.className && c.className.baseVal === undefined ? c.className : '', c.id].join(' ');
      if (PAUSE_NAME.test(name)) return u.cssPath(c);
    }
    return null;
  }

  /* Canvases on screen. What is drawn on them shows in no record of changes and in no list of animations. */
  var drawn = [];
  function motionCanvases() {
    drawn = Array.prototype.filter.call(document.querySelectorAll('canvas'), function (c) {
      var r = c.getBoundingClientRect();
      return seen(c) && r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth;
    }).slice(0, 4);
    return drawn.map(function (c) {
      var r = c.getBoundingClientRect();
      return { x: r.left, y: r.top, width: r.width, height: r.height };
    });
  }

  /* `moving` holds the positions in `drawn` of the canvases whose picture kept changing. */
  function motionRead(moving) {
    var rec = window.__wcagMotion;
    var nodes = [];
    var add = function (el, note) {
      var pause = pauseControlNear(el);
      nodes.push({
        selector: u.cssPath(el),
        html: u.snippet(el),
        note: note + (pause ? '; a control that may pause it: ' + pause : '; no control named pause or stop next to it'),
      });
    };

    var changing = [];
    var stirred = 0;
    if (rec) {
      if (rec.stop) rec.stop();
      var all = motionCandidates();
      stirred = all.filter(function (c) { return c.late; }).length;
      var proven = all.filter(function (c) { return c.proven; });
      // A box that holds only floating or absolute slides has no height of its own: then the one it stands in.
      // One that is hidden is another matter: a show for phones moves nothing in a wide window.
      var boxAround = function (el) {
        if (!el.checkVisibility({ visibilityProperty: true })) return el;
        for (var n = el, i = 0; n && n !== document.body && i < 4; n = n.parentElement, i++) if (seen(n)) return n;
        return el;
      };
      // Siblings that change together stand for their parent.
      var byParent = new Map();
      proven.forEach(function (c) {
        var p = c.el.parentElement;
        if (!p) return;
        var list = byParent.get(p);
        if (!list) byParent.set(p, list = []);
        list.push(c);
      });
      var picked = new Map();
      proven.forEach(function (c) {
        var p = c.el.parentElement;
        var members = p && p !== document.body ? byParent.get(p) : [];
        // The slide that came and went may be out of sight by now. Its show is not.
        var show = members.length > 1 || (members.length && rec.back.has(c.el) && !seen(c.el));
        var group = !show ? c.el : members.some(function (m) { return seen(m.el) || rec.back.has(m.el); }) ? boxAround(p) : p;
        if (picked.has(group)) return;
        if (group === c.el) { picked.set(group, c); return; }
        // The parent's rhythm is that of all its changing children together.
        var times = [];
        members.forEach(function (m) { times = times.concat(rec.seen.get(m.el) || []); });
        times.sort(function (a, b) { return a - b; });
        var eps = episodesOf(times);
        var longest = 0;
        for (var i = 0; i < eps.length; i++) longest = Math.max(longest, eps[i].end - eps[i].start);
        picked.set(group, {
          el: group,
          episodes: eps.length,
          period: eps.length > 1 ? Math.round((eps[eps.length - 1].start - eps[0].start) / (eps.length - 1)) : null,
          running: longest >= 5000,
        });
      });
      picked.forEach(function (c, el) {
        var inside = false;
        picked.forEach(function (_c, other) { if (other !== el && other.contains(el)) inside = true; });
        if (!inside && seen(el)) changing.push({ el: el, c: c });
      });
      // The slides and the dots of one carousel are one finding: a part much
      // smaller than another is dropped when the block that holds both is not
      // much larger than the bigger one. Two slideshows of a size side by
      // side stay two findings.
      // Of a row of slides wider than the window only what fits into the window counts.
      var area = function (el) {
        var r = el.getBoundingClientRect();
        return Math.max(1, Math.min(r.right, window.innerWidth) - Math.max(r.left, 0)) * r.height;
      };
      changing.sort(function (a, b) { return area(b.el) - area(a.el); });
      var kept = [];
      changing.forEach(function (x) {
        var part = kept.some(function (k) {
          if (area(x.el) * 3 > area(k.el)) return false;
          var depth = 0;
          for (var p = x.el.parentElement; p && p !== document.body && depth < 4; p = p.parentElement, depth++) {
            if (p.contains(k.el)) return area(p) <= area(k.el) * 3;
          }
          return false;
        });
        if (!part) kept.push(x);
      });
      changing = kept;
      changing.slice(0, 6).forEach(function (x) {
        add(x.el, x.c.running
          ? 'changed without a break for more than 5 seconds'
          : 'changed on its own ' + x.c.episodes + ' times' + (x.c.period ? ', about every ' + (x.c.period / 1000).toFixed(1) + ' s' : ''));
      });
    }

    var animated = 0;
    if (typeof document.getAnimations === 'function') {
      var anims = document.getAnimations();
      var seenTargets = [];
      for (var i = 0; i < anims.length; i++) {
        var a = anims[i];
        var target = a.effect && a.effect.target;
        if (!target || a.playState !== 'running' || !u.onClock(a) || seenTargets.indexOf(target) !== -1) continue;
        // A part of something listed above moves with it.
        if (changing.some(function (x) { return x.el !== target && x.el.contains(target); })) continue;
        var endless = !u.finite(a);
        if (!endless && a.effect.getComputedTiming().endTime < 5000) continue;
        if (!seen(target)) continue;
        seenTargets.push(target);
        animated++;
        if (animated <= 6) add(target, 'animation' + (a.animationName ? ' "' + a.animationName + '"' : '') + (endless ? ' runs without end' : ' runs for more than 5 seconds'));
      }
    }

    var canvases = 0;
    (moving || []).forEach(function (i) {
      var c = drawn[i];
      if (!c || !c.isConnected || changing.some(function (x) { return x.el.contains(c); })) return;
      canvases++;
      add(c, 'the picture on the canvas is drawn anew without a break');
    });

    var videos = 0;
    var vids = document.querySelectorAll('video');
    for (var v = 0; v < vids.length; v++) {
      var vid = vids[v];
      if (vid.paused || vid.ended || vid.controls || !seen(vid)) continue;
      if (!vid.loop && isFinite(vid.duration) && vid.duration <= 5) continue;
      videos++;
      if (videos <= 4) add(vid, 'video plays on its own without the controls attribute' + (vid.loop ? ', in a loop' : ''));
    }

    return {
      nodes: nodes,
      watched: rec ? Math.round(performance.now() - rec.t0) : null,
      changing: changing.length,
      stirred: stirred,
      animated: animated,
      canvases: canvases,
      videos: videos,
      untracked: rec ? rec.dropped : 0,
    };
  }

  /* ---- 1.4.13 Content on Hover or Focus ----------------------------------------
   * Names the places where pointer hover is likely to reveal content: an item
   * of a navigation list with a hidden panel of links under it, and an element
   * described by a hidden tooltip. The pointer is moved from the Node side; this
   * only says whether the panel is showing and where it is.
   */
  var hover = null;

  function showing(el) {
    if (!el.isConnected || !visibleBox(el)) return null;
    return inViewport(el.getBoundingClientRect());
  }

  /*
   * Elements that a :hover rule of the page's own stylesheets brings into view:
   * [what is hovered, what appears]. Only rules that set display, visibility or
   * opacity on something else than the hovered element are of interest.
   */
  function hoverRules() {
    var out = [];
    var walkRules = function (rules) {
      for (var i = 0; rules && i < rules.length && out.length < 400; i++) {
        var r = rules[i];
        if (r.cssRules && !r.selectorText) {
          if (r.media && !window.matchMedia(r.media.mediaText).matches) continue;
          walkRules(r.cssRules);
          continue;
        }
        if (!r.selectorText || r.selectorText.indexOf(':hover') === -1 || !r.style) continue;
        var s = r.style;
        var shows = (s.display && s.display !== 'none') || s.visibility === 'visible' || parseFloat(s.opacity) > 0.5;
        if (!shows) continue;
        r.selectorText.split(/,(?![^(]*\))/).forEach(function (sel) {
          var m = /^(.*?):hover([^\s>+~]*)(\s*[>+~]\s*|\s+)(.+)$/.exec(sel.trim());
          if (!m || /:hover|::/.test(m[4])) return;
          out.push({ on: m[1] + m[2], full: (m[1] + m[2] + m[3] + m[4]) });
        });
      }
    };
    for (var k = 0; k < document.styleSheets.length; k++) {
      try { walkRules(document.styleSheets[k].cssRules); } catch (e) { /* a sheet of another origin cannot be read */ }
    }
    return out;
  }

  /*
   * Where to put the pointer: `limit` items of menus, half as many things with a tooltip, and `limit` places
   * for which the page has a :hover rule. All are counted, so that the report can say how many were left.
   */
  function hoverTargets(limit) {
    hover = { items: [] };
    var counted = [];
    var room = limit;
    var until = performance.now() + 2000;
    var late = function () { return performance.now() > until; };
    var add = function (trigger, panel) {
      if (!visibleBox(trigger) || u.hiddenState(trigger) || visibleBox(panel)) return;
      if (counted.some(function (p) { return within(p, panel); })) return;
      counted.push(panel);
      if (room > 0) hover.items.push({ trigger: trigger, panel: panel });
      room--;
    };

    var items = document.querySelectorAll('nav li, header li, [role="navigation"] li, [role="menubar"] > *');
    for (var i = 0; i < items.length && !late(); i++) {
      var li = items[i];
      var panels = li.querySelectorAll(':scope > ul, :scope > ol, :scope > div, :scope > section, :scope > [role="menu"]');
      var panel = null;
      for (var j = 0; j < panels.length && !panel; j++) {
        if (panels[j].querySelector('a[href], button')) panel = panels[j];
      }
      if (!panel) continue;
      var trigger = li.querySelector(':scope > a, :scope > button, :scope > span') || li;
      add(trigger, panel);
    }

    room = limit / 2;
    var described = document.querySelectorAll('[aria-describedby]');
    for (var k = 0; k < described.length && !late(); k++) {
      var ids = (described[k].getAttribute('aria-describedby') || '').split(/\s+/);
      for (var m = 0; m < ids.length; m++) {
        var tip = ids[m] ? document.getElementById(ids[m]) : null;
        if (tip && tip.getAttribute('role') === 'tooltip') { add(described[k], tip); break; }
      }
    }

    // What the page's own :hover rules bring up.
    room = limit;
    var rules = hoverRules();
    for (var q = 0; q < rules.length && !late(); q++) {
      var ons = [];
      try { ons = document.querySelectorAll(rules[q].on || '*'); } catch (e) { continue; }
      for (var o = 0; o < ons.length && !late(); o++) {
        var hit = [];
        try { hit = (ons[o].parentElement || document).querySelectorAll(rules[q].full); } catch (e) { break; }
        for (var h = 0; h < hit.length; h++) {
          if (!within(ons[o], hit[h]) && ons[o].nextElementSibling !== hit[h]) continue;
          if (visibleBox(hit[h]) || (!hit[h].querySelector('a[href], button, input') && (hit[h].textContent || '').trim().length < 3)) continue;
          add(ons[o], hit[h]);
          break;
        }
      }
    }

    var targets = hover.items.map(function (it, id) {
      var menu = it.trigger.closest('nav, [role="navigation"], [role="menubar"], header');
      return { id: id, selector: u.cssPath(it.trigger), html: u.snippet(it.trigger), menu: menu ? u.cssPath(menu) : null };
    });
    return { targets: targets, found: counted.length };
  }

  /* A picture that the page itself keeps from assistive technology, or gives no name. */
  function decorative(el) {
    if (el.closest('[aria-hidden="true"]')) return true;
    if (/^(presentation|none)$/.test(el.getAttribute('role') || '')) return true;
    if (el.localName === 'img') return el.getAttribute('alt') === '';
    if (el.localName === 'svg') return !el.getAttribute('aria-label') && !el.getAttribute('aria-labelledby') && !el.querySelector('title');
    return false;
  }

  /* Points of the text, pictures and controls that can be seen before the panel opens. */
  function contentPoints() {
    var out = [];
    var keep = function (el, x, y) {
      if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight || out.length >= 3000) return;
      var top = document.elementFromPoint(x, y);
      if (top && (top === el || el.contains(top) || top.contains(el))) out.push({ el: el, x: x, y: y });
    };
    var range = document.createRange();
    var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    var n;
    while ((n = walker.nextNode())) {
      if (!/\S/.test(n.nodeValue) || !n.parentElement || !visibleBox(n.parentElement)) continue;
      range.selectNodeContents(n);
      var rects = range.getClientRects();
      for (var i = 0; i < rects.length; i++) {
        if (rects[i].width < 2 || rects[i].height < 2) continue;
        [0.1, 0.5, 0.9].forEach(function (k) { keep(n.parentElement, rects[i].left + rects[i].width * k, (rects[i].top + rects[i].bottom) / 2); });
      }
    }
    var parts = document.querySelectorAll('img, svg, video, canvas, iframe, input, select, textarea, button');
    for (var j = 0; j < parts.length; j++) {
      if (!visibleBox(parts[j]) || decorative(parts[j])) continue;
      var r = parts[j].getBoundingClientRect();
      [0.1, 0.5, 0.9].forEach(function (a) { [0.1, 0.5, 0.9].forEach(function (c) { keep(parts[j], r.left + r.width * a, r.top + r.height * c); }); });
    }
    return out;
  }

  /* Bring the trigger into the window and say where it is. */
  function hoverPlace(id) {
    var it = hover && hover.items[id];
    if (!it || !it.trigger.isConnected) return null;
    var v = showing(it.trigger);
    if (!v || v.b - v.t < 8) it.trigger.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    v = showing(it.trigger);
    if (!v) return null;
    it.before = contentPoints();
    return { x: Math.round((v.l + v.r) / 2), y: Math.round((v.t + v.b) / 2) };
  }

  /*
   * Is there a way to this panel without a pointer? Asked for a panel that hover
   * has just brought up. "keyboard" names the way found, null means none was.
   */
  async function hoverKeyboard(id) {
    var it = hover && hover.items[id];
    if (!it) return { keyboard: 'gone' };
    var sel = 'a[href], button, input, select, textarea, [tabindex]';
    var inside = Array.prototype.filter.call(it.panel.querySelectorAll(sel), function (e) { return e.tabIndex >= 0; });
    var walked = window.__wcagWalked;
    var facts = { controls: inside.length, text: (it.panel.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80) };
    if (walked && inside.some(function (e) { return walked.has(e); })) return Object.assign(facts, { keyboard: 'reached with Tab' });

    // A control that may open the panel when pressed. Nothing is pressed, so this only takes the case out.
    var near = it.trigger.parentElement && it.trigger.parentElement !== document.body && !within(it.trigger, it.panel) ? it.trigger.parentElement : it.trigger;
    var ctl = Array.prototype.concat.call([near], Array.prototype.slice.call(near.querySelectorAll('*')));
    for (var i = 0; i < ctl.length; i++) {
      var c = ctl[i];
      if (within(it.panel, c)) continue;
      if (!c.matches('button, summary, [role="button"], [aria-expanded], [aria-haspopup], [aria-controls], a[href="#"], a[href^="javascript:"]')) continue;
      // One that Tab does not come to is no way in, unless arrow keys are meant to move there.
      if (c.tabIndex < 0 && !c.closest('[role="menubar"], [role="menu"], [role="tablist"], [role="toolbar"], [role="tree"]')) { facts.unreachable = u.describe(c); continue; }
      return Object.assign(facts, { keyboard: 'a control that may open it: ' + u.describe(c) });
    }

    // Does it come up when the trigger, or something in it, has focus?
    var stops = ctl.filter(function (e) { return e.nodeType === 1 && e.tabIndex >= 0 && !within(it.panel, e) && visibleBox(e); }).slice(0, 3);
    for (var k = 0; k < stops.length; k++) {
      stops[k].focus({ preventScroll: true });
      await new Promise(function (r) { setTimeout(r, 350); });
      finishFinite();
      var up2 = visibleBox(it.panel);
      stops[k].blur();
      if (up2) return Object.assign(facts, { keyboard: 'comes up on focus' });
    }

    // Links that are on the page a second time, where Tab does get to them.
    if (inside.length) {
      var reach = u.tabStops().filter(function (e) { return e.localName === 'a' && !within(it.panel, e) && !u.hiddenState(e); }).map(u.hrefOf);
      // A link to nothing but "#" leads nowhere, so another one like it is not the same link.
      var lost = inside.filter(function (e) { return e.localName !== 'a' || e.getAttribute('href') === '#' || reach.indexOf(u.hrefOf(e)) === -1; });
      facts.lost = lost.length;
      if (!lost.length) return Object.assign(facts, { keyboard: 'every link is elsewhere on the page' });
    }
    facts.stops = stops.length;
    return Object.assign(facts, { keyboard: null });
  }

  /* Whether the panel shows, and the point inside it nearest to the trigger. */
  function hoverState(id) {
    var it = hover && hover.items[id];
    if (!it) return { shown: false };
    finishFinite();
    var p = showing(it.panel);
    if (!p) return { shown: false };
    var t = it.trigger.getBoundingClientRect();
    var cx = (t.left + t.right) / 2;
    var cy = (t.top + t.bottom) / 2;
    var inset = function (lo, hi, at) { return hi - lo <= 8 ? (lo + hi) / 2 : Math.min(hi - 4, Math.max(lo + 4, at)); };
    var own = it.trigger.closest('li') || it.trigger;
    var covered = [];
    (it.before || []).forEach(function (c) {
      if (own.contains(c.el) || covered.indexOf(c.el) !== -1) return;
      var top = document.elementFromPoint(c.x, c.y);
      if (top && it.panel.contains(top)) covered.push(c.el);
    });
    var first = covered.filter(function (e) { return (e.innerText || '').trim(); })[0];
    return {
      shown: true, x: Math.round(inset(p.l, p.r, cx)), y: Math.round(inset(p.t, p.b, cy)), panel: u.describe(it.panel),
      box: { x: p.l, y: p.t, width: p.r - p.l, height: p.b - p.t },
      covers: covered.length, first: first ? first.innerText.replace(/\s+/g, ' ').trim().slice(0, 40) : null,
    };
  }

  /* ---- 3.2.3, 3.2.4, 3.2.6: what repeats from page to page ----------------------
   * The links of every navigation block, of the page header and of the page
   * footer, in document order. Read the same way on a few pages of the site and
   * compared on the Node side.
   */
  var HELP_NAME = /\b(contact|help|support|faq|kontakt|pomoc|aide|assistance|nous joindre)\b/i;
  var NOT_A_PAGE = /\.(pdf|docx?|xlsx?|pptx?|zip|jpe?g|png|gif|svg|mp4|mp3|ics|csv|xml|rss)$/i;
  /* A link that does something when it is followed: signs out, empties the basket, takes an address off a list. */
  var ACTS = /\b(log|sign)[-_ ]?(out|off)\b|delete|remove|unsubscribe|cancel|empty|\bexport|wylogu|usu[nń]|wypisz|anuluj|d[ée]conn|supprim|annuler|\bvider|d[ée]sabonn/i;

  function linkName(a) {
    var name = a.getAttribute('aria-label') || '';
    if (!/\S/.test(name)) name = a.textContent || '';
    if (!/\S/.test(name)) {
      var img = a.querySelector('img[alt]');
      name = img ? img.getAttribute('alt') : (a.getAttribute('title') || '');
    }
    return name.replace(/\(current\)|current page/ig, '').replace(/\s+/g, ' ').trim();
  }

  function address(url) {
    if (url.protocol === 'mailto:' || url.protocol === 'tel:') return url.href.toLowerCase();
    return url.protocol + '//' + url.host + url.pathname.replace(/\/+$/, '') + url.search;
  }

  function repeatedBlocks() {
    var here = address(new URL(location.href));
    var found = document.querySelectorAll('nav, [role="navigation"], header, [role="banner"], footer, [role="contentinfo"]');
    var blocks = [];
    var samples = [];
    var NAV = 'nav, [role="navigation"]';
    for (var i = 0; i < found.length; i++) {
      var el = found[i];
      var isNav = el.matches(NAV);
      var kind = isNav ? 'navigation' : (el.matches('header, [role="banner"]') ? 'header' : 'footer');
      if (isNav ? el.parentElement.closest(NAV) : el.parentElement.closest('article, aside, main, section, nav, header, footer')) continue;
      var links = [];
      var anchors = el.querySelectorAll('a[href]');
      for (var j = 0; j < anchors.length && links.length < 200; j++) {
        var a = anchors[j];
        // The header and the footer speak for the links that no navigation block inside them holds.
        if (!isNav && a.closest(NAV)) continue;
        // "#" and an empty address lead nowhere: that is a menu button written as a
        // link. Resolved, they would be the address of whatever page they stand on.
        var written = a.getAttribute('href').trim();
        if (!written || written.charAt(0) === '#') continue;
        var url;
        try { url = new URL(written, document.baseURI); } catch (e) { continue; }
        if (!/^(https?|file|mailto|tel):$/.test(url.protocol)) continue;
        var href = address(url);
        if (href === here && url.hash) continue;
        var name = linkName(a);
        var help = url.protocol === 'mailto:' || url.protocol === 'tel:' || HELP_NAME.test(name)
          || /contact|help|support|faq|kontakt|pomoc/i.test(url.pathname.split('/').slice(-2).join('/'));
        links.push({ href: href, name: name, help: help });
        if (isNav && url.host === location.host && url.protocol === location.protocol && href !== here
            && !NOT_A_PAGE.test(url.pathname) && !a.hasAttribute('download') && !ACTS.test(name + ' ' + url.pathname + url.search)
            && samples.indexOf(href) === -1 && samples.length < 40) samples.push(href);
      }
      if (links.length) blocks.push({ kind: kind, selector: u.cssPath(el), html: u.snippet(el), links: links });
    }
    return { here: here, blocks: blocks, samples: samples };
  }

  window.__wcagProbes = {
    repeated: { read: repeatedBlocks },
    hover: { targets: hoverTargets, state: hoverState, place: hoverPlace, keyboard: hoverKeyboard },
    orientation: { read: orientationRead },
    motion: { peek: motionPeek, canvases: motionCanvases, read: motionRead },
    spacing: { run: spacingRun, show: spacingShow, apply: space },
    walk: {
      begin: walkBegin,
      step: walkStep,
      shownNow: function () { return Array.from(walk.shownNow); },
      cover: walkCover,
      toggle: walkToggle,
      lift: walkLift,
      takeFocus: walkTakeFocus,
      gone: walkGone,
      inPlace: walkInPlace,
      goes: walkGoes,
      takeOut: walkTakeOut,
      opens: walkOpens,
      settle: walkSettle,
      pause: walkPause,
      active: walkActive,
      info: walkInfo,
      ownScroll: walkOwnScroll,
      scrollTo: walkScrollTo,
      where: walkWhere,
      shows: walkShows,
      loop: walkLoop,
      refocus: walkRefocus,
      pulses: walkPulses,
      blocksAt: walkBlocksAt,
      boxes: walkBoxes,
      nested: walkNested,
      unreached: walkUnreached,
      end: walkEnd,
    },
  };
})();
