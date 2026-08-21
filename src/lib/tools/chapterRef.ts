import { ToolError } from './errors';

// chapter_ref arrives as "ch12", "12", "Chapter 12", etc. per the tool spec;
// chapters are stored by chapter_number, so pull the first integer out.
export function parseChapterNumber(chapterRef: string): number {
  const match = chapterRef.match(/\d+/);
  if (!match) {
    throw new ToolError(`chapter_ref "${chapterRef}" doesn't contain a chapter number`);
  }
  return parseInt(match[0], 10);
}

export function splitWords(text: string): string[] {
  return text.split(/\s+/).filter(Boolean);
}

export function countWords(text: string): number {
  return splitWords(text).length;
}
