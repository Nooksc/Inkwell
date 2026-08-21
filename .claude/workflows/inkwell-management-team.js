export const meta = {
  name: 'inkwell-management-team',
  description: 'Head manager + specialist sub-builders fix findings surfaced by inkwell-review-team. Gated categories (security, payments, compliance, migrations, agent boundaries) always draft a proposal and wait for human approval -- never applied automatically.',
  whenToUse: 'Run after inkwell-review-team, passing its findings via args.findings, to actually fix what it found. Can also run standalone (no args) to pick up whatever is in the latest review report and open ClickUp tickets.',
  phases: [
    { title: 'Gather', detail: 'load findings from args, the latest report, or ClickUp' },
    { title: 'Fix', detail: 'non-gated specialists batch-fix their own findings' },
    { title: 'Verify fixes', detail: 'each specialist batch gets independently re-checked' },
    { title: 'Propose', detail: 'gated-category specialists draft fixes without applying them' },
    { title: 'Report & Ticket', detail: 'update ClickUp, write the management report' },
  ],
}

// Kept in sync with inkwell-review-team.js's CONTEXT -- both scripts brief
// cold-started agents on the same project facts so findings and fixes speak
// the same language.
const CONTEXT = `Inkwell is a self-hosted, multi-tenant AI novel/serial-fiction writing platform. Repo root: C:\\Users\\Home\\Inkwell (Windows; use PowerShell/Bash tools with that path). Read C:\\Users\\Home\\Inkwell\\CLAUDE.md first -- it has the non-negotiable rules for this project.

Stack: Cloudflare Workers API in src/ (Hono) + a plain-HTML/CSS/JS static frontend in web/ (Studio = index.html/app.js, Storefront = storefront.html/storefront.js, Arena = arena.html/arena.js) + Supabase Postgres in supabase/migrations/*.sql (numbered, applied by hand-pasting into the Supabase SQL Editor -- there is NO migration-tracking table) + Stripe Connect Express + the Anthropic API.

CRITICAL: the Worker (src/) connects to Supabase with the SERVICE ROLE key, which BYPASSES ROW LEVEL SECURITY ENTIRELY -- only explicit ownership/entitlement checks in the TypeScript protect Worker-side data access. The frontend (web/) connects with the public anon key, where RLS is the only real boundary. Chapter text lives in chapter_bodies (not chapters.content, which was removed) so the paywall can be enforced by RLS.

Three AI agent personas exist server-side, each with its own tool registry: Writer (src/lib/systemPrompt.ts), Publisher (the "publish" view variant, no manuscript-mutation tools by design), Reader/"the Bookseller" (src/lib/readerSystemPrompt.ts, src/lib/tools/reader/ -- shares no tool name with the writer registry). Real money (Stripe, src/routes/stripe.ts, the transactions table) and real legal exposure (ACL content-rating gate in src/lib/tools/contentRating.ts / publishChapter.ts) are live here.

Before changing anything, run \`npx tsc --noEmit\` and \`npx vitest run\` from the repo root to see the current baseline.`

const SPECIALIST_LABELS = {
  security: 'Security & data access',
  correctness: 'Correctness & logic bugs',
  quality: 'Code quality & simplification',
  tests: 'Test coverage gaps',
  migrations: 'Database & migration integrity',
  payments: 'Payments & billing correctness',
  agentBoundaries: 'Agent/tool boundary correctness',
  compliance: 'Compliance flagging',
  design: 'Design system consistency',
  deployment: 'Deployment & config health',
}
const LABEL_TO_KEY = Object.fromEntries(Object.entries(SPECIALIST_LABELS).map(([k, v]) => [v, k]))

// These NEVER get auto-applied, regardless of what a finding claims about
// itself -- enforced here in code, matching the same hard gate in
// inkwell-review-team.js. The user explicitly chose (twice) to keep this gate
// when asked whether the management team should have full autonomy.
const GATED_KEYS = new Set(['security', 'payments', 'agentBoundaries', 'compliance', 'migrations'])

