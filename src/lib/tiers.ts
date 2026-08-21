import type { Env, Tier } from '../types';

export const MODEL_BY_TIER: Record<Tier, string> = {
  quill: 'claude-haiku-4-5',
  folio: 'claude-haiku-4-5',
  imprint: 'claude-sonnet-5',
  dynasty: 'claude-sonnet-5',
};

// $ per million tokens. Sonnet 5 intro pricing expires 2026-09-01 (becomes
// $3/$15) — revisit this constant then. Haiku 4.5: $1/$5 per Anthropic's
// published pricing.
const PRICE_PER_MTOK: Record<string, { input: number; output: number }> = {
  'claude-haiku-4-5': { input: 1, output: 5 },
  'claude-sonnet-5': { input: 2, output: 10 },
};

// Real cost from the tokens the API actually reports using, not a flat
// per-call guess — a flat estimate calibrated to a ~900-token-output average
// silently undercounts spend the moment a call (e.g. writing a full chapter)
// uses meaningfully more than average, which is exactly the scenario the
// monthly spend cap (CLAUDE.md non-negotiable) exists to catch. Exported by
// model rather than tier so the reader-side usage tracker (readerUsage.ts,
// which isn't tier-based -- readers don't buy an AI tier) can use the same
// real-pricing math instead of its own separate flat guess.
export function costCentsForModel(model: string, inputTokens: number, outputTokens: number): number {
  const price = PRICE_PER_MTOK[model];
  return (inputTokens / 1_000_000) * price.input * 100 + (outputTokens / 1_000_000) * price.output * 100;
}

export function actualCostCents(tier: Tier, inputTokens: number, outputTokens: number): number {
  return costCentsForModel(MODEL_BY_TIER[tier], inputTokens, outputTokens);
}

export function monthlyMessageCap(tier: Tier, env: Env): number {
  const caps: Record<Tier, string> = {
    quill: env.RATE_LIMIT_QUILL_MONTHLY,
    folio: env.RATE_LIMIT_FOLIO_MONTHLY,
    imprint: env.RATE_LIMIT_IMPRINT_MONTHLY,
    dynasty: env.RATE_LIMIT_DYNASTY_MONTHLY,
  };
  return parseInt(caps[tier], 10);
}
