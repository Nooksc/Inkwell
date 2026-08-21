export const meta = {
  name: 'inkwell-coding-curator',
  description: 'Standalone code-quality specialist -- consistency/structure, dead code/cruft, and test coverage across src/ and web/. Auto-fixes low-risk findings, proposes anything behavior-changing.',
  whenToUse: 'Run before every deploy (the predeploy scripts remind you), or on demand for a focused code-quality pass. Distinct from inkwell-review-team, which covers the broader security/payments/compliance/design sweep -- this one cares about ONE thing: is the code itself impeccable.',
  phases: [
    { title: 'Audit', detail: '3 specialists scan src/ and web/ in parallel' },
    { title: 'Auto-fix', detail: 'apply fixes for low-risk findings only' },
    { title: 'Verify fixes', detail: 'confirm each fix is correct and safe' },
    { title: 'Report', detail: 'write the curator report' },
  ],
}

// Kept in sync with inkwell-review-team.js's / inkwell-management-team.js's
// CONTEXT block -- all Inkwell workflow scripts brief cold-started agents on
// the same project facts so findings speak the same language across runs.
const CONTEXT = `Inkwell is a self-hosted, multi-tenant AI novel/serial-fiction writing platform. Repo root: C:\\Users\\Home\\Inkwell (Windows; use PowerShell/Bash tools with that path). Read C:\\Users\\Home\\Inkwell\\CLAUDE.md first -- it has the non-negotiable rules for this project.

Stack: Cloudflare Workers API in src/ (Hono) + a plain-HTML/CSS/JS static frontend in web/ (Studio = index.html/app.js, Storefront = storefront.html/storefront.js, Arena = arena.html/arena.js, plus book/genre/catalogue/account pages) + Supabase Postgres in supabase/migrations/*.sql (numbered, hand-pasted into the Supabase SQL Editor -- there is NO migration-tracking table) + Stripe Connect Express + the Anthropic API.

YOUR MANDATE IS NARROWER THAN A FULL REVIEW: you are the CODING CURATOR. Your sole objective is that the code itself is impeccable -- consistent, free of cruft, well-tested. You are NOT auditing security, payments, RLS correctness, legal compliance, or agent tool boundaries -- inkwell-review-team already owns that ground. If you notice something in those categories, mention it once in passing but do not spend your search budget there.

Known recurring bug class worth knowing, since it's exactly your territory: a JS file referencing a DOM element id that was removed or renamed from its HTML counterpart during a redesign pass has broken the entire Writer Studio page (blank screen for every visitor) at least twice this project's history. Any getElementById/querySelector call should resolve to a real id/class in its page's HTML, and vice versa -- this is a first-class thing to check, not a nice-to-have.

Before changing anything, run \`npx tsc --noEmit\` and \`npx vitest run\` from the repo root to see the current baseline.`

const FINDING_SCHEMA = {
  type: 'object',
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          file: { type: 'string', description: 'repo-relative path' },
          line: { type: 'number', description: '1-indexed line if applicable' },
          summary: { type: 'string', description: 'one sentence, the claim itself' },
          detail: { type: 'string', description: 'concrete reasoning or example, 2-4 sentences' },
          severity: { type: 'string', enum: ['low', 'medium', 'high'] },
          autoFixable: {
            type: 'boolean',
            description: 'true ONLY for mechanical, behavior-preserving fixes (dead code removal, naming consistency, a missing pure-logic test, a dangling DOM reference). false for anything that changes runtime behavior, touches auth/RLS/payments, or requires a product judgment call.',
          },
          suggestedFix: { type: 'string', description: 'if autoFixable, a concrete description of the fix; otherwise empty string' },
        },
        required: ['file', 'summary', 'detail', 'severity', 'autoFixable'],
      },
    },
  },
  required: ['findings'],
}

