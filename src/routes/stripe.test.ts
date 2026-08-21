import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../lib/supabase', () => ({
  supabaseForEnv: vi.fn(),
}));
vi.mock('../lib/auth', () => ({
  authenticateWriter: vi.fn(),
  authenticateUserId: vi.fn(),
}));
vi.mock('../lib/stripeClient', () => ({
  stripeForEnv: vi.fn(),
}));

import { stripeRoutes } from './stripe';
import { supabaseForEnv } from '../lib/supabase';
import { authenticateWriter, authenticateUserId } from '../lib/auth';
import { stripeForEnv } from '../lib/stripeClient';

const FAKE_ENV = {
  APP_BASE_URL: 'https://inkwell.example',
  STRIPE_SECRET_KEY: 'sk',
  STRIPE_WEBHOOK_SECRET: 'whsec_test',
  STRIPE_PRICE_QUILL: 'price_quill',
  STRIPE_PRICE_FOLIO: 'price_folio',
  STRIPE_PRICE_IMPRINT: 'price_imprint',
  STRIPE_PRICE_DYNASTY: '',
};

// Mirrors the fakeSupabase shape used by manuscript.test.ts/outlineTrack.test.ts
// (chainable select/eq, a maybeSingle terminal, and a bare update() awaited
// directly via .then) -- extended here with .auth.admin.getUserById, the one
// admin-API call /checkout/subscribe makes when creating a brand-new Stripe
// customer.
function fakeSupabase(opts: {
  writerRow?: Record<string, unknown> | null;
  writerSelectError?: { message: string } | null;
  updateError?: { message: string } | null;
  authUserEmail?: string;
  onUpdate?: (patch: Record<string, unknown>) => void;
}) {
  const builder: Record<string, unknown> = {};
  let updatePatch: Record<string, unknown> | undefined;
  builder.select = vi.fn(() => builder);
  builder.eq = vi.fn(() => builder);
  builder.update = vi.fn((patch: Record<string, unknown>) => {
    updatePatch = patch;
    return builder;
  });
  builder.maybeSingle = vi.fn(async () => ({
    data: opts.writerRow === undefined ? { stripe_customer_id: null, display_name: 'Test Writer' } : opts.writerRow,
    error: opts.writerSelectError ?? null,
  }));
  builder.then = (onResolve: (v: unknown) => unknown, onReject?: (e: unknown) => unknown) => {
    if (opts.onUpdate && updatePatch) opts.onUpdate(updatePatch);
    return Promise.resolve({ data: null, error: opts.updateError ?? null }).then(onResolve, onReject);
  };

  return {
    from: vi.fn(() => builder),
    auth: {
      admin: {
        getUserById: vi.fn(async () => ({ data: { user: { email: opts.authUserEmail ?? 'writer@example.com' } } })),
      },
    },
  };
}

function fakeStripe(opts: {
  createdCustomerId?: string;
  checkoutSessionUrl?: string;
  webhookEvent?: unknown;
  onCustomerCreate?: (params: unknown) => void;
  onSessionCreate?: (params: unknown) => void;
}) {
  return {
    customers: {
      create: vi.fn(async (params: unknown) => {
        opts.onCustomerCreate?.(params);
        return { id: opts.createdCustomerId ?? 'cus_new' };
      }),
    },
    checkout: {
      sessions: {
        create: vi.fn(async (params: unknown) => {
          opts.onSessionCreate?.(params);
          return { id: 'cs_test_sub_1', url: opts.checkoutSessionUrl ?? 'https://checkout.stripe.com/c/pay/cs_test_sub_1' };
        }),
      },
    },
    webhooks: {
      constructEventAsync: vi.fn(async () => opts.webhookEvent),
    },
  };
}

beforeEach(() => {
  vi.mocked(authenticateWriter).mockReset();
  vi.mocked(authenticateUserId).mockReset();
  vi.mocked(supabaseForEnv).mockReset();
  vi.mocked(stripeForEnv).mockReset();
});

