import { ToolError } from './errors';

// Same rationale as VoiceMatch/PolishPass/ConceiveAssist: genre convention
// knowledge lives in the assistant, not in a lookup table we'd have to
// maintain (and which would go stale as genres shift). This structures the
// request; the actual conventions come from the model's own response.
export interface GenreCalibrateInput {
  genre: string;
  format: 'novel' | 'short_story' | 'serial_chapter';
  request: 'pacing_check' | 'trope_reference' | 'chapter_hook_review' | 'content_warning_review';
}

export function genreCalibrate(input: GenreCalibrateInput) {
  if (!input.genre) throw new ToolError('genre is required');
  if (!input.format) throw new ToolError('format is required');
  if (!input.request) throw new ToolError('request is required');

  return {
    genre: input.genre,
    format: input.format,
    request: input.request,
    // Restated so the assistant frames conventions as options rather than
    // rules -- the tool spec is explicit that writers can and should subvert
    // tropes deliberately.
    framing: 'Surface these conventions as options the writer may deliberately subvert, not as mandates.',
  };
}
