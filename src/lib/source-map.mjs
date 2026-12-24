// DOM-to-source attribution, plus an ad-hoc jsx-a11y pass.
//
// quick mode's whole promise is `file:line`, so this is what makes the fix list
// actionable. It is deliberately NOT a second lint engine: regex-grepping JSX for
// missing alt would be noisy and would disagree with the project's own linter.

import { readdir, readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const SOURCE_EXT = new Set(['.tsx', '.jsx', '.astro', '.vue', '.svelte', '.html', '.htm', '.php', '.liquid', '.erb', '.ts', '.js']);
const SKIP_DIRS = new Set(['node_modules', '.git', '.next', '.nuxt', 'dist', 'build', 'out', 'coverage', '.vercel', '.turbo', 'vendor', '.cache', 'floorcheck-report']);
const MAX_FILES = 4000;

// Lower tier wins. Markup-bearing files first, then plain script/data files:
// a string found in a component is actionable, the same string in a translation
// dictionary usually is not.
const TIER = { '.tsx': 0, '.jsx': 0, '.vue': 0, '.svelte': 0, '.astro': 0, '.html': 1, '.htm': 1, '.liquid': 1, '.erb': 1, '.php': 1, '.ts': 2, '.js': 2 };
const fileTier = (f) => TIER[path.extname(f)] ?? 3;

async function walk(dir, skip, acc = []) {
  if (acc.length >= MAX_FILES) return acc;
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return acc; }
  for (const e of entries) {
    if (acc.length >= MAX_FILES) break;
    // A hidden folder holds a copy of the project (a work tree) or a cache.
    if (e.name.startsWith('.')) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name) || full === skip) continue;
      await walk(full, skip, acc);
    } else if (SOURCE_EXT.has(path.extname(e.name))) {
      acc.push(full);
    }
  }
  return acc;
}

/**
 * Extract search tokens from a finding's HTML, strongest first.
 *
 * Weighting matters: in a Tailwind codebase class names are near-useless as
 * signals (`flex items-center` appears everywhere), while visible text and
 * aria-label are close to unique.
 */
