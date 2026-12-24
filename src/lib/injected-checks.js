/*
 * Runs IN THE PAGE. Plain browser JS, no imports, no bundler - this file is read
 * as text and injected via addInitScript, so it must be self-contained.
 *
 * Scope rule: nothing here answers a question axe-core has a rule for, such as
 * 2.5.8 target-size or 1.4.4 meta-viewport. Two authorities on one question
 * would sooner or later disagree.
 *
 * Classification rule: in a report that is acted on a false positive costs more than a
 * miss. `report` is only for defects decidable from the DOM without judgment.
 * Everything needing human judgment is `flag` - a candidate for the manual pass.
 */
(function () {
  if (window.__wcagChecks) return;

  /*
   * A selector that finds the element again, in the browser's own tools and in the
   * rest of this scanner: ancestors are added until nothing else matches. Inside a
   * shadow root the path of the host comes first, joined with " >>> ".
   */
  function cssPath(el) {
    if (!el || el.nodeType !== 1) return null;
    var root = el.getRootNode();
    var path = '';
    for (var node = el; node; node = node.parentElement) {
      path = pathStep(node) + (path ? ' > ' + path : '');
      if (root.querySelectorAll && root.querySelectorAll(path).length === 1) break;
    }
    return root.host ? cssPath(root.host) + ' >>> ' + path : path;
  }

  /*
   * On a form, `form.id` and `form.children` are its fields of that name where it has
   * such: a hidden "id", the number of children in a booking. The attribute and the
   * neighbours are asked instead.
   */
  function pathStep(node) {
    var step = CSS.escape(node.localName);
    var id = node.getAttribute('id');
    if (id) return step + '#' + CSS.escape(id);
    var classes = (node.getAttribute('class') || '').trim().split(/\s+/).filter(Boolean).slice(0, 2);
    classes.forEach(function (c) { step += '.' + CSS.escape(c); });
    var before = 0;
    var after = 0;
    for (var p = node.previousElementSibling; p; p = p.previousElementSibling) if (p.localName === node.localName) before++;
    for (var n = node.nextElementSibling; n; n = n.nextElementSibling) if (n.localName === node.localName) after++;
    return before + after ? step + ':nth-of-type(' + (before + 1) + ')' : step;
  }

  /* The element a path of cssPath leads to, or null. */
  function find(path) {
    var at = document;
    var parts = String(path).split(' >>> ');
    for (var i = 0; i < parts.length; i++) {
      var el = at.querySelector(parts[i]);
      if (!el || i === parts.length - 1) return el;
      at = el.shadowRoot;
      if (!at) return null;
    }
    return null;
  }

  function snippet(el) {
    var html = el.outerHTML || '';
    return html.length > 240 ? html.slice(0, 240) + '...' : html;
  }

  function isVisible(el, cs) {
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false;
    var r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  /* What an element is drawn in: the slot it was put into, its parent, or the element its shadow root belongs to. */
  function drawnIn(n) {
    return n.assignedSlot || n.parentElement || n.getRootNode().host || null;
  }

  function drawnInside(box, el) {
    for (var n = el; n; n = drawnIn(n)) if (n === box) return true;
    return false;
  }

  /* ---- 1.4.10 Reflow -------------------------------------------------------
   * axe has no rule for this. A page that can be scrolled sideways is only half
   * of the defect: what counts is something to read or to use that runs past the
   * edge of the window or stands outside it. That, on a page 320 px wide, is a
   * violation, and so is a line of ordinary text whose end is cut off for good
   * because the page does not scroll that way. A person decides about the rest: a
   * page that scrolls although nothing to read is out there, tables of data and
   * pictures (the criterion lets them be wider), lines of code (where they break
   * may matter), what a script may have moved aside, and lines that are wider than
   * a box of their own that scrolls.
   */
  var REFLOW_WIDTH = 320;

  function checkReflow() {
    var root = document.scrollingElement || document.documentElement;
    var vw = window.innerWidth;
    var rtl = getComputedStyle(document.documentElement).direction === 'rtl';
    var past = function (r) { return rtl ? -r.left : r.right - vw; };
    var starts = function (r) { return rtl ? r.right > 1 : r.left < vw - 1; };
    var overflow = root.scrollWidth - vw;
    var ownX = getComputedStyle(document.documentElement).overflowX;
    var locked = /hidden|clip/.test(ownX === 'visible' ? getComputedStyle(document.body).overflowX : ownX);

    /*
     * How something past the edge is held: in a box that ends in the window and
     * cuts or scrolls it, or by nothing. Text is held by its own element as well.
     */
    function holdOf(el, isText) {
      for (var n = el; n && n !== document.body && n !== document.documentElement; n = drawnIn(n)) {
        var cs = getComputedStyle(n);
        var r = n.getBoundingClientRect();
        // A box a pixel wide shows nothing of its text, wherever it stands: that is for screen readers.
        if ((isText || n !== el) && cs.overflowX !== 'visible' && (past(r) <= 2 || r.width <= 2)) return 'box';
        if (cs.position === 'fixed') return 'fixed';
      }
      return null;
    }
    /* A table of data, as against one that only lays the page out, a drawing, a formula or code. */
    function inExempt(el) {
      if (el.closest('svg, math, pre, code, samp')) return true;
      var table = el.closest('table, [role="table"], [role="grid"]');
      return !!table && !/^(none|presentation)$/.test(table.getAttribute('role') || '')
        && !!table.querySelector('th, caption, [role="columnheader"], [role="rowheader"]');
    }
    /* The widest box that takes the element past the edge; the element itself when only its text does. */
    function tooWide(el) {
      var out = el;
      for (var n = el; n && n !== document.body; n = drawnIn(n)) if (past(n.getBoundingClientRect()) > 2) out = n;
      return out;
    }

    /* Where the page itself put it: a slide or a closed panel stands outside the window on purpose. */
    function inPlace(el) {
      for (var n = el; n && n !== document.body; n = drawnIn(n)) {
        var cs = getComputedStyle(n);
        var shifted = cs.position === 'relative' && [cs.left, cs.right].some(function (by) { return Math.abs(parseFloat(by)) > vw / 2; });
        if (n.getAttribute('aria-hidden') === 'true' || shifted || /absolute|fixed|sticky/.test(cs.position)
          || cs.transform !== 'none' || cs.translate !== 'none' || n.getAnimations().length) return false;
      }
      return true;
    }
    /* A line that begins at the left and loses at least a letter. Nothing of it is out of the window by plan. */
    function losesItsEnd(el, rects) {
      var letter = parseFloat(getComputedStyle(el).fontSize) / 2;
      return rects.some(function (r) { return past(r) > letter && (rtl ? r.right > vw * 0.75 : r.left < vw * 0.25); }) && inPlace(el);
    }

    /* The box that has to be moved there and back for every line, because the line is wider than what the box shows. A row of cards is not that. */
    function boxOfLongLine(el, rects) {
      for (var n = el; n && n !== document.body && n !== document.documentElement; n = drawnIn(n)) {
        if (/auto|scroll/.test(getComputedStyle(n).overflowX) && n.scrollWidth > n.clientWidth + 2) {
          return rects.some(function (r) { return r.width > n.clientWidth + 2; }) ? n : null;
        }
      }
      return null;
    }

    var loose = new Map();
    var cut = new Map();
    var lost = new Map();
    var exempt = new Map();
    var aside = new Map();
    var moved = new Map();
    function noteLine(el, rects, text) {
      if (vw > REFLOW_WIDTH || inExempt(el) || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return;
      var box = boxOfLongLine(el, rects);
      if (!box) return;
      var by = Math.round(Math.max.apply(null, rects.map(function (r) { return r.width; })) - box.clientWidth);
      var known = moved.get(box);
      if (!known || known.by < by) moved.set(box, { by: by, text: text });
    }
    function note(el, rects, text) {
      var beyond = rects.filter(function (r) { return r.width > 1 && r.height > 1 && past(r) > 2; });
      if (!beyond.length || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return;
      var hold = holdOf(el, text !== null);
      if (hold === 'box') return;
      var parked = !beyond.some(starts) && !inPlace(el);
      var into = parked ? aside : inExempt(el) ? exempt : hold === 'fixed' || locked ? cut : loose;
      if (into === cut && hold === null && text !== null && vw <= REFLOW_WIDTH && losesItsEnd(el, beyond)) into = lost;
      var by = Math.round(Math.max.apply(null, beyond.map(past)));
      // Code and formulas are made of many small parts: the whole is named, once.
      var where = (into === exempt && (el.closest('math, pre') || el.closest('code, samp'))) || tooWide(el);
      var known = into.get(where);
      if (!known || known.by < by) into.set(where, { by: by, text: text });
    }
    // The page and what its components hold.
    var roots = [document.body];
    everyElement(document.body, function (el) { if (el.shadowRoot) roots.push(el.shadowRoot); });
    var each = function (selector, use) {
      roots.forEach(function (root) { Array.prototype.forEach.call(root.querySelectorAll(selector), use); });
    };
    var range = document.createRange();
    var eachText = function (root, use) {
      var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (var n = walker.nextNode(); n; n = walker.nextNode()) {
        var p = n.parentElement || n.getRootNode().host;
        if (!/\S/.test(n.data) || !p || /^(script|style|noscript|option)$/.test(p.localName)) continue;
        range.selectNodeContents(n);
        use(p, Array.from(range.getClientRects()), n.data.trim().replace(/\s+/g, ' ').slice(0, 50));
      }
    };
    roots.forEach(function (root) {
      eachText(root, function (el, rects, text) { note(el, rects, text); noteLine(el, rects, text); });
    });
    // Words put away for screen readers do not count, whichever way it was done: far outside, in no size, or unseen.
    var hasWords = function (el) {
      var own = el.getBoundingClientRect();
      var near = function (r) { return r.width > 1 && r.height > 1 && r.right > own.left - vw && r.left < own.right + vw; };
      var some = false;
      eachText(el, function (p, rects) {
        some = some || (rects.some(near) && p.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && holdOf(p, true) !== 'box');
      });
      return some;
    };
    // A link counts by its words, or by its box when it is only a picture.
    each('a[href], input:not([type="hidden"]), select, textarea, button', function (el) {
      var r = el.getBoundingClientRect();
      if (past(r) > 2 && (el.localName !== 'a' || !hasWords(el))) note(el, [r], null);
    });
    // Where the page cannot be moved sideways, the rest of a picture or of an embedded page is out of reach as well.
    if (locked) {
      each('iframe, object, embed, video, canvas, img:not([alt=""])', function (el) {
        if (inPlace(el)) note(el, [el.getBoundingClientRect()], null);
      });
    }

    var nodesOf = function (map) {
      return Array.from(map).slice(0, 12).map(function (entry) {
        return {
          selector: cssPath(entry[0]),
          html: snippet(entry[0]),
          note: 'runs ' + entry[1].by + 'px past the edge of a window ' + vw + 'px wide' + (entry[1].text ? ', for example "' + entry[1].text + '"' : ''),
        };
      });
    };
    var base = { sc: '1.4.10', level: 'AA', wcagVersion: '2.1', impact: 'serious' };
    var asked = 'WCAG 1.4.10 Reflow asks that content can be read at 320 CSS px wide, the width of a window enlarged to 400%, '
      + 'without scrolling both down and sideways. ';
    var out = [];
    if (overflow > 2 && !locked && loose.size) {
      out.push(Object.assign({
        id: 'reflow-horizontal-overflow',
        cls: vw <= REFLOW_WIDTH ? 'report' : 'flag',
        message: 'The page has to be scrolled sideways to be read at ' + vw + 'px wide.',
        detail: asked + 'The page is ' + overflow + 'px wider than the window, and the boxes below carry text or controls past its edge.'
          + (vw <= REFLOW_WIDTH ? '' : ' The criterion is about 320 px, so at this width it is for a person to judge.'),
        nodes: nodesOf(loose),
        found: loose.size,
      }, base));
    } else if (overflow > 2 && !locked) {
      var wide = Array.prototype.filter.call(document.body.querySelectorAll('*'), function (el) {
        return past(el.getBoundingClientRect()) > 2 && el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && holdOf(el, false) === null;
      });
      var outermost = wide.filter(function (el) { return !wide.some(function (o) { return o !== el && o.contains(el); }); });
      var frames = wide.filter(function (el) { return /^(iframe|object|embed)$/.test(el.localName); });
      var reaches = function (el) {
        return { selector: cssPath(el), html: snippet(el), note: 'reaches ' + Math.round(past(el.getBoundingClientRect())) + 'px past the edge' };
      };
      var known = [
        exempt.size && 'Text in a table of data, in a drawing, a formula or code runs past the edge: the criterion lets such parts be wider when they need both directions.',
        aside.size && 'Text or a control stands wholly outside, put there by its position, a transform or an animation: a closed panel or a slide does that, and anything else is lost.',
        frames.length && 'An embedded page reaches past the edge, and what it shows there was not looked into.',
      ].filter(Boolean);
      out.push(Object.assign({
        id: 'reflow-horizontal-overflow',
        cls: 'flag',
        message: 'The page can be scrolled sideways at ' + vw + 'px wide.',
        detail: asked + 'The page is ' + overflow + 'px wider than the window. '
          + (known.length ? known.join(' ') + ' No other text or control runs past the edge. '
            : 'No text and no control runs past the edge: what does is a picture or an empty box. ')
          + 'Decide whether the page can still be read without moving it sideways.',
        nodes: known.length ? nodesOf(exempt).concat(nodesOf(aside), frames.slice(0, 12).map(reaches)) : outermost.slice(0, 12).map(reaches),
        found: known.length ? exempt.size + aside.size + frames.length : outermost.length,
      }, base));
    }
    if (lost.size) {
      out.push(Object.assign({
        id: 'reflow-content-cut',
        cls: 'report',
        message: 'Lines of text are cut off at the edge at ' + vw + 'px wide.',
        detail: asked + 'The lines below begin in the window and end past its edge, and the page does not scroll that way, so nobody can read them '
          + 'to the end.',
        nodes: nodesOf(lost),
        found: lost.size,
      }, base));
    }
    if (cut.size) {
      out.push(Object.assign({
        id: 'reflow-content-cut',
        cls: 'flag',
        message: 'Text or a control is cut off at the edge at ' + vw + 'px wide.',
        detail: asked + 'What is listed below runs past the edge, and the page does not scroll that way, so the rest cannot be reached. '
          + 'Look at it in a window this wide: if something is missing, it is a failure.',
        nodes: nodesOf(cut),
        found: cut.size,
      }, base));
    }
    if (moved.size) {
      out.push(Object.assign({
        id: 'reflow-scroll-container',
        cls: 'flag',
        message: 'Lines of text are wider than the box they scroll in at ' + vw + 'px wide.',
        detail: asked + 'The page itself stays put, but each line in the boxes below has to be moved sideways to be read to its end. '
          + 'That is allowed where the layout carries meaning. Ordinary text should wrap.',
        nodes: Array.from(moved).slice(0, 12).map(function (entry) {
          return { selector: cssPath(entry[0]), html: snippet(entry[0]), note: 'a line is ' + entry[1].by + 'px wider than the box, for example "' + entry[1].text + '"' };
        }),
        found: moved.size,
      }, base));
    }
    return out;
  }

  /* ---- prefers-reduced-motion (advice) -------------------------------------
   * An infinite animation is running and no readable stylesheet contains a
   * prefers-reduced-motion query. The nearest criterion, 2.3.3, is AAA and about
   * motion started by an interaction, so this can never be a conformance failure.
   */
  function checkReducedMotion() {
    var hasQuery = false;
    var unreadable = 0;
    var sheets = document.styleSheets || [];
    for (var i = 0; i < sheets.length; i++) {
      var rules = null;
      try { rules = sheets[i].cssRules; } catch (e) { unreadable++; continue; }
      if (!rules) { unreadable++; continue; }
      for (var j = 0; j < rules.length; j++) {
        var r = rules[j];
        if (r.media && String(r.media.mediaText).indexOf('prefers-reduced-motion') !== -1) { hasQuery = true; break; }
        if (r.conditionText && String(r.conditionText).indexOf('prefers-reduced-motion') !== -1) { hasQuery = true; break; }
      }
      if (hasQuery) break;
    }
    if (hasQuery) return [];

    var infinite = [];
    if (typeof document.getAnimations === 'function') {
      var anims = document.getAnimations();
      for (var k = 0; k < anims.length; k++) {
        var a = anims[k];
        var timing = a.effect && a.effect.getTiming ? a.effect.getTiming() : null;
        if (!timing) continue;
        var iterations = timing.iterations;
        var dur = typeof timing.duration === 'number' ? timing.duration : 0;
        if (iterations === Infinity && dur > 0) {
          var t = a.effect && a.effect.target;
          infinite.push({ selector: t ? cssPath(t) : null, html: t ? snippet(t) : null, note: 'duration ' + dur + 'ms, infinite' });
        }
      }
    }
    if (!infinite.length) return [];

    return [{
      id: 'reduced-motion-not-respected',
      cls: 'advisory',
      sc: null,
      impact: 'moderate',
      message: infinite.length + ' infinitely-looping animation(s) run and no prefers-reduced-motion query was found'
        + (unreadable > 0 ? ' (' + unreadable + ' stylesheet(s) unreadable, so absence is unproven).' : '.'),
      detail: 'No A or AA criterion asks a page to honour this setting, so this is advice, not a failure. People who '
        + 'get dizzy or sick from motion set it in their system. Gate non-essential animation behind '
        + '@media (prefers-reduced-motion: reduce). Whether looping motion can be paused at all is 2.2.2 Pause, Stop, '
        + 'Hide (A); see auto-motion. '
        + (unreadable > 0 ? 'Cross-origin stylesheets could not be read, so the query may be there.' : ''),
      nodes: infinite.slice(0, 10),
      found: infinite.length,
    }];
  }

  /* ---- 2.4.7 Focus Visible (flag) -----------------------------------------
   * axe has no rule. Catches the clear-cut case: focusing changes no computed
   * style at all. Stays a `flag` because sufficiency of an indicator is a
   * contrast-and-area judgment (2.4.13), and :focus-visible may render
   * differently for keyboard focus than for programmatic .focus().
   */
  /*
   * Compare PAINTED focus affordances, not raw property strings.
   *
   * Naive property diffing does not work: Chrome's UA :focus-visible rule sets
   * outline-offset even when the author has set outline-style:none, so an element
   * whose focus ring is fully suppressed still reports "something changed" via a
   * 1px offset on an outline that paints nothing. That made this check silently
   * never fire - caught by fixtures/negative-control.html.
   */
  function focusSignature(cs) {
    var outlinePaints = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0;
    return [
      outlinePaints ? 'outline:' + cs.outlineStyle + '/' + cs.outlineWidth + '/' + cs.outlineColor : 'outline:none',
      cs.boxShadow && cs.boxShadow !== 'none' ? 'shadow:' + cs.boxShadow : 'shadow:none',
      'border:' + cs.borderTopStyle + '/' + cs.borderTopWidth + '/' + cs.borderTopColor
        + '/' + cs.borderBottomWidth + '/' + cs.borderBottomColor,
      'bg:' + cs.backgroundColor + '/' + cs.backgroundImage,
      'color:' + cs.color,
      'deco:' + cs.textDecorationLine + '/' + cs.textDecorationThickness + '/' + cs.textDecorationColor,
      'filter:' + cs.filter,
    ].join(' | ');
  }

  function checkFocusVisible(limit) {
    var sel = 'a[href], button, input, select, textarea, summary, [tabindex]:not([tabindex="-1"])';
    var els = Array.prototype.slice.call(document.querySelectorAll(sel)).filter(function (el) {
      if (el.disabled) return false;
      var cs = getComputedStyle(el);
      return isVisible(el, cs);
    }).slice(0, limit || 40);

    var active = document.activeElement;
    var bad = [];
    var tested = 0;
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      var before = focusSignature(getComputedStyle(el));
      try { el.focus({ preventScroll: true }); } catch (e) { continue; }
      if (document.activeElement !== el) continue;   // not actually focusable
      tested++;
      var after = focusSignature(getComputedStyle(el));
      if (after === before) {
        bad.push({
          selector: cssPath(el),
          html: snippet(el),
          note: 'no painted focus affordance appeared (outline/shadow/border/background/colour/underline all unchanged)',
        });
      }
      try { el.blur(); } catch (e) {}
    }
    try { if (active && active.focus) active.focus({ preventScroll: true }); } catch (e) {}

    if (!bad.length) return [];
    return [{
      id: 'focus-no-visible-change',
      cls: 'flag',
      sc: '2.4.7',
      level: 'AA',
      wcagVersion: '2.0',
      impact: 'serious',
      message: bad.length + ' of ' + tested + ' focusable element(s) gained no painted focus indicator.',
      detail: 'Candidate 2.4.7 Focus Visible failures - verify each in the manual pass, do not report as-is. '
        + 'Two known false-positive sources: (1) a ring drawn with ::before/::after is invisible to computed style, '
        + '(2) programmatic .focus() does not trigger :focus-visible, so an element styled only for :focus-visible '
        + 'can appear here while being fine for keyboard users. Confirm by tabbing to it.',
      nodes: bad.slice(0, 15),
      found: bad.length,
    }];
  }

  /* ---- 2.4.3 Focus Order: positive tabindex (flag) ------------------------
   * axe's `tabindex` rule is best-practice-tagged, so it never reaches the
   * conformance bucket. A positive tabindex is nonetheless an objective fact
   * worth surfacing; whether the resulting order is illogical is judgment.
   */
  function checkPositiveTabindex() {
    var els = Array.prototype.slice.call(document.querySelectorAll('[tabindex]')).filter(function (el) {
      var v = parseInt(el.getAttribute('tabindex'), 10);
      return !isNaN(v) && v > 0;
    });
    if (!els.length) return [];
    return [{
      id: 'positive-tabindex',
      cls: 'flag',
      sc: '2.4.3',
      level: 'A',
      wcagVersion: '2.0',
      impact: 'moderate',
      message: els.length + ' element(s) use a positive tabindex, overriding natural focus order.',
      detail: 'Positive tabindex values take focus before every tabindex=0 element on the page, which usually breaks '
        + 'the reading order. Verify the resulting order against 2.4.3 in the manual pass.',
      nodes: els.slice(0, 15).map(function (el) {
        return { selector: cssPath(el), html: snippet(el), note: 'tabindex=' + el.getAttribute('tabindex') };
      }),
      found: els.length,
    }];
  }

  /* ---- 3.2.2 On Input (flag) -----------------------------------------------
   * Read from the markup only: the scan never changes a form field on a page it
   * does not own. Two shapes are named. An inline change handler that loads a
   * page, submits the form or opens a window; and a list whose options are
   * addresses with no button next to it, the classic jump menu. Whether the
   * user was told beforehand is for a person.
   */
  function checkChangeHandlers() {
    var LEAVES = /location\s*(\.\s*(href|assign|replace)\s*)?[=(]|\.submit\s*\(|window\.open\s*\(|document\.location/;
    var ADDRESS = /^(https?:)?\/\/\S+$|^\/[^\s/]\S*$|^\S+\.(html?|php|aspx?)([?#]\S*)?$/i;
    var els = document.querySelectorAll('select, input[type="radio"], input[type="checkbox"]');
    var nodes = [];
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (!rendered(el) || el.disabled) continue;
      var code = el.getAttribute('onchange') || el.getAttribute('oninput') || '';
      var note = null;
      if (LEAVES.test(code)) {
        note = 'change handler: ' + code.replace(/\s+/g, ' ').trim().slice(0, 90);
      } else if (el.localName === 'select' && !el.multiple) {
        var options = Array.prototype.slice.call(el.options).filter(function (o) { return o.value !== ''; });
        var addresses = options.filter(function (o) { return ADDRESS.test(o.value.trim()); });
        var scope = el.form || el.parentElement;
        var button = scope && scope.querySelector('button, input[type="submit"], input[type="button"], input[type="image"], [role="button"]');
        if (addresses.length >= 2 && addresses.length >= options.length * 0.6 && !button) {
          note = addresses.length + ' of ' + options.length + ' options hold an address, for example "'
            + addresses[0].value.trim().slice(0, 60) + '", and no button stands next to the list';
        }
      }
      if (note) nodes.push({ selector: cssPath(el), html: snippet(el), note: note });
    }
    if (!nodes.length) return [];
    return [{
      id: 'change-may-switch-context',
      cls: 'flag',
      sc: '3.2.2',
      level: 'A',
      wcagVersion: '2.0',
      impact: 'serious',
      message: nodes.length + ' form control(s) look set to load a page or submit as soon as their value changes.',
      detail: 'Read from the markup; no value was changed. Changing the setting of a control must not change the '
        + 'context unless the user was told before using it (WCAG 3.2.2 On Input). A keyboard user moving through '
        + 'a list with the arrow keys triggers the change on the first option. Choose a value with the keyboard '
        + 'and see what happens; the usual fix is a button that applies the choice.',
      nodes: nodes.slice(0, 15),
      found: nodes.length,
    }];
  }

  /*
   * Code without what stands in quotes. One pass and no pattern: a pattern starts
   * anew at every quote, and behind one that is never closed its time grows with
   * the square of the length. An apostrophe in a comment costs the rest of its line.
   */
  function withoutStrings(code) {
    var out = '';
    var from = 0;
    var quote = '';
    for (var i = 0; i < code.length; i++) {
      var c = code[i];
      if (quote) {
        if (c === '\\') i++;
        else if (c === quote || (c === '\n' && quote !== '`')) { quote = ''; from = i + 1; }
      } else if (c === '"' || c === "'" || c === '`') {
        out += code.slice(from, i);
        quote = c;
      }
    }
    return quote ? out : out + code.slice(from);
  }

  /* ---- Accessibility widgets, also called overlays: context, not a failure -
   * A widget that runs shows in what the page loads, in its code or in the
   * names of its elements. A link, a sentence or a code sample in an article
   * is a mention: nobody may be told on that evidence that they use one.
   */
  function checkOverlay(vendors) {
    var gather = function (selector, read) {
      return Array.prototype.map.call(document.querySelectorAll(selector), read).join('\n').toLowerCase();
    };
    // A site may carry its whole text in the strings of its inline code or in a data
    // attribute, an article that shows how a widget is installed among it. So strings
    // are cut out of the code, and of an element only its names count. A script element
    // counts with every address in it: the loader may be waiting for consent.
    var runs = [
      gather('script', function (n) {
        var code = /json/i.test(n.type) ? '' : withoutStrings(n.textContent);
        return Array.prototype.map.call(n.attributes, function (a) { return a.value; }).join(' ') + ' ' + code;
      }),
      gather('link[href], iframe[src]', function (n) { return n.getAttribute('src') || n.getAttribute('href'); }),
      gather('*', function (n) { return [n.getAttribute('id'), n.getAttribute('class')].concat(n.getAttributeNames()).join(' '); }),
    ].join('\n');
    var source = document.documentElement.outerHTML.toLowerCase();
    var installed = [];
    var mentioned = [];
    vendors.forEach(function (v) {
      var strong = v.strong.filter(function (mark) { return runs.indexOf(mark.toLowerCase()) !== -1; });
      var weak = v.strong.concat(v.weak).filter(function (mark) { return source.indexOf(mark.toLowerCase()) !== -1; });
      if (strong.length) installed.push({ name: v.name, marks: strong });
      else if (weak.length) mentioned.push({ name: v.name, marks: weak });
    });
    var fact = function (id, found, message, detail) {
      if (!found.length) return [];
      return [{
        id: id, cls: 'report', sc: null, level: null, wcagVersion: null, impact: 'moderate', contextOnly: true,
        message: message + found.map(function (f) { return f.name; }).join(', ') + '.',
        detail: detail,
        nodes: found.map(function (f) { return { selector: null, html: null, note: f.name + ', by: ' + f.marks.join(', ') }; }),
      }];
    };
    return fact('accessibility-overlay-detected', installed, 'The page runs an accessibility widget: ',
      'A fact about the page, not a verdict. A widget does not make a page conform to WCAG, and it can hide defects from an '
      + 'automated scan, which changes how these results are read.')
      .concat(fact('accessibility-overlay-mentioned', mentioned, 'The page names a maker of accessibility widgets and loads nothing of it: ',
        'A link, an article, a list of partners, or a widget that loads only after consent or a first movement of the mouse. Nobody may be told on this evidence that they use a widget.'));
  }

  /* ---- Keyboard: tab stops that stay invisible, mouse-only targets ----------
   * axe has no rule for either. The in-page half only gathers facts and moves
   * focus; the verdict is reached in keyboard-checks.mjs by comparing captures
   * of the page with and without focus on the element.
   */
  var kb = { els: [], by: [], saved: null, paused: null };

  function frames(n) {
    return new Promise(function (resolve) {
      var left = n || 2;
      (function step() { if (left-- <= 0) resolve(); else requestAnimationFrame(step); })();
    });
  }

  function describe(n) {
    var cls = (n.getAttribute('class') || '').trim().split(/\s+/).filter(Boolean).slice(0, 2);
    var id = n.getAttribute('id');
    return n.localName + (id ? '#' + id : '') + (cls.length ? '.' + cls.join('.') : '');
  }

  function rendered(el) {
    return typeof el.checkVisibility !== 'function' || el.checkVisibility({ visibilityProperty: true });
  }

  function skipped(el) {
    return typeof el.checkVisibility === 'function' && !el.checkVisibility({ contentVisibilityAuto: true });
  }

  function isTabStop(el) {
    if (el.tabIndex < 0 || el.disabled) return false;
    if (el.localName === 'input' && el.type === 'hidden') return false;
    if (el instanceof HTMLAnchorElement && !el.hasAttribute('href') && !el.hasAttribute('tabindex')) return false;
    if (el.closest('[inert]')) return false;
    return rendered(el);
  }

  function tabStops() {
    var sel = 'a[href], area[href], button, input, select, textarea, summary, [tabindex], '
      + '[contenteditable=""], [contenteditable="true"], audio[controls], video[controls]';
    return Array.prototype.filter.call(document.querySelectorAll(sel), isTabStop);
  }

  /*
   * Why an element cannot be seen, or null when nothing says it is hidden.
   * Generous on purpose: this only nominates candidates, it convicts nothing.
   */
  /* Whether ::before or ::after of the element is placed somewhere, over a card for one, and the box it stands in is seen. */
  function partInView(el) {
    var placed = ['::before', '::after'].some(function (part) {
      var cs = getComputedStyle(el, part);
      return /^(absolute|fixed)$/.test(cs.position) && parseFloat(cs.width) >= 2 && parseFloat(cs.height) >= 2;
    });
    var n = el.parentElement;
    while (n && getComputedStyle(n).position === 'static') n = n.parentElement;
    return placed && !(n && hiddenState(n));
  }

  function hiddenState(el) {
    var r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) {
      // A link around a picture that floats or is placed has no box of its own, and the picture is seen.
      // The browser draws an outline around what floats in it, and nothing around what is placed.
      var holds = null;
      Array.prototype.forEach.call(el.querySelectorAll('*'), function (c) {
        var b = c.getBoundingClientRect();
        if (b.width < 2 || b.height < 2 || getComputedStyle(c).visibility !== 'visible' || hiddenState(c)) return;
        holds = holds || 'floats';
        for (var n = c; n && n !== el; n = n.parentElement) if (/^(absolute|fixed)$/.test(getComputedStyle(n).position)) holds = 'placed';
      });
      // And a link may hold nothing at all.
      if (!holds && partInView(el)) holds = 'placed';
      return { why: 'no visible box (' + Math.round(r.width) + ' x ' + Math.round(r.height) + ' px)', by: el, holds: holds };
    }

    var box = { l: r.left, t: r.top, r: r.right, b: r.bottom };
    var opacity = 1;
    var opaqueBy = null;
    var position = getComputedStyle(el).position;
    var escapes = position === 'fixed';
    var needsPositioned = position === 'absolute';

    for (var n = el; n && n.nodeType === 1; n = n.parentElement) {
      var cs = getComputedStyle(n);

      var o = parseFloat(cs.opacity);
      if (o < 1) { opacity *= o; if (!opaqueBy || o < 0.05) opaqueBy = n; }

      var clip = /^rect\(([-\d.]+)px,? ([-\d.]+)px,? ([-\d.]+)px,? ([-\d.]+)px\)$/.exec(cs.clip || '');
      if (clip && (cs.position === 'absolute' || cs.position === 'fixed')
          && (clip[3] - clip[1] <= 1 || clip[2] - clip[4] <= 1)) {
        return { why: 'clipped to nothing with clip', by: n };
      }
      if (/^(inset\((50|100)%|circle\(0)/.test(cs.clipPath || '')) {
        return { why: 'clipped to nothing with clip-path', by: n };
      }

      if (n === el || n === document.body || n === document.documentElement || escapes) continue;
      var positioned = cs.position !== 'static' || cs.transform !== 'none';
      // A static ancestor does not clip an absolutely positioned descendant.
      if (needsPositioned && !positioned) continue;
      needsPositioned = cs.position === 'absolute';
      if (/hidden|clip|auto|scroll/.test(cs.overflowX + ' ' + cs.overflowY)) {
        var a = n.getBoundingClientRect();
        if (/hidden|clip|auto|scroll/.test(cs.overflowX)) { box.l = Math.max(box.l, a.left); box.r = Math.min(box.r, a.right); }
        if (/hidden|clip|auto|scroll/.test(cs.overflowY)) { box.t = Math.max(box.t, a.top); box.b = Math.min(box.b, a.bottom); }
        if (box.r - box.l < 2 || box.b - box.t < 2) return { why: 'clipped by overflow', by: n };
      }
      if (cs.position === 'fixed') escapes = true;
    }
    if (opacity < 0.05) return { why: 'opacity 0', by: opaqueBy || el };

    if (escapes) {
      // Fixed boxes do not scroll: outside the window is out of reach.
      if (r.right <= 0 || r.bottom <= 0 || r.left >= window.innerWidth || r.top >= window.innerHeight) {
        return { why: 'positioned outside the window', by: el };
      }
      return null;
    }
    var doc = document.scrollingElement || document.documentElement;
    var left = r.left + window.scrollX;
    var top = r.top + window.scrollY;
    if (left + r.width <= 0 || top + r.height <= 0
        || left >= Math.max(doc.scrollWidth, window.innerWidth)
        || top >= Math.max(doc.scrollHeight, window.innerHeight)) {
      return { why: 'positioned outside the page', by: el };
    }
    return null;
  }

  function hiddenNote(h) {
    return h.why + (h.by ? ' on ' + describe(h.by) : '');
  }

  /*
   * Content skipped by content-visibility:auto has no real geometry until its
   * container comes near the viewport, so it is judged only once it has.
   */
  async function revealSkipped(el) {
    var boxes = [];
    for (var n = el.parentElement; n; n = n.parentElement) {
      if (getComputedStyle(n).contentVisibility === 'auto') boxes.unshift(n);
    }
    for (var i = 0; i < boxes.length; i++) {
      boxes[i].scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'instant' });
      await frames(2);
    }
    if (skipped(el)) {
      el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      await frames(2);
    }
  }

  async function collectTabStops(limit) {
    var all = tabStops();
    var x = window.scrollX;
    var y = window.scrollY;
    var hidden = [];
    var unknown = 0;
    var reveals = 0;
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (skipped(el)) {
        if (reveals++ < 60) await revealSkipped(el);
        if (skipped(el)) { unknown++; continue; }
      }
      var h = hiddenState(el);
      if (h) hidden.push({ el: el, note: hiddenNote(h) });
    }
    if (reveals) { window.scrollTo({ left: x, top: y, behavior: 'instant' }); await frames(2); }

    var picked = hidden.slice(0, limit || 60);
    kb.els = picked.map(function (c) { return c.el; });
    kb.by = [];
    return {
      tabStops: all.length,
      notJudged: unknown,
      notProbed: hidden.length - picked.length,
      candidates: picked.map(function (c) { return { selector: cssPath(c.el), html: snippet(c.el), note: c.note }; }),
    };
  }

  /*
   * Whether the clock drives an animation. One bound to a scroll or view timeline
   * stands still until the page is scrolled, calls itself running for as long as
   * the page is open, and is over when the visitor gets there, not in time.
   */
  function onClock(a) {
    return !a.timeline || a.timeline instanceof DocumentTimeline;
  }

  /* Comes to its end by itself. */
  function finite(a) {
    var e = a.effect;
    return !!e && onClock(a) && e.getComputedTiming().endTime !== Infinity;
  }

  /* What is seen at a point, also inside a shadow tree: the button of a chat is often fixed there, and its host is not. */
  function topAt(x, y) {
    var top = document.elementFromPoint(x, y);
    for (var root = top && top.shadowRoot; root; root = top.shadowRoot) {
      var inner = root.elementFromPoint(x, y);
      if (!inner || !root.contains(inner)) break;
      top = inner;
    }
    return top;
  }

  /* The address of a link. That of a link in a drawing is an object and no text. */
  function hrefOf(el) {
    if (typeof el.href === 'string') return el.href;
    var raw = el.href ? el.href.baseVal || '' : '';
    try { return raw && new URL(raw, document.baseURI).href; } catch (e) { return raw; }
  }

  /* Whether a layer that stays while the page scrolls, and does not hold the element, is what is seen here. */
  function layerAt(x, y, el) {
    var on = topAt(x, y);
    return !!on && around(on).some(function (n) { return /fixed|sticky/.test(getComputedStyle(n).position) && !around(el).includes(n); });
  }

  /*
   * Brings an element to where a fixed layer does not lie over it: a bar at the
   * top and a cookie panel at the bottom leave little of a small window. Where
   * the whole element does not fit between them, its beginning is shown.
   */
  async function bringToView(el) {
    el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    await frames(2);
    var r = el.getBoundingClientRect();
    var x = Math.min(window.innerWidth - 1, Math.max(0, r.left + r.width / 2));
    var free = { top: 0, height: 0 };
    for (var top = 0, y = 0; y <= window.innerHeight; y += 8) {
      if (y + 8 <= window.innerHeight && !layerAt(x, y, el)) continue;
      if (y - top > free.height) free = { top: top, height: y - top };
      top = y + 8;
    }
    if (free.height < 40 || (r.top >= free.top && r.bottom <= free.top + free.height)) return;
    var spare = Math.max(8, (free.height - r.height) / 2);
    window.scrollBy({ top: r.top - free.top - spare, behavior: 'instant' });
    await frames(2);
  }

  /* Wait until scrolling, layout and every finite animation have come to rest. */
  async function settle(el) {
    var last = null;
    var calm = 0;
    var started = performance.now();
    while (performance.now() - started < 1200) {
      await frames(1);
      var r = el.getBoundingClientRect();
      var moving = document.getAnimations().some(function (a) { return a.playState === 'running' && finite(a); });
      var key = [window.scrollX, window.scrollY, r.left, r.top, r.width, r.height].join(',');
      if (key === last && !moving) { if (++calm >= 2) return true; } else calm = 0;
      last = key;
    }
    return false;
  }

  function everyElement(root, visit) {
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    for (var el = walker.nextNode(); el; el = walker.nextNode()) {
      visit(el);
      if (el.shadowRoot) everyElement(el.shadowRoot, visit);
    }
  }

  /*
   * Where every box stood when the page was loaded, and the way back there. To look
   * at an element the checks scroll the boxes around it, also those a visitor has
   * no means to scroll, and what comes to light in one of these is not on the page.
   */
  var stood = new Map();

  function rememberScroll() {
    stood = new Map();
    everyElement(document, function (el) {
      if (el.scrollLeft || el.scrollTop) stood.set(el, [el.scrollLeft, el.scrollTop]);
    });
  }

  function restoreScroll() {
    everyElement(document, function (el) {
      var at = stood.get(el) || [0, 0];
      if (el.scrollLeft !== at[0] || el.scrollTop !== at[1]) el.scrollTo({ left: at[0], top: at[1], behavior: 'instant' });
    });
  }

  function scrollState(el) {
    var out = [];
    for (var n = el.parentElement; n; n = n.parentElement) out.push([n, n.scrollLeft, n.scrollTop]);
    return { nodes: out, x: window.scrollX, y: window.scrollY };
  }

  function scrollMoved(s) {
    if (window.scrollX !== s.x || window.scrollY !== s.y) return true;
    return s.nodes.some(function (e) { return e[0].scrollLeft !== e[1] || e[0].scrollTop !== e[2]; });
  }

  /* Pause what moves on its own, so two captures differ only because of focus. */
  function beginProbing() {
    var videos = Array.prototype.filter.call(document.querySelectorAll('video'), function (v) { return !v.paused; });
    videos.forEach(function (v) { try { v.pause(); } catch (e) {} });
    var anims = document.getAnimations().filter(function (a) { return a.playState === 'running' && onClock(a) && !finite(a); });
    anims.forEach(function (a) { try { a.pause(); } catch (e) {} });
    kb.paused = { videos: videos, anims: anims, active: document.activeElement, x: window.scrollX, y: window.scrollY };
  }

  async function endProbing() {
    var p = kb.paused;
    if (!p) return;
    p.anims.forEach(function (a) { try { a.play(); } catch (e) {} });
    p.videos.forEach(function (v) { try { var q = v.play(); if (q && q.catch) q.catch(function () {}); } catch (e) {} });
    window.scrollTo({ left: p.x, top: p.y, behavior: 'instant' });
    kb.paused = null;
    kb.saved = null;
    kb.els = [];
    kb.by = [];
    await frames(2);
  }

  async function focusProbe(i) {
    var el = kb.els[i];
    kb.saved = null;
    // A carousel that moved on since the candidates were listed has taken its
    // old slide out of the tab order: script focus would still land there,
    // Tab would not.
    if (!el || !el.isConnected || !isTabStop(el)) return { focused: false };
    kb.saved = scrollState(el);
    try { el.focus(); } catch (e) { return { focused: false }; }
    if (document.activeElement !== el) return { focused: false };
    var settled = await settle(el);
    // A focus guard hands focus on at once: Tab never rests on it.
    if (document.activeElement !== el || !isTabStop(el)) return { focused: false };
    var h = hiddenState(el);
    // The label shows what the field behind it does. Where no scrolling brings it out from under a panel, the walk with
    // real keys has the word.
    if (h && el.labels && el.labels.length) {
      await bringToView(el.labels[0]);
      var l = el.labels[0].getBoundingClientRect();
      if (layerAt(l.left + l.width / 2, l.top + l.height / 2, el.labels[0])) return { focused: false };
    }
    kb.by[i] = h ? h.by : null;
    return {
      focused: true, hidden: h ? hiddenNote(h) : null, hiddenBy: h && h.by ? hiddenNote(h) : null,
      settled: settled, scrolled: scrollMoved(kb.saved), holds: h && h.holds,
    };
  }

  /* Focus on the tab stop before this one, so that a real Tab leads to it. False when there is none. */
  function stopBefore(i) {
    var el = kb.els[i];
    var stops = tabStops();
    var before = stops[stops.indexOf(el) - 1];
    if (!before) return false;
    kb.saved = scrollState(el);
    try { before.focus({ preventScroll: true }); } catch (e) {}
    return document.activeElement === before;
  }

  function atProbe(i) {
    var el = kb.els[i];
    return { on: document.activeElement === el, hidden: !!hiddenState(el) };
  }

  /* Those that stay hidden here, by the name they are reported with. The walk with real keys may find them shown. */
  var stayedHidden = new Map();
  function rememberHidden(list) {
    list.forEach(function (one) { if (kb.els[one.index]) stayedHidden.set(kb.els[one.index], one.selector); });
  }

  /* What hides it, or how it and the boxes around it are built: those that are alike there behave alike. */
  function kindOfHidden(i) {
    var names = [];
    for (var n = kb.els[i]; n && n.nodeType === 1 && names.length < 5; n = n.parentElement) names.push(n.localName + '.' + (n.getAttribute('class') || ''));
    return names.join(' < ');
  }

  async function blurProbe(i) {
    var el = kb.els[i];
    var a = document.activeElement;
    if (a && a !== document.body && a.blur) a.blur();
    return el ? await settle(el) : true;
  }

  async function restoreProbe() {
    var a = document.activeElement;
    if (a && a !== document.body && a.blur) a.blur();
    var s = kb.saved;
    if (s && scrollMoved(s)) {
      s.nodes.forEach(function (e) {
        if (e[0].scrollLeft !== e[1] || e[0].scrollTop !== e[2]) e[0].scrollTo({ left: e[1], top: e[2], behavior: 'instant' });
      });
      window.scrollTo({ left: s.x, top: s.y, behavior: 'instant' });
      await frames(2);
    }
    kb.saved = null;
  }

  var APPROACH_STEP_MS = 300;

  /*
   * Second look at the elements the quick probe found hidden, this time with
   * patience. Content that appears a moment after it scrolls into view (an
   * entrance animation, a "back to top" button) or a moment after it takes focus
   * is hidden only for as long as the probe was in a hurry. One element per
   * hiding ancestor is approached the way Tab would approach it - the tab stop
   * before it is brought into view first - then focused and given time.
   * Whatever that reveals counts for every element behind the same ancestor.
   */
  async function confirmHidden(indices, budgetMs) {
    var groups = [];
    indices.forEach(function (i) {
      var by = kb.by[i] || kb.els[i];
      var g = null;
      for (var k = 0; k < groups.length; k++) if (groups[k].by === by) g = groups[k];
      if (!g) groups.push(g = { by: by, members: [] });
      g.members.push(i);
    });

    var shown = [];
    var unchecked = [];
    var started = performance.now();
    var x = window.scrollX;
    var y = window.scrollY;
    var seen = function (el) { return !!el && el.isConnected && !skipped(el) && !hiddenState(el); };
    var pause = function (ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); };
    var bring = function (el, before) {
      if (before) before.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      el.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'instant' });
    };
    var stops = tabStops();

    for (var gi = 0; gi < groups.length; gi++) {
      var g = groups[gi];
      if (performance.now() - started > budgetMs) { unchecked = unchecked.concat(g.members); continue; }
      var lead = kb.els[g.members[0]];
      if (!lead || !lead.isConnected) continue;
      if (!isTabStop(lead)) { shown = shown.concat(g.members); continue; }
      var state = scrollState(lead);
      var before = stops[stops.indexOf(lead) - 1];
      bring(lead, before);
      // A keyboard user gets here by moving down the page, not in one jump.
      // Scripts driven by scrolling can ignore a jump that lands on the end of
      // the document, so the last stretch is walked in steps slow enough for
      // a throttled handler to see each one.
      var target = window.scrollY;
      var from = Math.max(0, target - 1.5 * window.innerHeight);
      if (target - from > 8) {
        window.scrollTo({ left: window.scrollX, top: from, behavior: 'instant' });
        await pause(APPROACH_STEP_MS);
        window.scrollTo({ left: window.scrollX, top: (from + target) / 2, behavior: 'instant' });
        await pause(APPROACH_STEP_MS);
        bring(lead, before);
      }
      // The link above a panel may open it as soon as it gets the focus.
      if (before) { try { before.focus({ preventScroll: true }); } catch (e) {} await pause(60); }
      try { lead.focus({ preventScroll: true }); } catch (e) {}
      var waited = 0;
      while (waited < 1500 && !seen(lead)) {
        await pause(100);
        waited += 100;
      }
      g.members.forEach(function (i) { if (seen(kb.els[i]) || !isTabStop(kb.els[i])) shown.push(i); });
      var a = document.activeElement;
      if (a && a !== document.body && a.blur) a.blur();
      state.nodes.forEach(function (e) {
        if (e[0].scrollLeft !== e[1] || e[0].scrollTop !== e[2]) e[0].scrollTo({ left: e[1], top: e[2], behavior: 'instant' });
      });
    }
    window.scrollTo({ left: x, top: y, behavior: 'instant' });
    await frames(2);
    return { shown: shown, unchecked: unchecked };
  }

  /*
   * Which of these elements are in the tab order and hidden without a break
   * for the given time. One look is not enough on a page that moves: a slide
   * on its way in is a hidden tab stop for a moment and neither soon after.
   */
  async function steadyHidden(indices, ms) {
    var left = indices.filter(function (i) { return kb.els[i] && kb.els[i].isConnected; });
    var started = performance.now();
    for (;;) {
      left = left.filter(function (i) { return isTabStop(kb.els[i]) && !!hiddenState(kb.els[i]); });
      if (!left.length || performance.now() - started >= ms) return left;
      await new Promise(function (resolve) { setTimeout(resolve, 100); });
    }
  }

  var FOCUSABLE = 'a[href], area[href], button, input:not([type="hidden"]), select, textarea, summary, iframe, '
    + '[tabindex], [contenteditable=""], [contenteditable="true"], audio[controls], video[controls]';
  var OFF = '[inert], [aria-hidden="true"], [aria-disabled="true"], [disabled]';
  var withRole = function (names) { return names.map(function (r) { return '[role="' + r + '"]'; }).join(', '); };
  /* Controls that stand alone, and widgets of which Tab reaches one part and the arrow keys the others. */
  var CONTROLS = withRole(['button', 'link', 'checkbox', 'switch', 'slider', 'spinbutton', 'textbox', 'searchbox', 'combobox']);
  var BY_ARROWS = withRole(['menu', 'menubar', 'tablist', 'listbox', 'grid', 'treegrid', 'tree', 'toolbar', 'radiogroup', 'combobox']);

  /* The addresses of the links that Tab reaches and that can be seen. */
  function linksReached() {
    return tabStops().filter(function (el) { return el.matches('a[href], area[href]') && !hiddenState(el); }).map(hrefOf);
  }

  function isBoxless(el) { return getComputedStyle(el).display === 'contents'; }

  /* Whether anything of an element is seen. Words right in one without a box stand in the next box around it. */
  function showsSomething(el) {
    if (!isBoxless(el)) {
      var why = rendered(el) ? hiddenState(el) : { holds: null };
      return !why || !!why.holds;
    }
    return Array.prototype.some.call(el.childNodes, function (n) {
      if (n.nodeType === 1) return showsSomething(n);
      if (n.nodeType !== 3 || !/\S/.test(n.data) || getComputedStyle(el).visibility !== 'visible') return false;
      return showsSomething(around(el).find(function (box) { return !isBoxless(box); }));
    });
  }

  /* Whether Tab stops at something around an element or in it. */
  function tabNear(el) {
    return around(el).slice(1).some(isTabStop) || Array.prototype.some.call(el.querySelectorAll(FOCUSABLE), isTabStop);
  }

  /* Whether an element takes the focus when a script gives it. Looked at through its event: a page may send the focus on at once. */
  function takesFocus(el) {
    var got = false;
    var note = function () { got = true; };
    el.addEventListener('focus', note, true);
    el.focus({ preventScroll: true });
    el.removeEventListener('focus', note, true);
    if (got && document.activeElement) document.activeElement.blur();
    return got;
  }

  /*
   * Links, buttons and fields in plain view that Tab passes by. Two ways lead there:
   *
   *   - display: contents. The element has no box, its content is seen and can be
   *     clicked, and Chrome gives it no focus. That is tried, not assumed: the rules
   *     of HTML allow it, and a later Chrome may do it.
   *   - tabindex="-1".
   *
   * A link is left out while Tab reaches another one to the same address, and so is
   * whatever belongs to a widget that the arrow keys lead through. What is certain is
   * only a link without a box to an address that stands nowhere else on the page:
   * whether a button has a double, or a script moves the focus, a person has to see.
   */
  /* The page an address leads to, without what only counts visits, `www.` and a slash at the end. */
  function pageOf(address) {
    try {
      var url = new URL(address);
      Array.from(url.searchParams.keys()).forEach(function (key) {
        if (/^(utm_\w+|gclid|fbclid)$/.test(key)) url.searchParams.delete(key);
      });
      return url.host.replace(/^www\./, '') + url.pathname.replace(/\/+$/, '') + url.search + url.hash;
    } catch (e) { return address; }
  }

  function passedByTab() {
    var reached = linksReached();
    var out = { links: [], asked: [] };
    var here = location.href.replace(/#.*$/, '');
    var all = Array.prototype.slice.call(document.querySelectorAll('a[href]'));
    var controls = document.querySelectorAll('a[href], button, summary, input:not([type="hidden"]), select, textarea, ' + CONTROLS.replace(/\]/g, '][tabindex]'));
    Array.prototype.forEach.call(controls, function (el) {
      var byHand = el.tabIndex < 0 && el.hasAttribute('tabindex');
      if (!byHand && !isBoxless(el)) return;
      if (el.closest(OFF) || el.closest(BY_ARROWS) || !showsSomething(el)) return;
      var to = el.matches('a[href]') ? hrefOf(el) : null;
      if (to === here || reached.indexOf(to) !== -1 || (!byHand && takesFocus(el))) return;

      var twin = to && all.some(function (other) { return other !== el && !isBoxless(other) && hrefOf(other) === to; });
      var sure = to && !byHand && !twin && !tabNear(el) && !/^javascript:/i.test(to) && to.replace(/#.*$/, '') !== here;
      // The same page under another spelling of its address: a person has to say whether that is the same link.
      var near = sure && all.find(function (other) { return other !== el && !isBoxless(other) && pageOf(hrefOf(other)) === pageOf(to); });
      (sure && !near ? out.links : out.asked).push({
        selector: cssPath(el),
        html: snippet(el),
        note: (byHand ? 'tabindex="' + el.getAttribute('tabindex') + '"' : 'display: contents, so it has no box and takes no focus')
          + (twin ? '; another link to the same address is not reached by Tab as the page stands' : '')
          + (near ? '; another link may lead to the same page: ' + near.getAttribute('href') : ''),
      });
    });
    return out;
  }

  /*
   * Elements styled as clickable, or with the role of a control, that the keyboard
   * can never land on: not focusable themselves, nothing focusable around or inside
   * them. Whether the same action is offered elsewhere is a judgment, so this is
   * only ever a flag.
   */
  function pointerTargets(limit) {
    if (!document.body) return [];
    if (getComputedStyle(document.body).cursor === 'pointer'
        || getComputedStyle(document.documentElement).cursor === 'pointer') return [];

    var found = [];
    var all = document.body.querySelectorAll('*');
    for (var i = 0; i < all.length && found.length < limit; i++) {
      var el = all[i];
      if (/^(option|optgroup|video|audio|iframe|object|embed|label)$/.test(el.localName)) continue;
      if (getComputedStyle(el).cursor !== 'pointer' && !el.matches(CONTROLS)) continue;
      var parent = el.parentElement;
      if (parent && getComputedStyle(parent).cursor === 'pointer') continue;   // outermost only
      if (el.matches(FOCUSABLE) || tabNear(el) || el.closest('label') || el.closest(OFF)) continue;
      if (!rendered(el)) continue;
      var r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4 || hiddenState(el)) continue;
      found.push(el);
    }
    return found.map(function (el) {
      var text = (el.innerText || el.getAttribute('aria-label') || el.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
      return {
        selector: cssPath(el),
        html: snippet(el),
        note: (el.matches(CONTROLS) ? 'role="' + el.getAttribute('role') + '"' : 'cursor: pointer') + ', not focusable' + (text ? ', text "' + text.slice(0, 60) + '"' : ', no text'),
      };
    });
  }

  /* ---- what one change would repair ----------------------------------------
   * The report puts together the elements that one change settles. For that it
   * asks where an element stands, which component it is one of, and, where the
   * page can tell, what causes the defect.
   */
  var COOKIES = /\bcookies?\b|ciasteczk|t[ée]moins|galletas/i;
  /* Classes that say how an element is doing or which of several it is, not what it is. */
  var STATE = /^(is|has|js|no)-|active|open|current|selected|hover|focus|visible|hidden|show|hide|collapsed|expanded|animat|loaded|lazy|first|last|odd|even|prev|next|left|right|clone|disabled/i;

  /* The element and everything it is in, through shadow roots, innermost first. */
  function around(el) {
    var chain = [];
    for (var n = el; n; n = n.parentElement || n.getRootNode().host) chain.push(n);
    return chain;
  }

  function partOf(el) {
    var chain = around(el);
    var layer = chain.find(function (n) { return !n.matches('html, body') && getComputedStyle(n).position === 'fixed'; });
    if (layer && layer.textContent.length < 6000 && COOKIES.test(layer.textContent)) return 'cookie panel';
    var parts = [
      ['dialog', 'dialog, [role="dialog"], [role="alertdialog"]'],
      ['main part', 'main, [role="main"]'],
      ['header', 'header, [role="banner"]'],
      ['footer', 'footer, [role="contentinfo"]'],
      ['menu', 'nav, [role="navigation"]'],
    ];
    var part = parts.find(function (p) { return chain.some(function (n) { return n.matches(p[1]); }); });
    return part ? part[0] : 'page';
  }

  /*
   * What stays the same of an element on another page and in another build:
   * a modifier (button--previous), a number and a hash in a class name go.
   */
  function kindOf(el) {
    var names = (el.getAttribute('class') || '').split(/\s+/).filter(function (c) { return c && !STATE.test(c); })
      .map(function (c) { return c.replace(/(.)--.*$/, '$1').replace(/[-_]{1,2}(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{5,}$/, '').replace(/\d+/g, '#'); });
    return [el.localName].concat(names.sort().filter(function (c, i, all) { return c !== all[i - 1]; })).join('.');
  }

  function componentOf(chain) {
    var boxes = chain.slice(1, 9).filter(function (n) { return !n.matches('html, body') && n.classList.length; }).slice(0, 2);
    return [chain[0]].concat(boxes).map(kindOf).join(' < ');
  }

  function nameOf(el) {
    if (el.matches('html, body')) return '';
    var by = (el.getAttribute('aria-labelledby') || '').split(/\s+/).map(function (id) { return id && el.getRootNode().getElementById(id); }).filter(Boolean);
    var picture = el.matches('img') ? el : el.querySelector('img[alt]');
    var names = [
      el.getAttribute('aria-label'), by.map(function (n) { return n.textContent; }).join(' '),
      el.innerText, picture && picture.getAttribute('alt'), el.getAttribute('title'), el.getAttribute('placeholder'),
    ];
    var name = names.map(function (s) { return (s || '').replace(/\s+/g, ' ').trim(); }).find(Boolean) || '';
    return name.length > 60 ? name.slice(0, 57) + '...' : name;
  }

  /* What a style rule says when it is the cause of a defect: the browser's focus ring taken away, the box of a link taken away. */
  var CAUSES = {
    'focus-indicator-missing': {
      sets: 'outline', firm: ['outline-style', 'outline-width'],
      fits: function (style) { return style.outlineStyle === 'none' || /^0(px)?$/.test(style.outlineWidth) || style.outlineColor === 'transparent'; },
    },
    'link-not-focusable': { sets: 'display', firm: ['display'], fits: function (style) { return style.display === 'contents'; } },
  };

  /* The style rule that does this to an element, or null. */
  function ruleBehind(el, cause) {
    var found = [];
    /* Whether a selector names the element once it has focus from the keyboard. */
    var names = function (selector) {
      if (/:(hover|active)\b/.test(selector.replace(/:not\([^)]*\)/g, ''))) return false;
      var focused = selector.trim().replace(/(^|[\s>+~(])(:focus(-visible|-within)?)+/g, '$1*').replace(/:focus(-visible|-within)?/g, '');
      try { return el.matches(focused); } catch (e) { return false; }
    };
    var walk = function (rules, file) {
      Array.prototype.forEach.call(rules, function (rule) {
        if (rule.media && !matchMedia(rule.media.mediaText).matches) return;
        var selector = rule.selectorText && cause.fits(rule.style) && rule.selectorText.split(/,(?![^(]*\))/).find(names);
        if (selector) {
          var firm = cause.firm.some(function (p) { return rule.style.getPropertyPriority(p); });
          found.push({ firm: firm, text: selector.trim() + ' { ' + cause.sets + ': ' + (rule.style[cause.sets] || 'none') + (firm ? ' !important' : '') + ' } in ' + file });
        }
        if (rule.cssRules) walk(rule.cssRules, file);
      });
    };
    Array.prototype.forEach.call(document.styleSheets, function (sheet) {
      // The rules of a sheet from another host cannot be read.
      try { walk(sheet.cssRules, sheet.href ? sheet.href.split(/[?#]/)[0].split('/').pop() : 'a style element of the page'); } catch (e) { /* closed */ }
    });
    var strongest = found.filter(function (f) { return f.firm; }).pop() || found.pop();
    return strongest ? strongest.text : null;
  }

  /* `ref` is the place in the list axe's elements are kept in, `path` a path of cssPath. */
  function placeOf(ref, path, rule) {
    var el = ref !== null ? window.__wcagAxeNodes[ref] : find(path);
    if (!el || !el.isConnected) return null;
    var chain = around(el);
    return {
      part: partOf(el),
      component: componentOf(chain),
      name: nameOf(el),
      cause: CAUSES[rule] ? ruleBehind(el, CAUSES[rule]) : null,
    };
  }

  /*
   * Gives an element back the style attribute it had, or none. In two steps, or a
   * transition of the page's own brings it back slowly and the next picture shows it
   * half way. The attribute is read before it goes: Chrome leaves an empty one behind
   * where nobody has. Set through cssText, because a strict policy of the page refuses
   * setAttribute.
   */
  function putBack(el, was) {
    el.style.cssText = was || '';
    el.style.setProperty('transition', 'none', 'important');
    void getComputedStyle(el).opacity;
    if (was === null && el.getAttribute('style') !== null) el.removeAttribute('style');
    else if (was !== null) el.style.cssText = was;
  }

  window.__wcagChecks = {
    // Shared with injected-probes.js, which is evaluated after this file.
    util: {
      cssPath: cssPath,
      find: find,
      snippet: snippet,
      describe: describe,
      frames: frames,
      bringToView: bringToView,
      rememberScroll: rememberScroll,
      restoreScroll: restoreScroll,
      putBack: putBack,
      topAt: topAt,
      drawnInside: drawnInside,
      everyElement: everyElement,
      hrefOf: hrefOf,
      linksReached: linksReached,
      onClock: onClock,
      finite: finite,
      isTabStop: isTabStop,
      tabStops: tabStops,
      stayedHidden: stayedHidden,
      hiddenState: hiddenState,
      focusSignature: focusSignature,
      placeOf: placeOf,
      partOf: partOf,
    },
    keyboard: {
      collect: collectTabStops,
      begin: beginProbing,
      end: endProbing,
      focus: focusProbe,
      blur: blurProbe,
      restore: restoreProbe,
      confirm: confirmHidden,
      before: stopBefore,
      at: atProbe,
      kind: kindOfHidden,
      remember: rememberHidden,
      steady: steadyHidden,
      pointerTargets: pointerTargets,
      passedByTab: passedByTab,
    },
    run: function (opts) {
      opts = opts || {};
      var out = [];
      var errors = [];
      function safe(name, fn) {
        try { out.push.apply(out, fn() || []); } catch (e) { errors.push(name + ': ' + (e && e.message)); }
      }
      if (window.innerWidth <= 400) safe('reflow', checkReflow);
      if (opts.isPrimary) {
        safe('overlay', function () { return checkOverlay(opts.overlayVendors); });
        safe('reducedMotion', checkReducedMotion);
        if (opts.includeFlags) {
          safe('positiveTabindex', checkPositiveTabindex);
          safe('changeHandlers', checkChangeHandlers);
          if (opts.focusFlags !== false) safe('focusVisible', function () { return checkFocusVisible(opts.focusLimit); });
        }
      }
      return { checks: out, errors: errors };
    },
  };
})();
