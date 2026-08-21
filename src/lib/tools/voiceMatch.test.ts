import { describe, it, expect } from 'vitest';
import { voiceMatch } from './voiceMatch';
import { ToolError } from './errors';

describe('voiceMatch', () => {
  it('computes sentence/word stats and preserves target_length', () => {
    const result = voiceMatch({
      sample_text: 'Mira ran. She did not look back. The city burned behind her.',
      target_length: 'scene',
    });
    expect(result.target_length).toBe('scene');
    expect(result.word_count).toBe(12);
    expect(result.sentence_count).toBe(3);
    expect(result.avg_sentence_length_words).toBeCloseTo(4, 1);
  });

  it('counts dialogue lines', () => {
    const result = voiceMatch({ sample_text: '"I hate you," she said. "I mean it," she added.' });
    expect(result.dialogue_line_count).toBe(2);
  });

  it('throws without sample_text', () => {
    expect(() => voiceMatch({ sample_text: '' })).toThrow(ToolError);
  });
});