describe('POST /checkout/subscribe', () => {
  it('rejects unauthenticated callers before touching Stripe', async () => {
    vi.mocked(authenticateWriter).mockResolvedValue(null);
    const stripe = fakeStripe({});
    vi.mocked(stripeForEnv).mockReturnValue(stripe as never);
    vi.mocked(supabaseForEnv).mockReturnValue(fakeSupabase({}) as never);

    const res = await stripeRoutes.request(
      '/checkout/subscribe',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tier: 'folio' }) },
      FAKE_ENV,
    );

    expect(res.status).toBe(401);
    expect(stripe.customers.create).not.toHaveBeenCalled();
  });

  it('rejects an invalid tier', async () => {
    vi.mocked(authenticateWriter).mockResolvedValue({ writerId: 'w1', tier: 'quill' });
    vi.mocked(supabaseForEnv).mockReturnValue(fakeSupabase({}) as never);
    vi.mocked(stripeForEnv).mockReturnValue(fakeStripe({}) as never);

    const res = await stripeRoutes.request(
      '/checkout/subscribe',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tier: 'platinum' }) },
      FAKE_ENV,
    );

    expect(res.status).toBe(400);
  });

  it('returns a clear 500 when the tier has no Stripe price configured yet', async () => {
    vi.mocked(authenticateWriter).mockResolvedValue({ writerId: 'w1', tier: 'quill' });
    vi.mocked(supabaseForEnv).mockReturnValue(fakeSupabase({}) as never);
    vi.mocked(stripeForEnv).mockReturnValue(fakeStripe({}) as never);

    // FAKE_ENV.STRIPE_PRICE_DYNASTY is deliberately '' -- simulates a tier
    // whose Stripe Product/Price hasn't been created yet.
    const res = await stripeRoutes.request(
      '/checkout/subscribe',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tier: 'dynasty' }) },
      FAKE_ENV,
    );

    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/no Stripe price configured/);
  });

  it('returns 404 when the writer row is missing', async () => {
    vi.mocked(authenticateWriter).mockResolvedValue({ writerId: 'w1', tier: 'quill' });
    vi.mocked(supabaseForEnv).mockReturnValue(fakeSupabase({ writerRow: null }) as never);
    vi.mocked(stripeForEnv).mockReturnValue(fakeStripe({}) as never);

    const res = await stripeRoutes.request(
      '/checkout/subscribe',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tier: 'folio' }) },
      FAKE_ENV,
    );

    expect(res.status).toBe(404);
  });

  it('creates a new Stripe customer from the writer auth email/display name when none is stored yet, and saves it', async () => {
    let savedPatch: Record<string, unknown> | undefined;
    let customerCreateParams: unknown;
    vi.mocked(authenticateWriter).mockResolvedValue({ writerId: 'w1', tier: 'quill' });
    vi.mocked(supabaseForEnv).mockReturnValue(
      fakeSupabase({
        writerRow: { stripe_customer_id: null, display_name: 'Mira Vance' },
        authUserEmail: 'mira@example.com',
        onUpdate: (patch) => (savedPatch = patch),
      }) as never,
    );
    const stripe = fakeStripe({ createdCustomerId: 'cus_abc', onCustomerCreate: (p) => (customerCreateParams = p) });
    vi.mocked(stripeForEnv).mockReturnValue(stripe as never);

    const res = await stripeRoutes.request(
      '/checkout/subscribe',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tier: 'folio' }) },
      FAKE_ENV,
    );

    expect(res.status).toBe(200);
    expect(stripe.customers.create).toHaveBeenCalledTimes(1);
    expect(customerCreateParams).toMatchObject({ email: 'mira@example.com', name: 'Mira Vance', metadata: { writer_id: 'w1' } });
    expect(savedPatch).toEqual({ stripe_customer_id: 'cus_abc' });
  });

  it('reuses an existing Stripe customer instead of creating a new one', async () => {
    vi.mocked(authenticateWriter).mockResolvedValue({ writerId: 'w1', tier: 'quill' });
    vi.mocked(supabaseForEnv).mockReturnValue(fakeSupabase({ writerRow: { stripe_customer_id: 'cus_existing', display_name: 'Mira' } }) as never);
    const stripe = fakeStripe({});
    vi.mocked(stripeForEnv).mockReturnValue(stripe as never);

    await stripeRoutes.request(
      '/checkout/subscribe',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tier: 'folio' }) },
      FAKE_ENV,
    );

    expect(stripe.customers.create).not.toHaveBeenCalled();
  });

  it('creates a subscription-mode checkout session with the right price and metadata, and returns its url', async () => {
    let sessionParams: unknown;
    vi.mocked(authenticateWriter).mockResolvedValue({ writerId: 'w1', tier: 'quill' });
    vi.mocked(supabaseForEnv).mockReturnValue(fakeSupabase({ writerRow: { stripe_customer_id: 'cus_existing', display_name: 'Mira' } }) as never);
    const stripe = fakeStripe({
      checkoutSessionUrl: 'https://checkout.stripe.com/c/pay/cs_test_sub_1',
      onSessionCreate: (p) => (sessionParams = p),
    });
    vi.mocked(stripeForEnv).mockReturnValue(stripe as never);

    const res = await stripeRoutes.request(
      '/checkout/subscribe',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tier: 'imprint' }) },
      FAKE_ENV,
    );

    const body = (await res.json()) as { url: string };
    expect(body.url).toBe('https://checkout.stripe.com/c/pay/cs_test_sub_1');
    expect(sessionParams).toMatchObject({
      mode: 'subscription',
      customer: 'cus_existing',
      line_items: [{ price: 'price_imprint', quantity: 1 }],
      subscription_data: { metadata: { writer_id: 'w1', tier: 'imprint' } },
      success_url: 'https://inkwell.example/index.html?billing=success',
      cancel_url: 'https://inkwell.example/index.html?billing=cancelled',
    });
  });
});

