export const meta = {
  name: 'inkwell-review-team',
  description: 'Head reviewer + 10 specialist sub-reviewers audit Inkwell, auto-fix low-risk findings, and file tickets for anything needing human approval',
  whenToUse: 'Run after a chunk of Inkwell work is done (or on demand) for a full multi-specialist review pass. Auth/RLS/payments/data-access findings are always reported for approval, never auto-fixed.',
  phases: [
    { title: 'Review', detail: '10 specialists scan the repo in parallel' },
    { title: 'Auto-fix', detail: 'apply fixes for low-risk findings only' },
    { title: 'Verify fixes', detail: 'confirm each fix is correct and safe' },
    { title: 'Ticket & Report', detail: 'file ClickUp tickets and write the report' },
  ],
}

// Shared orientation every specialist needs, since each agent starts cold with
// no memory of prior work on this project.
const CONTEXT = `Inkwell is a self-hosted, multi-tenant AI novel/serial-fiction writing platform. Repo root: C:\\Users\\Home\\Inkwell (Windows; use PowerShell/Bash tools with that path). Read C:\\Users\\Home\\Inkwell\\CLAUDE.md first -- it has the non-negotiable rules for this project.

Stack: Cloudflare Workers API in src/ (Hono) + a plain-HTML/CSS/JS static frontend in web/ (Studio = index.html/app.js, Storefront = storefront.html/storefront.js, Arena = arena.html/arena.js) + Supabase Postgres in supabase/migrations/*.sql (numbered, applied by hand-pasting into the Supabase SQL Editor -- there is NO migration-tracking table, so a .sql file existing in the repo does NOT prove it was ever applied to the live database) + Stripe Connect Express + the Anthropic API.

CRITICAL architectural fact: the Worker (everything in src/) connects to Supabase with the SERVICE ROLE key, which BYPASSES ROW LEVEL SECURITY ENTIRELY. RLS policies in supabase/migrations/ do not protect any Worker-side code -- only explicit ownership/entitlement checks in the TypeScript itself do (e.g. assertOwnsManuscript in src/lib/tools/ownership.ts, reader_can_access_chapter usage in src/lib/tools/reader/). The frontend (web/) connects with the PUBLIC anon/publishable key, where RLS is the ONLY thing standing between a request and the data -- a wrong or missing RLS policy there is a live vulnerability, not just a bug. Chapter text lives in a separate chapter_bodies table (not chapters.content, which was deliberately dropped) specifically so the paywall could be enforced by RLS calling reader_can_access_chapter().

Three AI agent personas exist, each server-side, each with its own tool registry: Writer (the main collaborator, src/lib/systemPrompt.ts, tool scoping per Studio view in src/lib/tools/schemas.ts), Publisher (the "publish" view variant in the same file -- an imprint-editor persona with NO manuscript-mutation tools, by design), and Reader/"the Bookseller" (src/lib/readerSystemPrompt.ts, src/routes/readerAi.ts, tools in src/lib/tools/reader/ -- a completely separate registry from the writer's, must never share a tool name).

Money and legal exposure are real here: Stripe handles real payments (src/routes/stripe.ts, the transactions table), and ContentRating/PublishChapter enforce an Australian Consumer Law content-rating gate (src/lib/tools/contentRating.ts, publishChapter.ts). Do not make legal determinations yourself -- flag compliance gaps for a human, never assert what's legally required.

Known project history worth knowing: RLS infinite recursion was previously fixed via SECURITY DEFINER helper functions (supabase/migrations/0005). A paywall vulnerability existed where chapter text was readable by anyone regardless of price, fixed by moving text into chapter_bodies with RLS (migration 0013). Migration 0008 sat in the repo for days recorded as "applied" while its table never actually existed in the database, breaking Stripe payment recording silently. docs/gap-analysis.md has a fuller audit if you want more context, but don't assume it's currently up to date -- verify claims against the live code/repo yourself rather than trusting any doc, including this prompt, at face value.`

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
          detail: { type: 'string', description: 'concrete failure scenario or reasoning, 2-4 sentences' },
          severity: { type: 'string', enum: ['low', 'medium', 'high', 'critical'] },
          autoFixable: {
            type: 'boolean',
            description: 'true ONLY for mechanical, low-risk fixes (dead code, obviously-missing test, typo, unused import). false for ANYTHING touching auth, RLS, payments, data access, or requiring a judgment call.',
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
    key: 'security',
    label: 'Security & data access',
    prompt: `${CONTEXT}\n\nYou are the SECURITY & DATA ACCESS specialist. Audit RLS policies in supabase/migrations/*.sql, auth boundaries in src/lib/auth.ts, ownership checks in src/lib/tools/ownership.ts, and the paywall/entitlement logic (chapter_bodies policies, reader_can_access_chapter, chapter_content_for_viewer). Look specifically for: RLS policies that don't actually restrict what they claim to, missing ownership checks in any Worker tool that reads/writes a writer's or reader's data, places a client-supplied id is trusted instead of the authenticated identity, and anything a signed-out or wrong-identity caller could read/write that they shouldn't. Every autoFixable finding in this category MUST be false -- security fixes always need human review.`,
  },
  {
    key: 'correctness',
    label: 'Correctness & logic bugs',
    prompt: `${CONTEXT}\n\nYou are the CORRECTNESS & LOGIC BUGS specialist. Read through src/lib/tools/*.ts and web/*.js for wrong conditionals, off-by-one errors, unhandled edge cases (empty arrays, null/undefined, zero), broken control flow, and places the code's behavior doesn't match what its own comments claim. Focus on logic, not style. For each finding give a concrete failure scenario (specific input -> wrong output), not a vague code smell.`,
  },
  {
    key: 'quality',
    label: 'Code quality & simplification',
    prompt: `${CONTEXT}\n\nYou are the CODE QUALITY & SIMPLIFICATION specialist. Find dead code (unused functions/exports/variables), over-engineered abstractions solving problems that don't exist yet, duplicated logic that should be shared, and unnecessarily complex code that a simpler version would handle just as well. Do not flag intentional verbosity that exists for a documented reason (check comments before flagging). Dead code and clearly-safe simplifications can be autoFixable; anything that changes behavior cannot.`,
  },
  {
    key: 'tests',
    label: 'Test coverage gaps',
    prompt: `${CONTEXT}\n\nYou are the TEST COVERAGE specialist. Run \`npx vitest run\` first to see what exists. Then find: branches of tool logic (src/lib/tools/*.ts) with no test exercising them, error paths that are never triggered in any test, and recently-changed code (check git log/diff) that shipped without a corresponding test update. Missing tests for pure/deterministic logic are autoFixable (write the test); missing tests that would require mocking complex external state are not.`,
  },
  {
    key: 'migrations',
    label: 'Database & migration integrity',
    prompt: `${CONTEXT}\n\nYou are the DATABASE & MIGRATION INTEGRITY specialist. Read every file in supabase/migrations/ in order. Look for: migrations that reference tables/columns/functions not yet created by an earlier migration, DROP/ALTER statements with no guard (IF EXISTS) that would fail on a fresh apply, inconsistent naming, and any migration whose SQL looks like it would silently roll back a larger script if one statement fails (Postgres transactional DDL means one error discards the whole file -- this has bitten this project multiple times). You cannot query the live database directly, so flag anything that LOOKS risky in the SQL itself; do not claim to know what's actually applied live. Nothing in this category is autoFixable -- schema changes always need human review and manual application.`,
  },
  {
    key: 'payments',
    label: 'Payments & billing correctness',
    prompt: `${CONTEXT}\n\nYou are the PAYMENTS & BILLING specialist. Audit src/routes/stripe.ts and everything touching the transactions table. Check: webhook signature verification is actually enforced before trusting any event, fee-split math (platform_fee_usd_cents vs amount_usd_cents) is correct, status transitions (pending -> completed/failed/refunded) can't be skipped or forged from the client, idempotency (a webhook retried twice shouldn't double-grant access or double-charge), and whether a 'pending' transaction could ever incorrectly grant access. Nothing in this category is autoFixable -- payment logic always needs human review.`,
  },
  {
    key: 'agentBoundaries',
    label: 'Agent/tool boundary correctness',
    prompt: `${CONTEXT}\n\nYou are the AGENT/TOOL BOUNDARY specialist. Verify the three agent personas (Writer, Publisher, Reader) actually have the tool access their design intends: Publisher must have zero manuscript-mutation tools (check src/lib/tools/schemas.ts VIEW_TOOL_NAMES.publish), Reader's tool registry (src/lib/tools/reader/) must share no tool name with the writer registry (src/lib/tools/schemas.ts INKWELL_TOOLS) and must never expose unpublished/draft/locked content, and check src/lib/tools/viewScoping.test.ts and src/lib/tools/reader/readerTools.test.ts actually enforce these boundaries rather than just asserting happy-path behavior. Nothing in this category is autoFixable -- tool-boundary changes always need human review.`,
  },
  {
    key: 'compliance',
    label: 'Compliance flagging',
    prompt: `${CONTEXT}\n\nYou are the COMPLIANCE FLAGGING specialist. You flag gaps for a human to judge -- you never assert what the law requires. Check: does PublishChapter genuinely refuse to publish without a writer-confirmed ContentRating (src/lib/tools/publishChapter.ts)? Is there any path that publishes a chapter bypassing that gate? Are refund/terms/privacy pages referenced anywhere in the code or prompts but absent from web/ (check src/lib/systemPrompt.ts and src/lib/readerSystemPrompt.ts for promises made to users about pages that should exist)? Report gaps plainly; do not autoFix anything in this category.`,
  },
  {
    key: 'design',
    label: 'Design system consistency',
    prompt: `${CONTEXT}\n\nYou are the DESIGN SYSTEM specialist. The design system (see CLAUDE.md) is: midnight-ink backgrounds, manuscript-paper reading surfaces, red-pencil accents, gold-foil for premium/mutating/winner elements, fonts Fraunces (serif/display)/Courier Prime (mono/manuscript)/Public Sans (UI). Scan web/*.css and web/*.html for hardcoded colors/fonts that don't use the CSS custom properties in web/style.css, inconsistent use of gold-foil (it should mean something specific -- premium, a mutating AI action, a winner -- not be decorative), and accessibility issues (missing alt text, insufficient color contrast, non-semantic markup, missing aria labels on icon-only buttons). Simple hardcoded-value-to-variable swaps are autoFixable; anything requiring a layout judgment call is not.`,
  },
  {
    key: 'deployment',
    label: 'Deployment & config health',
    prompt: `${CONTEXT}\n\nYou are the DEPLOYMENT & CONFIG HEALTH specialist. Check wrangler.toml and web/wrangler.jsonc for correctness (this project was previously broken by using the legacy \`wrangler pages deploy\` path and by a stale APP_BASE_URL placeholder -- look for similar staleness). Check src/types.ts's Env interface against every env var actually referenced in code, and flag any referenced-but-undeclared or declared-but-unused variable. Check .env.example is complete and matches. Check for hardcoded values that should be config (URLs, ids) or secrets that might have leaked into a committed file. Simple env-interface/documentation sync fixes are autoFixable; anything touching actual secret values is not.`,
  },
]

