import type { SupabaseClient } from '@supabase/supabase-js';
import type { Tier } from '../types';

export interface AuthenticatedWriter {
  writerId: string;
  tier: Tier;
}

// The Worker must never trust a client-supplied writerId/tier -- that would
// let any caller impersonate another writer (just knowing their UUID) or
// claim a higher tier to bypass rate limits and force Sonnet usage. Instead,
// verify the Supabase Auth JWT the frontend sends and look up the writer's
// real tier server-side.
//
// Also the single enforcement point for suspension (see the "Suspension:
// precise definition" comment in supabase/migrations/0024_admin_roles.sql):
// Inkwell has no server-side sign-in gate to hook (the frontend calls
// supabase.auth.signInWithPassword() directly), so a suspended account can
// still hold a valid Supabase Auth session. Refusing here instead means
// every Worker route that goes through authenticateWriter/authenticateUserId
// -- every AI, Stripe, and admin route -- is covered by one check, not one
// per route.
export async function authenticateWriter(supabase: SupabaseClient, authHeader: string | undefined): Promise<AuthenticatedWriter | null> {
  const token = authHeader?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return null;

  const { data: userData, error: userError } = await supabase.auth.getUser(token);
  if (userError || !userData.user) return null;

  const { data: writerRow } = await supabase.from('writers').select('tier, is_suspended').eq('id', userData.user.id).maybeSingle();
  if (writerRow?.is_suspended) return null;

  return {
    writerId: userData.user.id,
    tier: (writerRow?.tier as Tier | undefined) ?? 'quill',
  };
}

// Bare identity verification for routes that need the caller's real user id
// but look up their own table (writers/readers) separately -- e.g. Stripe
// routes, which apply to whichever role the caller actually has a profile
// row for rather than always assuming "writer". Checks suspension on
// whichever of writers/readers has a row for this id, same reasoning as
// authenticateWriter above.
export async function authenticateUserId(supabase: SupabaseClient, authHeader: string | undefined): Promise<string | null> {
  const token = authHeader?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return null;

  const { data: userData, error: userError } = await supabase.auth.getUser(token);
  if (userError || !userData.user) return null;

  const userId = userData.user.id;
  const [{ data: writerRow }, { data: readerRow }] = await Promise.all([
    supabase.from('writers').select('is_suspended').eq('id', userId).maybeSingle(),
    supabase.from('readers').select('is_suspended').eq('id', userId).maybeSingle(),
  ]);
  if (writerRow?.is_suspended || readerRow?.is_suspended) return null;

  return userId;
}
