import { describe, it, expect } from 'vitest';
import { conceiveAssist } from './conceiveAssist';
import { ToolError } from './errors';

describe('conceiveAssist', () => {
  it('defaults breadth to few_deep', () => {
    const result = conceiveAssist({ prompt: 'what if magic had a cost', focus_area: 'worldbuilding' });
    expect(result.breadth).toBe('few_deep');
    expect(result.direction_count_hint).toContain('2-3');
  });

  it('respects many_shallow breadth', () => {
    const result = conceiveAssist({ prompt: 'x', focus_area: 'premise', breadth: 'many_shallow' });
    expect(result.direction_count_hint).toContain('5-8');
  });

  it('throws without prompt', () => {
    expect(() => conceiveAssist({ prompt: '', focus_area: 'premise' })).toThrow(ToolError);
  });

  it('throws without focus_area', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(() => conceiveAssist({ prompt: 'x', focus_area: undefined as any })).toThrow(ToolError);
  });
});
