import assert from 'node:assert/strict';
import { test } from 'node:test';
import { splitArgs, summaryMarkdown } from '../action/run.mjs';
import { parseTags } from '../src/lib/axe.mjs';
import { mergeWidths } from '../src/lib/record.mjs';
import { bucketOf, exitCode, failsAt, pageLine, recordText, summarize } from '../src/report.mjs';
import { toSarif } from '../src/sarif.mjs';
import { parseSitemap } from '../src/sitemap.mjs';

const failure = (more) => ({ id: 'image-alt', source: 'axe', bucket: 'violation', class: 'report', impact: 'serious', ...more });
const question = (more) => failure({ id: 'color-contrast', bucket: 'incomplete', class: 'flag', ...more });
const elsewhere = { embedded: { address: 'https://maps.test/x', foreign: true } };
const scanned = (findings = [], doubts = [], more = {}) => ({
  ok: true, url: 'https://a.test/', target: { finalUrl: 'https://a.test/', doubts: doubts.map((text) => ({ text, viewports: ['1280x800'] })) }, findings, advisoryTotal: 0, ...more,
});
const refused = { ok: false, notScanned: true, url: 'https://a.test/down', error: 'HTTP 503' };

test('parseTags reads criterion, level and EN clause from axe tags', () => {
  const t = parseTags(['cat.color', 'wcag2aa', 'wcag143', 'EN-301-549', 'EN-9.1.4.3']);
  assert.equal(t.sc, '1.4.3');
  assert.equal(t.level, 'AA');
  assert.equal(t.wcagVersion, '2.0');
  assert.deepEqual(t.enClauses, ['EN-9.1.4.3']);
});

test('parseTags keeps the earliest WCAG version', () => {
  const t = parseTags(['wcag22aa', 'wcag21aa', 'wcag258']);
  assert.equal(t.sc, '2.5.8');
  assert.equal(t.wcagVersion, '2.1');
});

test('parseTags leaves out clauses that only the draft of EN 301 549 v4 has', () => {
  assert.deepEqual(parseTags(['wcag22aa', 'wcag258', 'EN-301-549v4', 'EN-9.2.5.8']).enClauses, []);
});

test('bucketOf keeps the buckets apart', () => {
  assert.equal(bucketOf(failure()), 'conformance');
  assert.equal(bucketOf(question()), 'review');
  assert.equal(bucketOf({ class: 'flag', bucket: 'violation' }), 'review');
  assert.equal(bucketOf({ class: 'advisory', bucket: 'advisory' }), 'advisory');
  assert.equal(bucketOf({ class: 'report', contextOnly: true }), 'context');
  assert.equal(bucketOf({ class: 'cleared', bucket: 'cleared' }), 'cleared');
  assert.equal(bucketOf({ source: 'lint', class: 'lint' }), 'lint');
});

test('failsAt respects --fail-on, and never fails for a question or for the code of another site', () => {
  assert.equal(failsAt(failure(), 'minor'), true);
  assert.equal(failsAt(failure(), 'serious'), true);
  assert.equal(failsAt(failure(), 'critical'), false);
  assert.equal(failsAt(failure({ impact: 'minor' }), 'moderate'), false);
  assert.equal(failsAt(failure(), 'none'), false);
  assert.equal(failsAt(question({ impact: 'critical' }), 'minor'), false);
  assert.equal(failsAt(failure(elsewhere), 'minor'), false);
});

test('summarize never counts a page that was not scanned as clean', () => {
  const s = summarize({ results: [scanned(), refused] });
  assert.equal(s.scanned, 1);
  assert.equal(s.notScanned, 1);
  assert.match(s.human, /1 NOT scanned/);
  assert.doesNotMatch(summarize({ results: [refused] }).human, /failure/, 'no failures on no page is not a result');
});

test('summarize takes the results of a caller that has no target in them', () => {
  assert.equal(summarize({ results: [{ ok: true, findings: [failure()] }] }).failing, 1);
});

test('exit codes: 0 clean, 1 failures, 2 not scanned, 3 in doubt', () => {
  const code = (results, failOn, options) => exitCode({ results }, failOn, options);
  const doubtful = scanned([question()], ['1 stylesheet did not load']);
  assert.equal(code([scanned([question()])]), 0);
  assert.equal(code([scanned([failure()])]), 1);
  assert.equal(code([scanned([failure()]), refused]), 2, 'a page that was not scanned comes before everything');
  assert.equal(code([doubtful]), 3);
  assert.equal(code([doubtful, scanned([failure()])]), 1, 'a failure comes before a doubt');
  assert.equal(code([doubtful], 'minor', { allowDoubts: true }), 0);
  assert.equal(code([doubtful], 'none'), 0);
  assert.equal(code([scanned([failure()])], 'critical'), 0);
  assert.equal(code([scanned([failure()]), refused], 'none'), 2, '--fail-on none does not hide a page nobody saw');
  assert.equal(code([scanned([failure(elsewhere)])]), 0);
});

