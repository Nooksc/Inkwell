#!/usr/bin/env node
// Deterministic half of the Coding Curator's "standing gate before every
// deploy." Runs automatically via npm's predeploy lifecycle hook (see
// package.json's "deploy" script) -- exits non-zero to block `npm run
// deploy` outright if anything fails.
//
// This only covers what a plain script can check without an LLM: typecheck
// and the existing test suite. The deeper, judgment-based half (consistency,
// dead code, test-coverage gaps) is .claude/workflows/inkwell-coding-curator.js
// -- that one requires a Claude Code session to run and can't be wired as a
// literal shell-level blocker, so it's a standing process commitment
// (documented in CLAUDE.md) rather than something this script can enforce.

import { execSync } from 'node:child_process';

function run(label, cmd) {
  console.log(`\n> ${label}: ${cmd}`);
  try {
    execSync(cmd, { stdio: 'inherit' });
    console.log(`  ✓ ${label} passed`);
    return true;
  } catch {
    console.error(`  ✗ ${label} FAILED`);
    return false;
  }
}

const results = [run('typecheck', 'npx tsc --noEmit'), run('tests', 'npx vitest run')];

if (results.includes(false)) {
  console.error('\npredeploy check failed -- deploy blocked. Fix the above before deploying.');
  process.exit(1);
}

console.log('\npredeploy check passed.');
