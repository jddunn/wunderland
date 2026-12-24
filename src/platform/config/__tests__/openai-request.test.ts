/**
 * The chat completions request, per model: which address it goes to and which
 * settings its body holds. A model that reasons answers 400 to a setting it does
 * not take, so each case compares the whole set of settings, not one of them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { chatCompletionsRequest, streamingChatCompletionsRequest } from '../../../runtime/tools/tool-helpers.js';

const OPENAI = 'https://api.openai.com/v1';
const OPENROUTER = 'https://openrouter.ai/api/v1';

const TOOL = {
  type: 'function',
  function: {
    name: 'get_weather',
    description: 'The weather in a city',
    parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] },
  },
};
const QUESTION = [
  { role: 'system', content: 'Be brief.' },
  { role: 'user', content: 'What is the weather in Oslo?' },
];

type Sent = { url: string; body: Record<string, any> };
const sent: Sent[] = [];
let answer: unknown;

beforeEach(() => {
  sent.length = 0;
  answer = { model: 'answered', choices: [{ message: { role: 'assistant', content: 'ok' } }], usage: {} };
  vi.stubGlobal('fetch', async (url: string, init: { body: string }) => {
    sent.push({ url, body: JSON.parse(init.body) });
    return new Response(JSON.stringify(answer), { status: 200 });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function send(
  model: string,
  opts: { baseUrl?: string; tools?: Array<Record<string, unknown>>; maxTokens?: number; messages?: Array<Record<string, unknown>> } = {},
) {
  return chatCompletionsRequest(
    { apiKey: 'test-key', model, baseUrl: opts.baseUrl ?? OPENAI },
    opts.messages ?? QUESTION,
    opts.tools ?? [],
    0.2,
    opts.maxTokens ?? 1400,
  );
}

/** The body without the parts every request shares. */
function settings({ body }: Sent): Record<string, unknown> {
  const { model: _model, messages: _messages, tools: _tools, tool_choice: _toolChoice, stream: _stream, ...rest } = body;
  return rest;
}

describe('the settings of a chat completions request', () => {
  const luna = { reasoning_effort: 'none', temperature: 0.2, max_completion_tokens: 1400 };
  const sol = { reasoning_effort: 'low', max_completion_tokens: 1400 + 4096 };
  const plain = { temperature: 0.2, max_tokens: 1400 };

  it.each([
    ['gpt-6-luna', OPENAI, luna],
    ['gpt-6-sol', OPENAI, luna],
    ['gpt-5.4', OPENAI, luna],
    ['gpt-5.4-mini-2026-03-17', OPENAI, luna],
    ['gpt-6.2-sol', OPENAI, sol],
    ['gpt-6.3-astra', OPENAI, sol],
    ['gpt-4o-mini', OPENAI, plain],
    ['gpt-4.1', OPENAI, plain],
    ['claude-haiku-5-5', 'https://api.anthropic.com/v1', { max_tokens: 1400 }],
    ['gemini-3.8-flash', 'https://generativelanguage.googleapis.com/v1beta/openai', plain],
    ['qwen2.5:7b', 'http://localhost:11434/v1', plain],
    ['auto', OPENROUTER, plain],
    ['openai/gpt-6.2-sol', OPENROUTER, plain],
    ['anthropic/claude-sonnet-5.5', OPENROUTER, { max_tokens: 1400 }],
    ['openai/gpt-6-luna', OPENROUTER, { ...plain, reasoning: { effort: 'none' } }],
    ['openai/gpt-6-luna', 'https://gateway.example.com/v1', { ...plain, reasoning: { effort: 'none' } }],
  ])('%s at %s', async (model, baseUrl, expected) => {
    await send(model, { baseUrl });

    expect(settings(sent[0]!)).toEqual(expected);
    expect(sent[0]!.body['messages']).toEqual(QUESTION);
    expect(sent[0]!.body).not.toHaveProperty('tools');
  });

  it.each([
    ['gpt-6-luna', OPENAI, luna],
    ['gpt-4o-mini', OPENAI, plain],
    ['openai/gpt-6.2-sol', OPENROUTER, plain],
    ['openai/gpt-6-luna', OPENROUTER, { ...plain, reasoning: { effort: 'none' } }],
  ])('%s at %s keeps the same settings with a tool', async (model, baseUrl, expected) => {
    await send(model, { baseUrl, tools: [TOOL] });

    expect(new URL(sent[0]!.url).pathname).toMatch(/\/chat\/completions$/);
    expect(settings(sent[0]!)).toEqual(expected);
    expect(sent[0]!.body['tools']).toEqual([TOOL]);
    expect(sent[0]!.body['tool_choice']).toBe('auto');
  });

  it('a small cap is the answer\'s on gpt-6-luna, and gets room for reasoning on gpt-6.2-sol', async () => {
    await send('gpt-6-luna', { maxTokens: 8 });
    await send('gpt-6.2-sol', { maxTokens: 8 });

    expect(sent.map((s) => s.body['max_completion_tokens'])).toEqual([8, 8 + 4096]);
  });

  it('a streamed request has the settings of a whole one', async () => {
    const provider = { apiKey: 'test-key', model: 'gpt-6-luna', baseUrl: OPENAI };
    const lines = await streamingChatCompletionsRequest(provider, QUESTION, [TOOL], 0.2, 1400);
    for await (const _line of lines) { /* Read to the end, which clears the request's timer. */ }

    expect(settings(sent[0]!)).toEqual(luna);
    expect(sent[0]!.body['stream']).toBe(true);
  });
});