function tokensFor(finding) {
  const html = finding.htmlSnippet || '';
  const tokens = [];
  const push = (value, weight, kind) => {
    const v = String(value || '').trim();
    // The snippet is what the browser writes, `&amp;` for `&`. A dictionary has the sign itself.
    for (const said of new Set([v, v.replaceAll('&nbsp;', ' ').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&amp;', '&')])) {
      if (said.length >= 4 && said.length <= 120) tokens.push({ value: said, weight, kind });
    }
  };

  const aria = /aria-label=["']([^"']{4,120})["']/i.exec(html);
  if (aria) push(aria[1], 100, 'aria-label');

  const alt = /\balt=["']([^"']{4,120})["']/i.exec(html);
  if (alt) push(alt[1], 90, 'alt');

  // visible text content of the snippet
  const text = html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  if (text) push(text.slice(0, 60), 85, 'text');

  const id = /\bid=["']([^"']{4,60})["']/i.exec(html);
  if (id) push(id[1], 75, 'id');

  for (const m of html.matchAll(/\b(data-[a-z0-9-]+)=["']([^"']{2,60})["']/gi)) push(m[2], 65, m[1]);

  const href = /\bhref=["']([^"'#][^"']{3,80})["']/i.exec(html);
  if (href) push(href[1], 60, 'href');

  const src = /\bsrc=["']([^"']{4,120})["']/i.exec(html);
  if (src) push(path.basename(src[1].split('?')[0]), 55, 'src');

  const cls = /\bclass(?:Name)?=["']([^"']{4,200})["']/i.exec(html);
  if (cls) {
    for (const c of cls[1].split(/\s+/).filter((x) => x.length >= 6 && !/^(flex|grid|text-|bg-|p-|m-|w-|h-|border)/.test(x)).slice(0, 3)) {
      push(c, 30, 'class');
    }
  }

  return tokens.sort((a, b) => b.weight - a.weight).slice(0, 6);
}

/**
 * Attribute findings to source locations in one pass over the project.
 * Mutates findings, setting `sourceLocation` to either a single high-confidence
 * hit or up to 3 candidates - never one confidently wrong answer.
 */
/** `skip` is a folder that is no source: the reports of this very scan. */
export async function mapFindingsToSource(findings, projectDir, skip = null) {
  const root = path.resolve(projectDir);
  if (!existsSync(root)) return { status: `project dir not found: ${root}` };

  const targets = findings.filter((f) => f.htmlSnippet && !f.sourceLocation);
  if (!targets.length) return { status: 'nothing to map' };

  const tokenMap = new Map();   // token value -> {weight, kind}
  const perFinding = new Map(); // finding -> tokens
  for (const f of targets) {
    const toks = tokensFor(f);
    perFinding.set(f, toks);
    for (const t of toks) {
      const prev = tokenMap.get(t.value);
      if (!prev || t.weight > prev.weight) tokenMap.set(t.value, t);
    }
  }
  if (!tokenMap.size) return { status: 'no usable tokens' };

  const files = await walk(root, skip);
  const hits = new Map(); // token -> [{file, line}]
  for (const file of files) {
    let content;
    try {
      const s = await stat(file);
      if (s.size > 1_500_000) continue;
      content = await readFile(file, 'utf8');
    } catch { continue; }

    for (const token of tokenMap.keys()) {
      const idx = content.indexOf(token);
      if (idx === -1) continue;
      const line = content.slice(0, idx).split('\n').length;
      const list = hits.get(token) || [];
      if (list.length < 8) list.push({ file: path.relative(root, file), line, tier: fileTier(file) });
      hits.set(token, list);
    }
  }

  // A component file is almost always the useful answer. Without this, a
  // translated string resolves to dictionaries/pl.ts - technically where the text
  // lives, but useless for fixing a contrast or markup defect.
  for (const list of hits.values()) list.sort((a, b) => a.tier - b.tier);

  let mapped = 0;
  for (const f of targets) {
    const toks = perFinding.get(f) || [];
    for (const t of toks) {
      const list = hits.get(t.value);
      if (!list || !list.length) continue;
      if (list.length === 1) {
        f.sourceLocation = { file: list[0].file, line: list[0].line, confidence: t.weight >= 75 ? 'high' : 'medium', via: t.kind };
      } else {
        f.sourceLocation = { candidates: list.slice(0, 3), confidence: 'low', via: t.kind };
      }
      mapped++;
      break;
    }
  }
  return { status: `mapped ${mapped}/${targets.length} findings across ${files.length} files` };
}

const CONFIG_HINT = `// eslint.config.mjs - enable the full jsx-a11y set (next only enables 6 of ~35 rules)
import jsxA11y from 'eslint-plugin-jsx-a11y';

export default [
  // ...your existing config
  jsxA11y.flatConfigs.recommended,
];`;

/** The TypeScript parser as the project has it: by itself, or through a package that brings it along. */
function typescriptParser(req) {
  const through = ['typescript-eslint', 'eslint-config-next', '@typescript-eslint/eslint-plugin'];
  for (const from of [() => req, ...through.map((name) => () => createRequire(req.resolve(name)))]) {
    try { return from()('@typescript-eslint/parser'); } catch { /* not there */ }
  }
  return null;
}

/**
 * What the answers of ESLint amount to. A file it could not parse is no file it
 * checked. A comment that switches off a rule of another plugin comes back as a
 * message under the name of that rule, and says nothing about accessibility.
 */
export function readLint(results, root) {
  const unread = [];
  const found = [];
  for (const { filePath, messages } of results) {
    const file = path.relative(root, filePath);
    const fatal = messages.find((m) => m.fatal);
    if (fatal) unread.push({ file, why: fatal.message.split('\n')[0] });
    for (const m of messages) {
      if (m.ruleId?.startsWith('jsx-a11y/') && !m.message.startsWith('Definition for rule')) found.push({ ...m, file });
    }
  }
  return { read: results.length - unread.length, unread, found };
}

function lintStatus({ read, unread, found }, rules, parser) {
  const files = read + unread.length;
  if (!files) return 'nothing to check: the project has no .jsx or .tsx file';
  const [first] = unread;
  return `ran ${rules} jsx-a11y rules over ${read} of ${files} files, ${found.length} finding(s)`
    + (first ? `. NOT checked: ${unread.length} file(s) that could not be parsed${parser ? '' : ' (the project has no TypeScript parser)'}, `
      + `for example ${first.file}: ${first.why}` : '');
}

/**
 * Run jsx-a11y's recommended set against the project, borrowing the project's own
 * ESLint, plugin and parser. Zero writes, zero installs. Skips loudly if one is absent.
 *
 * Justification for existing at all: eslint-config-next enables only 6 of ~35
 * jsx-a11y rules, so rules like label-has-associated-control and
 * click-events-have-key-events are currently invisible in these projects.
 */
export async function lintProject(projectDir) {
  const root = path.resolve(projectDir);
  const pkg = path.join(root, 'package.json');
  if (!existsSync(pkg)) return { status: `skipped - no package.json at ${root}`, findings: [] };

  const req = createRequire(pathToFileURL(pkg));
  let ESLint, a11y;
  try {
    ({ ESLint } = req('eslint'));
    a11y = req('eslint-plugin-jsx-a11y');
  } catch (err) {
    return { status: `skipped - ${String(err.message).split('\n')[0]}`, findings: [] };
  }

  const recommended = a11y.flatConfigs?.recommended?.rules || a11y.configs?.recommended?.rules;
  if (!recommended) return { status: 'skipped - jsx-a11y exposed no recommended rule set', findings: [] };
  // On a component of the project `role` is a prop like any other.
  const rules = { ...recommended, 'jsx-a11y/aria-role': ['error', { ignoreNonDOM: true }] };

  const parser = typescriptParser(req);
  const parserOptions = { ecmaVersion: 'latest', sourceType: 'module', ecmaFeatures: { jsx: true } };
  let results;
  try {
    const eslint = new ESLint({
      cwd: root,
      overrideConfigFile: true,          // ignore the project's own config entirely
      errorOnUnmatchedPattern: false,
      overrideConfig: [
        { ignores: ['**/node_modules/**', '**/.*/**', '**/dist/**', '**/build/**', '**/out/**'] },
        { files: ['**/*.jsx', '**/*.tsx'], plugins: { 'jsx-a11y': a11y }, languageOptions: { parserOptions }, rules },
        // The parser of ESLint cannot read a type.
        ...(parser ? [{ files: ['**/*.tsx'], languageOptions: { parser, parserOptions } }] : []),
      ],
    });
    results = await eslint.lintFiles(['**/*.jsx', '**/*.tsx']); // from the root: a bracket in its name would be read as a pattern
  } catch (err) {
    return { status: `skipped - lint run failed: ${String(err.message).split('\n')[0]}`, findings: [] };
  }

  const answer = readLint(results, root);
  return {
    status: lintStatus(answer, Object.keys(rules).length, parser),
    findings: answer.found.map((m) => ({
      id: m.ruleId,
      source: 'lint',
      bucket: 'violation',
      class: 'lint',
      sc: null, level: null, wcagVersion: null, enClauses: [],
      impact: m.severity === 2 ? 'serious' : 'moderate',
      severity: null,
      selector: null, ancestry: null, xpath: null, htmlSnippet: null,
      viewports: ['source'],
      url: `project:${root}`,
      message: m.message,
      detail: 'Static analysis only - a code smell at a location, not a verified runtime failure.',
      helpUrl: null,
      sourceLocation: { file: m.file, line: m.line, confidence: 'exact', via: 'eslint' },
    })),
    configHint: answer.found.length ? CONFIG_HINT : null,
  };
}
