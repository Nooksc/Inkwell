import { ToolError } from './errors';
import { splitWords } from './chapterRef';

// Per build-plan.md: "these are prompting patterns more than infrastructure;
// get the system prompt behavior right before over-building tooling around
// them." There's no manuscript storage involved — sample_text arrives
// in-line — so this stays a pure function: light structural stats the
// assistant can ground its own voice analysis in, nothing heavier.
export interface VoiceMatchInput {
  sample_text: string;
  target_length?: 'short_story' | 'chapter' | 'scene';
}

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function voiceMatch(input: VoiceMatchInput) {
  if (!input.sample_text) throw new ToolError('sample_text is required');

  const words = splitWords(input.sample_text);
  const sentences = splitSentences(input.sample_text);
  const dialogueLineCount = (input.sample_text.match(/["“][^"”]*["”]/g) ?? []).length;
  const avgSentenceLengthWords = sentences.length ? words.length / sentences.length : 0;
  const avgWordLengthChars = words.length ? words.reduce((sum, w) => sum + w.length, 0) / words.length : 0;

  return {
    target_length: input.target_length ?? null,
    word_count: words.length,
    sentence_count: sentences.length,
    avg_sentence_length_words: Math.round(avgSentenceLengthWords * 10) / 10,
    avg_word_length_chars: Math.round(avgWordLengthChars * 10) / 10,
    dialogue_line_count: dialogueLineCount,
    sample_text: input.sample_text,
  };
}