describe('gpt-6.2-sol with a tool', () => {
  const call = { type: 'function_call', call_id: 'call_1', name: 'get_weather', arguments: '{"city":"Oslo"}' };
  const history = [
    ...QUESTION,
    {
      role: 'assistant',
      content: null,
      tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'get_weather', arguments: '{"city":"Oslo"}' } }],
    },
    { role: 'tool', tool_call_id: 'call_1', content: '{"sky":"snow"}' },
  ];

  it('goes to the Responses API with the conversation, the tool and no temperature', async () => {
    answer = { status: 'completed', model: 'gpt-6.2-sol', output: [call] };
    await send('gpt-6.2-sol', { tools: [TOOL], messages: history });

    expect(sent).toEqual([{
      url: `${OPENAI}/responses`,
      body: {
        model: 'gpt-6.2-sol',
        input: [...QUESTION, call, { type: 'function_call_output', call_id: 'call_1', output: '{"sky":"snow"}' }],
        tools: [{ type: 'function', ...TOOL.function, strict: false }],
        reasoning: { effort: 'low' },
        max_output_tokens: 1400 + 4096,
        store: false,
      },
    }]);
  });

  it('answers in the chat completions shape', async () => {
    answer = {
      status: 'completed',
      model: 'gpt-6.2-sol',
      output: [{ type: 'reasoning', summary: [] }, call],
      usage: { input_tokens: 59, output_tokens: 19, total_tokens: 78 },
    };
    const result = await send('gpt-6.2-sol', { tools: [TOOL] });

    expect(result.message).toEqual({
      role: 'assistant',
      content: null,
      tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'get_weather', arguments: '{"city":"Oslo"}' } }],
    });
    expect(result.usage).toMatchObject({ prompt_tokens: 59, completion_tokens: 19, total_tokens: 78 });
  });

  it.each([
    ['rate_limit_exceeded', 429],
    ['server_error', 500],
  ])('an answer that failed with %s is an error with status %i', async (code, status) => {
    answer = { status: 'failed', error: { code, message: 'It failed.' }, output: [] };

    await expect(send('gpt-6.2-sol', { tools: [TOOL] })).rejects.toMatchObject({ name: 'ProviderHttpError', status });
  });

  const sol = { apiKey: 'test-key', model: 'gpt-6.2-sol', baseUrl: OPENAI };

  it('a streamed answer that the output cap cut says so', async () => {
    answer = {
      status: 'incomplete',
      output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'It is sn' }] }],
    };
    const lines: string[] = [];
    for await (const line of await streamingChatCompletionsRequest(sol, QUESTION, [TOOL], 0.2, 1400)) lines.push(line);

    expect(JSON.parse(lines[0]!.slice('data: '.length)).choices).toEqual([
      { delta: { content: 'It is sn' }, finish_reason: 'length' },
    ]);
    expect(lines[1]).toBe('data: [DONE]');
  });

  it('a cancelled turn stops while the answer is on its way', async () => {
    const caller = new AbortController();
    vi.stubGlobal('fetch', async (_url: string, init: { signal: AbortSignal }) => new Response(new ReadableStream({
      start(body) {
        init.signal.addEventListener('abort', () => body.error(init.signal.reason));
        setTimeout(() => caller.abort(), 10);
      },
    })));

    await expect(streamingChatCompletionsRequest(sol, QUESTION, [TOOL], 0.2, 1400, caller.signal))
      .rejects.toMatchObject({ name: 'AbortError' });
  });
});
