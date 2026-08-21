export type Tier = 'quill' | 'folio' | 'imprint' | 'dynasty';

export interface Env {
  ANTHROPIC_API_KEY: string;
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  APP_BASE_URL: string;
  RATE_LIMIT_QUILL_MONTHLY: string;
  RATE_LIMIT_FOLIO_MONTHLY: string;
  RATE_LIMIT_IMPRINT_MONTHLY: string;
  RATE_LIMIT_DYNASTY_MONTHLY: string;
  MONTHLY_SPEND_CAP_USD: string;
  // Reader agent ("the Bookseller"): readers pay no AI tier, so its limits are
  // flat rather than tier-derived -- see docs/agents/reader.md.
  RATE_LIMIT_READER_DAILY: string;
  READER_MONTHLY_SPEND_CAP_USD: string;
  STRIPE_SECRET_KEY: string;
  STRIPE_CONNECT_CLIENT_ID: string;
  STRIPE_WEBHOOK_SECRET: string;
  // Recurring Price ids from the Stripe Dashboard (Products catalogue) --
  // not secrets, safe as plain vars. One per subscription_tier.
  STRIPE_PRICE_QUILL: string;
  STRIPE_PRICE_FOLIO: string;
  STRIPE_PRICE_IMPRINT: string;
  STRIPE_PRICE_DYNASTY: string;
}
