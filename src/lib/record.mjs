// findings.json, the record of a run: every finding, each in one bucket. Until the
// run has ended it is called findings.partial.json: whoever finds the other has it whole.
//
// The buckets are kept apart here, not just described: conformance violations,
// items for review (axe `incomplete` and our `flag` checks) and advice (best
// practice) never share a section of the report, because only the first may
// support a conformance claim.
//
// `cleared` is not a fourth kind of finding. It holds text axe reported or could
// not decide and the contrast re-check measured as passing: listed so the record
// shows what was dropped and why, and counted toward nothing.

import { rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

export function bucketOf(f) {
  if (f.class === 'advisory') return 'advisory';
  if (f.contextOnly) return 'context';
  if (f.bucket === 'cleared' || (f.verification && f.verification.outcome === 'cleared')) return 'cleared';
  if (f.bucket === 'incomplete' || f.class === 'flag') return 'review';
  return 'conformance';
}

/** Whether it is in the code of another site, which this page only shows: part of the page, and not for its owner to repair. */
export const isForeign = (f) => f.embedded?.foreign === true;

export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** Text of a page may hold characters that clear the terminal or break the file it is written to. */
export const printable = (text) => String(text).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
/** The same on one line, for a terminal and for a line of a list: a page cannot begin a line of its own there. */
export const onOneLine = (text) => printable(String(text).replace(/\s+/g, ' '));
/** "4 of 23 places": how many were looked at, and of how many when it was not all. */
export const ofAll = (n, all, one, many) => (all > n ? `${n} of ${plural(all, one, many)}` : plural(n, one, many));

const STRENGTH = { advisory: 0, flag: 1, report: 2 };

/**
 * One entry for an element that was found at several widths. A contrast finding
 * that was measured again only merges with the same verdict and ratio: one
 * element can pass at one width and fail at another. What is a question at one
 * width and settled at another is settled, and then only the widths that settle
 * it are named. An element that lies under the header at one width and under the
 * cookie panel at another has two things to repair; where it is the same panel and
 * another key leads there, the note says so for that width. The working fields of the
 * scan end here, and so does the empty style that taking a picture leaves on
 * every text field.
 */
export function mergeWidths(findings) {
  const byKey = new Map();
  for (const f of findings) {
    const v = f.verification;
    // A question about one width must not hide that all of the text is too weak at another.
    const open = v?.outcome === 'ambiguous' ? `:${v.required}:${/failing over every part/.test(v.reason)}` : '';
    const verdict = v ? `${v.outcome}:${v.ratio}${open}` : '';
    const key = [f.source, f.id, f.bucket, f.selector ?? f.detail, verdict || (f.id.startsWith('focus-obscured') && f.cause)].join('\0');
    const seen = byKey.get(key);
    if (!seen || STRENGTH[f.class] > STRENGTH[seen.class]) {
      byKey.set(key, { ...f, viewports: [f.viewport], said: new Map([[f.note, [f.viewport]]]) });
    } else if (f.class === seen.class) {
      if (!seen.viewports.includes(f.viewport)) {
        seen.viewports.push(f.viewport);
        seen.said.set(f.note, [...(seen.said.get(f.note) ?? []), f.viewport]);
      }
      seen.picture ??= f.picture;
    }
  }
  return [...byKey.values()].map(({ viewport, axeRef, axeTarget, axeData, shot, said, ...rest }) => ({
    ...rest,
    ...(rest.id.startsWith('focus-obscured') && {
      note: [...said].map(([note, at], i) => (i ? `; at ${at.join(' and ')} ${note}` : note)).join(''),
    }),
    ...(rest.htmlSnippet && { htmlSnippet: rest.htmlSnippet.replaceAll(' style=""', '') }),
  }));
}

// In memory `bucket` is the raw origin of a finding (an extra check may say
// 'violation' while its class 'flag' makes it a candidate), and the scanner keys
// on it internally. The record must not make readers redo bucketOf: in
// findings.json `bucket` is the final bucket, the same section the Markdown
// puts the finding in. `class` stays, so a flag is still told apart from axe.
export const RECORD_BUCKET = {
  conformance: 'violation',
  review: 'incomplete',
  advisory: 'advisory',
  cleared: 'cleared',
  context: 'context',
};

export function toRecord(report) {
  const recorded = (findings) => findings.map((f) => ({ ...f, bucket: RECORD_BUCKET[bucketOf(f)] }));
  return {
    ...report,
    results: report.results.map((r) => ({
      ...r,
      ...(r.findings && { findings: recorded(r.findings) }),
      ...(r.before && { before: { ...r.before, findings: recorded(r.before.findings) } }),
    })),
  };
}

/** Every finding whose recorded bucket disagrees with the section it is reported in. */
export function recordProblems(record) {
  const problems = [];
  for (const r of record.results || []) {
    for (const f of r.findings || []) {
      const want = RECORD_BUCKET[bucketOf(f)];
      if (f.bucket !== want) problems.push(`${r.url}: ${f.id} recorded as bucket "${f.bucket}", reported as "${want}"`);
    }
  }
  return problems;
}

/** Written beside its place and put there in one step: a run that is stopped leaves no half of a report. */
export async function writeWhole(outDir, name, text) {
  const file = path.join(outDir, name);
  await writeFile(`${file}.part`, text);
  await rename(`${file}.part`, file);
}

/** JSON escapes the control characters up to U+001F. Those above clear a terminal just as well. */
export const recordText = (report) => `${JSON.stringify(toRecord(report), null, 2)
  .replace(/[\x7f-\x9f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}\n`;

/** The other of the two goes, the one of an earlier run too: the folder speaks of one run. */
export async function emitJson(outDir, report) {
  const names = ['findings.partial.json', 'findings.json'];
  if (report.manifest.run.finishedAt) names.reverse();
  const [now, before] = names;
  await writeWhole(outDir, now, recordText(report));
  await rm(path.join(outDir, before), { force: true });
}
