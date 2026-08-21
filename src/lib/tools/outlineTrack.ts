import type { SupabaseClient } from '@supabase/supabase-js';
import { ToolError } from './errors';
import { assertOwnsManuscript } from './ownership';

export interface OutlineBeatInput {
  content: string;
  status: 'pending' | 'in_progress' | 'completed';
  chapter_target?: string;
}

export interface OutlineTrackInput {
  beats: OutlineBeatInput[];
}

// The tool's own input schema has no per-beat identifier -- there's no way
// for a caller to reference "beat 3" for a targeted update -- so a call
// replaces the manuscript's whole outline rather than patching one beat.
export async function outlineTrack(supabase: SupabaseClient, manuscriptId: string, writerId: string, input: OutlineTrackInput) {
  await assertOwnsManuscript(supabase, manuscriptId, writerId);
  if (!input.beats || input.beats.length === 0) throw new ToolError('beats must be a non-empty array');

  const { error: deleteError } = await supabase.from('outline_beats').delete().eq('manuscript_id', manuscriptId);
  if (deleteError) throw new ToolError(`OutlineTrack failed: ${deleteError.message}`);

  const rows = input.beats.map((beat, index) => ({
    manuscript_id: manuscriptId,
    position: index,
    content: beat.content,
    status: beat.status,
    chapter_target: beat.chapter_target,
  }));

  const { data, error } = await supabase.from('outline_beats').insert(rows).select('position, content, status, chapter_target');
  if (error) throw new ToolError(`OutlineTrack failed: ${error.message}`);

  return { status: 'saved', beat_count: data?.length ?? 0, beats: data };
}
