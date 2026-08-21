import { ToolError } from './errors';

// Open-ended brainstorming is fundamentally generative — the actual
// divergent directions are the assistant's own output, produced after
// seeing this tool's result in the same turn. There's nothing to persist
// (nothing is canon yet, per the tool's own usage notes) and no manuscript
// storage involved, so this stays a pure structuring function, same
// rationale as VoiceMatch/PolishPass.
export interface ConceiveAssistInput {
  prompt: string;
  focus_area: 'premise' | 'worldbuilding' | 'character' | 'structure' | 'theme';
  breadth?: 'few_deep' | 'many_shallow';
}

export function conceiveAssist(input: ConceiveAssistInput) {
  if (!input.prompt) throw new ToolError('prompt is required');
  if (!input.focus_area) throw new ToolError('focus_area is required');

  const breadth = input.breadth ?? 'few_deep';
  return {
    prompt: input.prompt,
    focus_area: input.focus_area,
    breadth,
    direction_count_hint: breadth === 'many_shallow' ? '5-8 quick options' : '2-3 fully developed directions',
  };
}