const SPECIALISTS = [
  {
    key: 'consistency',
    label: 'Consistency & structure',
    prompt: `${CONTEXT}\n\nYou are the CONSISTENCY & STRUCTURE specialist. Scan src/ and web/ for: naming that drifts from the established convention in the same file/module, logic duplicated across files that should share one implementation (e.g. the same validation, the same tool-loop shape, the same card-builder pattern), established project patterns applied inconsistently -- for example the SECURITY DEFINER RLS-recursion-fix pattern (supabase/migrations/0005, 0015), the els-map DOM-reference-safety pattern already used throughout web/*.js, or the optimistic-concurrency chapter-save pattern in web/app.js -- applied in one place but skipped in a comparable one. Also check file/module organization: does a new file belong where it is, given how the rest of the codebase is organized? Simple renames and moving duplicated logic into a shared helper are autoFixable; anything that changes a public function signature other code depends on is not.`,
  },
  {
    key: 'deadCode',
    label: 'Dead code & cruft',
    prompt: `${CONTEXT}\n\nYou are the DEAD CODE & CRUFT specialist. Find: unused exports/functions/variables/CSS rules/classes (grep every export and every CSS selector for at least one real consumer before flagging -- a false positive here is worse than a miss), stale comments describing behavior or features that no longer exist (check git history/current code before trusting an old comment), orphaned files nothing imports or links to, and commented-out code left in place. Also check web/*.css for classes with zero matching usage across every .html/.js file, and src/ for dead exports (use each export's name to grep the whole src/ tree, not just the same file). Removing genuinely-confirmed dead code/comments is autoFixable; anything you're not 100% sure is unused is not -- when in doubt, flag it as medium severity and non-autoFixable rather than risk deleting something load-bearing.`,
  },
  {
    key: 'tests',
    label: 'Test coverage & correctness',
    prompt: `${CONTEXT}\n\nYou are the TEST COVERAGE & CORRECTNESS specialist. Run \`npx vitest run\` first to see what exists and confirm it's green. Then find: branches of tool logic (src/lib/tools/*.ts) with no test exercising them, error paths never triggered by any test, edge cases (empty input, null/undefined, zero, boundary values) with no coverage, and any existing test that's asserting the wrong thing (passes today but wouldn't catch a real regression -- read what it actually checks, not just its name). Also flag any src/lib/tools/*.ts file with a sibling *.test.ts missing entirely. Missing tests for pure/deterministic logic (no external mocking required) are autoFixable -- write the test yourself, run it, confirm it passes and genuinely exercises the case. Tests requiring complex mocking of Supabase/Anthropic/Stripe are not autoFixable -- flag with a concrete suggestion instead.`,
  },
]

phase('Audit')
const auditResults = await parallel(
  SPECIALISTS.map((s) => () =>
    agent(s.prompt, { label: `audit:${s.key}`, phase: 'Audit', schema: FINDING_SCHEMA }).then((r) => ({
      specialist: s.label,
      key: s.key,
      findings: (r?.findings ?? []).map((f) => ({ ...f, specialist: s.label, specialistKey: s.key })),
    })),
  ),
)

const allFindings = auditResults.filter(Boolean).flatMap((r) => r.findings)
log(`${allFindings.length} findings across ${SPECIALISTS.length} curator specialists`)

const autoFixCandidates = allFindings.filter((f) => f.autoFixable)
const needsApproval = allFindings.filter((f) => !f.autoFixable)

phase('Auto-fix')
const FIX_CAP = 8
const toFix = autoFixCandidates.slice(0, FIX_CAP)
if (autoFixCandidates.length > FIX_CAP) {
  log(`${autoFixCandidates.length - FIX_CAP} more auto-fixable findings than this run's cap of ${FIX_CAP} -- left for the next run, not dropped`)
}

const fixResults = await parallel(
  toFix.map((f) => () =>
    agent(
      `Fix this finding in the Inkwell repo at C:\\Users\\Home\\Inkwell. This was pre-classified as low-risk, behavior-preserving (${f.specialist} category, autoFixable) -- if on closer inspection it actually changes runtime behavior, touches auth/RLS/payments, or requires a judgment call, STOP and report that instead of fixing it.\n\nFile: ${f.file}${f.line ? ':' + f.line : ''}\nFinding: ${f.summary}\nDetail: ${f.detail}\nSuggested fix: ${f.suggestedFix || '(use your judgment, keep the change minimal and safe)'}\n\nMake the fix, then run \`npx tsc --noEmit\` and \`npx vitest run\` from the repo root to confirm nothing broke. If the fix touches web/*.js or web/*.html, also cross-check every getElementById/querySelector call in the file against the HTML it targets (both directions) -- this project has broken entire pages this way before. Report exactly what you changed and the verification results.`,
      { label: `fix:${f.file}`, phase: 'Auto-fix' },
    ).then((r) => ({ ...f, fixReport: r })),
  ),
)

