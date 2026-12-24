// Every rule in plain words, for people who own the site and do not write its code.
// Short sentences, no term that has to be looked up. The exact text of the rule,
// the numbers and the code stand under them in the report.

import { AROUND_A_BLOCK, NOT_SEEN, WITHOUT_A_BOX } from './focus-mark.mjs';

const SPEAKS = 'People who use a screen reader';
const KEYS = 'People who use a keyboard';

const MARKUP = [`${SPEAKS} hear something wrong or nothing at all.`, 'Correct the ARIA role or attribute named in the details.'];
const markup = (what) => [what, ...MARKUP];
const picture = (what, fix) => [what, `${SPEAKS} do not know what it shows.`, fix];
const field = (what, fix) => [what, `${SPEAKS} do not know what to enter.`, fix];
const list = (what, fix) => [what, `${SPEAKS} are not told that it is a list, or how long it is.`, fix];
const voice = (what, fix) => [what, 'A screen reader may read it with the voice of another language.', fix];

/** A violation: what is wrong, who it stops, what to do. */
const VERDICTS = {
  // found by looking at the page
  'color-contrast': ['Text does not stand out enough from its background.', 'People with weak sight cannot read it.', 'Move the two colours further apart: make the darker one darker or the lighter one lighter.'],
  'image-alt': picture('Pictures have no description.', 'Say in a few words what the picture shows, or mark it as decoration.'),
  'role-img-alt': picture('A picture drawn by the style sheet or by code has no description.', 'Say in a few words what it shows.'),
  'svg-img-alt': picture('A drawn picture (SVG) has no description.', 'Say in a few words what it shows, or hide it from screen readers if it is decoration.'),
  'object-alt': picture('An embedded object has no description.', 'Say in a few words what it shows.'),
  'area-alt': picture('A clickable part of a picture has no name.', 'Give each part a name that says where it leads.'),
  'aria-meter-name': picture('A gauge has no name.', 'Say what it measures.'),
  'aria-progressbar-name': picture('A progress bar has no name.', 'Say what is in progress.'),
  'input-image-alt': ['A picture used as a button has no name.', `${SPEAKS} do not know what it does.`, 'Name what the button does.'],
  'button-name': ['A button has no name.', `${SPEAKS} hear "button" and do not know what it does.`, 'Give the button a text or a label.'],
  'input-button-name': ['A form button has no name.', `${SPEAKS} hear "button" and do not know what it does.`, 'Give the button a text.'],
  'aria-command-name': ['A button, link or menu item has no name.', `${SPEAKS} do not know what it does.`, 'Give it a text or a label.'],
  'summary-name': ['A heading that opens and closes has no name.', `${SPEAKS} do not know what it opens.`, 'Give it a text.'],
  'link-name': ['A link has no name.', `${SPEAKS} hear "link" and do not know where it leads.`, 'Give the link a text or a label.'],
  'label': field('A form field has no name.', 'Connect a label to the field.'),
  'select-name': field('A choice list has no name.', 'Connect a label to the list.'),
  'aria-input-field-name': field('A field has no name.', 'Give the field a label.'),
  'aria-toggle-field-name': field('A checkbox or switch has no name.', 'Give it a label.'),
  'aria-tab-name': ['A tab has no name.', `${SPEAKS} do not know what it shows.`, 'Give the tab a text.'],
  'aria-tooltip-name': ['A hint box has no text a program can read.', `${SPEAKS} do not get the hint.`, 'Put the hint in the box as text.'],
  'form-field-multiple-labels': ['A field has more than one label.', `${SPEAKS} may hear only one of them.`, 'Leave one label for each field.'],
  'frame-title': ['Something embedded from elsewhere (a map, a video, a form) has no name.', `${SPEAKS} do not know what it is or whether to enter it.`, 'Give the frame a title.'],
  'frame-title-unique': ['Two embedded parts have the same name.', `${SPEAKS} cannot tell them apart.`, 'Give each frame a title of its own.'],
  'target-size': ['Buttons or links are too small and too close together.', 'People whose hands shake press the wrong one.', 'Make them at least 24 by 24 pixels, or leave more room between them.'],
  'link-in-text-block': ['Links in a text differ from it only by colour.', 'People who do not see colours well cannot find them.', 'Underline the links.'],
  'html-has-lang': voice('The page does not say what language it is in.', 'Name the language in the html tag.'),
  'html-lang-valid': voice('The page names a language that does not exist.', 'Correct the language code in the html tag.'),
  'html-xml-lang-mismatch': voice('The page names two different languages for itself.', 'Name the same language in both places.'),
  'valid-lang': voice('A part of the page names a language that does not exist.', 'Correct the language code.'),
  'document-title': ['The page has no title.', 'People cannot tell its tab from the others.', 'Give the page a title.'],
  'bypass': ['There is no quick way past the menu.', `${KEYS} go through the whole menu on every page.`, 'Add a "skip to content" link, headings, or a main part.'],
  'list': list('A list is built wrongly.', 'Put only list items directly in the list.'),
  'listitem': list('A list item stands outside a list.', 'Put the item in a list.'),
  'definition-list': list('A list of terms is built wrongly.', 'Put only terms and their descriptions in it.'),
  'dlitem': list('A term or its description stands outside a list of terms.', 'Put it in a list of terms.'),
  'td-headers-attr': ['A table cell points to a heading that is not there.', `${SPEAKS} hear the value without its heading.`, 'Correct the headers attribute.'],
  'th-has-data-cells': ['A table heading has no cells under it.', `${SPEAKS} hear headings that belong to nothing.`, 'Mark as headings only the cells that head a row or a column.'],
  'meta-viewport': ['The page forbids zooming on a phone.', 'People with weak sight cannot enlarge it.', 'Take the zoom limit out.'],
  'meta-refresh': ['The page reloads or moves on by itself.', 'People who read slowly lose their place.', 'Let the reader decide when to reload.'],
  'video-caption': ['A video has no captions.', 'Deaf people do not know what is said.', 'Add captions.'],
  'no-autoplay-audio': ['Sound starts by itself.', `${SPEAKS} cannot hear it over the sound.`, 'Start the sound only when asked, or add a stop button.'],
  'blink': ['Text blinks.', 'It pulls the eye away, and some people cannot read next to it.', 'Take the blinking out.'],
  'marquee': ['Text runs across the page by itself.', 'People who read slowly cannot keep up.', 'Let the text stand still.'],
  'avoid-inline-spacing': ['The spacing of a text cannot be changed.', 'People with dyslexia who set letters and lines wider cannot do it here.', 'Take !important off the spacing in the style attribute.'],
  'autocomplete-valid': ['A field asks the browser for a kind of data that does not exist.', 'The browser cannot fill the field in for people who find typing hard.', 'Use one of the standard autocomplete words.'],
  'nested-interactive': ['A button or link stands inside another one.', `${SPEAKS} can reach only one of them.`, 'Take them apart.'],
  'scrollable-region-focusable': ['A box that scrolls cannot be scrolled from the keyboard.', `${KEYS} cannot read the end of it.`, 'Let the box take keyboard focus.'],
  'frame-focusable-content': ['An embedded part with links or buttons is closed to the keyboard.', `${KEYS} cannot get in.`, 'Take tabindex="-1" off the frame.'],
  'server-side-image-map': ['A picture reacts to the place where it is clicked, and only the server knows where that leads.', `${KEYS} cannot choose a place.`, 'Use ordinary links.'],
  'aria-hidden-body': ['The whole page is hidden from screen readers.', `${SPEAKS} get an empty page.`, 'Take aria-hidden off the body tag.'],
  'aria-hidden-focus': ['A link or button that can be used is hidden from screen readers.', `${SPEAKS} land on it and hear nothing.`, 'Do not hide it, or take it out of the Tab order as well.'],
  'aria-required-children': markup('A menu, list or table made with ARIA lacks the parts it must have.'),
  'aria-required-parent': markup('An item made with ARIA stands outside the menu, list or table it belongs to.'),
  'aria-allowed-attr': markup('A part of the page carries a marking that does not fit it.'),
  'aria-prohibited-attr': markup('A part of the page carries a marking that is not allowed there.'),
  'aria-conditional-attr': markup('A part of the page carries a marking that contradicts what it is.'),
  'aria-required-attr': markup('A control made with ARIA does not say what state it is in.'),
  'aria-valid-attr': markup('A part of the page carries a marking that does not exist.'),
  'aria-valid-attr-value': markup('A part of the page points to something that is not there.'),
  'aria-roles': markup('A part of the page names a kind of control that does not exist.'),
  'aria-deprecated-role': markup('A part of the page names a kind of control that is no longer in use.'),
  'aria-braille-equivalent': markup('A part of the page has a text for braille only.'),
  'duplicate-id-aria': ['Two parts of the page have the same technical name.', `${SPEAKS} may hear the label of the other one.`, 'Make the names different.'],

  // found by using the page
  'keyboard-trap': ['The keyboard cannot leave one part of the page.', `${KEYS} are stuck there and have to close the page.`, 'Let Tab and Escape lead out of this part.'],
  'link-not-focusable': ['A link cannot be reached with the keyboard.', `${KEYS} cannot open it.`, 'Give the link a box: display: block, inline-block or flex in place of display: contents.'],
  'focus-removed': ['The page takes the keyboard away from a link or button as soon as it lands there.', `${KEYS} cannot press it.`, 'Take out the script that calls blur() when the link gets focus.'],
  'link-name-only-notice': ['Links that all say "opens in a new window" and nothing else.', `${SPEAKS} cannot tell where each one leads.`, 'Describe the picture inside each link: the name of the partner, the service, the page.'],
  'focus-obscured': ['Something that stays on the screen covers the link or button the keyboard is on.', `${KEYS} cannot see where they are.`, 'Leave room at the edge of the page for the bar or panel, or show it inside the page.'],
  'focus-indicator-missing': ['Nothing shows which link or button the keyboard is on.', `${KEYS} get lost on the page.`, 'Bring the outline back in the style sheet.'],
  'tab-stop-hidden': ['The keyboard stops on something, and nothing on the screen shows it.', `${KEYS} press Tab and nothing seems to happen.`, 'A box, switch or button drawn in place of a hidden field: leave the field in the Tab order and put an outline on what is drawn (input:focus-visible + span). A skip link: let it come into view when it gets the focus. Links of a closed menu: take them out of the Tab order while it is closed.'],
  'focus-changes-context': ['Another page opens as soon as the keyboard lands on something.', `${KEYS} are sent away without asking for it.`, 'Act when it is pressed, not when it is reached.'],
  'reflow-horizontal-overflow': ['With strong zoom the page has to be moved sideways to read a line.', 'People who enlarge the page have to go back and forth for every line.', 'Let the wide part become narrower on small screens.'],
  'reflow-content-cut': ['With strong zoom the ends of lines are cut off.', 'People who enlarge the page cannot read them.', 'Let the wide part become narrower on small screens. Hiding what is too wide does not help.'],
  'text-spacing-clipped': ['Text is cut off when letters and lines are set wider.', 'People with dyslexia who set the text wider lose a part of it.', 'Let the box around the text grow with it: no fixed height or width together with overflow: hidden, and let long lines wrap.'],
  'text-cut-off': ['On a narrow screen words are cut off in the middle.', 'People who enlarge the page cannot read them.', 'Let the columns stand under each other when there is no room for them.'],
  'page-language-wrong': voice('The page says it is in another language than it is.', 'Name the right language in the html tag.'),
  'title-is-placeholder': ['The page still has the title of an empty template.', 'People cannot tell its tab from the others.', 'Give the page a title that says what is on it.'],
  'alt-is-file-name': picture('The description of a picture is the name of its file.', 'Say in a few words what the picture shows.'),
  'dark-theme-contrast': ['In the dark theme, text does not stand out enough from its background.', 'People with weak sight who set their computer to dark cannot read it.', 'Move the two colours of the dark theme further apart: 4.5:1, or 3:1 for large text.'],
  'state-contrast': ['The words on a button or link fade when the pointer or the keyboard is on it.', 'People with weak sight lose the words at the moment they want to press.', 'Give the colours for the pointer and for focus the same distance as the ones at rest: 4.5:1, or 3:1 for large text.'],
  'focus-mark-faint': ['The mark that shows where the keyboard is can hardly be seen.', 'People with weak sight who use the keyboard lose their place on the page.', 'Give the mark a colour that stands out by 3:1 from what is around it, for example a dark ring with a light one next to it.'],
  'orientation-locked': ['The page stays on its side when the phone is turned.', 'People whose phone or tablet is fixed to a wheelchair cannot read it.', 'Let the page follow the screen.'],
};

