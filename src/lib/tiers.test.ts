import { describe, it, expect } from 'vitest';
import { actualCostCents, costCentsForModel, monthlyMessageCap, MODEL_BY_TIER } from './tiers';
import type { Env, Tier } from '../types';

// Pure functions underpinning the Phase-0 spend-cap/rate-limit safety rails
// (CLAUDE.md). Table-driven so every tier's cap/cost boundary is pinned down.

function fakeEnv(overrides: Partial<Env> = {}): Env {
  return {
    ANTHROPIC_API_KEY: 'k',
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'k',
    APP_BASE_URL: 'https://inkwell.example',
    RATE_LIMIT_QUILL_MONTHLY: '100',
    RATE_LIMIT_FOLIO_MONTHLY: '300',
    RATE_LIMIT_IMPRINT_MONTHLY: '1000',
    RATE_LIMIT_DYNASTY_MONTHLY: '5000',
    MONTHLY_SPEND_CAP_USD: '50',
    RATE_LIMIT_READER_DAILY: '10',
    READER_MONTHLY_SPEND_CAP_USD: '50',
    STRIPE_SECRET_KEY: 'k',
    STRIPE_CONNECT_CLIENT_ID: 'k',
    STRIPE_WEBHOOK_SECRET: 'k',
    STRIPE_PRICE_QUILL: 'price_quill',
    STRIPE_PRICE_FOLIO: 'price_folio',
    STRIPE_PRICE_IMPRINT: 'price_imprint',
    STRIPE_PRICE_DYNASTY: 'price_dynasty',
    ...overrides,
  };
}

describe('actualCostCents', () => {
  // 1,000,000 tokens each way makes the per-MTok price read directly off the
  // result, so a wrong constant fails loudly rather than needing decoding.
  it.each<[Tier, number, number]>([
    ['quill', 1, 5],
    ['folio', 1, 5],
    ['imprint', 2, 10],
    ['dynasty', 2, 10],
  ])('prices %s at its model\'s real per-token rate ($%d/MTok in, $%d/MTok out)', (tier, inputPricePerMTok, outputPricePerMTok) => {
    expect(actualCostCents(tier, 1_000_000, 0)).toBeCloseTo(inputPricePerMTok * 100, 6);
    expect(actualCostCents(tier, 0, 1_000_000)).toBeCloseTo(outputPricePerMTok * 100, 6);
  });

  it('scales linearly with output tokens, not a flat per-call guess', () => {
    // A short reply and a full chapter must cost differently -- the whole
    // point of moving off a flat per-call estimate. Same input tokens both
    // times isolates the output-token scaling this bug fix was about.
    const shortReply = actualCostCents('quill', 4000, 200);
    const fullChapter = actualCostCents('quill', 4000, 4000);
    expect(fullChapter).toBeGreaterThan(shortReply * 3);
  });

  it('routes sonnet tiers and haiku tiers to the models tiers.ts declares', () => {
    expect(MODEL_BY_TIER.imprint).toBe('claude-sonnet-5');
    expect(MODEL_BY_TIER.dynasty).toBe('claude-sonnet-5');
    expect(MODEL_BY_TIER.quill).toBe('claude-haiku-4-5');
    expect(MODEL_BY_TIER.folio).toBe('claude-haiku-4-5');
  });
});

describe('costCentsForModel', () => {
  it('is what actualCostCents delegates to, keyed by model instead of tier', () => {
    expect(costCentsForModel('claude-haiku-4-5', 1_000_000, 1_000_000)).toBeCloseTo(actualCostCents('quill', 1_000_000, 1_000_000), 6);
    expect(costCentsForModel('claude-sonnet-5', 1_000_000, 1_000_000)).toBeCloseTo(actualCostCents('dynasty', 1_000_000, 1_000_000), 6);
  });
});

describe('monthlyMessageCap', () => {
  it.each<[Tier, keyof Env, number]>([
    ['quill', 'RATE_LIMIT_QUILL_MONTHLY', 100],
    ['folio', 'RATE_LIMIT_FOLIO_MONTHLY', 300],
    ['imprint', 'RATE_LIMIT_IMPRINT_MONTHLY', 1000],
    ['dynasty', 'RATE_LIMIT_DYNASTY_MONTHLY', 5000],
  ])('reads %s cap from its own env var', (tier, _envKey, expected) => {
    expect(monthlyMessageCap(tier, fakeEnv())).toBe(expected);
  });

  it('parses the configured value as an integer', () => {
    const env = fakeEnv({ RATE_LIMIT_DYNASTY_MONTHLY: '12345' });
    expect(monthlyMessageCap('dynasty', env)).toBe(12345);
  });
});
