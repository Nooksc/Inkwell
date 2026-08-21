import type { SupabaseClient } from '@supabase/supabase-js';
import { ToolError } from './errors';
import { parseChapterNumber, countWords, splitWords } from './chapterRef';
import { assertOwnsManuscript } from './ownership';

export interface ManuscriptReadInput {
  chapter_ref: string;
  offset?: number;
  limit?: number;
}

// Chapter text lives in chapter_bodies, not chapters (migration 0013 -- moved
// there so the paywall could be enforced by RLS, the mechanism this project has
// always used reliably, rather than column-level GRANT/REVOKE, which wasn't
// holding). The Worker runs as service_role and bypasses RLS regardless, so
// this split is invisible to these tools except as two queries instead of one.
export async function fetchChapterBody(supabase: SupabaseClient, chapterId: string): Promise<string> {
  const { data, error } = await supabase.from('chapter_bodies').select('content').eq('chapter_id', chapterId).maybeSingle();
  if (error) throw new ToolError(`Failed to load chapter text: ${error.message}`);
  return data?.content ?? '';
}

export async function manuscriptRead(supabase: SupabaseClient, manuscriptId: string, writerId: string, input: ManuscriptReadInput) {
  await assertOwnsManuscript(supabase, manuscriptId, writerId);
  const chapterNumber = parseChapterNumber(input.chapter_ref);

  const { data, error } = await supabase
    .from('chapters')
    .select('id, title, word_count')
    .eq('manuscript_id', manuscriptId)
    .eq('chapter_number', chapterNumber)
    .maybeSingle();
  if (error) throw new ToolError(`Read failed: ${error.message}`);
  if (!data) throw new ToolError(`Chapter ${input.chapter_ref} does not exist`);

  const content = await fetchChapterBody(supabase, data.id);
  let words = splitWords(content);
  if (input.offset || input.limit !== undefined) {
    const offset = input.offset ?? 0;
    words = words.slice(offset, input.limit !== undefined ? offset + input.limit : undefined);
  }

  return {
    chapter_ref: input.chapter_ref,
    title: data.title,
    content: words.join(' '),
    total_word_count: data.word_count,
  };
}

export interface ManuscriptWriteInput {
  chapter_ref: string;
  content: string;
}

export async function manuscriptWrite(supabase: SupabaseClient, manuscriptId: string, writerId: string, input: ManuscriptWriteInput) {
  await assertOwnsManuscript(supabase, manuscriptId, writerId);
  const chapterNumber = parseChapterNumber(input.chapter_ref);

  const { data: existing, error: existingError } = await supabase
    .from('chapters')
    .select('id')
    .eq('manuscript_id', manuscriptId)
    .eq('chapter_number', chapterNumber)
    .maybeSingle();
  if (existingError) throw new ToolError(`Write failed: ${existingError.message}`);
  if (existing) throw new ToolError(`Chapter ${input.chapter_ref} already exists — use ManuscriptEdit instead`);

  const wordCount = countWords(input.content);
  const { data: created, error } = await supabase
    .from('chapters')
    .insert({
      manuscript_id: manuscriptId,
      chapter_number: chapterNumber,
      word_count: wordCount,
    })
    .select('id')
    .single();
  if (error) throw new ToolError(`Write failed: ${error.message}`);

  const { error: bodyError } = await supabase.from('chapter_bodies').insert({ chapter_id: created.id, content: input.content });
  if (bodyError) throw new ToolError(`Write failed: ${bodyError.message}`);

  return { chapter_ref: input.chapter_ref, word_count: wordCount, status: 'created' };
}

export interface ManuscriptEditInput {
  chapter_ref: string;
  old_text: string;
  new_text: string;
}

export async function manuscriptEdit(
  supabase: SupabaseClient,
  manuscriptId: string,
  writerId: string,
  input: ManuscriptEditInput,
  readChapterNumbers: Set<number>,
) {
  await assertOwnsManuscript(supabase, manuscriptId, writerId);
  const chapterNumber = parseChapterNumber(input.chapter_ref);

  if (!readChapterNumbers.has(chapterNumber)) {
    throw new ToolError(`Chapter ${input.chapter_ref} must be read with ManuscriptRead in this conversation before it can be edited`);
  }

  const { data, error } = await supabase
    .from('chapters')
    .select('id')
    .eq('manuscript_id', manuscriptId)
    .eq('chapter_number', chapterNumber)
    .maybeSingle();
  if (error) throw new ToolError(`Edit failed: ${error.message}`);
  if (!data) throw new ToolError(`Chapter ${input.chapter_ref} does not exist`);

  const content = await fetchChapterBody(supabase, data.id);
  const occurrences = content.split(input.old_text).length - 1;
  if (occurrences === 0) {
    throw new ToolError('old_text was not found in the chapter — it must match the existing text exactly');
  }
  if (occurrences > 1) {
    throw new ToolError(`old_text matches ${occurrences} places in the chapter — provide more surrounding context so the replacement is unique`);
  }

  const newContent = content.replace(input.old_text, input.new_text);
  const wordCount = countWords(newContent);
  const { error: bodyError } = await supabase.from('chapter_bodies').update({ content: newContent }).eq('chapter_id', data.id);
  if (bodyError) throw new ToolError(`Edit failed: ${bodyError.message}`);

  // word_count lives on chapters, and this update is also what bumps
  // chapters.updated_at via its trigger -- the Studio editor's optimistic
  // concurrency check depends on that timestamp moving whenever the text does.
  const { error: updateError } = await supabase.from('chapters').update({ word_count: wordCount }).eq('id', data.id);
  if (updateError) throw new ToolError(`Edit failed: ${updateError.message}`);

  return { chapter_ref: input.chapter_ref, word_count: wordCount, status: 'edited' };
}
