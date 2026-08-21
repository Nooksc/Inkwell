import type { Env, Tier } from '../types';
import { supabaseForEnv } from './supabase';
import { monthlyMessageCap } from './tiers';
import { currentMonth } from './dateUtil';

export interface UsageCheck {
  allowed: boolean;
  reason?: 'rate_limit' | 'spend_cap';
}

export async function checkUsage(env: Env, writerId: string, tier: Tier): Promise<UsageCheck> {
  const supabase = supabaseForEnv(env);
  const month = currentMonth();
  const { data } = await supabase
    .from('ai_usage_counters')
    .select('message_count, spend_usd_cents')
    .eq('writer_id', writerId)
    .eq('month', month)
    .maybeSingle();

  const messageCount = data?.message_count ?? 0;
  const spendCents = data?.spend_usd_cents ?? 0;
  const spendCapCents = parseInt(env.MONTHLY_SPEND_CAP_USD, 10) * 100;

  if (messageCount >= monthlyMessageCap(tier, env)) {
    return { allowed: false, reason: 'rate_limit' };
  }
  if (spendCents >= spendCapCents) {
    return { allowed: false, reason: 'spend_cap' };
  }
  return { allowed: true };
}

// Called only after a successful Anthropic response, so a rejected/failed call
// never counts against the writer's cap. The check-then-increment gap this
// leaves under concurrent requests is the "simple running counter" the docs
// call acceptable at launch scale — revisit if traffic grows.
//
// message_count still increments by exactly 1 per writer-facing request (the
// rate limit is about how many messages a writer sends), but a single request
// can drive a tool-use loop that calls the Anthropic API several times —
// costCents is the caller's sum of actualCostCents() across every one of
// those calls, from each response's real token usage, so the spend cap tracks
// what actually happened rather than a flat per-call guess.
export async function recordUsage(env: Env, writerId: string, tier: Tier, costCents: number): Promise<void> {
  const supabase = supabaseForEnv(env);
  const month = currentMonth();
  const { error } = await supabase.rpc('increment_ai_usage', {
    p_writer_id: writerId,
    p_month: month,
    p_cost_cents: costCents,
  });
  // If this fails the counters stop moving and both the rate limit and the spend
  // cap silently stop applying, with the endpoint still returning 200s. Nothing
  // else would reveal it, so it must reach the logs.
  if (error) {
    console.error('CRITICAL: AI usage not recorded, rate limit and spend cap are not being enforced', {
      writerId,
      tier,
      costCents,
      error: error.message,
    });
  }
}