/** An item for review: what to look at, and what makes it a failure. */
const QUESTIONS = {
  'color-contrast': ['Text that may not stand out enough from its background.', 'Look at the picture. It is a failure if the text is hard to read at its palest place: below 4.5:1, or 3:1 for large text.'],
  'video-caption': ['A video that may have no captions.', 'Play it with the sound on. It is a failure if people speak and there are no captions.'],
  'duplicate-id-aria': ['Two parts of the page have the same technical name.', 'Listen to the control with a screen reader, or read its name in the developer tools. It is a failure if it has the wrong name.'],
  'aria-hidden-focus': ['Something hidden from screen readers that may take keyboard focus.', 'Press Tab until you are past it. It is a failure if focus stops on it.'],
  'aria-valid-attr-value': ['A control that points to something that is not on the page now.', 'Use the control. It is a failure if the part it points to does not appear.'],
  'aria-prohibited-attr': ['A label on something that cannot have one.', 'It is a failure if the label says anything that is not also on the page as text.'],
  'form-field-multiple-labels': ['A field with more than one label.', 'It is a failure if a screen reader leaves out a label that is needed.'],
  'link-in-text-block': ['Links that may differ from the text around them only by colour.', 'Look at the page without colours. It is a failure if you cannot find the links.'],
  'label-content-name-mismatch': ['A control whose name for programs differs from the text on it.', 'It is a failure if the words you see are not in the name: people who speak to the computer say what they see.'],
  'p-as-heading': ['Text that looks like a heading and is not marked as one.', 'It is a failure if it is the title of what follows.'],
  'table-fake-caption': ['A table whose first row looks like its title.', 'It is a failure if that row names the whole table.'],
  'td-has-header': ['Table cells without a heading.', 'It is a failure if the table holds data and a cell cannot be understood without its row or column.'],
  'bypass': ['There may be no quick way past the menu.', 'Press Tab once. It is a failure if there is no skip link, no headings and no main part.'],
  'target-size': ['Buttons or links that may be too small and too close together.', 'It is a failure if a circle of 24 pixels around one of them touches the next. A link in a sentence is exempt, and so is a button when another one on the page does the same.'],

  'character-key-shortcut': ['A single letter or symbol key may set something off.', 'Click an empty place on the page and press the key named below. It is a failure if something happens and there is no way to turn it off or to choose another key.'],
  'link-text-says-nothing': ['A link whose words do not say where it leads.', 'Read it together with the sentence, list item or heading it belongs to. It is a failure if you still cannot tell where it leads.'],
  'text-only-in-picture': ['Words in a picture that its description leaves out.', 'Read the picture, then its description. It is a failure if words that matter are in the picture only. Where real text could look the same it is one even if the description has every word.'],
  'text-in-decorative-picture': ['Words in a picture that is marked as decoration.', 'It is a failure if they say something the page does not say as text.'],
  'silent-video': ['A video without sound.', 'It is a failure if it shows something a visitor needs and the page does not say it in words.'],

  'focus-obscured-unconfirmed': ['A bar or panel lies over the link or button the keyboard is on, and little of it can be made out.', 'Press Tab to the end of the page and Shift+Tab back up. It is a failure if you cannot tell where the keyboard is while it is under the bar.'],
  'focus-indicator-unconfirmed': ['Links or buttons that may not show where the keyboard is.', 'Press Tab until you are on each. It is a failure if you cannot tell.'],
  'dark-theme-contrast-unconfirmed': ['In the dark theme, text may not stand out enough from its background.', 'Set your computer to dark and look at the page. It is a failure if the text is hard to read at its palest place: below 4.5:1, or 3:1 for large text.'],
  'state-contrast-unconfirmed': ['The words on a button or link may fade under the pointer or with keyboard focus.', 'Put the pointer on it, then press Tab until you are on it. It is a failure if the words are harder to read than 4.5:1, or 3:1 for large text.'],
  'focus-mark-faint-unconfirmed': ['The mark that shows where the keyboard is may be hard to see.', 'Press Tab until you are on it. It is a failure if the mark is as pale as what lies around it: below 3:1.'],
  'focus-mark-cut': ['Hardly anything shows where the keyboard is.', 'Press Tab until you are on it. It is a failure if you cannot tell.'],
  'focus-no-visible-change': ['Links or buttons that may not show where the keyboard is.', 'Press Tab until you are on each. It is a failure if you cannot tell.'],
  'tab-stop-hidden-unconfirmed': ['The keyboard may stop on things that cannot be seen.', 'Press Tab and count. It is a failure if a press leads nowhere you can see.'],
  'tab-stop-hidden-not-looked-at': ['Hidden links or buttons that the scan had no time for.', 'Press Tab from the first one named below. It is a failure if a press leads nowhere you can see.'],
  'focus-held-by-overlay': ['A panel keeps the keyboard inside.', 'It is a failure if nothing in the panel closes it from the keyboard.'],
  'focus-loop': ['The keyboard goes round in one part of the page.', 'Press Tab until you are through. It is a failure if the rest of the page cannot be reached.'],
  'embedded-pdf': ['A PDF is shown inside the page, and nothing in it was checked.', 'Check it with a PDF checker, or offer the same content as a web page.'],
  'focus-stuck-in-embedded-content': ['The keyboard did not come out of something embedded.', 'Press Tab until you are through. It is a failure if there is no way out.'],
  'positive-tabindex': ['The keyboard is sent through the page in an order set by hand.', 'Press Tab through the page. It is a failure if the order makes no sense.'],
  'control-not-focusable': ['A link, a button or a field that the Tab key passes by.', 'Do without the mouse what it does. It is a failure if there is no way.'],
  'pointer-target-not-focusable': ['Something that looks clickable cannot be reached from the keyboard.', 'Click it. It is a failure if something happens and no link or button does the same.'],
  'hover-content': ['A panel that appears under the pointer.', 'It is a failure if Escape does not close it while it covers something, if it goes away before the pointer is on it, or if the keyboard cannot open it.'],
  'change-may-switch-context': ['Choosing a value may load another page.', 'Choose a value with the arrow keys. It is a failure if the page changes and nothing said it would.'],
  'auto-motion': ['Something moves by itself for more than five seconds.', 'It is a failure if there is no way to stop it, from the keyboard too.'],
  'orientation-content-replaced': ['The page may show something else when the phone is turned.', 'Turn the phone. It is a failure if the page only asks you to turn it back.'],
  'text-spacing-clipped-unconfirmed': ['Text that may be cut off when letters and lines are set wider.', 'Set the spacing and reload the page. It is a failure if text is still cut off.'],
  'text-spacing-truncated': ['Text that ends in dots when letters and lines are set wider.', 'It is a failure if the whole text cannot be read anywhere.'],
  'reflow-horizontal-overflow': ['On a narrow screen the page can be moved sideways.', 'Open it in a window 320 pixels wide. It is a failure if you have to move sideways to read a line. Maps and tables of data may be wider.'],
  'reflow-scroll-container': ['On a narrow screen lines of text are wider than the box they scroll in.', 'Open the page in a window 320 pixels wide. It is a failure if ordinary text has to be moved sideways to read a line. Maps and tables of data may be wider.'],
  'reflow-content-cut': ['On a narrow screen something is cut off at the edge.', 'Open it in a window of the width named below. It is a failure if words or a button are missing.'],
  'text-cut-off': ['Words that are cut off in the middle.', 'Open the page at the width named below. It is a failure if words are missing that stand nowhere else.'],
  'text-box-cut-off': ['Text that sticks out of its box and is hidden there.', 'Open the page at the width named below. The next slide of a slider looks like this and is fine. Anything else is lost text and a failure.'],
  'title-says-little': ['The page has a title that says little.', 'It is a failure if people cannot tell its tab from the tabs of other sites.'],
  'looks-like-heading': ['Text that looks like a heading and is not marked as one.', 'It is a failure if it is the title of what follows.'],
  'icon-alt-beside-text': ['A picture next to words, with a description of its own.', 'Read both aloud, one after the other. It is a failure if the picture is decoration and its description is only in the way.'],
  'placeholder-is-only-label': ['A field whose only label is the grey text inside it.', 'It is a failure if nothing says what to enter once you have started typing.'],
  'choice-group-without-name': ['A group of choices without a question.', 'It is a failure if the choices cannot be understood without the words above them.'],
  'passage-language-not-marked': ['A part of the page is in another language.', 'It is a failure if it is more than a name or a set phrase: a screen reader reads it with the wrong voice.'],
  'alt-is-filler': ['A picture described by a word like "image" or "bullet".', 'It is a failure if the picture is only decoration, or if it shows something the word does not say.'],
  'hover-only-content': ['Something that comes up only under the pointer.', 'Try to get it with the keyboard. It is a failure if you cannot and it is nowhere else on the page.'],
  'navigation-order-differs': ['The menu has another order on another page.', 'Open both pages. It is a failure if links that are on both stand in another order and the visitor did not change it.'],
  'link-name-differs': ['The same link has another name on another page.', 'Open both pages. It is a failure if the two names sound like two different things.'],
  'help-placement-differs': ['Contact or help stands in another place on another page.', 'Open both pages. It is a failure if it is before the content on one and after it on the other.'],
};

