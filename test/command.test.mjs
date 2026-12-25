// The command itself, run the way a person or a script runs it: exit codes, what
// it prints and what it writes.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { startSite } from './site.mjs';

const BIN = fileURLToPath(new URL('../bin/floorcheck.mjs', import.meta.url));
const LEAVES_A_HELPER = fileURLToPath(new URL('./leaves-a-helper.cjs', import.meta.url));
const FAST = ['--viewports', '1280x800', '--no-probes'];

let site;
let base;
let folder;
before(async () => {
  site = await startSite();
  ({ base } = site);
  folder = await mkdtemp(path.join(tmpdir(), 'floorcheck-test-'));
});
after(async () => {
  site?.close();
  if (folder) await rm(folder, { recursive: true, force: true, maxRetries: 10 });
});

const floorcheck = (...args) => node([BIN, ...args]);

function node(args, options) {
  const child = spawn(process.execPath, args, { cwd: folder, ...options });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => { stdout += d; });
  child.stderr.on('data', (d) => { stderr += d; });
  const ended = new Promise((resolve) => { child.on('close', (code) => resolve({ code, stdout, stderr })); });
  return Object.assign(ended, { child });
}

describe('exit codes: never clean when the page was not seen', { concurrency: 3 }, () => {
  for (const { what, args, code, says } of [
    { what: 'nothing found', args: ['/clean'], code: 0 },
    { what: 'failures', args: ['/ok'], code: 1, says: /failures: / },
    { what: 'failures, and --fail-on none', args: ['/ok', '--fail-on', 'none'], code: 0 },
    { what: 'one page of two refused', args: ['/clean', '/forbidden'], code: 2, says: /not scanned: .*HTTP 403/ },
    { what: 'nothing found on a page in doubt', args: ['/no-style'], code: 3, says: /1 stylesheet did not load/ },
    { what: 'the same with --allow-doubts', args: ['/no-style', '--allow-doubts'], code: 0, says: /1 stylesheet did not load/ },
  ]) {
    test(`${code}: ${what}`, async () => {
      const run = await floorcheck(...args.map((arg) => arg.replace(/^\//, `${base}/`)), ...FAST, '--no-report');
      assert.equal(run.code, code, run.stderr);
      if (says) assert.match(run.stderr, says);
    });
  }
});

test('a wrong call is code 2 with a reason, and starts no browser', async () => {
  for (const [args, reason] of [
    [['--mode', 'fast', base], /--mode must be quick or full/],
    [['no-such-file.html'], /neither an address nor a file|no-such-file/],
    [['ftp://a.test/'], /only http, https and file/],
    [['--timeout', 'soon', base], /--timeout needs a whole number/],
    [['--nonsense', base], /nonsense/],
    [['--project', 'no-such-folder', base], /--project takes the folder/],
  ]) {
    const { code, stderr } = await floorcheck(...args);
    assert.equal(code, 2, args.join(' '));
    assert.match(stderr, reason);
  }
});

test('reports: three files, a folder made here is kept out of git, one that was there is left alone', async () => {
  const mine = path.join(folder, 'mine');
  await mkdir(mine);
  writeFileSync(path.join(mine, 'notes.txt'), 'mine');
  const src = path.join(folder, 'src');
  await mkdir(src);
  writeFileSync(path.join(src, 'shop.html'), '<main>\n<h1>Shop</h1>\n<img src="data:,">\n</main>\n');
  const [made, given] = await Promise.all([
    floorcheck(`${base}/ok`, ...FAST),
    floorcheck(`${base}/ok`, ...FAST, '-o', 'mine', '--json', '--sarif', 'out.sarif', '--project', 'src'),
  ]);
  assert.deepEqual([made.code, given.code], [1, 1], made.stderr + given.stderr);
  assert.deepEqual((await readdir(path.join(folder, 'floorcheck-report'))).sort(), ['.gitignore', 'findings.json', 'findings.md', 'report.html']);
  assert.deepEqual((await readdir(mine)).sort(), ['findings.json', 'findings.md', 'notes.txt', 'report.html']);
  assert.deepEqual(JSON.parse(given.stdout), JSON.parse(readFileSync(path.join(mine, 'findings.json'), 'utf8')), 'stdout holds the report and nothing else');
  assert.match(readFileSync(path.join(mine, 'report.html'), 'utf8'), /<html lang="en">/);
  const { results } = JSON.parse(readFileSync(path.join(folder, 'out.sarif'), 'utf8')).runs[0];
  assert.ok(results.some((r) => r.ruleId === 'image-alt' && r.locations[0].physicalLocation.artifactLocation.uri === 'src/shop.html'), JSON.stringify(results));
  assert.ok(!existsSync(path.join(mine, '.gitignore')));
});

test('a run that is stopped keeps the pages that are done', { skip: process.platform === 'win32' && 'no signals there' }, async () => {
  const out = path.join(folder, 'stopped');
  const run = floorcheck(`${base}/ok`, `${base}/never`, ...FAST, '--concurrency', '1', '-o', 'stopped');
  while (!existsSync(path.join(out, 'report.html'))) await new Promise((resolve) => { setTimeout(resolve, 50); });
  run.child.kill('SIGINT');
  assert.equal((await run).code, 130);
  assert.ok(!existsSync(path.join(out, 'findings.json')), 'the whole record has that name');
  const { manifest, results } = JSON.parse(readFileSync(path.join(out, 'findings.partial.json'), 'utf8'));
  assert.equal(manifest.run.finishedAt, null);
  assert.equal(results[0].ok, true);
  assert.match(results[1].error, /the run was stopped/);
});

describe('a helper that outlives the browser holds up nothing', { concurrency: 2 }, () => {
  const atMost = { timeout: 60000, killSignal: 'SIGKILL' };

  test('the command', async () => {
    const run = await node(['--require', LEAVES_A_HELPER, BIN, `${base}/clean`, ...FAST, '--no-report'], atMost);
    assert.equal(run.code, 0, run.stderr);
  });

  test('a program that calls scan()', async () => {
    const program = `import { scan } from ${JSON.stringify(new URL('../src/index.mjs', import.meta.url))};
      const { results } = await scan(['${base}/clean'], { viewports: [{ w: 1280, h: 800 }], probes: false });
      console.log(results[0].ok);`;
    const run = await node(['--require', LEAVES_A_HELPER, '--input-type=module', '-e', program], atMost);
    assert.deepEqual([run.code, run.stdout], [0, 'true\n'], run.stderr);
  });
});