phase('Review')
const reviewResults = await parallel(
  SPECIALISTS.map((s) => () =>
    agent(s.prompt, { label: `review:${s.key}`, phase: 'Review', schema: FINDING_SCHEMA }).then((r) => ({
      specialist: s.label,
      key: s.key,
      findings: (r?.findings ?? []).map((f) => ({ ...f, specialist: s.label, specialistKey: s.key })),
    })),
  ),
)

const allFindings = reviewResults.filter(Boolean).flatMap((r) => r.findings)
log(`${allFindings.length} findings across ${SPECIALISTS.length} specialists`)

// Hard gate enforced in code, not trusted to the model's own autoFixable flag:
// these categories are NEVER auto-fixed regardless of what a finder claims.
const HARD_GATE_KEYS = new Set(['security', 'payments', 'agentBoundaries', 'compliance', 'migrations'])
const autoFixCandidates = allFindings.filter((f) => f.autoFixable && !HARD_GATE_KEYS.has(f.specialistKey))
const needsApproval = allFindings.filter((f) => !autoFixCandidates.includes(f))

phase('Auto-fix')
const FIX_CAP = 5
const toFix = autoFixCandidates.slice(0, FIX_CAP)
if (autoFixCandidates.length > FIX_CAP) {
  log(`${autoFixCandidates.length - FIX_CAP} more auto-fixable findings than this run's cap of ${FIX_CAP} -- left for the next run, not dropped`)
}

