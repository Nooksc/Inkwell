import type { SupabaseClient } from '@supabase/supabase-js';
import { ToolError } from './errors';
import { assertOwnsManuscript } from './ownership';
import { parseChapterNumber } from './chapterRef';
import { RISING_STARS_MAX_AGE_DAYS, bracketForAgeDays } from './arenaEligibility';

export interface PublishChapterInput {
  chapter_ref: string;
  paywall_tier: string;
  arena_submit?: boolean;
  arena_bracket?: 'rising_stars' | 'champions';
}

export async function publishChapter(supabase: SupabaseClient, manuscriptId: string, writerId: string, input: PublishChapterInput) {
  await assertOwnsManuscript(supabase, manuscriptId, writerId);
  if (!input.chapter_ref) throw new ToolError('chapter_ref is required');

  // paywall_tier must be deliberately set -- "or explicitly 'free'" per the
  // tool spec. Defaulting a missing value would silently make a chapter free
  // (or paid) on the writer's behalf.
  if (!input.paywall_tier || !input.paywall_tier.trim()) {
    throw new ToolError("paywall_tier must be set explicitly (an unlock tier, or 'free') before publishing");
  }

  const chapterNumber = parseChapterNumber(input.chapter_ref);
  const { data: chapter, error: chapterError } = await supabase
    .from('chapters')
    .select('id, is_published')
    .eq('manuscript_id', manuscriptId)
    .eq('chapter_number', chapterNumber)
    .maybeSingle();
  if (chapterError) throw new ToolError(`PublishChapter failed: ${chapterError.message}`);
  if (!chapter) throw new ToolError(`Chapter ${input.chapter_ref} does not exist`);

  // HARD GATE (CLAUDE.md: "ContentRating must run before PublishChapter can
  // succeed"). Australia has real ACL obligations here, so this refuses
  // rather than warns -- and it requires writer_confirmed, because an
  // unconfirmed AI suggestion must not be what clears a compliance check.
  const { data: rating, error: ratingError } = await supabase
    .from('content_ratings')
    .select('age_rating, warnings, writer_confirmed')
    .eq('chapter_id', chapter.id)
    .maybeSingle();
  if (ratingError) throw new ToolError(`PublishChapter failed: ${ratingError.message}`);

  if (!rating) {
    throw new ToolError(
      `Chapter ${input.chapter_ref} has no content rating. Run ContentRating, show the writer the suggested warnings, and have them confirm and save the rating in the Studio before publishing.`,
    );
  }
  if (!rating.writer_confirmed) {
    throw new ToolError(
      `Chapter ${input.chapter_ref} has a content rating that the writer hasn't confirmed yet. The writer must confirm it in the Studio — an unconfirmed suggestion can't clear the publishing gate.`,
    );
  }

  const { data: manuscript, error: manuscriptError } = await supabase
    .from('manuscripts')
    .select('first_published_at')
    .eq('id', manuscriptId)
    .single();
  if (manuscriptError) throw new ToolError(`PublishChapter failed: ${manuscriptError.message}`);

  const isFirstPublish = !manuscript.first_published_at;
  let arenaBracket: string | null = null;

  if (input.arena_submit) {
    if (!input.arena_bracket) throw new ToolError('arena_bracket is required when arena_submit is true');

    // Validated against the book's real age, not the caller's claim. On a
    // first publish the book becomes 0 days old, so Rising Stars is the only
    // correct answer -- computed here rather than trusted.
    const effectiveFirstPublish = isFirstPublish ? new Date() : new Date(manuscript.first_published_at as string);
    const ageDays = Math.floor((Date.now() - effectiveFirstPublish.getTime()) / 86_400_000);
    const eligibleBracket = bracketForAgeDays(ageDays) as 'rising_stars' | 'champions';

    if (input.arena_bracket !== eligibleBracket) {
      throw new ToolError(
        `Arena bracket mismatch: this book is ${ageDays} day(s) old, which puts it in ${eligibleBracket}, not ${input.arena_bracket}. Rising Stars is for books under ${RISING_STARS_MAX_AGE_DAYS} days old.`,
      );
    }
    arenaBracket = eligibleBracket;
  }

  // Captured before the update below flips it -- this is what distinguishes
  // a genuinely new chapter going live from a republish/tier-change on a
  // chapter that was already public, which follower notifications below
  // must not fire for again.
  const isNewChapterPublish = !chapter.is_published;

  const publishedAt = new Date().toISOString();
  const { error: updateError } = await supabase
    .from('chapters')
    .update({
      is_published: true,
      published_at: publishedAt,
      paywall_tier: input.paywall_tier,
      arena_submitted: input.arena_submit ?? false,
      arena_bracket: arenaBracket,
    })
    .eq('id', chapter.id);
  if (updateError) throw new ToolError(`PublishChapter failed: ${updateError.message}`);

  if (isNewChapterPublish) {
    await notifyFollowers(supabase, writerId, manuscriptId, chapter.id);
  }

  // Set once, on the manuscript's first publish -- this is what Arena
  // bracket eligibility is derived from, so it must never be recomputed.
  if (isFirstPublish) {
    const { error: msError } = await supabase.from('manuscripts').update({ first_published_at: publishedAt }).eq('id', manuscriptId);
    if (msError) throw new ToolError(`Chapter published, but recording the manuscript's first-publish date failed: ${msError.message}`);
  }

  return {
    status: chapter.is_published ? 'updated' : 'published',
    chapter_ref: input.chapter_ref,
    paywall_tier: input.paywall_tier,
    arena_submitted: input.arena_submit ?? false,
    arena_bracket: arenaBracket,
    first_publish_for_manuscript: isFirstPublish,
    note: 'This chapter is now on the public storefront. PublishChapter does not un-publish — retraction needs a separate, equally explicit request.',
  };
}

// Best-effort: a follower fan-out failure must never surface as a publish
// failure to the writer -- the chapter is already live at this point, and
// the tool's caller (the AI assistant) would have no correct way to explain
// "publish half-succeeded." Swallow and no-op instead of throwing.
async function notifyFollowers(supabase: SupabaseClient, writerId: string, manuscriptId: string, chapterId: string): Promise<void> {
  const { data: followers, error: followersError } = await supabase.from('follows').select('reader_id').eq('writer_id', writerId);
  if (followersError || !followers || followers.length === 0) return;

  await supabase.from('notifications').insert(
    followers.map((f) => ({
      reader_id: f.reader_id,
      writer_id: writerId,
      manuscript_id: manuscriptId,
      chapter_id: chapterId,
      type: 'new_chapter',
    })),
  );
}
