import type { SupabaseClient } from '@supabase/supabase-js';
import { ToolError } from './errors';
import { assertOwnsManuscript } from './ownership';
import { bracketForAgeDays } from './arenaEligibility';
import { splitWords } from './chapterRef';

export interface ArenaReadinessInput {
  chapter_text: string;
  bracket: 'rising_stars' | 'champions';
  focus?: 'ending_hook' | 'pacing' | 'tension_curve' | 'overall';
}

const CLOSING_EXCERPT_WORDS = 60;

export async function arenaReadiness(supabase: SupabaseClient, manuscriptId: string, writerId: string, input: ArenaReadinessInput) {
  await assertOwnsManuscript(supabase, manuscriptId, writerId);
  if (!input.chapter_text) throw new ToolError('chapter_text is required');
  if (!input.bracket) throw new ToolError('bracket is required');

  const { data, error } = await supabase.from('manuscripts').select('first_published_at').eq('id', manuscriptId).maybeSingle();
  if (error) throw new ToolError(`ArenaReadiness failed: ${error.message}`);

  // Eligibility comes from the manuscript's real first-publish date, never
  // from the bracket the caller claimed -- the tool spec is explicit that a
  // mismatched bracket must not go through unquestioned.
  const firstPublishedAt = data?.first_published_at ? new Date(data.first_published_at as string) : null;
  const bookAgeDays = firstPublishedAt ? Math.floor((Date.now() - firstPublishedAt.getTime()) / 86_400_000) : null;
  const eligibleBracket = bracketForAgeDays(bookAgeDays);

  const paragraphs = input.chapter_text.split(/\n\s*\n/).filter((p) => p.trim());
  const words = splitWords(input.chapter_text);
  const closingParagraph = paragraphs[paragraphs.length - 1] ?? input.chapter_text;
  const closingWords = splitWords(closingParagraph);

  return {
    requested_bracket: input.bracket,
    eligible_bracket: eligibleBracket,
    bracket_matches: eligibleBracket === null ? null : eligibleBracket === input.bracket,
    book_age_days: bookAgeDays,
    unpublished: firstPublishedAt === null,
    focus: input.focus ?? 'overall',
    word_count: words.length,
    paragraph_count: paragraphs.length,
    closing_excerpt: closingWords.slice(-CLOSING_EXCERPT_WORDS).join(' '),
    // Surfaced so the assistant repeats it rather than implying otherwise --
    // the tool spec requires this not read as a placement prediction.
    disclaimer:
      'This evaluates chapter-end hook strength and pacing against Arena norms. It is not a prediction or promise of leaderboard placement.',
  };
}
