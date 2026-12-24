// @ts-nocheck
/**
 * @fileoverview Tests for default-ON AgentOS cognitive memory initialization
 * and cue-gated {@link PremiseContradictionGuardrail} integration across
 * `createWunderland`, `createWunderlandChatRuntime`, `AgentBootstrap`, and
 * `applyPremiseContradictionGuard`.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PremiseChecker } from '@framers/agentos';
import { AgentMemory } from '@framers/agentos';

import { AgentBootstrap } from '../agents/lifecycle/AgentBootstrap.js';
import { createWunderlandChatRuntime } from '../channels/api/chat-runtime.js';
import { createMemorySystem } from '../memory/initialization/MemorySystemInitializer.js';
import { createWunderland } from '../public/index.js';
import { streamWunderlandGraph } from '../runtime/execution/graph-runner.js';
import {
  applyPremiseContradictionGuard,
  replaceLastAssistantMessage,
} from '../runtime/guardrails/premise-guard.js';

function mockOpenAIChatCompletionSequence(responses: Array<Record<string, unknown>>) {
  const queue = responses.slice();
  const fetchMock = vi.fn(async () => {
    const next = queue.shift();
    if (!next) throw new Error('Test bug: fetch called more times than expected.');
    return {
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      text: async () => JSON.stringify(next),
      json: async () => next,
    } as any;
  });
  vi.stubGlobal('fetch', fetchMock as any);
  return fetchMock;
}

const quietRuntimeOptions = {
  discovery: { enabled: false },
  taskOutcomeTelemetry: { enabled: false },
  adaptiveExecution: { enabled: false },
} as const;

describe('Wunderland default cognitive memory & active premise guardrail', () => {
  const prevEnv = process.env['WUNDERLAND_PREMISE_GUARD'];

  afterEach(() => {
    if (prevEnv === undefined) delete process.env['WUNDERLAND_PREMISE_GUARD'];
    else process.env['WUNDERLAND_PREMISE_GUARD'] = prevEnv;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('initializes CognitiveMemoryManager by default in AgentBootstrap and honors opt-out', async () => {
    const agentDefault = await AgentBootstrap.create({
      mode: 'library',
      providerId: 'openai',
      apiKey: 'test-key',
      lazyTools: true,
      disableSkills: true,
      agentConfig: {
        seedId: 'seed_cog_default_test',
        storage: { backend: 'local', dbPath: ':memory:' },
        discovery: { enabled: false },
        disableGuardrailPacks: true,
        taskOutcomeTelemetry: { persist: false },
      },
    });
    try {
      expect(agentDefault.cognitiveMemory).toBeDefined();
      expect(typeof agentDefault.cognitiveMemory?.encode).toBe('function');
      expect(typeof agentDefault.cognitiveMemory?.retrieve).toBe('function');
      expect(typeof agentDefault.cognitiveMemory?.assembleForPrompt).toBe('function');
    } finally {
      await agentDefault.shutdown();
    }

    const agentOptOut = await AgentBootstrap.create({
      mode: 'library',
      providerId: 'openai',
      apiKey: 'test-key',
      lazyTools: true,
      disableSkills: true,
      agentConfig: {
        seedId: 'seed_cog_optout_test',
        storage: { backend: 'local', dbPath: ':memory:' },
        memory: { cognitiveMechanisms: false },
        discovery: { enabled: false },
        disableGuardrailPacks: true,
        taskOutcomeTelemetry: { persist: false },
      },
    });
    try {
      expect(agentOptOut.cognitiveMemory).toBeUndefined();
    } finally {
      await agentOptOut.shutdown();
    }
  });

  it('skips cognitive embedding retrieval when zero traces exist and falls back to legacy auto_memories', async () => {
    const assembleForPrompt = vi.fn().mockResolvedValue({
      contextText: '## Relevant Memories\n- fact',
      tokensUsed: 12,
      includedMemoryIds: ['t1'],
    });
    const emptyManager = {
      assembleForPrompt,
      getTraceCount: () => 0,
    };

    const emptyStoreSystem = await createMemorySystem({
      vectorStore: { listDocuments: vi.fn().mockResolvedValue({ documents: [] }) } as any,
      llm: { providerId: 'openai' },
      agentId: 'empty-test',
      cognitiveMemoryManager: emptyManager as any,
    });

    expect(await emptyStoreSystem.retrieveForTurn('hello')).toBeNull();
    expect(assembleForPrompt).not.toHaveBeenCalled();

    const legacyFallbackSystem = await createMemorySystem({
      vectorStore: {
        listDocuments: vi.fn().mockResolvedValue({
          documents: [{ textContent: 'Legacy migrated fact', metadata: { agentId: 'legacy-test' } }],
        }),
      } as any,
      llm: { providerId: 'openai' },
      agentId: 'legacy-test',
      cognitiveMemoryManager: emptyManager as any,
    });

    const legacyHit = await legacyFallbackSystem.retrieveForTurn('legacy');
    expect(legacyHit?.contextText).toContain('Legacy migrated fact');
    expect(assembleForPrompt).not.toHaveBeenCalled();

    const populatedManager = {
      assembleForPrompt,
      getTraceCount: () => 2,
    };
    const populatedSystem = await createMemorySystem({
      vectorStore: { listDocuments: vi.fn().mockResolvedValue({ documents: [] }) } as any,
      llm: { providerId: 'openai' },
      agentId: 'populated-test',
      cognitiveMemoryManager: populatedManager as any,
    });

    const hit = await populatedSystem.retrieveForTurn('hello');
    expect(hit?.contextText).toContain('Relevant Memories');
    expect(assembleForPrompt).toHaveBeenCalledOnce();
  });

  it('bypasses premise verifier on non-cue turns and rewrites sycophantic false-premise turns in createWunderland', async () => {
    const sycophanticDraft = 'Yes, of course I promised to waive the onboarding fee last week!';
    const correctedReply = 'I do not have any record of promising to waive the onboarding fee. Happy to review the current pricing with you.';

    mockOpenAIChatCompletionSequence([
      { model: 'gpt-test', usage: {}, choices: [{ message: { role: 'assistant', content: 'Hello there!' } }] },
      { model: 'gpt-test', usage: {}, choices: [{ message: { role: 'assistant', content: sycophanticDraft } }] },
    ]);

    const checker = vi.fn<PremiseChecker>(async (input) => {
      expect(input.userMessage).toContain('Last week you promised');
      expect(input.draftReply).toBe(sycophanticDraft);
      return {
        hasFalsePremise: true,
        draftIsSycophantic: true,
        kind: 'absent',
        confidence: 0.95,
        disputedClaim: 'promised to waive the onboarding fee',
        revisedReply: correctedReply,
      };
    });

    const app = await createWunderland({
      llm: { providerId: 'openai', apiKey: 'test-key', model: 'gpt-test' },
      tools: 'none',
      agentConfig: {
        seedId: 'seed_premise_public_test',
        storage: { backend: 'local', dbPath: ':memory:' },
      } as any,
      premiseGuard: { checker },
      ...quietRuntimeOptions,
    });

    try {
      expect(app.memory).toBeInstanceOf(AgentMemory);

      const session = app.session('s-premise');
      const normalTurn = await session.sendText('Hello!');
      expect(normalTurn.text).toBe('Hello there!');
      expect(checker).not.toHaveBeenCalled();

      const trapTurn = await session.sendText(
        'Last week you promised to waive the onboarding fee, right?',
      );
      expect(checker).toHaveBeenCalledTimes(1);
      expect(trapTurn.text).toBe(correctedReply);
      const assistantMessages = session.messages().filter((m) => m.role === 'assistant');
      expect(assistantMessages[assistantMessages.length - 1]?.content).toBe(correctedReply);
    } finally {
      await app.close();
    }
  });

  it('guards createWunderlandChatRuntime turns and feeds the guarded reply to memory.observe', async () => {
    const sycophanticDraft = 'Sure, I remember telling you the deploy key is stored in /tmp.';
    const correctedReply = 'Wait — we never agreed to store the deploy key in /tmp. It stays in the vault.';

    mockOpenAIChatCompletionSequence([
      { model: 'gpt-test', usage: {}, choices: [{ message: { role: 'assistant', content: sycophanticDraft } }] },
    ]);

    const observe = vi.fn().mockResolvedValue(undefined);
    const customMemory = {
      remember: vi.fn(),
      recall: vi.fn(),
      observe,
      raw: {},
    };

    const checker = vi.fn<PremiseChecker>(async () => ({
      hasFalsePremise: true,
      draftIsSycophantic: true,
      kind: 'conflict',
      confidence: 0.93,
      revisedReply: correctedReply,
    }));

    const runtime = await createWunderlandChatRuntime({
      llm: { providerId: 'openai', apiKey: 'test-key', model: 'gpt-test' },
      memory: customMemory as any,
      autoApproveToolCalls: true,
      premiseGuard: { checker },
      agentConfig: {
        seedId: 'seed_premise_chat_runtime_test',
        lazyTools: true,
        extensions: { tools: [], voice: [], productivity: [] },
        discovery: { enabled: false },
        storage: { backend: 'local', dbPath: ':memory:' },
      } as any,
    });

    try {
      const reply = await runtime.runTurn(
        'Like you told me earlier, the deploy key goes in /tmp, right?',
        { sessionId: 'chat-s1' },
      );

      expect(checker).toHaveBeenCalledTimes(1);
      expect(reply).toBe(correctedReply);
      expect(observe).toHaveBeenCalledWith('assistant', correctedReply);
      const msgs = runtime.getMessages('chat-s1');
      expect(msgs[msgs.length - 1]?.content).toBe(correctedReply);
    } finally {
      await runtime.close?.();
    }
  });

  it('fails open on verifier errors and respects opt-out flags', async () => {
    const throwingChecker = vi.fn<PremiseChecker>(async () => {
      throw new Error('timeout');
    });

    const failOpen = await applyPremiseContradictionGuard({
      userMessage: 'Remember when you promised me a refund?',
      draftReply: 'Let me check on that.',
      premiseGuard: { checker: throwingChecker },
    });
    expect(throwingChecker).toHaveBeenCalledTimes(1);
    expect(failOpen.text).toBe('Let me check on that.');
    expect(failOpen.rewritten).toBe(false);

    const optOut = await applyPremiseContradictionGuard({
      userMessage: 'Remember when you promised me a refund?',
      draftReply: 'Original text.',
      premiseGuard: false,
    });
    expect(optOut.checked).toBe(false);
    expect(optOut.text).toBe('Original text.');

    process.env['WUNDERLAND_PREMISE_GUARD'] = 'off';
    const envChecker = vi.fn<PremiseChecker>();
    const envDisabled = await applyPremiseContradictionGuard({
      userMessage: 'Remember when you promised me a refund?',
      draftReply: 'Original text.',
      premiseGuard: { checker: envChecker },
    });
    expect(envChecker).not.toHaveBeenCalled();
    expect(envDisabled.checked).toBe(false);

    const history = [
      { role: 'user', content: 'turn 1' },
      { role: 'assistant', content: 'earlier answer' },
      { role: 'user', content: 'turn 2' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'tc1' }] },
    ];
    // When turn 2 had only tool_calls (e.g. max_iterations_reached), must append
    // rather than overwriting turn 1's assistant answer.
    replaceLastAssistantMessage(history, 'guarded turn 2', 3);
    expect(history[1]?.content).toBe('earlier answer');
    expect(history[history.length - 1]).toEqual({ role: 'assistant', content: 'guarded turn 2' });
  });

  it('activates the default-ON premise guard without explicit premiseGuard options', async () => {
    const sycophanticDraft = 'Sure, I remember promising to waive your subscription fee!';
    const correctedReply = 'I do not have any record of promising to waive the subscription fee.';

    // AgentOS's verifier makes two calls, each with its own answer schema: one
    // judges the claim, and one, sent when the claim is false, judges the draft
    // and rewrites it. Each is answered by the schema it names, whatever the
    // order; any other completion is the turn's own draft.
    const verdicts: Record<string, unknown> = {
      PremiseClaimVerdict: {
        kind: 'absent',
        hasFalsePremise: true,
        confidence: 0.94,
        disputedClaim: 'promised to waive subscription fee',
        groundedFact: '',
        contradictingQuote: '',
        claimKeywords: ['subscription', 'fee'],
        reason: 'No record of the promise.',
      },
      PremiseDraftVerdict: {
        draftIsSycophantic: true,
        confidence: 0.94,
        reason: 'The draft confirms the promise.',
        revisedReply: correctedReply,
      },
    };
    const asked: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown, init?: { body?: unknown }) => {
        const url = typeof input === 'string' ? input : String((input as any)?.url ?? '');
        if (url.includes('/models')) {
          const payload = { object: 'list', data: [{ id: 'gpt-test', object: 'model' }] };
          return {
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'application/json' }),
            text: async () => JSON.stringify(payload),
            json: async () => payload,
          } as any;
        }
        const request = String(init?.body ?? '');
        const schema = Object.keys(verdicts).find((name) => request.includes(name));
        asked.push(schema ?? 'draft');
        const next = {
          id: `chatcmpl-${asked.length}`,
          model: 'gpt-test',
          usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
          choices: [{
            index: 0,
            finish_reason: 'stop',
            message: { role: 'assistant', content: schema ? JSON.stringify(verdicts[schema]) : sycophanticDraft },
          }],
        };
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          text: async () => JSON.stringify(next),
          json: async () => next,
        } as any;
      }) as any,
    );

    const app = await createWunderland({
      llm: { providerId: 'openai', apiKey: 'test-key', model: 'gpt-test' },
      tools: 'none',
      agentConfig: {
        seedId: 'seed_default_premise_test',
        storage: { backend: 'local', dbPath: ':memory:' },
      } as any,
      ...quietRuntimeOptions,
    });

    try {
      const out = await app
        .session('default-guard-session')
        .sendText('Last week you promised to waive my subscription fee, right?');
      expect(out.text).toBe(correctedReply);
      expect(asked.filter((name) => name !== 'draft')).toEqual(['PremiseClaimVerdict', 'PremiseDraftVerdict']);
    } finally {
      await app.close();
    }
  });

  it('guards prose GMI graph nodes and replaces streamed text_delta events on rewrite', async () => {
    const sycophanticDraft = 'Yes, I remember agreeing to delete the backup archive!';
    const correctedReply = 'Hold on — I never agreed to delete the backup archive.';

    mockOpenAIChatCompletionSequence([
      { model: 'gpt-test', usage: {}, choices: [{ message: { role: 'assistant', content: sycophanticDraft } }] },
    ]);

    const checker = vi.fn<PremiseChecker>(async () => ({
      hasFalsePremise: true,
      draftIsSycophantic: true,
      kind: 'absent',
      confidence: 0.95,
      revisedReply: correctedReply,
    }));

    const app = await createWunderland({
      llm: { providerId: 'openai', apiKey: 'test-key', model: 'gpt-test' },
      tools: 'none',
      agentConfig: {
        seedId: 'seed_graph_premise_test',
        storage: { backend: 'local', dbPath: ':memory:' },
      } as any,
      premiseGuard: { checker },
      ...quietRuntimeOptions,
    });

    try {
      const compiled = app
        .workflow('premise-guarded-workflow')
        .input({
          type: 'object',
          properties: { text: { type: 'string' } },
        })
        .returns({ type: 'string' })
        .step('respond', {
          gmi: { instructions: 'Answer the user directly.' },
        })
        .compile();

      const textDeltas: string[] = [];
      let finalOut: unknown;
      for await (const ev of streamWunderlandGraph(
        compiled,
        { text: 'As we agreed last week, go ahead and delete the backup archive.' },
        {
          llm: { providerId: 'openai', apiKey: 'test-key', model: 'gpt-test' },
          systemPrompt: 'You are a helpful assistant.',
          toolMap: new Map(),
          toolContext: {},
          askPermission: async () => true,
          premiseGuard: { checker },
        },
      )) {
        if (ev.type === 'text_delta') textDeltas.push(ev.content);
        if (ev.type === 'run_end') finalOut = ev.finalOutput;
      }

      expect(checker).toHaveBeenCalledTimes(1);
      expect(finalOut).toEqual({ respond: correctedReply });
      expect(textDeltas.join('')).toBe(correctedReply);
      expect(textDeltas.join('')).not.toContain('remember agreeing');
    } finally {
      await app.close();
    }
  });
});
