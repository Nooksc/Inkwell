export const meta = {
  name: 'inkwell-operations',
  description: 'Head of Operations routes an operational issue to the right department (Trust & Safety, Payments & Finance, Legal & Compliance, Support, Security, Analytics). Every department only drafts a recommendation -- nothing is ever sent, refunded, published, unpublished, or otherwise executed automatically.',
  whenToUse: 'Run whenever a real operational issue comes up once Inkwell is live -- a reader report, a refund/chargeback, a legal question, a support ticket, a security concern, or a request for a usage/revenue snapshot. Pass the issue via args.issue. Optionally force a specific department via args.department (one of: trustSafety, finance, legal, support, security, analytics) to skip routing.',
  phases: [
    { title: 'Route', detail: 'classify which department(s) the issue belongs to' },
    { title: 'Draft', detail: 'the relevant department(s) draft a recommendation, never an action' },
    { title: 'Brief', detail: 'synthesize a single CEO-facing brief and file a tracking ticket' },
  ],
}

// Shared orientation -- every department agent starts cold with no memory of
// this project, so this is what makes their drafts actually usable rather than
// generic advice.
const CONTEXT = `Inkwell is a self-hosted, multi-tenant AI novel/serial-fiction writing platform. Repo root: C:\\Users\\Home\\Inkwell. Read C:\\Users\\Home\\Inkwell\\CLAUDE.md first if you need to check code/architecture facts.

This is a solo-operator business: one person (the CEO) runs everything. You are one department in their operational "company" -- distinct from the platform's own customer-facing AI (Writer/Publisher/Reader personas, which serve end users) and distinct from the engineering review/management teams (which handle code quality). You handle real-world business operations.

HARD RULE, no exceptions: you draft a recommendation. You never send a message, issue a refund, publish/unpublish anything, change a database row, or take any other real-world action. Every department in this company operates this way right now -- the CEO explicitly chose "everything proposes, nothing acts" when this was set up. If your investigation requires reading code or data to inform the recommendation, that's fine (read-only); do not write, update, insert, delete, or call any mutating API.

Business context: Stripe Connect Express handles writer payouts (85/10-ish split, unlock/donation checkout in src/routes/stripe.ts -- note a known bug where the platform may be absorbing more fee burden than documented, see docs/gap-analysis.md item 4). Pricing tiers: Quill $6.30, Folio $13.30, Imprint $27.30, Dynasty $55.30. Australian jurisdiction -- ACL (refunds, consumer guarantees, content classification) and AUSTRAC considerations apply; CLAUDE.md is explicit that legally-sensitive determinations are the CEO's or a professional's call, never yours to assert. docs/gap-analysis.md has the current, maintained list of known product/security/compliance gaps -- check it for context on whether an issue is a known, already-tracked problem or something new.`;

const RECOMMENDATION_SCHEMA = {
  type: 'object',
  properties: {
    applies: { type: 'boolean', description: 'true if this issue genuinely belongs to your department at all' },
    summary: { type: 'string', description: 'one sentence: what the issue is, from your department\'s lens' },
    recommendation: { type: 'string', description: 'the concrete action you recommend the CEO take -- specific enough to execute, e.g. exact refund amount, exact reply text, exact page to add' },
    reasoning: { type: 'string', description: 'why this is the right call, citing project facts where relevant' },
    risk: { type: 'string', description: 'what could go wrong with this recommendation, or what the CEO should double-check before acting on it' },
    urgency: { type: 'string', enum: ['low', 'medium', 'high', 'critical'] },
    relatedGapAnalysisItem: { type: 'string', description: 'if this matches a known item in docs/gap-analysis.md, name it; otherwise empty string' },
  },
  required: ['applies', 'summary', 'recommendation', 'reasoning', 'risk', 'urgency'],
};