phase('Verify fixes')
const verifiedFixes = await parallel(
  fixResults.filter(Boolean).map((fr) => () =>
    agent(
      `Verify a fix just applied in the Inkwell repo at C:\\Users\\Home\\Inkwell. Original finding: ${fr.summary} (${fr.file}). What the fixer reports doing: ${fr.fixReport}\n\nRead the actual current state of the file(s) involved -- do not trust the fixer's self-report. Confirm: (1) the fix actually addresses the finding, (2) it didn't introduce a new problem or change observable behavior, (3) \`npx tsc --noEmit\` and \`npx vitest run\` genuinely pass right now (run them yourself), (4) if a web/ file was touched, every DOM reference still resolves both directions. Default to PROBLEM if you're not fully confident.`,
      {
        label: `verify:${fr.file}`,
        phase: 'Verify fixes',
        schema: {
          type: 'object',
          properties: { verdict: { type: 'string', enum: ['CONFIRMED', 'PROBLEM'] }, reasoning: { type: 'string' } },
          required: ['verdict', 'reasoning'],
        },
      },
    ).then((v) => ({ ...fr, verify: v })),
  ),
)

const confirmedFixes = verifiedFixes.filter(Boolean).filter((v) => v.verify?.verdict === 'CONFIRMED')
const problemFixes = verifiedFixes.filter(Boolean).filter((v) => v.verify?.verdict !== 'CONFIRMED')

phase('Report')
const reportBody = await agent(
  `Write a markdown code-quality report for the Inkwell project. Save it to C:\\Users\\Home\\Inkwell\\docs\\review-reports\\ with a filename based on today's date and a "-curator" suffix, e.g. 2026-08-13-curator.md -- if one already exists for today, append a numeric suffix rather than overwriting it.\n\nStructure the report as:\n# Inkwell Coding Curator -- <date>\n\n## Summary\n(counts: total findings, by severity, how many auto-fixed and confirmed, how many need approval, how many auto-fix attempts failed verification)\n\n## Auto-fixed and verified\n(one line each: file, summary)\n\n## Auto-fix attempted but failed verification -- needs manual attention\n(one line each, with the verify reasoning)\n\n## Needs human approval\n(grouped by specialist, one line each: severity, file, summary, detail)\n\n## Specialist notes\n(one short paragraph per specialist on what they covered and the overall state of that dimension)\n\nData:\nAll findings: ${JSON.stringify(allFindings, null, 1)}\nConfirmed fixes: ${JSON.stringify(confirmedFixes.map((f) => ({ file: f.file, summary: f.summary })), null, 1)}\nFailed-verify fixes: ${JSON.stringify(problemFixes, null, 1)}\nNeeds approval: ${JSON.stringify(needsApproval, null, 1)}\n\nAfter writing the file, return the file path and the ## Summary section's content as your response.`,
  { label: 'write-report', phase: 'Report' },
)

return {
  totalFindings: allFindings.length,
  bySeverity: {
    high: allFindings.filter((f) => f.severity === 'high').length,
    medium: allFindings.filter((f) => f.severity === 'medium').length,
    low: allFindings.filter((f) => f.severity === 'low').length,
  },
  autoFixedAndConfirmed: confirmedFixes.map((f) => ({ file: f.file, summary: f.summary })),
  autoFixFailedVerification: problemFixes.map((f) => ({
    specialist: f.specialist,
    specialistKey: f.specialistKey,
    severity: f.severity,
    file: f.file,
    line: f.line,
    summary: f.summary,
    detail: f.detail,
    suggestedFix: f.suggestedFix,
    reasoning: f.verify?.reasoning,
  })),
  needsApproval: needsApproval.map((f) => ({
    specialist: f.specialist,
    specialistKey: f.specialistKey,
    severity: f.severity,
    file: f.file,
    line: f.line,
    summary: f.summary,
    detail: f.detail,
    suggestedFix: f.suggestedFix,
  })),
  carriedToNextRun: Math.max(0, autoFixCandidates.length - FIX_CAP),
  reportSummary: reportBody,
}
