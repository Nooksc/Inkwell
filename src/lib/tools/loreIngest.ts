import type { SupabaseClient } from '@supabase/supabase-js';
import { ToolError } from './errors';
import { assertOwnsManuscript } from './ownership';
import { splitWords, countWords } from './chapterRef';

export interface LoreIngestInput {
  document_text: string;
  document_type: 'worldbuilding' | 'style_guide' | 'prior_work_lore' | 'research_notes' | 'other';
}

function naiveSummary(text: string, maxWords = 120): string {
  const words = splitWords(text);
  if (words.length <= maxWords) return text.trim();
  return `${words.slice(0, maxWords).join(' ')}…`;
}

function deriveTitle(text: string): string {
  const firstLine = text
    .split('\n')
    .map((l) => l.trim())
    .find(Boolean);
  if (!firstLine) return 'Untitled lore document';
  return firstLine.length > 80 ? `${firstLine.slice(0, 77)}...` : firstLine;
}

export async function loreIngest(supabase: SupabaseClient, manuscriptId: string, writerId: string, input: LoreIngestInput) {
  await assertOwnsManuscript(supabase, manuscriptId, writerId);
  if (!input.document_text) throw new ToolError('document_text is required');
  if (!input.document_type) throw new ToolError('document_type is required');

  const title = deriveTitle(input.document_text);
  // A naive extractive preview, not real semantic summarization -- the
  // assistant already has the full document_text in context and should offer
  // the writer a proper summary in its own response. This mechanical preview
  // just gives the lore library something non-null to show in a document
  // list, without a nested LLM call on every ingest.
  const summary = naiveSummary(input.document_text);

  const { data, error } = await supabase
    .from('lore_library_documents')
    .insert({
      manuscript_id: manuscriptId,
      document_type: input.document_type,
      title,
      raw_content: input.document_text,
      summary,
    })
    .select('id, title')
    .single();
  if (error) throw new ToolError(`LoreIngest failed: ${error.message}`);

  const wordCount = countWords(input.document_text);
  return {
    status: 'ingested',
    document_id: data.id,
    title: data.title,
    document_type: input.document_type,
    word_count: wordCount,
    summary,
  };
}