const FINDING_SCHEMA_PROPS = {
  specialist: { type: 'string', description: `must exactly match one of: ${Object.values(SPECIALIST_LABELS).join(', ')}` },
  file: { type: 'string' },
  line: { type: 'number' },
  summary: { type: 'string' },
  detail: { type: 'string' },
  severity: { type: 'string', enum: ['low', 'medium', 'high', 'critical'] },
  suggestedFix: { type: 'string' },
}

phase('Gather')

// Defensive: two live runs (this script and inkwell-operations.js) both saw
// `args` arrive as the raw JSON-text string rather than a parsed object,
// despite being invoked with an object literal -- root cause not confirmed
// (likely the tool-call layer treating a large/plain text parameter as a
// string rather than a structured value), so this unwraps either shape rather
// than silently falling back to gather-mode again if it recurs.
let resolvedArgs = args
if (typeof resolvedArgs === 'string') {
  try {
    resolvedArgs = JSON.parse(resolvedArgs)
    log('args arrived as a JSON string, not an object -- parsed it manually')
  } catch (e) {
    log(`args arrived as a string and failed to JSON.parse (${e.message}) -- treating as absent`)
    resolvedArgs = undefined
  }
}

let findings = Array.isArray(resolvedArgs?.findings) ? resolvedArgs.findings : null
if (findings && findings.length > 0) {
  log(`Using ${findings.length} findings passed in directly (chained from a review run)`)
} else {
  log('No findings passed in -- gathering from the latest review report and open ClickUp tickets')
  const gathered = await agent(
    `${CONTEXT}\n\nFind the most recent file in C:\\Users\\Home\\Inkwell\\docs\\review-reports\\ (by filename/date) and read it. Extract every finding listed under "Needs human approval" and "Auto-fix attempted but failed verification" -- for each, capture its specialist category (matching the report's own section headers), file, line if given, a one-sentence summary, the full detail/reasoning, severity, and any suggested fix mentioned.\n\nAlso search ClickUp (MCP tools available -- look them up if not loaded) for open tasks related to this Inkwell review. For any finding that already has a matching ClickUp task, note that so it isn't duplicated.\n\nReturn every finding found, deduplicated. If no report file exists at all, return an empty findings array and say so.`,
    { label: 'gather', phase: 'Gather', schema: { type: 'object', properties: { findings: { type: 'array', items: { type: 'object', properties: FINDING_SCHEMA_PROPS, required: ['specialist', 'file', 'summary', 'detail', 'severity'] } } }, required: ['findings'] } },
  )
  findings = gathered?.findings ?? []
}

// Normalize: attach specialistKey, drop anything that doesn't map to a known
// specialist rather than guessing where it belongs.
findings = findings
  .map((f) => ({ ...f, specialistKey: LABEL_TO_KEY[f.specialist] }))
  .filter((f) => {
    if (!f.specialistKey) log(`Dropping a finding with unrecognized specialist "${f.specialist}" (${f.file}) -- couldn't route it safely`)
    return Boolean(f.specialistKey)
  })

log(`${findings.length} findings to work through`)

if (findings.length === 0) {
  return { message: 'Nothing to fix -- no findings gathered.', fixed: [], failedVerification: [], proposals: [] }
}

const byKey = (key) => findings.filter((f) => f.specialistKey === key)
const nonGatedKeys = Object.keys(SPECIALIST_LABELS).filter((k) => !GATED_KEYS.has(k))
const gatedKeysWithWork = Object.keys(SPECIALIST_LABELS).filter((k) => GATED_KEYS.has(k) && byKey(k).length > 0)
const nonGatedKeysWithWork = nonGatedKeys.filter((k) => byKey(k).length > 0)

