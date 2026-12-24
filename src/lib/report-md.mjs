// findings.md: the report as text, for a developer, an issue tracker or an agent.

import { onOneLine, plural, printable, writeWhole } from './record.mjs';
import { criteriaMarkdown } from './criteria-table.mjs';
import { TEXT, factsOf, heldText, notScannedText } from './report.mjs';

/** The first elements of an entry are shown with their code; of the rest only what finds them. */
const IN_FULL = 5;

/**
 * One line as Markdown that shows what it says. The words of a page, and of axe-core, may hold tags, links and
 * pictures: a viewer would run or load them. And a lone backtick turns the code that follows inside out.
 */
export const asText = (line) => line.replace(/(?<!`)(`+)(?!`).+?(?<!`)\1(?!`)|(\\*)`|<|\](?=\()/g, (found, fence, slashes) => {
  if (found === '<') return '&lt;';
  if (found === ']') return ']\\';
  return fence ? found : `${slashes}${slashes}\\\``;
});
/** Code in backticks, with a fence longer than any run of backticks in it. */
export const asCode = (text) => {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = '`'.repeat(longest + 1);
  return longest ? `${fence} ${text} ${fence}` : `\`${text}\``;
};

const table = (rows) => ['| | |', '|---|---|', ...rows.map(([k, v]) => `| ${k} | ${onOneLine(v).replace(/\|/g, '\\|')} |`), ''];

function elementMd(e, i, { manyPages, widths }) {
  const at = [
    manyPages && e.pages.join(', '),
    e.widths.length < widths.length && e.widths.join(', '),
  ].filter(Boolean).join('; ');
  const line = `- ${e.selector ? asCode(e.selector) : '(no selector)'}${e.name ? ` "${onOneLine(e.name)}"` : ''}${at ? ` (${at})` : ''}${e.source ? ` -> ${e.source}` : ''}`;
  const more = [i < IN_FULL && e.html && asCode(e.html), e.text && onOneLine(e.text)].filter(Boolean);
  return [line, ...more.map((m) => `  ${m}`)].join('  \n');
}

function thingMd(t, i, manyPages) {
  const lines = [`### ${i + 1}. ${onOneLine(t.what)}`, ''];
  if (t.who) lines.push(t.who, '');
  if (t.fix) lines.push(`- **What to do:** ${t.fix}`);
  if (t.failsWhen) lines.push(`- **How to decide:** ${t.failsWhen}`);
  lines.push(`- **Where:** ${onOneLine(t.where)}.${t.scope ? ` ${t.scope}` : ''}`);
  lines.push(...factsOf(t).map(([k, v]) => `- **${k}:** ${v}`));
  if (t.helpUrl) lines.push(`- **More:** ${t.helpUrl}`);
  lines.push('');
  for (const p of t.pictures) lines.push(`![${p.name ? asText(`"${onOneLine(p.name).replace(/[[\]]/g, '')}"`) : 'The place'}, outlined](${p.file})`, '');
  if (t.elements.length) lines.push(...t.elements.map((e, n) => elementMd(e, n, { manyPages, widths: t.widths })), '');
  return lines;
}

const thingsMd = (title, note, things, manyPages) => [
  `## ${title}`, '',
  ...(things.length ? [note, '', ...things.flatMap((t, i) => thingMd(t, i, manyPages))] : ['None found.', '']),
];

function rulesMd(title, note, rules) {
  if (!rules.length) return [];
  return [`## ${title}`, '', note, '', ...rules.flatMap((r) => [
    `### \`${r.id}\` · ${plural(r.count, 'element')}`, '',
    `${r.message}${r.helpUrl ? ` ${r.helpUrl}` : ''}`, '',
    ...r.elements.map((e) => elementMd(e, IN_FULL, { manyPages: false, widths: [] })), '',
  ])];
}

function pageMd(p) {
  return [
    `### ${p.address}`, '',
    ...table([...p.facts, ['Violations', p.violations], ['To look at', p.review]]),
    ...p.reach.map((l) => `- **${l.viewport}**: ${l.text}`), '',
  ];
}

export async function emitMarkdown(outDir, model) {
  const manyPages = model.pages.length > 1;
  const doubtful = model.pages.filter((p) => p.doubts.length);
  await writeWhole(outDir, 'findings.md', [
    `# ${model.title}`, '',
    ...model.lead.flatMap((l) => [l, '']),
    ...model.notScanned.flatMap((n) => [`**Not scanned:** ${n.address}: ${notScannedText(n)}${n.refused ? ' `--allow-error-pages` scans it all the same.' : ''}`, '']),
    ...(doubtful.length ? [TEXT.doubt, '',
      ...doubtful.flatMap((p) => p.doubts.map((d) => `- ${manyPages ? `${p.address} ` : ''}${onOneLine(d)}`)), ''] : []),
    `> ${TEXT.method}`, '',
    ...(model.pages.length ? [
      ...thingsMd('To fix', TEXT.fix, model.fix, manyPages),
      ...thingsMd('To look at by hand', TEXT.look, model.look, manyPages),
    ] : []),
    ...rulesMd('Context', TEXT.context, model.context),
    ...rulesMd('Measured again and passed', TEXT.cleared, model.cleared),
    ...(model.adviceHeld ? ['## Advice', '', heldText(model.adviceHeld), ''] : rulesMd('Advice', TEXT.advice, model.advice)),
    ...model.lint.flatMap((l) => [...rulesMd('In the source', TEXT.lint, l.rules), ...(l.config ? [l.config.replace(/^/gm, '    '), ''] : [])]),
    ...(model.criteria ? [criteriaMarkdown(model.criteria).replace(/^### /, '## ')] : []),
    ...(model.pages.length ? ['## What was looked at', '', TEXT.reach, '', ...model.pages.flatMap(pageMd)] : []),
    '## Next step', '', TEXT.next, '',
    '## How this was run', '', ...table(model.manifest),
  ].map(printable).join('\n').split('\n').map((line) => (line.startsWith('![') ? line : asText(line))).join('\n'));
}
