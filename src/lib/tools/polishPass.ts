import { ToolError } from './errors';
import { splitWords } from './chapterRef';

// Same rationale as VoiceMatch: build-plan.md scopes this as a prompting
// pattern, not infrastructure. The actual revision is the assistant's own
// output; this just surfaces mechanical signals (adverb density, dialogue
// tag repetition) worth grounding a polish pass in, scoped by focus.
export interface PolishPassInput {
  passage: string;
  scope: 'light' | 'line' | 'full';
  focus?: 'prose_craft' | 'dialogue' | 'pacing_flags' | 'all';
}

const DIALOGUE_TAGS = ['said', 'asked', 'replied', 'shouted', 'whispered', 'muttered', 'exclaimed', 'answered'];

function countDialogueTags(text: string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const tag of DIALOGUE_TAGS) {
    const matches = text.match(new RegExp(`\\b${tag}\\b`, 'gi'));
    if (matches?.length) counts[tag] = matches.length;
  }
  return counts;
}

export function polishPass(input: PolishPassInput) {
  if (!input.passage) throw new ToolError('passage is required');

  const focus = input.focus ?? 'all';
  const words = splitWords(input.passage);
  const sentences = input.passage.split(/(?<=[.!?])\s+/).filter(Boolean);
  const adverbs = input.passage.match(/\b\w+ly\b/gi) ?? [];
  const paragraphs = input.passage.split(/\n\s*\n/).filter((p) => p.trim());

  const signals: Record<string, unknown> = {};
  if (focus === 'prose_craft' || focus === 'all') {
    signals.adverb_count = adverbs.length;
    signals.longest_sentence_words = sentences.reduce((max, s) => Math.max(max, splitWords(s).length), 0);
  }
  if (focus === 'dialogue' || focus === 'all') {
    signals.dialogue_tag_counts = countDialogueTags(input.passage);
  }
  if (focus === 'pacing_flags' || focus === 'all') {
    signals.paragraph_count = paragraphs.length;
    signals.avg_paragraph_length_words = paragraphs.length ? Math.round(words.length / paragraphs.length) : 0;
  }

  return {
    scope: input.scope,
    focus,
    word_count: words.length,
    sentence_count: sentences.length,
    signals,
    passage: input.passage,
  };
}
