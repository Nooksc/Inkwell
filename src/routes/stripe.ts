import { Hono } from 'hono';
import type { Env, Tier } from '../types';
import { supabaseForEnv } from '../lib/supabase';
import { authenticateUserId, authenticateWriter } from '../lib/auth';
import { stripeForEnv } from '../lib/stripeClient';

export const stripeRoutes = new Hono<{ Bindings: Env }>();

const SUBSCRIPTION_TIERS: Tier[] = ['quill', 'folio', 'imprint', 'dynasty'];

function priceIdForTier(tier: Tier, env: Env): string {
  const byTier: Record<Tier, string> = {
    quill: env.STRIPE_PRICE_QUILL,
    folio: env.STRIPE_PRICE_FOLIO,
    imprint: env.STRIPE_PRICE_IMPRINT,
    dynasty: env.STRIPE_PRICE_DYNASTY,
  };
  return byTier[tier];
}

// Platform commission. 85/10 on unlocks, 90/10 on donations (product-
// reference.md) -- the "remaining to payment processing" third slice isn't
// a separate line here: Stripe's own processing fee is deducted from the
// connected account's share automatically under a destination charge, which
// is what transfer_data.destination below sets up.
const UNLOCK_PLATFORM_FEE_RATE = 0.1;
const DONATION_PLATFORM_FEE_RATE = 0.1;
const MIN_AMOUNT_USD_CENTS = 50;
const MAX_AMOUNT_USD_CENTS = 50_000;

function validAmount(amountUsdCents: unknown): amountUsdCents is number {
  return typeof amountUsdCents === 'number' && Number.isInteger(amountUsdCents) && amountUsdCents >= MIN_AMOUNT_USD_CENTS && amountUsdCents <= MAX_AMOUNT_USD_CENTS;
}

// --- Writer payout onboarding (Stripe Connect Express, per CLAUDE.md --
// Express, not Custom, so Inkwell doesn't inherit Custom's compliance surface) ---

stripeRoutes.post('/connect/onboard', async (c) => {
  const supabase = supabaseForEnv(c.env);
  const writerId = await authenticateUserId(supabase, c.req.header('Authorization'));
  if (!writerId) return c.json({ error: 'unauthenticated' }, 401);

  const stripe = stripeForEnv(c.env);
  const { data: writer, error } = await supabase.from('writers').select('stripe_connect_account_id').eq('id', writerId).maybeSingle();
  if (error) return c.json({ error: error.message }, 500);
  if (!writer) return c.json({ error: 'writer profile not found' }, 404);

  let accountId = writer.stripe_connect_account_id;
  if (!accountId) {
    const account = await stripe.accounts.create({ type: 'express', capabilities: { transfers: { requested: true }, card_payments: { requested: true } } });
    accountId = account.id;
    const { error: saveError } = await supabase.from('writers').update({ stripe_connect_account_id: accountId }).eq('id', writerId);
    if (saveError) return c.json({ error: saveError.message }, 500);
  }

  const accountLink = await stripe.accountLinks.create({
    account: accountId,
    refresh_url: `${c.env.APP_BASE_URL}/index.html?connect=refresh`,
    return_url: `${c.env.APP_BASE_URL}/index.html?connect=complete`,
    type: 'account_onboarding',
  });

  return c.json({ url: accountLink.url });
});

stripeRoutes.get('/connect/status', async (c) => {
  const supabase = supabaseForEnv(c.env);
  const writerId = await authenticateUserId(supabase, c.req.header('Authorization'));
  if (!writerId) return c.json({ error: 'unauthenticated' }, 401);

  const { data: writer, error } = await supabase.from('writers').select('stripe_connect_account_id').eq('id', writerId).maybeSingle();
  if (error) return c.json({ error: error.message }, 500);
  if (!writer?.stripe_connect_account_id) return c.json({ connected: false });

  const stripe = stripeForEnv(c.env);
  const account = await stripe.accounts.retrieve(writer.stripe_connect_account_id);
  return c.json({
    connected: true,
    charges_enabled: account.charges_enabled,
    payouts_enabled: account.payouts_enabled,
    details_submitted: account.details_submitted,
  });
});

