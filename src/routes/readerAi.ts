import { Hono } from 'hono';
import Anthropic from '@anthropic-ai/sdk';
import type { Env } from '../types';
import { supabaseForEnv } from '../lib/supabase';
import { authenticateUserId } from '../lib/auth';
import { buildReaderSystemPrompt } from '../lib/readerSystemPrompt';
import { READER_TOOLS } from '../lib/tools/reader/schemas';
import { runReaderTool, type ReaderToolContext } from '../lib/tools/reader';
import { checkReaderUsage, recordReaderUsage, READER_MODEL } from '../lib/readerUsage';
import { costCentsForModel } from '../lib/tiers';
import { runAgenticLoop } from '../lib/agenticLoop';

// Lower than the writer loop's 8: a bookseller answering from four read-only
// tools has no legitimate need for deep chains, and a tighter bound is also a
// cost bound on a surface readers don't pay for.
const MAX_TOOL_ITERATIONS = 4;

// A bookseller chats in paragraphs, not essays (docs/agents/reader.md).
const MAX_TOKENS = 512;

// Readers can send a lot of short messages; without a bound the resent history
// grows unchecked and every turn costs more than the last.
const MAX_HISTORY_MESSAGES = 20;

interface ReaderChatRequest {
  messages: Anthropic.MessageParam[];
}

// A raw fixed-count slice can land mid-pair and leave the array starting with
// an assistant message, which the Anthropic API rejects outright. Cut instead
// at the first user-role message at or after the desired cutoff, so the kept
// history always opens on a user turn.
function truncateHistory(messages: Anthropic.MessageParam[], maxMessages: number): Anthropic.MessageParam[] {
  if (messages.length <= maxMessages) return messages;
  let startIndex = messages.length - maxMessages;
  while (startIndex < messages.length && messages[startIndex].role !== 'user') {
    startIndex++;
  }
  return messages.slice(startIndex);
}

export const readerAi = new Hono<{ Bindings: Env }>();

readerAi.post('/chat', async (c) => {
  const supabase = supabaseForEnv(c.env);
  const userId = await authenticateUserId(supabase, c.req.header('Authorization'));
  if (!userId) {
    return c.json({ error: 'unauthenticated' }, 401);
  }

  // Must be an actual reader profile, not merely a signed-in user. A writer with
  // no reader row gets no bookseller -- the tools are all scoped to a reader_id.
  const { data: reader } = await supabase.from('readers').select('id').eq('id', userId).maybeSingle();
  if (!reader) {
    return c.json({ error: 'reader_profile_required', message: 'Create a reader profile on the storefront first.' }, 403);
  }

  const body = await c.req.json<ReaderChatRequest>();
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return c.json({ error: 'messages are required' }, 400);
  }

  const usage = await checkReaderUsage(c.env, userId);
  if (!usage.allowed) {
    return c.json(
      usage.reason === 'daily_limit'
        ? {
            error: 'daily_limit_reached',
            message: `You've used all ${usage.limit} of today's bookseller questions. It resets tomorrow.`,
          }
        : {
            error: 'reader_ai_unavailable',
            message: 'The bookseller is taking a break — reader assistance is paused for now. Browsing and reading are unaffected.',
          },
      429,
    );
  }

  const anthropic = new Anthropic({ apiKey: c.env.ANTHROPIC_API_KEY });
  const system = buildReaderSystemPrompt();
  const messages = truncateHistory(body.messages, MAX_HISTORY_MESSAGES);

  const toolCtx: ReaderToolContext = { supabase, readerId: userId };

  const { response, toolActivity, costCents, hitIterationLimit } = await runAgenticLoop<ReaderToolContext>({
    anthropic,
    model: READER_MODEL,
    maxTokens: MAX_TOKENS,
    system,
    tools: READER_TOOLS,
    messages,
    maxIterations: MAX_TOOL_ITERATIONS,
    runTool: (name, input, ctx) => runReaderTool(name, input, ctx),
    toolCtx,
    costFn: (inputTokens, outputTokens) => costCentsForModel(READER_MODEL, inputTokens, outputTokens),
  });

  await recordReaderUsage(c.env, userId, costCents);

  // Same guard as the writer loop: a dangling tool_use block with no matching
  // tool_result would fail validation on the next turn's request.
  if (hitIterationLimit) {
    return c.json({ error: 'tool_loop_limit_reached', message: "That one's beyond me — try asking it a simpler way." }, 500);
  }

  return c.json({
    ...response,
    toolActivity,
    remainingToday: Math.max(0, (usage.limit ?? 0) - ((usage.used ?? 0) + 1)),
  });
});
