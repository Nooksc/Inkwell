-- Real Stripe subscription tracking for writers.tier -- until now `tier`
-- defaulted every new writer to 'quill' at signup (web/app.js's
-- ensureWriterRow) with no purchase flow behind it at all: the storefront's
-- "Subscribe" buttons just linked to the Studio, and nothing ever wrote
-- stripe_customer_id/stripe_subscription_id anywhere. This adds the columns
-- src/routes/stripe.ts's new /checkout/subscribe route and webhook handlers
-- need to create/reuse a Stripe Customer and keep `tier` in sync with the
-- subscription's real lifecycle (active/past_due/canceled) instead of only
-- ever being set once at signup.

alter table writers add column if not exists stripe_customer_id text;
alter table writers add column if not exists stripe_subscription_id text;
alter table writers add column if not exists subscription_status text;

-- One Stripe customer per writer -- checkout/subscribe reuses this instead of
-- calling stripe.customers.create on every checkout attempt.
create unique index if not exists writers_stripe_customer_id_idx on writers (stripe_customer_id) where stripe_customer_id is not null;