// --- Writer subscriptions (Quill/Folio/Imprint/Dynasty) ---

interface SubscribeRequest {
  tier: Tier;
}

stripeRoutes.post('/checkout/subscribe', async (c) => {
  const supabase = supabaseForEnv(c.env);
  const writer = await authenticateWriter(supabase, c.req.header('Authorization'));
  if (!writer) {
    return c.json({ error: 'unauthenticated' }, 401);
  }

  const body = await c.req.json<SubscribeRequest>();
  if (!SUBSCRIPTION_TIERS.includes(body.tier)) {
    return c.json({ error: `tier must be one of ${SUBSCRIPTION_TIERS.join(', ')}` }, 400);
  }

  const priceId = priceIdForTier(body.tier, c.env);
  if (!priceId) {
    // Price ids are plain (non-secret) vars in wrangler.toml -- an empty one
    // means the Stripe Product/Price for this tier hasn't been created yet,
    // not a bug in this route.
    return c.json({ error: `no Stripe price configured for tier "${body.tier}"` }, 500);
  }

  const stripe = stripeForEnv(c.env);
  const { data: writerRow, error } = await supabase.from('writers').select('stripe_customer_id, display_name').eq('id', writer.writerId).maybeSingle();
  if (error) return c.json({ error: error.message }, 500);
  if (!writerRow) return c.json({ error: 'writer profile not found' }, 404);

  // Reuse the existing Stripe Customer across tier changes/re-subscribes
  // instead of creating a new one on every checkout attempt -- Stripe treats
  // customer identity as the anchor for payment history and future invoices.
  let customerId = writerRow.stripe_customer_id;
  if (!customerId) {
    const { data: userData } = await supabase.auth.admin.getUserById(writer.writerId);
    const customer = await stripe.customers.create({
      email: userData?.user?.email ?? undefined,
      name: writerRow.display_name ?? undefined,
      metadata: { writer_id: writer.writerId },
    });
    customerId = customer.id;
    const { error: saveError } = await supabase.from('writers').update({ stripe_customer_id: customerId }).eq('id', writer.writerId);
    if (saveError) return c.json({ error: saveError.message }, 500);
  }

  const session = await stripe.checkout.sessions.create({
    mode: 'subscription',
    customer: customerId,
    line_items: [{ price: priceId, quantity: 1 }],
    // subscription_data.metadata (not just the session's) so the tier survives
    // onto customer.subscription.updated/deleted events later -- those carry
    // the Subscription object, not the Checkout Session, and have no other
    // reliable way to know which tier this subscription is for.
    subscription_data: { metadata: { writer_id: writer.writerId, tier: body.tier } },
    success_url: `${c.env.APP_BASE_URL}/index.html?billing=success`,
    cancel_url: `${c.env.APP_BASE_URL}/index.html?billing=cancelled`,
  });

  return c.json({ url: session.url });
});

// --- Reader checkout: paywall unlocks and donations ---

interface UnlockRequest {
  chapterId: string;
  amountUsdCents: number;
}