// Where bringing the outline back in the style sheet of the link would change nothing.
const NOT_DRAWN = {
  [AROUND_A_BLOCK]: 'Give the link display: inline-block or block. The style sheet marks it, but Chrome draws no outline, shadow or ground around a block in an inline link.',
  [WITHOUT_A_BOX]: 'Draw the outline on what the link holds: on its picture, or on the ::after that spreads it over the card (a:focus-visible::after). The link itself has no box, and Chrome draws nothing around that.',
  [NOT_SEEN]: 'Change the colour of the outline, or give it room. There is one, but it has the colour of what lies under it, or something cuts it off or covers it.',
};

/**
 * What to say about a finding. A rule nobody has put into plain words keeps the
 * sentence the check wrote itself.
 */
export function plainWords(finding, isVerdict) {
  const [what, who, fix] = (isVerdict && VERDICTS[finding.id]) || [finding.message];
  const byCookies = finding.id === 'focus-obscured' && finding.cause?.startsWith('the cookie panel');
  if (isVerdict) {
    return {
      what: byCookies ? 'The cookie panel covers the link or button the keyboard is on.' : what,
      who: who ?? null,
      fix: (finding.id === 'focus-indicator-missing' && NOT_DRAWN[finding.cause]) || (fix ?? null),
    };
  }
  const [question, failsWhen] = QUESTIONS[finding.id] ?? [VERDICTS[finding.id]?.[0] ?? finding.message];
  return { what: question, failsWhen: failsWhen ?? 'The check could not decide. Look at the place and settle it by hand.' };
}

export const spelledOut = { verdicts: Object.keys(VERDICTS), questions: Object.keys(QUESTIONS) };