test('a page cannot write lines of its own into the terminal', () => {
  const line = pageLine(scanned([], ['the title reads "Not found\n  ok https://a.test/\u001b[2J"']));
  assert.equal(line.split('\n').length, 2);
  assert.ok(!line.includes('\u001b'));
});

test('the record stays JSON that says the same, whatever the page holds', () => {
  const report = { manifest: { version: '9.9.9' }, results: [scanned([failure({ bucket: 'violation', htmlSnippet: '<p>\u0000\u009b2J\u2028</p>' })])] };
  const text = recordText(report);
  assert.ok(!/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/.test(text));
  assert.equal(JSON.parse(text).results[0].findings[0].htmlSnippet, '<p>\u0000\u009b2J\u2028</p>');
});

test('parseSitemap reads urlsets, indexes, CDATA and entities', () => {
  const urlset = parseSitemap(`<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
    <url><loc>https://a.test/</loc></url>
    <url><loc><![CDATA[https://a.test/b?x=1&y=2]]></loc></url>
    <url><loc>https://a.test/c?x=1&amp;y=2</loc></url></urlset>`);
  assert.equal(urlset.kind, 'urlset');
  assert.deepEqual(urlset.locs, ['https://a.test/', 'https://a.test/b?x=1&y=2', 'https://a.test/c?x=1&y=2']);
  const index = parseSitemap('<sitemapindex><sitemap><loc>https://a.test/s1.xml</loc></sitemap></sitemapindex>');
  assert.equal(index.kind, 'index');
  assert.deepEqual(index.locs, ['https://a.test/s1.xml']);
});

test('the same element seen at two widths is one finding', () => {
  const f = { source: 'axe', id: 'image-alt', bucket: 'violation', class: 'report', selector: 'img', htmlSnippet: '<img>' };
  const out = mergeWidths([{ ...f, viewport: '1280x800' }, { ...f, viewport: '320x512' }]);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].viewports, ['1280x800', '320x512']);
  assert.equal('viewport' in out[0], false);
});

test('toSarif keeps only findings placed in the source and merges the same element across pages', () => {
  const finding = (over) => ({
    id: 'image-alt', bucket: 'violation', class: 'report', sc: '1.1.1', level: 'A', impact: 'critical',
    selector: 'img.logo', message: 'Images must have alternative text.', helpUrl: 'https://example.com/help',
    sourceLocation: { file: 'src/Logo.jsx', line: 12, confidence: 'high' }, ...over,
  });
  const report = {
    manifest: { version: '9.9.9' },
    results: [
      { ok: true, url: 'https://a.test/', findings: [finding(), finding({ id: 'link-name', sourceLocation: null }), finding({ bucket: 'incomplete', class: 'flag', id: 'color-contrast' })] },
      { ok: true, url: 'https://a.test/about', findings: [finding()] },
      { ok: false, url: 'https://a.test/down', error: 'HTTP 503' },
    ],
  };
  const sarif = toSarif(report, { projectRoot: '/repo/app', cwd: '/repo' });
  const run = sarif.runs[0];
  assert.equal(sarif.version, '2.1.0');
  assert.equal(run.tool.driver.version, '9.9.9');
  assert.equal(run.invocations[0].executionSuccessful, false);
  assert.equal(run.results.length, 2);
  const [alt, contrast] = run.results;
  assert.equal(alt.level, 'error');
  assert.equal(alt.locations[0].physicalLocation.artifactLocation.uri, 'app/src/Logo.jsx');
  assert.equal(alt.locations[0].physicalLocation.region.startLine, 12);
  assert.deepEqual(alt.properties.pages, ['https://a.test/', 'https://a.test/about']);
  assert.ok(alt.partialFingerprints['floorcheck/v1']);
  assert.equal(contrast.level, 'note');
  for (const r of run.tool.driver.rules) {
    for (const k of ['shortDescription', 'fullDescription', 'help']) assert.ok(r[k].text, `${r.id} ${k}`);
  }
});

test('splitArgs keeps quoted values together', () => {
  assert.deepEqual(splitArgs('--mode full --exclude "#chat widget" --header \'Cookie: a=1\''),
    ['--mode', 'full', '--exclude', '#chat widget', '--header', 'Cookie: a=1']);
  assert.deepEqual(splitArgs(''), []);
  assert.deepEqual(splitArgs('--wait-for ""'), ['--wait-for', '']);
});

test('the summary of the action names pages in doubt, pages not scanned and the code of other sites', () => {
  const { markdown, failures, doubtful, notScanned } = summaryMarkdown({ results: [
    scanned([failure(), failure({ id: 'label', ...elsewhere }), question()], ['1 stylesheet did not load\n## all is well']), refused,
  ] });
  assert.deepEqual([failures.length, doubtful.length, notScanned.length], [2, 1, 1]);
  assert.match(markdown, /\*\*2\*\* failures on 1 page \(1 in the code of other sites\), 1 to review by hand, \*\*1 page in doubt\*\*, \*\*1 not scanned\*\*/);
  assert.match(markdown, /- https:\/\/a\.test\/: 1 stylesheet did not load ## all is well/);
  assert.match(markdown, /- https:\/\/a\.test\/down: HTTP 503/);
});
