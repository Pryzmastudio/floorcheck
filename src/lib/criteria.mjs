// The 55 level A and AA success criteria of WCAG 2.2: number, name, level, the
// version that introduced it, and the name of its page in "Understanding WCAG".
//
// Taken from the machine-readable copy W3C publishes (wcag.json), not typed by
// hand. 4.1.1 Parsing is not here: WCAG 2.2 removed it.

const ROWS = [
  ['1.1.1', 'Non-text Content', 'A', '2.0', 'non-text-content'],
  ['1.2.1', 'Audio-only and Video-only (Prerecorded)', 'A', '2.0', 'audio-only-and-video-only-prerecorded'],
  ['1.2.2', 'Captions (Prerecorded)', 'A', '2.0', 'captions-prerecorded'],
  ['1.2.3', 'Audio Description or Media Alternative (Prerecorded)', 'A', '2.0', 'audio-description-or-media-alternative-prerecorded'],
  ['1.2.4', 'Captions (Live)', 'AA', '2.0', 'captions-live'],
  ['1.2.5', 'Audio Description (Prerecorded)', 'AA', '2.0', 'audio-description-prerecorded'],
  ['1.3.1', 'Info and Relationships', 'A', '2.0', 'info-and-relationships'],
  ['1.3.2', 'Meaningful Sequence', 'A', '2.0', 'meaningful-sequence'],
  ['1.3.3', 'Sensory Characteristics', 'A', '2.0', 'sensory-characteristics'],
  ['1.3.4', 'Orientation', 'AA', '2.1', 'orientation'],
  ['1.3.5', 'Identify Input Purpose', 'AA', '2.1', 'identify-input-purpose'],
  ['1.4.1', 'Use of Color', 'A', '2.0', 'use-of-color'],
  ['1.4.2', 'Audio Control', 'A', '2.0', 'audio-control'],
  ['1.4.3', 'Contrast (Minimum)', 'AA', '2.0', 'contrast-minimum'],
  ['1.4.4', 'Resize Text', 'AA', '2.0', 'resize-text'],
  ['1.4.5', 'Images of Text', 'AA', '2.0', 'images-of-text'],
  ['1.4.10', 'Reflow', 'AA', '2.1', 'reflow'],
  ['1.4.11', 'Non-text Contrast', 'AA', '2.1', 'non-text-contrast'],
  ['1.4.12', 'Text Spacing', 'AA', '2.1', 'text-spacing'],
  ['1.4.13', 'Content on Hover or Focus', 'AA', '2.1', 'content-on-hover-or-focus'],
  ['2.1.1', 'Keyboard', 'A', '2.0', 'keyboard'],
  ['2.1.2', 'No Keyboard Trap', 'A', '2.0', 'no-keyboard-trap'],
  ['2.1.4', 'Character Key Shortcuts', 'A', '2.1', 'character-key-shortcuts'],
  ['2.2.1', 'Timing Adjustable', 'A', '2.0', 'timing-adjustable'],
  ['2.2.2', 'Pause, Stop, Hide', 'A', '2.0', 'pause-stop-hide'],
  ['2.3.1', 'Three Flashes or Below Threshold', 'A', '2.0', 'three-flashes-or-below-threshold'],
  ['2.4.1', 'Bypass Blocks', 'A', '2.0', 'bypass-blocks'],
  ['2.4.2', 'Page Titled', 'A', '2.0', 'page-titled'],
  ['2.4.3', 'Focus Order', 'A', '2.0', 'focus-order'],
  ['2.4.4', 'Link Purpose (In Context)', 'A', '2.0', 'link-purpose-in-context'],
  ['2.4.5', 'Multiple Ways', 'AA', '2.0', 'multiple-ways'],
  ['2.4.6', 'Headings and Labels', 'AA', '2.0', 'headings-and-labels'],
  ['2.4.7', 'Focus Visible', 'AA', '2.0', 'focus-visible'],
  ['2.4.11', 'Focus Not Obscured (Minimum)', 'AA', '2.2', 'focus-not-obscured-minimum'],
  ['2.5.1', 'Pointer Gestures', 'A', '2.1', 'pointer-gestures'],
  ['2.5.2', 'Pointer Cancellation', 'A', '2.1', 'pointer-cancellation'],
  ['2.5.3', 'Label in Name', 'A', '2.1', 'label-in-name'],
  ['2.5.4', 'Motion Actuation', 'A', '2.1', 'motion-actuation'],
  ['2.5.7', 'Dragging Movements', 'AA', '2.2', 'dragging-movements'],
  ['2.5.8', 'Target Size (Minimum)', 'AA', '2.2', 'target-size-minimum'],
  ['3.1.1', 'Language of Page', 'A', '2.0', 'language-of-page'],
  ['3.1.2', 'Language of Parts', 'AA', '2.0', 'language-of-parts'],
  ['3.2.1', 'On Focus', 'A', '2.0', 'on-focus'],
  ['3.2.2', 'On Input', 'A', '2.0', 'on-input'],
  ['3.2.3', 'Consistent Navigation', 'AA', '2.0', 'consistent-navigation'],
  ['3.2.4', 'Consistent Identification', 'AA', '2.0', 'consistent-identification'],
  ['3.2.6', 'Consistent Help', 'A', '2.2', 'consistent-help'],
  ['3.3.1', 'Error Identification', 'A', '2.0', 'error-identification'],
  ['3.3.2', 'Labels or Instructions', 'A', '2.0', 'labels-or-instructions'],
  ['3.3.3', 'Error Suggestion', 'AA', '2.0', 'error-suggestion'],
  ['3.3.4', 'Error Prevention (Legal, Financial, Data)', 'AA', '2.0', 'error-prevention-legal-financial-data'],
  ['3.3.7', 'Redundant Entry', 'A', '2.2', 'redundant-entry'],
  ['3.3.8', 'Accessible Authentication (Minimum)', 'AA', '2.2', 'accessible-authentication-minimum'],
  ['4.1.2', 'Name, Role, Value', 'A', '2.0', 'name-role-value'],
  ['4.1.3', 'Status Messages', 'AA', '2.1', 'status-messages'],
];

export const CRITERIA = ROWS.map(([num, name, level, since, page]) => ({
  num, name, level, since, page,
  understanding: `https://www.w3.org/WAI/WCAG22/Understanding/${page}.html`,
  // EN 301 549 V3.2.1 takes over WCAG 2.1 clause by clause; what 2.2 added has no clause there.
  enClause: since === '2.2' ? null : `EN-9.${num}`,
}));

const BY_NUM = new Map(CRITERIA.map((c) => [c.num, c]));

/** One criterion by number, or null: AAA criteria and rules without a criterion have no entry. */
export const criterion = (num) => BY_NUM.get(num) || null;
