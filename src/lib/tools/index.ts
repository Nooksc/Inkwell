import type { SupabaseClient } from '@supabase/supabase-js';
import { ToolError } from './errors';
import { parseChapterNumber } from './chapterRef';
import { manuscriptRead, manuscriptWrite, manuscriptEdit } from './manuscript';
import { storyBible, type StoryBibleInput } from './storyBible';
import { consistencyCheck, type ConsistencyCheckInput } from './consistencyCheck';
import { voiceMatch, type VoiceMatchInput } from './voiceMatch';
import { polishPass, type PolishPassInput } from './polishPass';
import { loreIngest, type LoreIngestInput } from './loreIngest';
import { conceiveAssist, type ConceiveAssistInput } from './conceiveAssist';
import { outlineTrack, type OutlineTrackInput } from './outlineTrack';
import { genreCalibrate, type GenreCalibrateInput } from './genreCalibrate';
import { arenaReadiness, type ArenaReadinessInput } from './arenaReadiness';
import { contentRating, type ContentRatingInput } from './contentRating';
import { publishChapter, type PublishChapterInput } from './publishChapter';

export interface ToolRunContext {
  supabase: SupabaseClient;
  manuscriptId: string;
  writerId: string;
  readChapterNumbers: Set<number>;
}

export interface ToolRunResult {
  content: string;
  isError: boolean;
}

export async function runTool(name: string, input: unknown, ctx: ToolRunContext): Promise<ToolRunResult> {
  try {
    switch (name) {
      case 'ManuscriptRead': {
        const typedInput = input as { chapter_ref: string; offset?: number; limit?: number };
        const result = await manuscriptRead(ctx.supabase, ctx.manuscriptId, ctx.writerId, typedInput);
        ctx.readChapterNumbers.add(parseChapterNumber(typedInput.chapter_ref));
        return { content: JSON.stringify(result), isError: false };
      }
      case 'ManuscriptWrite': {
        const typedInput = input as { chapter_ref: string; content: string };
        const result = await manuscriptWrite(ctx.supabase, ctx.manuscriptId, ctx.writerId, typedInput);
        return { content: JSON.stringify(result), isError: false };
      }
      case 'ManuscriptEdit': {
        const typedInput = input as { chapter_ref: string; old_text: string; new_text: string };
        const result = await manuscriptEdit(ctx.supabase, ctx.manuscriptId, ctx.writerId, typedInput, ctx.readChapterNumbers);
        return { content: JSON.stringify(result), isError: false };
      }
      case 'StoryBible': {
        const result = await storyBible(ctx.supabase, ctx.manuscriptId, ctx.writerId, input as StoryBibleInput);
        return { content: JSON.stringify(result), isError: false };
      }
      case 'ConsistencyCheck': {
        const result = await consistencyCheck(ctx.supabase, ctx.manuscriptId, ctx.writerId, input as ConsistencyCheckInput);
        return { content: JSON.stringify(result), isError: false };
      }
      case 'VoiceMatch': {
        const result = voiceMatch(input as VoiceMatchInput);
        return { content: JSON.stringify(result), isError: false };
      }
      case 'PolishPass': {
        const result = polishPass(input as PolishPassInput);
        return { content: JSON.stringify(result), isError: false };
      }
      case 'LoreIngest': {
        const result = await loreIngest(ctx.supabase, ctx.manuscriptId, ctx.writerId, input as LoreIngestInput);
        return { content: JSON.stringify(result), isError: false };
      }
      case 'ConceiveAssist': {
        const result = conceiveAssist(input as ConceiveAssistInput);
        return { content: JSON.stringify(result), isError: false };
      }
      case 'OutlineTrack': {
        const result = await outlineTrack(ctx.supabase, ctx.manuscriptId, ctx.writerId, input as OutlineTrackInput);
        return { content: JSON.stringify(result), isError: false };
      }
      case 'GenreCalibrate': {
        const result = genreCalibrate(input as GenreCalibrateInput);
        return { content: JSON.stringify(result), isError: false };
      }
      case 'ArenaReadiness': {
        const result = await arenaReadiness(ctx.supabase, ctx.manuscriptId, ctx.writerId, input as ArenaReadinessInput);
        return { content: JSON.stringify(result), isError: false };
      }
      case 'ContentRating': {
        const result = await contentRating(ctx.supabase, ctx.manuscriptId, ctx.writerId, input as ContentRatingInput);
        return { content: JSON.stringify(result), isError: false };
      }
      case 'PublishChapter': {
        const result = await publishChapter(ctx.supabase, ctx.manuscriptId, ctx.writerId, input as PublishChapterInput);
        return { content: JSON.stringify(result), isError: false };
      }
      default:
        return { content: `Unknown tool: ${name}`, isError: true };
    }
  } catch (err) {
    if (err instanceof ToolError) {
      return { content: err.message, isError: true };
    }
    throw err;
  }
}
