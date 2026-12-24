/**
 * @fileoverview The request settings each OpenAI model takes.
 *
 * GPT-5 and GPT-6 models refuse the request older chat models take: they answer
 * 400 to `max_tokens`, and to `temperature` unless `reasoning_effort` is
 * `none`. Every caller that builds a chat completions body asks this module for
 * the settings, and `tool-helpers.ts` asks it whether a call has to go to the
 * Responses API instead.
 *
 * Measured on OpenAI's API on 2026-12-24.
 *
 * @module wunderland/platform/config/openai-request
 */

/**
 * OpenAI models that end on 14 January 2027
 * (https://developers.openai.com/api/docs/deprecations). No default may name
 * one: `openai-ending-models.test.ts` reads the source for them.
 */
export const OPENAI_ENDING_MODELS: ReadonlySet<string> = new Set([
  'gpt-4o',
  'gpt-4o-mini',
  'gpt-4.1',
  'gpt-4.1-mini',
]);

/** OpenAI's reasoning families. A model that matches answers 400 to `max_tokens`. */
const REASONING = /^gpt-[56](?:[.-]|$)/;

/**
 * The reasoning models that take `reasoning_effort: 'none'`. With it they take
 * `temperature` and function tools on Chat Completions, and no reasoning counts
 * against the output cap. The others (`gpt-6.1-sol`, `gpt-6.2-sol` and the
 * astra models) answer 400 to `none`, and to function tools on Chat
 * Completions at every effort.
 */
const REASONING_CAN_BE_OFF = /^gpt-(?:5\.\d+|6-luna|6-sol|6\.1-terra)(?:-|$)/;

/** Claude 5.5 models answer 400 to `temperature`. */
const CLAUDE_5_5 = /^(?:anthropic\/)?claude-(?:haiku|sonnet|opus)-5[.-]5(?:$|:|\[)/;

/**
 * Output tokens added to the caller's cap for a model that always reasons: its
 * reasoning counts against the cap, and a cap of 16 was used up before the
 * first word of the answer.
 */
const REASONING_ROOM = 4096;

/**
 * The settings of one chat completions body: the output cap, and the
 * temperature or reasoning effort when the model takes one.
 *
 * On OpenRouter the settings are the same for every model but one:
 * `openai/gpt-6-luna`, the default there, reasons first and spent 1,011 of a
 * 1,400 token cap on it, so its reasoning is turned off. That id is OpenRouter's
 * own, so it is enough when OPENROUTER_BASE_URL names a gateway.
 *
 * @param model - The model id in the request.
 * @param baseUrl - The base URL the request goes to.
 * @param opts.maxTokens - The most output tokens the answer may take.
 * @param opts.temperature - The sampling temperature; none is sent when omitted.
 * @returns The fields to spread into the body.
 */
export function chatSettings(
  model: string,
  baseUrl: string,
  opts: { maxTokens: number; temperature?: number },
): Record<string, unknown> {
  const temperature = opts.temperature === undefined ? {} : { temperature: opts.temperature };

  const onOpenRouter = baseUrl.includes('openrouter');

  if (model === 'openai/gpt-6-luna' || (onOpenRouter && model === 'gpt-6-luna')) {
    return { ...temperature, max_tokens: opts.maxTokens, reasoning: { effort: 'none' } };
  }
  if (!onOpenRouter && REASONING_CAN_BE_OFF.test(model)) {
    return { ...temperature, max_completion_tokens: opts.maxTokens, reasoning_effort: 'none' };
  }
  if (!onOpenRouter && REASONING.test(model)) {
    return { max_completion_tokens: opts.maxTokens + REASONING_ROOM, reasoning_effort: 'low' };
  }

  return { ...(CLAUDE_5_5.test(model) ? {} : temperature), max_tokens: opts.maxTokens };
}

/**
 * Whether OpenAI serves this call only on `/v1/responses`: a call with function
 * tools to a model that cannot stop reasoning.
 *
 * @param model - The model id in the request.
 * @param baseUrl - The base URL the request goes to.
 * @param toolCount - How many function tools the request carries.
 */
export function needsResponsesApi(model: string, baseUrl: string, toolCount: number): boolean {
  return toolCount > 0
    && !baseUrl.includes('openrouter')
    && REASONING.test(model)
    && !REASONING_CAN_BE_OFF.test(model);
}

/** A message's text: the string itself, or the text parts of an array. */
function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('');
}

