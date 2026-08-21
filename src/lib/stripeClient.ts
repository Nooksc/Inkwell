import Stripe from 'stripe';
import type { Env } from '../types';

// Workers have no Node net/tls stack, so the SDK needs the fetch-based HTTP
// client explicitly -- the default Node client would fail at request time.
export function stripeForEnv(env: Env): Stripe {
  return new Stripe(env.STRIPE_SECRET_KEY, {
    httpClient: Stripe.createFetchHttpClient(),
    apiVersion: '2025-02-24.acacia',
  });
}