describe('POST /webhook -- subscription lifecycle', () => {
  it('grants the metadata tier when the subscription is active', async () => {
    let savedPatch: Record<string, unknown> | undefined;
    const supabase = fakeSupabase({ onUpdate: (patch) => (savedPatch = patch) });
    vi.mocked(supabaseForEnv).mockReturnValue(supabase as never);
    const stripe = fakeStripe({
      webhookEvent: {
        type: 'customer.subscription.created',
        data: { object: { id: 'sub_1', status: 'active', metadata: { writer_id: 'w1', tier: 'imprint' } } },
      },
    });
    vi.mocked(stripeForEnv).mockReturnValue(stripe as never);

    const res = await stripeRoutes.request('/webhook', { method: 'POST', body: '{}' }, FAKE_ENV);

    expect(res.status).toBe(200);
    expect(savedPatch).toEqual({ stripe_subscription_id: 'sub_1', subscription_status: 'active', tier: 'imprint' });
  });

  it('grants the tier for a trialing subscription too', async () => {
    let savedPatch: Record<string, unknown> | undefined;
    vi.mocked(supabaseForEnv).mockReturnValue(fakeSupabase({ onUpdate: (patch) => (savedPatch = patch) }) as never);
    vi.mocked(stripeForEnv).mockReturnValue(
      fakeStripe({
        webhookEvent: {
          type: 'customer.subscription.updated',
          data: { object: { id: 'sub_1', status: 'trialing', metadata: { writer_id: 'w1', tier: 'dynasty' } } },
        },
      }) as never,
    );

    await stripeRoutes.request('/webhook', { method: 'POST', body: '{}' }, FAKE_ENV);

    expect(savedPatch?.tier).toBe('dynasty');
  });

  it('drops the writer back to quill when the subscription falls past_due, while still recording the real status', async () => {
    let savedPatch: Record<string, unknown> | undefined;
    vi.mocked(supabaseForEnv).mockReturnValue(fakeSupabase({ onUpdate: (patch) => (savedPatch = patch) }) as never);
    vi.mocked(stripeForEnv).mockReturnValue(
      fakeStripe({
        webhookEvent: {
          type: 'customer.subscription.updated',
          data: { object: { id: 'sub_1', status: 'past_due', metadata: { writer_id: 'w1', tier: 'dynasty' } } },
        },
      }) as never,
    );

    await stripeRoutes.request('/webhook', { method: 'POST', body: '{}' }, FAKE_ENV);

    expect(savedPatch).toEqual({ stripe_subscription_id: 'sub_1', subscription_status: 'past_due', tier: 'quill' });
  });

  it('does nothing when the subscription has no writer_id/tier metadata (e.g. a subscription created outside this flow)', async () => {
    const supabase = fakeSupabase({});
    vi.mocked(supabaseForEnv).mockReturnValue(supabase as never);
    vi.mocked(stripeForEnv).mockReturnValue(
      fakeStripe({
        webhookEvent: { type: 'customer.subscription.updated', data: { object: { id: 'sub_1', status: 'active', metadata: {} } } },
      }) as never,
    );

    const res = await stripeRoutes.request('/webhook', { method: 'POST', body: '{}' }, FAKE_ENV);

    expect(res.status).toBe(200);
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it('resets the writer to quill and marks the subscription canceled on customer.subscription.deleted', async () => {
    let savedPatch: Record<string, unknown> | undefined;
    vi.mocked(supabaseForEnv).mockReturnValue(fakeSupabase({ onUpdate: (patch) => (savedPatch = patch) }) as never);
    vi.mocked(stripeForEnv).mockReturnValue(
      fakeStripe({
        webhookEvent: { type: 'customer.subscription.deleted', data: { object: { id: 'sub_1', metadata: { writer_id: 'w1', tier: 'imprint' } } } },
      }) as never,
    );

    await stripeRoutes.request('/webhook', { method: 'POST', body: '{}' }, FAKE_ENV);

    expect(savedPatch).toEqual({ subscription_status: 'canceled', tier: 'quill' });
  });

  it('does not touch the transactions table for a subscription-mode checkout.session.completed', async () => {
    const supabase = fakeSupabase({});
    vi.mocked(supabaseForEnv).mockReturnValue(supabase as never);
    vi.mocked(stripeForEnv).mockReturnValue(
      fakeStripe({
        webhookEvent: { type: 'checkout.session.completed', data: { object: { id: 'cs_1', mode: 'subscription', payment_intent: null } } },
      }) as never,
    );

    const res = await stripeRoutes.request('/webhook', { method: 'POST', body: '{}' }, FAKE_ENV);

    expect(res.status).toBe(200);
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it('still marks a payment-mode checkout.session.completed transaction as completed (unlocks/donations, unchanged)', async () => {
    let savedPatch: Record<string, unknown> | undefined;
    vi.mocked(supabaseForEnv).mockReturnValue(fakeSupabase({ onUpdate: (patch) => (savedPatch = patch) }) as never);
    vi.mocked(stripeForEnv).mockReturnValue(
      fakeStripe({
        webhookEvent: {
          type: 'checkout.session.completed',
          data: { object: { id: 'cs_1', mode: 'payment', payment_intent: 'pi_1' } },
        },
      }) as never,
    );

    const res = await stripeRoutes.request('/webhook', { method: 'POST', body: '{}' }, FAKE_ENV);

    expect(res.status).toBe(200);
    expect(savedPatch).toEqual({ status: 'completed', stripe_payment_intent_id: 'pi_1' });
  });
});
