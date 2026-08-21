import { describe, it, expect, vi } from 'vitest';
import { runAgenticLoop } from './agenticLoop';

// Minimal fake of the one method runAgenticLoop actually calls -- no need to
// pull in the real Anthropic SDK client shape.
function fakeAnthropic(responses: unknown[]) {
  let call = 0;
  return {
    messages: {
      create: vi.fn(async () => responses[Math.min(call++, responses.length - 1)]),
    },
  } as unknown as import('@anthropic-ai/sdk').default;
}

function textResponse(text: string, inputTokens = 10, outputTokens = 5) {
  return {
    content: [{ type: 'text', text }],
    stop_reason: 'end_turn',
    usage: { input_tokens: inputTokens, output_tokens: outputTokens },
  };
}

function toolUseResponse(id: string, name: string, input: unknown, inputTokens = 10, outputTokens = 5) {
  return {
    content: [{ type: 'tool_use', id, name, input }],
    stop_reason: 'tool_use',
    usage: { input_tokens: inputTokens, output_tokens: outputTokens },
  };
}

const baseParams = {
  model: 'test-model',
  maxTokens: 100,
  system: 'system prompt',
  tools: [],
  toolCtx: {},
  costFn: (inputTokens: number, outputTokens: number) => inputTokens + outputTokens,
};

describe('runAgenticLoop', () => {
  it('returns immediately when the first response has no tool_use', async () => {
    const anthropic = fakeAnthropic([textResponse('hello')]);
    const result = await runAgenticLoop({
      ...baseParams,
      anthropic,
      messages: [{ role: 'user', content: 'hi' }],
      maxIterations: 8,
      runTool: vi.fn(),
    });

    expect(result.hitIterationLimit).toBe(false);
    expect(result.toolActivity).toEqual([]);
    expect(result.costCents).toBe(15);
    expect(anthropic.messages.create).toHaveBeenCalledTimes(1);
  });

  it('runs tools across multiple turns and accumulates cost until a non-tool_use response', async () => {
    const anthropic = fakeAnthropic([
      toolUseResponse('t1', 'DoThing', { chapter_ref: '3' }),
      textResponse('done', 20, 8),
    ]);
    const runTool = vi.fn().mockResolvedValue({ content: 'tool result', isError: false });
    const messages: unknown[] = [{ role: 'user', content: 'go' }];

    const result = await runAgenticLoop({
      ...baseParams,
      anthropic,
      messages: messages as never,
      maxIterations: 8,
      runTool,
    });

    expect(runTool).toHaveBeenCalledWith('DoThing', { chapter_ref: '3' }, {});
    expect(result.toolActivity).toEqual([{ name: 'DoThing', isError: false }]);
    expect(result.hitIterationLimit).toBe(false);
    // 10+5 (first call) + 20+8 (second call) via costFn(input, output) => input + output
    expect(result.costCents).toBe(15 + 28);
    // assistant tool_use turn + user tool_result turn pushed onto the original array
    expect(messages.length).toBe(3);
  });

  it('reports hitIterationLimit when the cap is reached mid tool-use, without calling the API again', async () => {
    const anthropic = fakeAnthropic([
      toolUseResponse('t1', 'DoThing', {}),
      toolUseResponse('t2', 'DoThing', {}),
    ]);
    const runTool = vi.fn().mockResolvedValue({ content: 'ok', isError: false });

    const result = await runAgenticLoop({
      ...baseParams,
      anthropic,
      messages: [{ role: 'user', content: 'go' }] as never,
      maxIterations: 2,
      runTool,
    });

    expect(result.hitIterationLimit).toBe(true);
    expect(anthropic.messages.create).toHaveBeenCalledTimes(2);
    expect(result.toolActivity).toHaveLength(1);
  });

  it('merges buildActivityExtra into each toolActivity entry without affecting entries when omitted', async () => {
    const anthropic = fakeAnthropic([toolUseResponse('t1', 'ManuscriptRead', { chapter_ref: '5' }), textResponse('ok')]);
    const runTool = vi.fn().mockResolvedValue({ content: 'ok', isError: false });

    const result = await runAgenticLoop({
      ...baseParams,
      anthropic,
      messages: [{ role: 'user', content: 'go' }] as never,
      maxIterations: 8,
      runTool,
      buildActivityExtra: (block) => ({ detail: (block.input as { chapter_ref: string }).chapter_ref }),
    });

    expect(result.toolActivity).toEqual([{ name: 'ManuscriptRead', isError: false, detail: '5' }]);
  });

  it('marks a tool result as an error without stopping the loop', async () => {
    const anthropic = fakeAnthropic([toolUseResponse('t1', 'DoThing', {}), textResponse('recovered')]);
    const runTool = vi.fn().mockResolvedValue({ content: 'boom', isError: true });

    const result = await runAgenticLoop({
      ...baseParams,
      anthropic,
      messages: [{ role: 'user', content: 'go' }] as never,
      maxIterations: 8,
      runTool,
    });

    expect(result.toolActivity).toEqual([{ name: 'DoThing', isError: true }]);
    expect(result.hitIterationLimit).toBe(false);
  });
});