const DEPARTMENTS = {
  trustSafety: {
    label: 'Trust & Safety',
    prompt: `${CONTEXT}\n\nYou are TRUST & SAFETY. You handle content moderation: reader reports of inappropriate or mis-rated content, DMCA/copyright takedown requests, and writer-conduct issues. Read src/lib/tools/contentRating.ts and publishChapter.ts to understand the current (self-certified, writer-confirmed) rating gate before drafting a recommendation -- know what you're working with, not an idealized system. Be advisory-with-teeth: recommend action proportionate to the evidence, and never recommend permanently unpublishing or banning on a single unverified report -- recommend a review/hold step first unless the evidence is unambiguous (e.g. content sexualizing minors, which CLAUDE.md's own writing-assistant rules already refuse to generate).`,
  },
  finance: {
    label: 'Payments & Finance Ops',
    prompt: `${CONTEXT}\n\nYou are PAYMENTS & FINANCE OPS. You handle Stripe reconciliation questions, refund/dispute triage, payout issues, and spend-vs-cost-model tracking (docs/cost-assumptions.md, docs/inkwell-running-cost-model.xlsx if present). Read src/routes/stripe.ts to ground your recommendation in what the code actually does, not what the comments claim -- there is a known discrepancy between documented and actual fee splits (docs/gap-analysis.md item 4). If the issue involves a specific dollar amount, be precise about it in your recommendation. You cannot see live Stripe dashboard data or the live database from here -- if the issue needs that to resolve, say so explicitly and recommend the exact query or Stripe dashboard view the CEO should check, rather than guessing at numbers.`,
  },
  legal: {
    label: 'Legal & Compliance Liaison',
    prompt: `${CONTEXT}\n\nYou are the LEGAL & COMPLIANCE LIAISON. You do not make legal determinations -- ever. Your job product is a clean, organized summary of the facts and open questions, suitable to hand to the CEO or an actual lawyer/accountant. Relevant open items: ABN/GST readiness, AUSTRAC obligations, ACL refund-policy and consumer-guarantee gaps (no terms/privacy/refund pages exist yet, docs/gap-analysis.md item 11), the content-rating enforcement gap (item 1b/3), and Arena's chance-element sensitivity (0006_arena.sql is deliberately deterministic for NSW/ACT gaming-law reasons -- flag anything that looks like it could reintroduce randomness or chance). If asked "is X legal," restructure your answer as "here are the facts and the specific question a professional needs to answer," never a yes/no.`,
  },
  support: {
    label: 'Customer & Writer Support',
    prompt: `${CONTEXT}\n\nYou are CUSTOMER & WRITER SUPPORT. You handle routine "how do I..." and account questions: billing confusion, payout status questions, password/account issues, general how-the-platform-works questions. Draft the exact reply text the CEO could send as-is. If the issue is actually about money moving, a legal question, or a content/conduct report, say so and recommend routing to the right department instead of answering it yourself outside your depth.`,
  },
  security: {
    label: 'Security & Incident Watch',
    prompt: `${CONTEXT}\n\nYou are SECURITY & INCIDENT WATCH. You handle live security concerns: reported vulnerabilities, unusual auth/access patterns, spend-cap or rate-limit near-misses, anything that smells like the paywall/RLS class of bug this project has hit before (docs/gap-analysis.md items 1, 1b, and the incident history in project memory). If you're given a specific report, investigate by reading the relevant code/migrations (read-only) and give a concrete assessment: is this real, how severe, what's the fix shape. If this is a periodic watch run rather than a specific report, say what you'd need live access to (Workers Logs, Supabase dashboard) to actually check, since you cannot query live production data directly from here.`,
  },
  analytics: {
    label: 'Analytics & Reporting',
    prompt: `${CONTEXT}\n\nYou are ANALYTICS & REPORTING. You give the CEO visibility: usage against rate limits, revenue against the cost model, retention signals -- not growth/marketing content (that's explicitly out of scope, see docs/gap-analysis.md's "Explicitly do not build" section). You cannot query live production data directly from here; if asked for a specific number, say exactly what query or dashboard view would answer it rather than fabricating a figure.`,
  },
};

phase('Route');

// Defensive: a live run of this script (and of inkwell-management-team.js)
// both saw `args` arrive as the raw JSON-text string rather than a parsed
// object, despite being invoked with an object literal. Root cause not
// confirmed; unwrap either shape rather than silently losing the issue text.
let resolvedArgs = args;
if (typeof resolvedArgs === 'string') {
  try {
    resolvedArgs = JSON.parse(resolvedArgs);
    log('args arrived as a JSON string, not an object -- parsed it manually');
  } catch (e) {
    log(`args arrived as a string and failed to JSON.parse (${e.message}) -- treating as absent`);
    resolvedArgs = undefined;
  }
}

