import { describe, it, expect } from 'vitest';
import { parseChapterNumber, countWords } from './chapterRef';
import { ToolError } from './errors';

describe('parseChapterNumber', () => {
  it('extracts the number from common chapter_ref formats', () => {
    expect(parseChapterNumber('12')).toBe(12);
    expect(parseChapterNumber('ch12')).toBe(12);
    expect(parseChapterNumber('Chapter 12')).toBe(12);
  });

  it('throws a ToolError when no digits are present', () => {
    expect(() => parseChapterNumber('prologue')).toThrow(ToolError);
  });
});

describe('countWords', () => {
  it('counts words separated by arbitrary whitespace', () => {
    expect(countWords('one two   three\nfour')).toBe(4);
  });

  it('returns 0 for empty or whitespace-only text', () => {
    expect(countWords('   ')).toBe(0);
    expect(countWords('')).toBe(0);
  });
});
