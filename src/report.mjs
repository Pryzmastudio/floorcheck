// What the command, the GitHub Action and a program that calls scan() ask of a
// report: how many failures, with which exit code it ends, and to write it down.
// What the reports say is worked out in lib/report.mjs.

import * as record from './lib/record.mjs';
import { emitHtml as writeHtml } from './lib/report-html.mjs';
import { emitMarkdown as writeMarkdown } from './lib/report-md.mjs';
import { reportModel } from './lib/report.mjs';

const { isForeign, plural, printable } = record;

const IMPACT_RANK = { minor: 1, moderate: 2, serious: 3, critical: 4 };
export const FAIL_ON = ['critical', 'serious', 'moderate', 'minor', 'none'];

/**
 * Where a finding belongs: conformance (a failure of WCAG A or AA), review (a person
 * has to look), advisory, context (a fact about the page), cleared (axe-core doubted
 * it and a second measurement passed it) or lint. It reads the findings that scan()
 * returns and those of findings.json alike.
 */
export const bucketOf = (f) => (f.source === 'lint' || f.class === 'lint' ? 'lint' : record.bucketOf(f));

/**
 * Whether a finding fails the run at the given --fail-on level. One in the code of
 * another site, an embedded map for example, is reported and never fails it: the
 * person who gets the red build could not repair it.
 */
export function failsAt(f, failOn = 'minor') {
  if (failOn === 'none' || bucketOf(f) !== 'conformance' || isForeign(f)) return false;
  return (IMPACT_RANK[f.impact] || 1) >= IMPACT_RANK[failOn];
}

export function summarize(report, failOn = 'minor') {
  const s = {
    conformance: 0, foreign: 0, review: 0, advisory: 0, context: 0, cleared: 0, lint: 0, failing: 0, scanned: 0, doubtful: 0, notScanned: 0,
  };
  for (const r of report.results) {
    if (r.lintOnly) { s.lint += r.findings.length; continue; }
    if (!r.ok) { s.notScanned++; continue; }
    s.scanned++;
    if (r.target?.doubts.length) s.doubtful++;
    s.advisory += r.advisoryTotal ?? 0;
    for (const f of r.findings) {
      const bucket = bucketOf(f);
      if (bucket !== 'advisory') s[bucket]++;
      if (bucket === 'conformance' && isForeign(f)) s.foreign++;
      if (failsAt(f, failOn)) s.failing++;
    }
  }
  // No failure on no page is not a result, so it is not written as one.
  const parts = s.scanned ? [
    `${plural(s.conformance, 'WCAG A/AA failure')}${s.foreign ? ` (${s.foreign} in the code of other sites)` : ''}`,
    `${s.review} to review`,
    `${s.advisory} advisory`,
  ] : [];
  if (s.lint) parts.push(`${s.lint} lint`);
  parts.push(`${plural(s.scanned, 'page')} scanned${s.doubtful ? `, ${s.doubtful} in doubt` : ''}`);
  if (s.notScanned) parts.push(`${s.notScanned} NOT scanned`);
  return { ...s, human: parts.join(' | ') };
}

/**
 * What the run tells a script that waits for it. A page that never loaded is no
 * result, and neither is "nothing found" on something that may not have been the
 * page: each has a code of its own, so that none of them passes for clean.
 */
export function exitCode(report, failOn = 'minor', { allowDoubts = false } = {}) {
  const s = summarize(report, failOn);
  if (s.notScanned) return 2;
  if (s.failing) return 1;
  return s.doubtful && failOn !== 'none' && !allowDoubts ? 3 : 0;
}

/** A page in the terminal: how it went, and the first rules it fails. */
export function pageLine(r) {
  if (!r.ok) return printable(`  -  ${r.url}\n     not scanned: ${r.error}`);
  const failures = r.findings.filter((f) => bucketOf(f) === 'conformance');
  const review = r.findings.filter((f) => bucketOf(f) === 'review').length;
  const rules = [...new Set(failures.map((f) => f.id))];
  const overlay = r.findings.some((f) => f.id === 'accessibility-overlay-detected') ? ' [accessibility widget found]' : '';
  const mark = failures.length ? 'x' : r.target.doubts.length ? '?' : 'ok';
  const lines = [`  ${mark.padEnd(2)} ${r.target.finalUrl || r.url}${overlay}`];
  if (failures.length) {
    lines.push(`     ${plural(failures.length, 'failure')}: ${rules.slice(0, 6).join(', ')}${rules.length > 6 ? ', ...' : ''}${review ? ` | ${review} to review` : ''}`);
  } else if (review) {
    lines.push(`     no automated failures | ${review} to review`);
  }
  for (const d of r.target.doubts) lines.push(`     look at the page first: ${record.onOneLine(d.text)}`);
  return printable(lines.join('\n'));
}

/** findings.json: every finding, each in one bucket. findings.partial.json until the run has ended. */
export const emitJson = (outDir, report) => record.emitJson(outDir, report);

/** findings.md, for a developer or an issue tracker. */
export const emitMarkdown = (outDir, report, { advisory = false } = {}) => writeMarkdown(outDir, reportModel(report, { advisory }));

/** report.html, for the person who owns the site: the same, with pictures of the places. */
export const emitHtml = (outDir, report, { advisory = false } = {}) => writeHtml(outDir, reportModel(report, { advisory }));

/** All three. */
export async function writeReports(outDir, report, options) {
  await emitJson(outDir, report);
  await emitMarkdown(outDir, report, options);
  await emitHtml(outDir, report, options);
}

/** The record as text, the way findings.json has it. */
export const { recordText } = record;