phase('Fix')
// One agent per specialist domain (not per finding) -- mirrors the review
// team's 1-agent-per-specialist shape and keeps total agent count bounded
// regardless of how many individual findings exist within a domain.
const fixBatches = await parallel(
  nonGatedKeysWithWork.map((key) => () => {
    const domainFindings = byKey(key)
    return agent(
      `${CONTEXT}\n\nYou are the ${SPECIALIST_LABELS[key]} FIXER. Apply fixes for ALL of the findings below, from a prior review pass of the Inkwell repo. These were classified as not needing special approval -- but use judgment per finding: if one actually touches auth, RLS, payments, data access, or a legal/compliance call, SKIP that specific finding (don't fix it) and say why in your report instead.\n\nFindings:\n${JSON.stringify(domainFindings, null, 1)}\n\nFor each finding you do fix: make the change, keeping it minimal and scoped. When done with all of them, run \`npx tsc --noEmit\` and \`npx vitest run\` once from the repo root. Report, for EACH finding: whether you fixed it or skipped it and why, what exactly changed, and the final typecheck/test result.`,
      { label: `fix:${key}`, phase: 'Fix' },
    ).then((report) => ({ key, findings: domainFindings, report }))
  }),
)

phase('Verify fixes')
const verifiedBatches = await parallel(
  fixBatches.filter(Boolean).map((batch) => () =>
    agent(
      `${CONTEXT}\n\nVerify the fixes just applied by the ${SPECIALIST_LABELS[batch.key]} fixer. Findings it was given:\n${JSON.stringify(batch.findings, null, 1)}\n\nWhat it reports doing:\n${batch.report}\n\nRead the actual current file state yourself for each finding -- do not trust the report. Run \`npx tsc --noEmit\` and \`npx vitest run\` yourself right now. For EACH finding in the list, give a verdict: CONFIRMED (genuinely fixed and safe), SKIPPED (the fixer correctly declined it), or PROBLEM (claimed fixed but isn't, or broke something, or you're not confident). Default to PROBLEM over CONFIRMED when uncertain.`,
      {
        label: `verify:${batch.key}`,
        phase: 'Verify fixes',
        schema: {
          type: 'object',
          properties: {
            results: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  file: { type: 'string' },
                  summary: { type: 'string' },
                  verdict: { type: 'string', enum: ['CONFIRMED', 'SKIPPED', 'PROBLEM'] },
                  reasoning: { type: 'string' },
                },
                required: ['file', 'summary', 'verdict', 'reasoning'],
              },
            },
          },
          required: ['results'],
        },
      },
    ).then((v) => ({ ...batch, verify: v?.results ?? [] })),
  ),
)

const confirmedFixes = verifiedBatches.filter(Boolean).flatMap((b) => b.verify.filter((r) => r.verdict === 'CONFIRMED').map((r) => ({ ...r, specialist: SPECIALIST_LABELS[b.key] })))
const problemFixes = verifiedBatches.filter(Boolean).flatMap((b) => b.verify.filter((r) => r.verdict === 'PROBLEM').map((r) => ({ ...r, specialist: SPECIALIST_LABELS[b.key] })))
const skippedByFixer = verifiedBatches.filter(Boolean).flatMap((b) => b.verify.filter((r) => r.verdict === 'SKIPPED').map((r) => ({ ...r, specialist: SPECIALIST_LABELS[b.key] })))

phase('Propose')
// Gated categories NEVER get applied automatically -- these agents are
// explicitly told not to edit anything, only to draft a proposal for a human
// to approve. This is the one hard line the user drew when setting this team up.
const proposalBatches = await parallel(
  gatedKeysWithWork.map((key) => () => {
    const domainFindings = byKey(key)
    return agent(
      `${CONTEXT}\n\nYou are the ${SPECIALIST_LABELS[key]} specialist. Do NOT edit, create, or delete any files -- you are drafting proposals only, for a human to review and explicitly approve before anything is applied. This is a hard rule for this category, not a suggestion.\n\nFor each finding below, read the relevant code carefully and write: the exact file(s) and a precise before/after description of the change, your reasoning for why it's correct, and any risk or tradeoff a human should weigh before approving it. If on closer inspection a finding looks like a false positive, say so instead of proposing a fix.\n\nFindings:\n${JSON.stringify(domainFindings, null, 1)}`,
      {
        label: `propose:${key}`,
        phase: 'Propose',
        schema: {
          type: 'object',
          properties: {
            proposals: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  file: { type: 'string' },
                  summary: { type: 'string' },
                  proposedFix: { type: 'string' },
                  reasoning: { type: 'string' },
                  risk: { type: 'string' },
                  falsePositive: { type: 'boolean' },
                },
                required: ['file', 'summary', 'proposedFix', 'reasoning', 'risk'],
              },
            },
          },
          required: ['proposals'],
        },
      },
    ).then((r) => (r?.proposals ?? []).map((p) => ({ ...p, specialist: SPECIALIST_LABELS[key] })))
  }),
)
const proposals = proposalBatches.filter(Boolean).flat()

