import type { Env } from '../types';
import { supabaseForEnv } from './supabase';
import { currentMonth, today } from './dateUtil';

// Readers don't buy an AI tier, so the Bookseller is bounded by three
// independent limits rather than by what someone paid for (docs/agents/reader.md):
// Haiku only, a flat per-reader daily message cap, and a platform-wide monthly
// spend ceiling. All three are checked server-side before any Anthropic call.
export const READER_MODEL = 'claude-haiku-4-5';

export interface ReaderUsageCheck {
  allowed: boolean;
  reason?: 'daily_limit' | 'platform_spend_cap';
  used?: number;
  limit?: number;
}

function dailyLimit(env: Env): number {
  const parsed = parseInt(env.RATE_LIMIT_READER_DAILY ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 10;
}

function platformCapCents(env: Env): number {
  const parsed = parseFloat(env.READER_MONTHLY_SPEND_CAP_USD ?? '');
  return (Number.isFinite(parsed) && parsed > 0 ? parsed : 50) * 100;
}

export async function checkReaderUsage(env: Env, readerId: string): Promise<ReaderUsageCheck> {
  const supabase = supabaseForEnv(env);
  const limit = dailyLimit(env);

  const [{ data: daily }, { data: monthly }] = await Promise.all([
    supabase.from('reader_ai_daily').select('message_count').eq('reader_id', readerId).eq('day', today()).maybeSingle(),
    supabase.from('reader_ai_monthly').select('spend_usd_cents').eq('month', currentMonth()).maybeSingle(),
  ]);

  const used = daily?.message_count ?? 0;
  if (used >= limit) {
    return { allowed: false, reason: 'daily_limit', used, limit };
  }

  if ((monthly?.spend_usd_cents ?? 0) >= platformCapCents(env)) {
    return { allowed: false, reason: 'platform_spend_cap' };
  }

  return { allowed: true, used, limit };
}

// Recorded only after a successful response, so a failed call never costs a
// reader one of their ten. costCents is the caller's sum of
// costCentsForModel(READER_MODEL, ...) across every Anthropic call the tool
// loop made, from each response's real token usage -- see the equivalent
// comment on recordUsage() in usage.ts for why this replaced a flat guess.
export async function recordReaderUsage(env: Env, readerId: string, costCents: number): Promise<void> {
  const supabase = supabaseForEnv(env);
  const { error } = await supabase.rpc('increment_reader_ai_usage', {
    p_reader_id: readerId,
    p_day: today(),
    p_month: currentMonth(),
    p_cost_cents: costCents,
  });
  // A silent failure here means usage is never recorded, so the daily cap and
  // the platform spend ceiling both quietly stop applying -- unlimited free AI,
  // with nothing visibly broken. Loud in the logs is the whole point.
  if (error) {
    console.error('CRITICAL: reader AI usage not recorded, quotas are not being enforced', {
      readerId,
      costCents,
      error: error.message,
    });
  }
}