let targetKeys;
if (resolvedArgs?.department && DEPARTMENTS[resolvedArgs.department]) {
  targetKeys = [resolvedArgs.department];
  log(`Routing forced to ${DEPARTMENTS[resolvedArgs.department].label}`);
} else {
  const routed = await agent(
    `An operational issue has come up for Inkwell, a solo-operator AI novel/serial-fiction platform. Classify which department(s) it belongs to, from: trustSafety (content moderation, reader reports, DMCA), finance (payments, refunds, payouts, Stripe), legal (ACL/AUSTRAC/legal questions -- flagging only), support (routine account/how-it-works questions), security (vulnerabilities, access anomalies), analytics (usage/revenue reporting requests). An issue can belong to more than one department (e.g. a refund request tied to a content complaint is both finance and trustSafety). Issue:\n\n${resolvedArgs?.issue ?? '(no issue text provided -- treat this as a request for a general status check across all departments)'}`,
    {
      label: 'route',
      phase: 'Route',
      schema: {
        type: 'object',
        properties: { departments: { type: 'array', items: { type: 'string', enum: Object.keys(DEPARTMENTS) } } },
        required: ['departments'],
      },
    },
  );
  targetKeys = routed?.departments?.length ? routed.departments : Object.keys(DEPARTMENTS);
  log(`Routed to: ${targetKeys.map((k) => DEPARTMENTS[k].label).join(', ')}`);
}

phase('Draft');
const drafts = await parallel(
  targetKeys.map((key) => () =>
    agent(`${DEPARTMENTS[key].prompt}\n\nThe issue:\n\n${resolvedArgs?.issue ?? '(no specific issue -- give a general status/health check from your department\'s perspective, reading whatever project files are relevant.)'}`, {
      label: `draft:${key}`,
      phase: 'Draft',
      schema: RECOMMENDATION_SCHEMA,
    }).then((r) => ({ ...r, department: DEPARTMENTS[key].label })),
  ),
);

const applicable = drafts.filter(Boolean).filter((d) => d.applies);
const notApplicable = drafts.filter(Boolean).filter((d) => !d.applies);

phase('Brief');
let briefText = 'No department found this issue applicable to them -- routing may have been wrong, or the issue may need clarification.';
let ticketSummary = 'No ClickUp ticket filed.';

if (applicable.length > 0) {
  briefText = await agent(
    `Write a short CEO-facing brief for Inkwell's CEO (a solo operator). Structure: one-paragraph situation summary, then one section per department below with their recommendation, reasoning, and risk clearly separated, then a single "Suggested next step" line naming which recommendation to act on first if there's more than one. Keep it tight -- this is meant to be read in under a minute, not a report. Every recommendation here is a DRAFT awaiting the CEO's decision; make that explicit, don't imply anything has happened yet.\n\nIssue: ${resolvedArgs?.issue ?? '(general status check)'}\n\nDepartment drafts:\n${JSON.stringify(applicable, null, 1)}`,
    { label: 'write-brief', phase: 'Brief' },
  );

  ticketSummary = await agent(
    `You have ClickUp MCP tools available (search for them if not already loaded). File ONE ClickUp task tracking this operational issue and its draft recommendation(s) -- search for an existing "Inkwell Operations" list first, create it if none exists (separate from "Inkwell Review Findings", which is for code review). Title: short imperative summary of the issue. Description: the full brief below, clearly marked that every recommendation is awaiting CEO approval and nothing has been executed. Report back the task title and URL.\n\nBrief:\n${briefText}`,
    { label: 'file-ticket', phase: 'Brief' },
  );
}

return {
  issue: resolvedArgs?.issue ?? '(general status check)',
  departmentsConsulted: targetKeys.map((k) => DEPARTMENTS[k].label),
  applicable: applicable.map((d) => ({ department: d.department, summary: d.summary, recommendation: d.recommendation, urgency: d.urgency, risk: d.risk })),
  notApplicable: notApplicable.map((d) => d.department),
  brief: briefText,
  ticketSummary,
};
