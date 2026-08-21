import { describe, it, expect } from 'vitest';
import { polishPass } from './polishPass';
import { ToolError } from './errors';

describe('polishPass', () => {
  it('counts dialogue tags when focus is dialogue', () => {
    const result = polishPass({
      passage: '"I hate you," she said. "I really do," she said again.',
      scope: 'line',
      focus: 'dialogue',
    });
    expect(result.signals.dialogue_tag_counts).toEqual({ said: 2 });
  });

  it('flags adverb count when focus is prose_craft', () => {
    const result = polishPass({
      passage: 'She quickly and quietly walked away. She ran.',
      scope: 'light',
      focus: 'prose_craft',
    });
    expect(result.signals.adverb_count).toBe(2);
  });

  it('defaults focus to all and includes every signal group', () => {
    const result = polishPass({ passage: 'She said hello.', scope: 'full' });
    expect(result.focus).toBe('all');
    expect(result.signals).toHaveProperty('adverb_count');
    expect(result.signals).toHaveProperty('dialogue_tag_counts');
    expect(result.signals).toHaveProperty('paragraph_count');
  });

  it('throws without a passage', () => {
    expect(() => polishPass({ passage: '', scope: 'light' })).toThrow(ToolError);
  });
});
