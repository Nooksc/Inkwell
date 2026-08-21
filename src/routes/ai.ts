import { Hono } from 'hono';
import Anthropic from '@anthropic-ai/sdk';
import type { Env } from '../types';
import { checkUsage, recordUsage } from '../lib/usage';
import { MODEL_BY_TIER, actualCostCents } from '../lib/tiers';
import { supabaseForEnv } from '../lib/supabase';
import { toolsForView, type StudioView } from '../lib/tools/schemas';
import { runTool, type ToolRunContext } from '../lib/tools';
import { parseChapterNumber } from '../lib/tools/chapterRef';
import { buildSystemPrompt } from '../lib/systemPrompt';
import { authenticateWriter } from '../lib/auth';
import { runAgenticLoop } from '../lib/agenticLoop';

const VALID_VIEWS: StudioView[] = ['conceive', 'draft', 'polish', 'publish'];
const MAX_TOOL_ITERATIONS = 8;
// A ManuscriptWrite tool call carries the whole chapter's prose as a JSON
// string argument -- 1024 was tight enough that a normal chapter (500+
// words) got cut off mid-JSON, breaking the tool call outright (confirmed
// live: the model either stalls on a preamble with no tool call, or the
// response truncates mid-argument and the client sees a raw JSON parse
// error instead of a chapter). 8192 comfortably covers several thousand
// words and is well within both Haiku 4.5 (64k max output) and Sonnet 5's
// limits.
const MAX_TOKENS = 8192;

// A short, safe label for what a tool call acted on, so the Studio can show the
// writer what the assistant actually did. Deliberately only reads identifying
// fields -- never `content`, `text`, or anything that would echo a whole chapter
// back through the response payload.
const TOOL_DETAIL_KEYS = ['chapter_ref', 'entity_name', 'entity_type', 'pass_type', 'bracket', 'scope'] as const;

function describeToolInput(input: unknown): string | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const record = input as Record<string, unknown>;
  const parts: string[] = [];
  for (const key of TOOL_DETAIL_KEYS) {
    const value = record[key];
    if (typeof value === 'string' && value.length > 0 && value.length <= 60) parts.push(value);
  }
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

interface ChatRequest {
  manuscriptId: string;
  view: StudioView;
  messages: Anthropic.MessageParam[];
}

export const ai = new Hono<{ Bindings: Env }>();

// Scans prior conversation turns for chapters ManuscriptRead has already
// successfully returned, since ManuscriptEdit requires a same-conversation
// read and there's no server-side session — the full history the client
// resends each request is the only record of what's been read.
function seedReadChapterNumbers(messages: Anthropic.MessageParam[]): Set<number> {
  const readNumbers = new Set<number>();
  const pendingReads = new Map<string, string>();

  for (const message of messages) {
    if (!Array.isArray(message.content)) continue;
    for (const block of message.content) {
      if (message.role === 'assistant' && block.type === 'tool_use' && block.name === 'ManuscriptRead') {
        const input = block.input as { chapter_ref?: string };
        if (input?.chapter_ref) pendingReads.set(block.id, input.chapter_ref);
      }
      if (message.role === 'user' && block.type === 'tool_result' && pendingReads.has(block.tool_use_id) && !block.is_error) {
        const chapterRef = pendingReads.get(block.tool_use_id);
        if (chapterRef) {
          try {
            readNumbers.add(parseChapterNumber(chapterRef));
          } catch {
            // malformed chapter_ref from an earlier turn — nothing to seed
          }
        }
      }
    }
  }
  return readNumbers;
}

ai.post('/chat', async (c) => {
  const supabase = supabaseForEnv(c.env);
  const writer = await authenticateWriter(supabase, c.req.header('Authorization'));
  if (!writer) {
    return c.json({ error: 'unauthenticated' }, 401);
  }

  const body = await c.req.json<ChatRequest>();

  if (!body.manuscriptId || !VALID_VIEWS.includes(body.view)) {
    return c.json({ error: 'manuscriptId and a valid view (conceive/draft/polish/publish) are required' }, 400);
  }

  const usage = await checkUsage(c.env, writer.writerId, writer.tier);
  if (!usage.allowed) {
    return c.json(
      {
        error: usage.reason === 'rate_limit' ? 'monthly_message_cap_reached' : 'monthly_spend_cap_reached',
        upgradeUrl: `${c.env.APP_BASE_URL}/account/billing`,
      },
      429,
    );
  }

  const anthropic = new Anthropic({ apiKey: c.env.ANTHROPIC_API_KEY });
  const model = MODEL_BY_TIER[writer.tier];
  const system = buildSystemPrompt(body.view);
  const tools = toolsForView(body.view);
  const messages = [...body.messages];

  const toolCtx: ToolRunContext = {
    supabase,
    manuscriptId: body.manuscriptId,
    writerId: writer.writerId,
    readChapterNumbers: seedReadChapterNumbers(messages),
  };

  // The tool loop runs entirely server-side, so only the final message reaches
  // the client -- which meant every tool the assistant ran was invisible in the
  // Studio. toolActivity lets the UI show the writer what was actually touched
  // (which chapter was written, which check ran, what failed).
  const { response, toolActivity, costCents, hitIterationLimit } = await runAgenticLoop<ToolRunContext>({
    anthropic,
    model,
    maxTokens: MAX_TOKENS,
    system,
    tools,
    messages,
    maxIterations: MAX_TOOL_ITERATIONS,
    runTool: (name, input, ctx) => runTool(name, input, ctx),
    toolCtx,
    costFn: (inputTokens, outputTokens) => actualCostCents(writer.tier, inputTokens, outputTokens),
    buildActivityExtra: (block) => ({ detail: describeToolInput(block.input) }),
  });

  await recordUsage(c.env, writer.writerId, writer.tier, costCents);

  // Hit the iteration cap while still mid tool-use: response.content ends in
  // an unresolved tool_use block with no matching tool_result. Handing that
  // back as-is would poison the conversation history the client resends next
  // turn — the following Anthropic API call would fail validation on it.
  if (hitIterationLimit) {
    return c.json(
      {
        error: 'tool_loop_limit_reached',
        message: 'This request needed too many tool calls to finish. Try breaking it into a smaller request.',
        // Still report what did run -- work may have been committed to the
        // manuscript before the cap was hit, and the writer needs to know.
        toolActivity,
      },
      500,
    );
  }

  return c.json({ ...response, toolActivity });
});
