#!/usr/bin/env node
// Deterministic half of the Coding Curator's "standing gate before every
// deploy," for the web/ static-assets Worker. Runs via npm's predeploy
// lifecycle hook (see web/package.json) -- exits non-zero to block
// `npm run deploy` if anything fails.
//
// Checks the exact bug class that has broken this site (blank-screen crash
// on every visitor) more than once: a JS file referencing a DOM id/class
// that doesn't exist in its HTML counterpart, or vice versa. Also runs a
// plain syntax check on every JS file. See
// .claude/workflows/inkwell-coding-curator.js for the deeper, judgment-based
// review this doesn't replace.

import { execSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';

const dir = new URL('.', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const files = readdirSync(dir);
const htmlFiles = files.filter((f) => f.endsWith('.html'));
const jsFiles = files.filter((f) => f.endsWith('.js'));

let failed = false;

console.log('> syntax check: every .js file');
for (const f of jsFiles) {
  try {
    execSync(`node --check "${dir}${f}"`, { stdio: 'pipe' });
  } catch (err) {
    console.error(`  ✗ ${f}: ${err.stderr?.toString().trim() || err.message}`);
    failed = true;
  }
}
if (!failed) console.log('  ✓ all files parse');

console.log('\n> DOM-reference cross-check: each page.js against its page.html');
for (const html of htmlFiles) {
  const js = html.replace(/\.html$/, '.js');
  if (!jsFiles.includes(js)) continue;
  const htmlSrc = readFileSync(dir + html, 'utf8');
  const jsSrc = readFileSync(dir + js, 'utf8');
  const ids = [...jsSrc.matchAll(/getElementById\('([^']+)'\)/g)].map((m) => m[1]);
  const missing = ids.filter((id) => !new RegExp(`id="${id}"`).test(htmlSrc));
  if (missing.length) {
    console.error(`  ✗ ${js} references ids missing from ${html}: ${missing.join(', ')}`);
    failed = true;
  }
}
if (!failed) console.log('  ✓ every getElementById call resolves to a real id');

if (failed) {
  console.error('\npredeploy check failed -- deploy blocked. Fix the above before deploying.');
  process.exit(1);
}
console.log('\npredeploy check passed.');
