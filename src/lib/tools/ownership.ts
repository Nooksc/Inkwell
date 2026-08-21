import type { SupabaseClient } from '@supabase/supabase-js';
import { ToolError } from './errors';

// The Worker's Supabase client uses the service-role key, which bypasses
// RLS entirely — so every tool handler must re-check manuscript ownership
// itself rather than relying on the database policies to do it.
export async function assertOwnsManuscript(supabase: SupabaseClient, manuscriptId: string, writerId: string): Promise<void> {
  const { data, error } = await supabase
    .from('manuscripts')
    .select('id')
    .eq('id', manuscriptId)
    .eq('writer_id', writerId)
    .maybeSingle();
  if (error) throw new ToolError(`Could not verify manuscript ownership: ${error.message}`);
  if (!data) throw new ToolError('Manuscript not found for this writer');
}