stripeRoutes.post('/checkout/unlock', async (c) => {
  const supabase = supabaseForEnv(c.env);
  const readerId = await authenticateUserId(supabase, c.req.header('Authorization'));
  if (!readerId) return c.json({ error: 'unauthenticated' }, 401);

  const body = await c.req.json<UnlockRequest>();
  if (!body.chapterId || !validAmount(body.amountUsdCents)) {
    return c.json({ error: `chapterId and an amountUsdCents between ${MIN_AMOUNT_USD_CENTS} and ${MAX_AMOUNT_USD_CENTS} are required` }, 400);
  }

  const { data: chapter, error: chapterError } = await supabase
    .from('chapters')
    .select('id, title, manuscript_id, manuscripts(writer_id, title, writers(stripe_connect_account_id))')
    .eq('id', body.chapterId)
    .eq('is_published', true)
    .maybeSingle();
  if (chapterError) return c.json({ error: chapterError.message }, 500);
  if (!chapter) return c.json({ error: 'chapter not found or not published' }, 404);

  // Supabase's join shape from a Hono/edge runtime types loosely as `any`; the
  // relationships are singular (a chapter has one manuscript, one writer).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const manuscript = (chapter as any).manuscripts;
  const writerStripeAccountId: string | null = manuscript?.writers?.stripe_connect_account_id ?? null;
  if (!writerStripeAccountId) {
    return c.json({ error: 'this writer has not completed payout onboarding yet' }, 409);
  }

  const platformFee = Math.round(body.amountUsdCents * UNLOCK_PLATFORM_FEE_RATE);
  const stripe = stripeForEnv(c.env);
  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    line_items: [
      {
        price_data: {
          currency: 'usd',
          unit_amount: body.amountUsdCents,
          product_data: { name: `Unlock: ${manuscript?.title ?? 'chapter'} — ${chapter.title ?? `chapter`}` },
        },
        quantity: 1,
      },
    ],
    payment_intent_data: {
      application_fee_amount: platformFee,
      transfer_data: { destination: writerStripeAccountId },
    },
    success_url: `${c.env.APP_BASE_URL}/storefront.html?purchase=success`,
    cancel_url: `${c.env.APP_BASE_URL}/storefront.html?purchase=cancelled`,
  });

  const { error: insertError } = await supabase.from('transactions').insert({
    type: 'unlock',
    reader_id: readerId,
    writer_id: manuscript.writer_id,
    manuscript_id: chapter.manuscript_id,
    chapter_id: chapter.id,
    amount_usd_cents: body.amountUsdCents,
    platform_fee_usd_cents: platformFee,
    stripe_checkout_session_id: session.id,
    status: 'pending',
    // See 0021_coin_unlocks.sql: 'unlock' rows now record which path they came
    // through. The Worker only ever writes the Stripe path -- the coins path
    // is written by spend_coins_to_unlock(), called directly from the client.
    unlock_method: 'stripe',
  });
  if (insertError) return c.json({ error: insertError.message }, 500);

  return c.json({ url: session.url });
});

interface DonationRequest {
  writerId: string;
  manuscriptId?: string;
  amountUsdCents: number;
}

stripeRoutes.post('/checkout/donation', async (c) => {
  const supabase = supabaseForEnv(c.env);
  const readerId = await authenticateUserId(supabase, c.req.header('Authorization'));
  if (!readerId) return c.json({ error: 'unauthenticated' }, 401);

  const body = await c.req.json<DonationRequest>();
  if (!body.writerId || !validAmount(body.amountUsdCents)) {
    return c.json({ error: `writerId and an amountUsdCents between ${MIN_AMOUNT_USD_CENTS} and ${MAX_AMOUNT_USD_CENTS} are required` }, 400);
  }

  const { data: writer, error: writerError } = await supabase.from('writers').select('stripe_connect_account_id, display_name').eq('id', body.writerId).maybeSingle();
  if (writerError) return c.json({ error: writerError.message }, 500);
  if (!writer?.stripe_connect_account_id) {
    return c.json({ error: 'this writer has not completed payout onboarding yet' }, 409);
  }

  const platformFee = Math.round(body.amountUsdCents * DONATION_PLATFORM_FEE_RATE);
  const stripe = stripeForEnv(c.env);
  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    line_items: [
      {
        price_data: {
          currency: 'usd',
          unit_amount: body.amountUsdCents,
          product_data: { name: `Donation to ${writer.display_name ?? 'writer'}` },
        },
        quantity: 1,
      },
    ],
    payment_intent_data: {
      application_fee_amount: platformFee,
      transfer_data: { destination: writer.stripe_connect_account_id },
    },
    success_url: `${c.env.APP_BASE_URL}/storefront.html?donation=success`,
    cancel_url: `${c.env.APP_BASE_URL}/storefront.html?donation=cancelled`,
  });

  const { error: insertError } = await supabase.from('transactions').insert({
    type: 'donation',
    reader_id: readerId,
    writer_id: body.writerId,
    manuscript_id: body.manuscriptId ?? null,
    amount_usd_cents: body.amountUsdCents,
    platform_fee_usd_cents: platformFee,
    stripe_checkout_session_id: session.id,
    status: 'pending',
  });
  if (insertError) return c.json({ error: insertError.message }, 500);

  return c.json({ url: session.url });
});