phase('Report & Ticket')

let ticketSummary = 'No ClickUp tickets touched.'
if (proposals.length > 0 || problemFixes.length > 0) {
  ticketSummary = await agent(
    `You have ClickUp MCP tools available (search for them if not already loaded). For each PROPOSAL below, create or update a ClickUp task titled with the finding summary, tagged clearly "PROPOSED FIX -- AWAITING APPROVAL", with a description containing the full proposed fix, reasoning, and risk -- written so the task owner can approve or reject just by reading it. For each PROBLEM (an auto-fix attempt that failed verification), create or update a task tagged "AUTO-FIX FAILED -- NEEDS MANUAL ATTENTION" with the reasoning included. Search first for an existing matching task before creating a duplicate. Report back what you created/updated.\n\nProposals (need approval):\n${JSON.stringify(proposals, null, 1)}\n\nFailed auto-fixes (need manual attention):\n${JSON.stringify(problemFixes, null, 1)}`,
    { label: 'file-tickets', phase: 'Report & Ticket' },
  )
}

const reportBody = await agent(
  `Write a markdown management report for the Inkwell project. Save it to C:\\Users\\Home\\Inkwell\\docs\\review-reports\\ with a filename based on today's date and "-management" suffix (check the date via a shell command if needed), e.g. 2026-07-30-management.md -- append a suffix instead of overwriting if one already exists for today.\n\nStructure:\n# Inkwell Management Team Run -- <date>\n\n## Summary\n(counts: findings processed, fixed+confirmed, skipped by fixer as out of scope, failed verification, proposals awaiting approval)\n\n## Fixed and verified\n(one line each: specialist, file, summary)\n\n## Failed verification -- needs manual attention\n(one line each: specialist, file, summary, reasoning)\n\n## Awaiting your approval\n(grouped by specialist -- these were deliberately NOT applied. For each: file, summary, the proposed fix, reasoning, and risk, formatted so it's easy to say yes/no to each one)\n\nData:\nConfirmed: ${JSON.stringify(confirmedFixes, null, 1)}\nSkipped by fixer: ${JSON.stringify(skippedByFixer, null, 1)}\nFailed verification: ${JSON.stringify(problemFixes, null, 1)}\nProposals: ${JSON.stringify(proposals, null, 1)}\n\nAfter writing the file, return its path and the ## Summary section content.`,
  { label: 'write-report', phase: 'Report & Ticket' },
)

return {
  processed: findings.length,
  fixedAndConfirmed: confirmedFixes.map((f) => ({ specialist: f.specialist, file: f.file, summary: f.summary })),
  skippedByFixer: skippedByFixer.map((f) => ({ specialist: f.specialist, file: f.file, summary: f.summary, reasoning: f.reasoning })),
  failedVerification: problemFixes.map((f) => ({ specialist: f.specialist, file: f.file, summary: f.summary, reasoning: f.reasoning })),
  awaitingApproval: proposals.map((p) => ({ specialist: p.specialist, file: p.file, summary: p.summary, proposedFix: p.proposedFix, risk: p.risk, falsePositive: p.falsePositive ?? false })),
  ticketSummary,
  reportSummary: reportBody,
}
