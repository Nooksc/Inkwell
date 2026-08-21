import type { SupabaseClient } from '@supabase/supabase-js';
import { ToolError } from './errors';
import { assertOwnsManuscript } from './ownership';

export type StoryBibleTier = 'scene' | 'chapter' | 'arc' | 'global';
export type StoryBibleEntityType = 'character' | 'location' | 'faction' | 'event' | 'artifact' | 'rule';

export interface StoryBibleInput {
  action: 'get' | 'search' | 'propose_entry' | 'save_entry';
  tier: StoryBibleTier;
  entity_type?: StoryBibleEntityType;
  name?: string;
  query?: string;
  content?: string;
}

const ENTRY_COLUMNS = 'id, tier, entity_type, name, content, source_chapter_id, updated_at';

export async function storyBible(supabase: SupabaseClient, manuscriptId: string, writerId: string, input: StoryBibleInput) {
  await assertOwnsManuscript(supabase, manuscriptId, writerId);

  switch (input.action) {
    case 'get':
      return getEntry(supabase, manuscriptId, input);
    case 'search':
      return searchEntries(supabase, manuscriptId, input);
    case 'propose_entry':
      return proposeEntry(input);
    case 'save_entry':
      return saveEntry(supabase, manuscriptId, input);
    default:
      throw new ToolError(`Unknown StoryBible action: ${input.action}`);
  }
}

async function getEntry(supabase: SupabaseClient, manuscriptId: string, input: StoryBibleInput) {
  if (!input.name) throw new ToolError('name is required for action=get');

  let query = supabase
    .from('story_bible_entries')
    .select(ENTRY_COLUMNS)
    .eq('manuscript_id', manuscriptId)
    .eq('tier', input.tier)
    .eq('name', input.name);
  if (input.entity_type) query = query.eq('entity_type', input.entity_type);

  const { data, error } = await query.order('updated_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw new ToolError(`StoryBible get failed: ${error.message}`);
  if (!data) return { found: false, tier: input.tier, name: input.name };
  return { found: true, ...data };
}

// Two separate ilike queries merged in app code, rather than a single
// PostgREST `.or(...)` filter string built from the search query — building
// that string by interpolating user/model-supplied text risks the query
// breaking (or its meaning changing) on commas, parens, or `%`/`_` wildcards.
async function searchEntries(supabase: SupabaseClient, manuscriptId: string, input: StoryBibleInput) {
  if (!input.query) throw new ToolError('query is required for action=search');

  const base = () => {
    let q = supabase.from('story_bible_entries').select(ENTRY_COLUMNS).eq('manuscript_id', manuscriptId).eq('tier', input.tier);
    if (input.entity_type) q = q.eq('entity_type', input.entity_type);
    return q;
  };

  const pattern = `%${input.query}%`;
  const [byName, byContent] = await Promise.all([
    base().ilike('name', pattern).order('updated_at', { ascending: false }).limit(20),
    base().ilike('content', pattern).order('updated_at', { ascending: false }).limit(20),
  ]);
  if (byName.error) throw new ToolError(`StoryBible search failed: ${byName.error.message}`);
  if (byContent.error) throw new ToolError(`StoryBible search failed: ${byContent.error.message}`);

  const merged = new Map<string, unknown>();
  for (const row of [...(byName.data ?? []), ...(byContent.data ?? [])]) {
    merged.set((row as { id: string }).id, row);
  }
  return { matches: Array.from(merged.values()).slice(0, 20) };
}

// Drafts only — nothing is persisted here. Per the tool's own usage notes
// ("draft the entry and show it, don't save silently"), the writer must
// confirm before the assistant follows up with a save_entry call.
function proposeEntry(input: StoryBibleInput) {
  if (!input.name) throw new ToolError('name is required for action=propose_entry');
  if (!input.content) throw new ToolError('content is required for action=propose_entry');

  return {
    status: 'drafted',
    persisted: false,
    tier: input.tier,
    entity_type: input.entity_type,
    name: input.name,
    content: input.content,
  };
}

async function saveEntry(supabase: SupabaseClient, manuscriptId: string, input: StoryBibleInput) {
  if (!input.name) throw new ToolError('name is required for action=save_entry');
  if (!input.content) throw new ToolError('content is required for action=save_entry');

  // Global-tier entries are a durable, singular fact sheet per entity —
  // save_entry amends it in place. Scene/chapter/arc entries are, per the
  // tool spec, normally written by a background summarization job rather
  // than this interactive path, so each call there just appends a row.
  if (input.tier === 'global') {
    let existingQuery = supabase.from('story_bible_entries').select('id').eq('manuscript_id', manuscriptId).eq('tier', 'global').eq('name', input.name);
    if (input.entity_type) existingQuery = existingQuery.eq('entity_type', input.entity_type);
    const { data: existing, error: existingError } = await existingQuery.maybeSingle();
    if (existingError) throw new ToolError(`StoryBible save failed: ${existingError.message}`);

    if (existing) {
      const { error } = await supabase
        .from('story_bible_entries')
        .update({ content: input.content, entity_type: input.entity_type })
        .eq('id', existing.id);
      if (error) throw new ToolError(`StoryBible save failed: ${error.message}`);
      return { status: 'updated', tier: input.tier, name: input.name };
    }
  }

  const { error } = await supabase.from('story_bible_entries').insert({
    manuscript_id: manuscriptId,
    tier: input.tier,
    entity_type: input.entity_type,
    name: input.name,
    content: input.content,
  });
  if (error) throw new ToolError(`StoryBible save failed: ${error.message}`);
  return { status: 'created', tier: input.tier, name: input.name };
}
