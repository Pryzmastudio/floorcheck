# What floorcheck checks, and what it cannot see

Read this when you have to judge an entry of the report, or to answer the question "did the scan look at X?".

Contents: [was this the page](#was-this-the-page) · [axe-core and how it is run](#axe-core-and-how-it-is-run) · [contrast](#contrast) · [keyboard](#keyboard) · [content](#content) · [widths, spacing, turning the screen](#widths-spacing-turning-the-screen) · [movement, pointer, controls](#movement-pointer-controls) · [from page to page](#from-page-to-page) · [limits of time and number](#limits-of-time-and-number) · [what no check looks at](#what-no-check-looks-at)

Two rules hold for every check:

- **A violation needs no judgement.** Where a person could see it differently, or the pictures do not settle it, the entry is for review.
- **What was not looked at is said.** "What was looked at" at the end of `findings.md` says it for each page. A check that broke off is an entry of its own, `extra-check-error`.

`quick` runs everything below except where it says *full*.

## Was this the page

A server that turns a robot away still sends HTML, and an error page has few violations. So floorcheck asks first whether this is the page that was asked for.

- **Refused**: an HTTP error, a bot check, a sign-in page on another host, a file that is no web page, a page that forbids every script, a notice that the site is being repaired or not open yet, an empty page, a page the browser cannot draw because a style sheet it waits for does not come within `--timeout`, a page whose scripts never let go (given up after a minute of silence, at the latest after four). The address counts as not scanned, exit code 2. It never tries to get past a refusal and never changes how the browser introduces itself. `--allow-error-pages` scans what came back all the same, for example an error page on purpose.
- **Doubt**: a page was scanned, but something speaks against it being the right one, or the whole of it. The findings stand, the doubt is printed above them, and without violations the exit code is 3. What raises one:
  - the address led to another site, to a sign-in page or to the first page, or the title says "not found";
  - an open dialog takes the page out of reach (where a consent tool opens it, `--block` and the host of that tool shows the page without it), or most of the text is transparent or hidden from screen readers;
  - there is next to no text (fewer than 300 characters, and fewer than three links, buttons or fields), or nothing between header and footer;
  - it is XHTML with a mistake in it, and the browser shows nothing of what comes after;
  - a style sheet or an embedded page did not come, whoever sends it and also where `--block` held it back, or a script or data of the site itself. What another site does not send raises none, an advertisement for example, and neither does a counter of visits;
  - the page was loaded again, changed its address, or its main part grew while it was being checked;
  - it is too long to be scrolled to its end, or grew all the while;
  - Tab was pressed again and again and reached nothing, though there is something to reach;
  - a rule of axe broke off.

The page is given up to 20 seconds to load and 10 more for its content and its data to come. Then the wheel is turned once, upwards: plug-ins that make a page faster hold its scripts back until the visitor first moves. The page is scrolled to the end once (the window, or the large box inside a window that stands still), and what `content-visibility` and closed shadow roots hold back is opened for the scan, not for the page. A question that a script asks in a box of the browser is answered with Cancel.

## axe-core and how it is run

Tags: WCAG 2.0, 2.1 and 2.2, A and AA. What axe decides is a violation, what it calls `incomplete` is for review, its best practices are advice. Seven things are changed:

- **Experimental rules** for A and AA criteria run too, and their hits are for review, never violations. So are those of `label-content-name-mismatch`, which axe no longer calls experimental.
- **A question that the page answers** is dropped: where `aria-controls` leads, when the part it names is there; a second label for a field, when the browser gives the field only one; a "heading" without a word in it, such as a price.
- **Small links that are there twice.** 2.5.8 exempts a small target when another control on the page does the same and is no failure itself. So `target-size` passes over the links of a footer when the menu holds the same addresses, in view, within reach of the pointer and not too small as well. When the other link is in a closed menu, the small one is for review. Links to `#` or to a script are not matched, nor are two that lie in different embedded pages or components.
- **A slide on its way out.** A carousel marks a slide as hidden a moment before it takes the links out of it. What `aria-hidden-focus` finds counts when it is still there a second and a half later. A slide that was hidden in the meantime gets the same second look.
- **An open dialog that is none.** Three rules (`aria-hidden-focus`, `page-has-heading-one`, `landmark-one-main`) say less while axe believes that a dialog is open, and it believes so at any `role="dialog"` or large layer: a cookie bar is enough. Where nothing modal is open, they are asked again.
- **A rule that breaks off** on one element loses all its other results, and axe hides that among the items to look at. The report says it as a doubt: nothing this rule looks at was checked.
- **`video-caption`** asks about every video without a track. In *full*, one that nobody can hear (muted, no controls, no button for sound) moves to `silent-video` (1.2.1, review): does it show anything the text does not say?

On a site with the Google Translate widget, Google sometimes lays a bar of its own over the page for a browser from another country (`iframe.skiptranslate`). What is found in it, or covered by it, says nothing about the site: `--block translate.google.com` shows the page without it.

Frames are scanned with the page. What is found inside a map or a video of another company is listed and named as such, and does not alone lead to exit code 1.

## Contrast

Every contrast entry has been measured a second time, whatever axe said, in two ways:

1. from the computed styles, with opacity and see-through layers mixed in;
2. from the screen: the text is brought into view and photographed as it is, without its letters, and with its letters in a colour that stands out. The difference shows which points are letter and which are ground. Letters that come out paler than their colour are photographed once more with a heavy line around them: thin ones then have their full colour, those that lie under something see-through do not. What stands in the window when the page opens is photographed before anything is scrolled, because many a header changes its colours then.

| Result | Bucket |
|---|---|
| Both fail | violation, with the measured ratio and the two colours |
| Both pass | cleared: listed at the end of the report for the record, not a finding |
| The styles cannot name the ground, because a picture, a gradient or a box beside the text lies behind it, or because the words are part of a drawing | the screen decides. Too weak over every part of the text: violation. Strong enough over every part: cleared |
| axe reported it, the styles agree, and the screen cannot be read there | violation, marked `method: computed styles` |
| Only a part of the ground is too close, the letters are paler on the screen than their colour, the two ways disagree, or neither can decide | review, with every number |
| Too weak, but there is no letter and no digit in it: a tick, a star, an arrow | review. 1.4.3 is about words. A sign needs 3:1 (1.4.11) where it tells something that no words beside it say |

This holds for axe's violations and for its `incomplete` items alike, so an undecided contrast of axe can become a violation or be cleared here. It is the only kind of `incomplete` that can. The field `verification` in `findings.json` holds both measurements.

- **`color-contrast`** (1.4.3). Besides what axe names, three things are measured that axe passes over or takes for something else: the grey hint in an empty field, the end of a line that runs out of the box behind it, and words that pass over a picture which stays while the page scrolls.
- **`state-contrast`** (1.4.3, *full*, first width). The words of links and buttons under the pointer and with keyboard focus. One of each kind is measured, first by asking the browser to style it that way, then with the real pointer or real focus. A control that shows only a sign or a picture is not. Nothing is pressed. `state-contrast-unconfirmed`: too weak in part only, or the pointer could not get there.
- **`dark-theme-contrast`** (1.4.3, *full*, first width). If the page answers to a visitor who has set the computer to dark, its text is measured once more in those colours. Only what is new there is listed. A theme that has to be switched on with a button of the page is not seen. `dark-theme-contrast-unconfirmed`: could not be settled.

Limits:

- Of text over a photo or a gradient the note says how much lies on a part that is too close, and between which two ratios it runs.
- Text with a shadow, an outline, a gradient fill, a blend mode or a filter is never a violation here, only cleared or for review. A shadow can make weak text readable, and no ratio says so.
- Text that fades or comes up as one scrolls counts as it is where one sees it best: as the page opens, at the lower edge of the window, or past the middle of it.
- `method: computed styles` alone means that the screen could not be read there. The number is right for the styles, nobody has looked.
- Colours of visited links cannot be read: browsers hide them from scripts.
- The name in a logo is exempt from 1.4.3. One that is drawn (SVG) is for review where it looks like a logo: by its class, or because it leads to the first page. One that is written cannot be told from other words: take such an entry out by hand.
- A header that changes its colours when the page is scrolled is measured as the page opens. Look at its other state by hand.
- Words that pass over a picture which stays while the page scrolls (`background-attachment: fixed`, a fixed photo behind the page) are measured at more than one height of the window. Where one says enough and another too little, the entry is for review.
- What is behind a click (menus, panels, the next step of a form) is not measured.
- Neither is what a box with `overflow: hidden` cuts off as the page opens, because axe-core takes it for hidden: the text below the window in an app that keeps the window still and scrolls a box inside it. No finding says so.
- A cookie bar, a sticky header or the dark sheet of an open question over the text is made see-through for the picture. The record names it in `layersHiddenForCapture`.

## Keyboard

One walk with real Tab presses, forward until focus comes round and back with Shift+Tab, at every width. The report says how far it came.

| Entry | Criterion | When |
|---|---|---|
| `keyboard-trap` | 2.1.2 | violation: Tab goes round in one part, and neither Shift+Tab nor Escape leads out. A real dialog may hold focus and is not reported; the walk then says that it saw nothing behind it. A table that Tab crosses cell by cell is no trap. |
| `focus-held-by-overlay`, `focus-loop`, `focus-stuck-in-embedded-content` | 2.1.2 | review: the same without proof |
| `focus-removed` | 2.1.1 | violation: a script takes focus away the moment an element gets it, twice |
| `focus-obscured` | 2.4.11 | violation: the element lies wholly under a bar or panel that stays on the screen. Proven by pictures: with the layer in place, taking the element out changes nothing that could be seen; without the layer it is there. A strip of its focus ring beside the layer does not help: the ring is no part of the element. The element is what a person sees of it: the card a link is spread over, the label of a hidden check box, the frame around a text field, the picture in a link. It has to last for a second and a half: a header shrinks after the scroll, and a menu shuts a moment after the focus has left it. A cookie panel counts. |
| `focus-obscured-unconfirmed` | 2.4.11 | review: the same, but something of the element comes through the layer or sticks out beside it, and that reaches less than 3:1. That is not entirely hidden, but the mark of focus has to be visible (2.4.7) and to reach 3:1 with the layer over it (1.4.11). |
| `focus-indicator-missing` | 2.4.7 | violation: the window looks the same with focus on the element and without it, and the element itself can be seen. Fewer than 40 points that all change by less than a tenth do not count: the browser draws the edge of a letter anew a shade paler now and then. Then two neighbours are compared, with focus on the one and on the other: if the window stays the same, nothing tells which of them has it. That finds the links of a menu in which only the item that opens it is marked, and it works in menus that close when focus leaves them, at once or within a second, taken away, put out of sight or folded up step by step. What moves by itself, a film or a line that types itself, is left out of both comparisons. Two links to one address are not compared, nor is a card with the link in it. Where a bar or panel lies over a part of the element, it is compared once more with that out of the picture: if a mark shows then, nothing is said, and the report counts the element among those that something lay over. A mark that a script draws late, leaves behind, gives back at once or lets pulse is looked for before anything is said. An inline link with a block in it (a card, a picture with `display: block`) gets no outline from Chrome, whatever the style sheet asks for: the entry says so, and the link needs `display: inline-block` or `block`. Nor does a link without a box of its own, an empty one that its `::after` spreads over a card or one around a picture that is placed: there the outline belongs on what the link holds. Text and date fields are not judged: the caret, or the part of the date that Chrome lights up, is a mark. |
| `focus-mark-faint` | 1.4.11 | violation: something shows where focus is, and no part of it reaches 3:1 against what was there before or against the page beside it. An outline is judged by what lies under it, on a picture too, and a new background by its own colour, not by the letters on it. The ring a browser draws by itself is exempt, one whose colour the site has chosen is not. |
| `focus-mark-cut` | 2.4.7 | review: of the mark next to nothing is painted, usually because a box with `overflow: hidden` cuts it off. Or because the link is inline and holds a block: a ring made of a shadow is then a dot at either end of it |
| `focus-indicator-unconfirmed`, `focus-mark-faint-unconfirmed` | | review: something around the element never rests (a film behind it, a belt it moves with), something else changes at the same moment, something further away changes with it, the element has moved away since the key, it fills the window and a ring around it lies outside, a small part of the mark does reach 3:1, or the mark lies on a picture and is no outline |
| `focus-changes-context` | 3.2.1 | violation: focus alone loads a page or opens a window, twice. The loads are stopped. |
| `tab-stop-hidden` | 2.4.7 | violation: an element in the Tab order that cannot be seen while it has focus. Skip links, menus that open on focus and custom checkboxes change the picture and are not reported; each kind gets a second, slower look, and one with a real Tab from the stop before it. |
| `tab-stop-hidden-unconfirmed`, `tab-stop-hidden-not-looked-at` | 2.4.7 | review: no time for the second look, or the page moved; no time for a look at all |
| `link-not-focusable` | 2.1.1 | violation: a link with `display: contents`. What it holds is seen and can be clicked, the link itself has no box, and Chrome gives it no focus (tried on each). Only where no other link on the page leads to the same address. Where one does but for `www`, a slash at the end or a tracking tag, the entry is for review. |
| `control-not-focusable` | 2.1.1 | review: a button with `display: contents`, or a link, button or field in plain view with `tabindex="-1"`. Left out: a link whose address Tab reaches elsewhere, parts of a menu, a row of tabs or another widget the arrow keys lead through, whatever is `aria-hidden`, `inert` or disabled |
| `pointer-target-not-focusable` | 2.1.1 | review: looks clickable or has the role of a control, and Tab stops neither at it nor at anything in it or around it. In *full* the click handlers are read: the note names the script, and a card is dropped when Tab reaches a link to the same address. |
| `positive-tabindex` | 2.4.3 | review, *full* |
| `character-key-shortcut` | 2.1.4 | review, *full*: a script listens on the whole page for a single letter, digit or symbol |

Focus marks are looked at at the first width, in *full* at every width. One of each kind is measured. With `--no-probes` there is no walk: `focus-no-visible-change` (review, *full*) then goes by the styles alone and is wrong about rings drawn by a pseudo-element.

Limits:

- The walk is the Tab order of Chrome in the state the page loads in. Safari leaves links out unless the visitor changes a setting.
- Elements inside frames count as stops. Whether something shows the focus there and whether a layer covers it is not looked at; the report says how many there are.
- A partly covered element (2.4.12, AAA) is not reported.
- Which links end up under a header depends on where the page comes to stand. On pages that scroll smoothly, or whose header leaves and comes back, the walk waits and goes back, so that it meets what a person meets. On a page that changes its height by itself, a carousel with slides of different heights for one, the list of covered links can differ from run to run.
- `tab-stop-hidden` waits a second and a half. A control that comes later than that, or only after some other action, reads as hidden. Rare: press Tab once to a floating button or a chat launcher before you report it.
- `keyboard-trap` cannot know a way out that the page explains in words. Read them before you report the entry.
- A faint mark is judged at its best point. A ring that is good on one side and lost on the other passes here.

## Content

| Entry | Criterion | When |
|---|---|---|
| `page-language-wrong` | 3.1.1 | violation: the text is in another language than the page says. Read from the small words of the text (the, and, for), and only when there are enough of them. |
| `passage-language-not-marked` | 3.1.2 | review, *full* |
| `title-is-placeholder` / `title-says-little` | 2.4.2 | violation / review, *full* |
| `alt-is-file-name` / `alt-is-filler` | 1.1.1 | violation / review, *full*. A name with capitals that the file does not have (`COVID-19` for `covid-19.png`) was written by somebody and is not listed. |
| `link-name-only-notice` | 2.4.4 | violation, *full*: two or more links side by side that all say only "opens in a new window" and lead to different places |
| `link-text-says-nothing` | 2.4.4 | review, *full*: "Read more" with nothing in the code around it that says what about |
| `looks-like-heading`, `choice-group-without-name` | 1.3.1 | review, *full* |
| `placeholder-is-only-label` | 3.3.2 | review, *full* |
| `icon-alt-beside-text` | 1.1.1 | review, *full* |
| `text-in-decorative-picture`, `text-only-in-picture` | 1.1.1, 1.4.5 | review, *full*: words in pictures, read by the recogniser of macOS on this computer. On other systems the report says that this did not run. |
| `label-content-name-mismatch` | 2.5.3 | review: axe's rule, read a second time so that a card named by its title is not listed |
| `silent-video` | 1.2.1 | review, *full* |
| `embedded-pdf` | none | review: a PDF is shown inside the page, and nothing in it was checked |

## Widths, spacing, turning the screen

| Entry | Criterion | When |
|---|---|---|
| `reflow-horizontal-overflow` | 1.4.10 | violation at 320 px when text or a control runs past the edge or lies wholly beyond it (a link that holds only a picture counts as a control); review for tables of data, maps, other pictures, code and formulas, and at 390 px |
| `reflow-content-cut` | 1.4.10 | violation at 320 px: a line begins in the window, ends past its edge, and the page cannot be moved sideways; review: anything else that is cut at the edge |
| `reflow-scroll-container` | 1.4.10 | review at 320 px: a line of text is wider than the box it scrolls in, so that it has to be moved there and back for each line. A row of cards or tabs is not listed, nor is a table of data, code or a formula. |
| `text-cut-off` / `text-box-cut-off` | 1.4.10 | violation up to 400 px wide: words cut in the middle / review, *full*: text sticks out of a box that hides it, sideways or below its lower edge. The next slide of a slider can look like this too. A box that shows none of its text is closed and not listed. |
| `text-spacing-clipped` | 1.4.12 | violation: text that was whole is cut off with the four spacings of the criterion, twice, and whole again without them |
| `text-spacing-truncated`, `text-spacing-clipped-unconfirmed` | 1.4.12 | review: cut by dots, by a line limit, or by a box that cut off other text before, as one with "Show more" does; or by a box whose size a script writes, which may follow later |
| `orientation-locked` | 1.3.4 | violation: page or main box turned by a quarter in one position of the screen only, so that its words lie on their side |
| `orientation-content-replaced` | 1.3.4 | review: in one position the content is covered or gone |

320 px is a desktop browser with a narrow window, which is what 400% zoom gives, and no phone. Text that runs over its neighbour without being cut is not seen. The element a spacing entry names is the one that cuts, which can be as large as `main`: the note quotes the text. Zoom to 200% (1.4.4) is not tried.

## Movement, pointer, controls

| Entry | Criterion | When |
|---|---|---|
| `auto-motion` | 2.2.2 | review, *full*, first width: sliders, tickers, endless animations, moving pictures, canvas, videos without controls. Watched from the first moment, before anything else touches the page. The note says whether a button for pause stands near. |
| `reduced-motion-not-respected` | none | advice |
| `hover-content` | 1.4.13 | review, *full*, first width: a panel comes up under the pointer; Escape does not close it, or it goes away before the pointer is on it |
| `hover-only-content` | 2.1.1 | review, *full*, first width: a panel comes up under the pointer and neither focus nor a button brings it. Dropped when a key handler of the page opens it. |
| `change-may-switch-context` | 3.2.2 | review, *full*: read from the code, nothing is changed |
| `accessibility-overlay-detected`, `accessibility-overlay-mentioned` | none | context: a widget that promises accessibility runs here, or is only named. Such a widget is no proof of conformance, and it can change how the page reads to the scan. |

Not seen: movement inside frames of other sites, sliders that change less often than about every eight seconds, hints that a script library builds on the fly.

## From page to page

*full*: two other pages of the site, taken from its own menu, are opened and read, not scanned (`--sample-pages`). Links that sign out, delete, empty or download something are left alone. All three entries are for review: `navigation-order-differs` (3.2.3), `link-name-differs` (3.2.4), `help-placement-differs` (3.2.6). Blocks are matched by the addresses they share, so a site whose menu changes from section to section is not compared at all. On a site made with a content system these are usually empty, and the report names the pages that were compared.

## Limits of time and number

What goes past a limit is said in the report.

| What | Limit for one page at one width |
|---|---|
| Contrast measurements | 400 texts, 90 seconds. The rest is marked "Re-measurement did not run": treat it as unverified. |
| Walk with Tab | half as many presses again as there are stops, and 80, but not more than 700; 3 minutes forward, 80 seconds back. On top of that a minute in each direction for what a layer covers, 80 pairs of neighbours and 300 pictures for them. |
| Missing marks / marks that are measured | 60 / 80 elements |
| Hidden stops | 400 elements, 60 seconds, 40 more for second looks |
| Contrast under the pointer and with focus | 60 kinds of controls, 24 measured, 45 seconds |
| Panels under the pointer | 4 menus, 2 things with a hint, 4 places the style sheet names. The report says out of how many. |
| Things that move | watched for 8 seconds, and for up to 16 when something has changed once |
| Places listed for one check | 8 to 20, for violations in the content 60. The entry says how many there are. |
| Words in pictures | 40 pictures |
| Pictures in the report | 8 for a rule |

A page takes a minute or two in `quick` and one to six minutes in `full`. Several addresses run faster with `--concurrency`, but one site should be read one page after another. What is done is written down after every address, so a run that was stopped keeps it: the row "Finished" in the report tells, and the record is called `findings.partial.json` until the run has ended. On a computer that is busy with other work, walks end early and pages count as moving: results of such a run say less.

## What no check looks at

These are for a person, always: what a screen reader really says · whether a description, a heading or an error message is any good · captions and audio description · the order in which content is read · forms after they are sent (3.3.1, 3.3.3, 3.3.4, 3.3.7) and signing in (3.3.8) · time limits set by a script · dragging and gestures · status messages (4.1.3) · everything behind a click · PDF and Word files. The table of all 55 criteria in a `full` report says for each one what the scan looked at and what is left.