// --- Webhook: the only path that ever marks a transaction "completed", or
// syncs a writer's tier to their subscription's real Stripe-side status ---

function isSubscriptionTier(value: unknown): value is Tier {
  return typeof value === 'string' && (SUBSCRIPTION_TIERS as string[]).includes(value);
}

stripeRoutes.post('/webhook', async (c) => {
  const signature = c.req.header('Stripe-Signature');
  const rawBody = await c.req.text();
  const stripe = stripeForEnv(c.env);

  let event;
  try {
    // constructEventAsync (not the sync constructEvent) -- Workers has no
    // Node crypto module; this variant uses SubtleCrypto instead.
    event = await stripe.webhooks.constructEventAsync(rawBody, signature ?? '', c.env.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    return c.json({ error: `webhook signature verification failed: ${(err as Error).message}` }, 400);
  }

  const supabase = supabaseForEnv(c.env);

  // mode: 'payment' (unlocks/donations) has a matching pending transactions
  // row to flip to completed; mode: 'subscription' has no transactions row at
  // all -- it's handled below via the Subscription object's own metadata
  // instead, since a subscription checkout has no single payment_intent.
  if (event.type === 'checkout.session.completed' && event.data.object.mode === 'payment') {
    const session = event.data.object;
    const paymentIntentId = typeof session.payment_intent === 'string' ? session.payment_intent : (session.payment_intent?.id ?? null);
    const { error } = await supabase
      .from('transactions')
      .update({ status: 'completed', stripe_payment_intent_id: paymentIntentId })
      .eq('stripe_checkout_session_id', session.id);
    if (error) return c.json({ error: error.message }, 500);
  }

  // Covers both the initial subscribe (this fires alongside
  // checkout.session.completed) and any later plan change/renewal -- 'active'
  // and 'trialing' are the only statuses that should actually grant the tier;
  // everything else (past_due, unpaid, incomplete_expired) should not let a
  // writer keep a paid tier's model routing/rate limits.
  if (event.type === 'customer.subscription.created' || event.type === 'customer.subscription.updated') {
    const subscription = event.data.object;
    const writerId = subscription.metadata?.writer_id;
    const tier = subscription.metadata?.tier;
    if (writerId && isSubscriptionTier(tier)) {
      const grantsTier = subscription.status === 'active' || subscription.status === 'trialing';
      const { error } = await supabase
        .from('writers')
        .update({
          stripe_subscription_id: subscription.id,
          subscription_status: subscription.status,
          tier: grantsTier ? tier : 'quill',
        })
        .eq('id', writerId);
      if (error) return c.json({ error: error.message }, 500);
    }
  }

  // Subscription fully ended (cancelled, or payment failures exhausted
  // Stripe's retry schedule) -- drop back to the baseline tier rather than
  // leaving a writer stuck on a plan they're no longer paying for.
  if (event.type === 'customer.subscription.deleted') {
    const subscription = event.data.object;
    const writerId = subscription.metadata?.writer_id;
    if (writerId) {
      const { error } = await supabase
        .from('writers')
        .update({ subscription_status: 'canceled', tier: 'quill' })
        .eq('id', writerId);
      if (error) return c.json({ error: error.message }, 500);
    }
  }

  return c.json({ received: true });
});
