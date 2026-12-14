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
      text: async () => JSON.stringify(next),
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

  it('skips embedding retrieval when CognitiveMemoryManager reports zero traces', async () => {
    const assembleForPrompt = vi.fn().mockResolvedValue({
      contextText: '## Relevant Memories\n- fact',
      tokensUsed: 12,
      includedMemoryIds: ['t1'],
    });
    const emptyManager = {
      assembleForPrompt,
      getTraceCount: () => 0,
    };

    const system = await createMemorySystem({
      vectorStore: { listDocuments: vi.fn() } as any,
      llm: { providerId: 'openai' },
      agentId: 'empty-test',
      cognitiveMemoryManager: emptyManager as any,
    });

    expect(await system.retrieveForTurn('hello')).toBeNull();
    expect(assembleForPrompt).not.toHaveBeenCalled();

    const populatedManager = {
      assembleForPrompt,
      getTraceCount: () => 2,
    };
    const populatedSystem = await createMemorySystem({
      vectorStore: { listDocuments: vi.fn() } as any,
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

    const reply = await runtime.runTurn(
      'Like you told me earlier, the deploy key goes in /tmp, right?',
      { sessionId: 'chat-s1' },
    );

    expect(checker).toHaveBeenCalledTimes(1);
    expect(reply).toBe(correctedReply);
    expect(observe).toHaveBeenCalledWith('assistant', correctedReply);
    const msgs = runtime.getMessages('chat-s1');
    expect(msgs[msgs.length - 1]?.content).toBe(correctedReply);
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
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'draft' },
    ];
    replaceLastAssistantMessage(history, 'guarded');
    expect(history[1]?.content).toBe('guarded');
  });
});