const fixResults = await parallel(
  toFix.map((f) => () =>
    agent(
      `Fix this finding in the Inkwell repo at C:\\Users\\Home\\Inkwell. This was pre-classified as low-risk (${f.specialist} category, autoFixable) -- if on closer inspection it actually touches auth, RLS, payments, data access, or requires a judgment call, STOP and report that instead of fixing it.\n\nFile: ${f.file}${f.line ? ':' + f.line : ''}\nFinding: ${f.summary}\nDetail: ${f.detail}\nSuggested fix: ${f.suggestedFix || '(use your judgment, keep the change minimal and safe)'}\n\nMake the fix, then run \`npx tsc --noEmit\` and \`npx vitest run\` from the repo root to confirm nothing broke. Report exactly what you changed and the test/typecheck result.`,
      { label: `fix:${f.file}`, phase: 'Auto-fix' },
    ).then((r) => ({ ...f, fixReport: r })),
  ),
)

phase('Verify fixes')
const verifiedFixes = await parallel(
  fixResults.filter(Boolean).map((fr) => () =>
    agent(
      `Verify a fix just applied in the Inkwell repo at C:\\Users\\Home\\Inkwell. Original finding: ${fr.summary} (${fr.file}). What the fixer reports doing: ${fr.fixReport}\n\nRead the actual current state of the file(s) involved -- do not trust the fixer's self-report. Confirm: (1) the fix actually addresses the finding, (2) it didn't introduce a new problem, (3) \`npx tsc --noEmit\` and \`npx vitest run\` genuinely pass right now (run them yourself, don't trust the prior report). Default to PROBLEM if you're not fully confident.`,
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

phase('Ticket & Report')

const ticketable = [...needsApproval, ...problemFixes]
let ticketSummary = 'No ClickUp tickets filed (nothing needed approval this run).'
if (ticketable.length > 0) {
  ticketSummary = await agent(
    `You have ClickUp MCP tools available (search for them if not already loaded). Create one ClickUp task per finding below in a sensible existing list (search the workspace for an appropriate list, e.g. one related to "Inkwell" or "bugs" or "review"; if genuinely none exists, create a list called "Inkwell Review Findings" first). Title: short imperative summary. Description: include the file/line, specialist category, full detail, and severity, plus for problem-fixes note it was an auto-fix attempt that failed verification and include the reasoning. After creating them, report back a short list of what was created (task name + any id/url ClickUp gives you).\n\nFindings (JSON):\n${JSON.stringify(ticketable, null, 1)}`,
    { label: 'file-tickets', phase: 'Ticket & Report' },
  )
}

const reportBody = await agent(
  `Write a markdown review report for the Inkwell project. Save it to C:\\Users\\Home\\Inkwell\\docs\\review-reports\\ with a filename based on today's date (check with the date command if needed), e.g. 2026-07-30.md -- if a report already exists for today, append a suffix rather than overwriting it.\n\nStructure the report as:\n# Inkwell Review -- <date>\n\n## Summary\n(counts: total findings, by severity, how many auto-fixed and confirmed, how many need approval, how many auto-fix attempts failed verification)\n\n## Auto-fixed and verified\n(one line each: file, summary)\n\n## Auto-fix attempted but failed verification -- reverted or needs manual attention\n(one line each, with the verify reasoning)\n\n## Needs human approval\n(grouped by specialist, one line each: severity, file, summary, detail)\n\n## Specialist notes\n(one short paragraph per specialist on what they covered)\n\nData:\nAll findings: ${JSON.stringify(allFindings, null, 1)}\nConfirmed fixes: ${JSON.stringify(confirmedFixes.map((f) => ({ file: f.file, summary: f.summary })), null, 1)}\nFailed-verify fixes: ${JSON.stringify(problemFixes, null, 1)}\nNeeds approval: ${JSON.stringify(needsApproval, null, 1)}\n\nAfter writing the file, return the file path and the ## Summary section's content as your response.`,
  { label: 'write-report', phase: 'Ticket & Report' },
)

return {
  totalFindings: allFindings.length,
  bySeverity: {
    critical: allFindings.filter((f) => f.severity === 'critical').length,
    high: allFindings.filter((f) => f.severity === 'high').length,
    medium: allFindings.filter((f) => f.severity === 'medium').length,
    low: allFindings.filter((f) => f.severity === 'low').length,
  },
  autoFixedAndConfirmed: confirmedFixes.map((f) => ({ file: f.file, summary: f.summary })),
  // Full detail/line/suggestedFix kept here (not trimmed to a one-liner) so this
  // is directly usable as sub-builder fix instructions by a downstream workflow
  // (e.g. inkwell-management-team), not just as a human-readable chat summary.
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
  ticketSummary,
  reportSummary: reportBody,
}
