import type { SupabaseClient } from '@supabase/supabase-js';
import { ToolError } from './errors';
import { assertOwnsManuscript } from './ownership';
import { parseChapterNumber } from './chapterRef';
import { fetchChapterBody } from './manuscript';

export interface ContentRatingInput {
  chapter_ref?: string;
  passage?: string;
  request: 'suggest_warnings' | 'suggest_age_rating' | 'both';
}

// Deliberately does NOT persist anything. The tool's own spec is explicit
// that this "produces a suggestion for the writer to confirm, not a final
// legal determination" -- and since PublishChapter treats the stored rating
// as an ACL compliance gate, letting the assistant write that record itself
// would mean an AI suggestion silently clearing a legal check. The writer
// confirms and saves the rating (web/app.js rating panel); only then does
// PublishChapter's gate open.
export async function contentRating(supabase: SupabaseClient, manuscriptId: string, writerId: string, input: ContentRatingInput) {
  await assertOwnsManuscript(supabase, manuscriptId, writerId);
  if (!input.request) throw new ToolError('request is required');
  if (!input.chapter_ref && !input.passage) throw new ToolError('either chapter_ref or passage is required');

  let text = input.passage ?? '';
  let existingRating: unknown = null;

  if (input.chapter_ref) {
    const chapterNumber = parseChapterNumber(input.chapter_ref);
    const { data: chapter, error } = await supabase
      .from('chapters')
      .select('id')
      .eq('manuscript_id', manuscriptId)
      .eq('chapter_number', chapterNumber)
      .maybeSingle();
    if (error) throw new ToolError(`ContentRating failed: ${error.message}`);
    if (!chapter) throw new ToolError(`Chapter ${input.chapter_ref} does not exist`);

    if (!input.passage) {
      // Chapter text lives in chapter_bodies as of migration 0013 -- see
      // manuscript.ts's fetchChapterBody for the same split.
      text = await fetchChapterBody(supabase, chapter.id);
    }

    const { data: rating } = await supabase
      .from('content_ratings')
      .select('age_rating, warnings, writer_confirmed')
      .eq('chapter_id', chapter.id)
      .maybeSingle();
    existingRating = rating ?? null;
  }

  return {
    request: input.request,
    text_to_rate: text,
    existing_rating: existingRating,
    persisted: false,
    guidance:
      'Be specific: "depicts on-page torture in the final scene" helps a reader decide and supports a compliance obligation; "dark themes" does neither. Cover graphic violence, sexual content, self-harm, and drug use where present.',
    // Surfaced so the assistant states this rather than implying its output
    // is authoritative -- required by the tool spec.
    disclaimer:
      "This is a suggestion for the writer to confirm, not a final legal determination. Inkwell's compliance posture (ACL obligations, age-gating) is the writer's/publisher's responsibility. The writer must confirm and save this rating in the Studio before the chapter can be published.",
  };
}