/** A user message's content for the Responses API, whose text and image parts have their own names. */
function userContent(content: unknown): unknown {
  if (!Array.isArray(content)) return textOf(content);
  return content.map((part) => {
    if (part?.type === 'text') return { type: 'input_text', text: part.text };
    if (part?.type === 'image_url') {
      return { type: 'input_image', image_url: part.image_url?.url, detail: part.image_url?.detail ?? 'auto' };
    }
    return part;
  });
}

/**
 * The `/v1/responses` body for a chat completions request with function tools.
 *
 * @param model - The model id.
 * @param messages - The conversation, in the chat completions shape.
 * @param tools - The function tools, in the chat completions shape.
 * @param maxTokens - The most output tokens the answer may take.
 */
export function responsesBody(
  model: string,
  messages: Array<Record<string, any>>,
  tools: Array<Record<string, any>>,
  maxTokens: number,
): Record<string, unknown> {
  const input: Array<Record<string, unknown>> = [];
  for (const message of messages) {
    if (message.role === 'tool') {
      input.push({ type: 'function_call_output', call_id: message.tool_call_id, output: textOf(message.content) });
      continue;
    }
    if (message.role === 'user') {
      input.push({ role: 'user', content: userContent(message.content) });
      continue;
    }
    const text = textOf(message.content);
    if (text) input.push({ role: message.role, content: text });
    for (const call of message.tool_calls ?? []) {
      input.push({
        type: 'function_call',
        call_id: call.id,
        name: call.function.name,
        arguments: call.function.arguments,
      });
    }
  }

  return {
    model,
    input,
    tools: tools.map(({ function: fn }) => ({
      type: 'function',
      name: fn.name,
      description: fn.description,
      parameters: fn.parameters ?? { type: 'object', properties: {} },
      // The Responses API reads a tool with no `strict` as strict, which needs
      // every property required.
      strict: fn.strict ?? false,
    })),
    reasoning: { effort: 'low' },
    max_output_tokens: maxTokens + REASONING_ROOM,
    // Chat Completions stores nothing unless asked; the Responses API stores by default.
    store: false,
  };
}

/**
 * A `/v1/responses` answer in the chat completions shape: its text and function
 * calls as one message, its token counts under the chat names.
 *
 * @param answer - The parsed `/v1/responses` body.
 */
export function chatAnswerOf(answer: any): Record<string, any> {
  const output: any[] = Array.isArray(answer?.output) ? answer.output : [];
  const parts = output.filter((item) => item?.type === 'message').flatMap((item) => item.content ?? []);
  const text = parts.map((part) => part?.text ?? part?.refusal ?? '').join('');
  const toolCalls = output
    .filter((item) => item?.type === 'function_call')
    .map((item) => ({ id: item.call_id, type: 'function', function: { name: item.name, arguments: item.arguments } }));
  const usage = answer?.usage;

  return {
    model: answer?.model,
    choices: output.length === 0 ? [] : [{
      message: { role: 'assistant', content: text || null, ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}) },
      finish_reason: toolCalls.length > 0 ? 'tool_calls' : answer.status === 'incomplete' ? 'length' : 'stop',
    }],
    usage: usage && {
      prompt_tokens: usage.input_tokens,
      completion_tokens: usage.output_tokens,
      total_tokens: usage.total_tokens,
      prompt_tokens_details: usage.input_tokens_details,
      completion_tokens_details: usage.output_tokens_details,
    },
  };
}
