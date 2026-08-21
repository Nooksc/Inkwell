import type Anthropic from '@anthropic-ai/sdk';

// Shared shape of the Writer (src/routes/ai.ts) and Reader (src/routes/readerAi.ts)
// tool-use loops -- previously duplicated near-verbatim in both routes (call
// Anthropic, accumulate cost, loop while stop_reason is 'tool_use', guard
// against a dangling tool_use block at the iteration cap). Centralizing this
// means the next protocol-shape fix (e.g. the dangling-tool_use guard both
// routes independently commented on) only has to happen once.
//
// Deliberately does NOT own usage checking/recording, auth, or response
// shaping -- those differ enough per-surface (writer tiers vs. reader daily
// limits, `detail`-bearing activity entries vs. plain ones, different
// cap-hit error copy) that folding them in here would just move the
// duplication rather than remove it. This owns only the actual Anthropic
// round-trip loop.

export interface AgenticLoopParams<TCtx> {
  anthropic: Anthropic;
  model: string;
  maxTokens: number;
  system: string;
  tools: Anthropic.Tool[];
  // Mutated in place (assistant/tool_result turns pushed on), matching both
  // callers' existing behavior of resending the whole history next turn.
  messages: Anthropic.MessageParam[];
  maxIterations: number;
  runTool: (name: string, input: unknown, ctx: TCtx) => Promise<{ content: string; isError: boolean }>;
  toolCtx: TCtx;
  costFn: (inputTokens: number, outputTokens: number) => number;
  // Optional per-surface extra fields merged into each toolActivity entry
  // (e.g. ai.ts's `detail` via describeToolInput) -- readerAi.ts's simpler
  // {name, isError} shape just omits this.
  buildActivityExtra?: (block: Anthropic.ToolUseBlock) => Record<string, unknown>;
}

export interface AgenticLoopToolActivity {
  name: string;
  isError: boolean;
  [key: string]: unknown;
}

export interface AgenticLoopResult {
  response: Anthropic.Message;
  toolActivity: AgenticLoopToolActivity[];
  costCents: number;
  // response.stop_reason === 'tool_use' after the loop exits means the cap
  // was hit mid tool-use, not that the assistant finished -- response.content
  // ends in an unresolved tool_use block with no matching tool_result, which
  // would fail Anthropic's validation if resent as-is next turn. Callers must
  // check this and return an error instead of the raw response.
  hitIterationLimit: boolean;
}

export async function runAgenticLoop<TCtx>(params: AgenticLoopParams<TCtx>): Promise<AgenticLoopResult> {
  const { anthropic, model, maxTokens, system, tools, messages, maxIterations, runTool, toolCtx, costFn, buildActivityExtra } = params;

  let apiCallCount = 0;
  let costCents = 0;
  const toolActivity: AgenticLoopToolActivity[] = [];

  let response = await anthropic.messages.create({ model, max_tokens: maxTokens, system, messages, tools });
  apiCallCount++;
  costCents += costFn(response.usage.input_tokens, response.usage.output_tokens);

  while (response.stop_reason === 'tool_use' && apiCallCount < maxIterations) {
    messages.push({ role: 'assistant', content: response.content });

    const toolResults: Anthropic.ToolResultBlockParam[] = [];
    for (const block of response.content) {
      if (block.type !== 'tool_use') continue;
      const { content, isError } = await runTool(block.name, block.input, toolCtx);
      toolActivity.push({ name: block.name, isError, ...(buildActivityExtra ? buildActivityExtra(block) : {}) });
      toolResults.push({ type: 'tool_result', tool_use_id: block.id, content, is_error: isError });
    }
    messages.push({ role: 'user', content: toolResults });

    response = await anthropic.messages.create({ model, max_tokens: maxTokens, system, messages, tools });
    apiCallCount++;
    costCents += costFn(response.usage.input_tokens, response.usage.output_tokens);
  }

  return { response, toolActivity, costCents, hitIterationLimit: response.stop_reason === 'tool_use' };
}
