// @ts-nocheck
/**
 * @fileoverview Shared active false-premise contradiction guardrail helper for
 * Wunderland runtimes (`createWunderland`, `createWunderlandChatRuntime`, and
 * `graph-runner` GMI nodes).
 *
 * Wraps `@framers/agentos`'s {@link PremiseContradictionGuardrail} in cue-gated
 * mode (`< 0.1 ms`, zero extra LLM calls on normal non-cue turns). When a user
 * turn appeals to a prior conversation ("remember when you promised...",
 * "like I told you earlier..."), checks the draft reply against recalled memory
 * context and recent conversation history and rewrites sycophantic agreement
 * before returning or persisting to memory.
 *
 * Fail-open by default so verifier timeouts or missing credentials never break
 * a turn. Opt out via `premiseGuard: false`, `agentConfig.memory.premiseGuard: false`,
 * or `WUNDERLAND_PREMISE_GUARD=off`.
 *
 * @module wunderland/runtime/guardrails/premise-guard
 */

import {
  AgentOSResponseChunkType,
  GuardrailAction,
  PremiseContradictionGuardrail,
  hasPriorClaimCue,
  type PremiseContradictionGuardrailOptions,
  type PremiseKind,
} from '@framers/agentos';

const MEMORY_CONTEXT_TAG = '__wunderland_memory_context__';

/**
 * Caller configuration for Wunderland's active false-premise contradiction guardrail.
 * Pass `false` to opt out, a pre-configured {@link PremiseContradictionGuardrail}
 * instance, or options to customize verification behavior.
 */
export type WunderlandPremiseGuardOption =
  | false
  | PremiseContradictionGuardrail
  | PremiseContradictionGuardrailOptions;

/**
 * Outcome returned by {@link applyPremiseContradictionGuard}.
 */
export interface PremiseGuardEvaluationOutcome {
  /** Final reply text (rewritten when `rewritten` is `true`, otherwise the original draft). */
  text: string;
  /** Whether the verifier actually ran on this turn (false on cue bypass or opt-out). */
  checked: boolean;
  /** Whether a sycophantic false-premise draft was rewritten. */
  rewritten: boolean;
  /** Premise verdict kind reported by the guardrail when triggered. */
  kind?: PremiseKind;
}

/**
 * Input parameters for {@link applyPremiseContradictionGuard}.
 */
export interface ApplyPremiseGuardArgs {
  userMessage: string;
  draftReply: string;
  history?: ReadonlyArray<Record<string, unknown>>;
  memoryContext?: string;
  personaContext?: string;
  sessionId?: string;
  userId?: string;
  agentId?: string;
  premiseGuard?: WunderlandPremiseGuardOption;
  llm?: {
    providerId?: string;
    apiKey?: string | Promise<string>;
    getApiKey?: () => string | Promise<string>;
    model?: string;
    baseUrl?: string;
  };
}

/**
 * Extract any memory context injected into `history` by `injectMemoryContext`.
 */
export function extractInjectedMemoryContext(
  history?: ReadonlyArray<Record<string, unknown>>,
): string | undefined {
  if (!Array.isArray(history)) return undefined;
  const parts: string[] = [];
  for (const msg of history) {
    if (msg && (msg as any)[MEMORY_CONTEXT_TAG] && typeof msg.content === 'string' && msg.content.trim()) {
      parts.push(msg.content.trim());
    }
  }
  return parts.length > 0 ? parts.join('\n\n') : undefined;
}

/**
 * Replace the content of the most recent assistant message added in the current
 * turn (`index >= turnStartIndex`) so persisted session history and downstream
 * observers store the guarded reply. If the current turn did not push a final
 * non-tool-call assistant message (e.g. `max_iterations_reached`), appends a new
 * assistant message instead of mutating an earlier turn.
 */
export function replaceLastAssistantMessage(
  history: Array<Record<string, unknown>>,
  nextContent: string,
  turnStartIndex = 0,
): void {
  const floor = Math.max(0, turnStartIndex);
  for (let i = history.length - 1; i >= floor; i -= 1) {
    const msg = history[i];
    if (msg && msg.role === 'assistant' && !Array.isArray((msg as any).tool_calls)) {
      msg.content = nextContent;
      return;
    }
  }
  history.push({ role: 'assistant', content: nextContent });
}

function buildRecentHistory(
  history: ReadonlyArray<Record<string, unknown>> | undefined,
  currentUserMessage: string,
): Array<{ role: string; content: string }> {
  if (!Array.isArray(history) || history.length === 0) return [];
  const turns: Array<{ role: string; content: string }> = [];
  for (const msg of history) {
    if (!msg) continue;
    if ((msg as any)[MEMORY_CONTEXT_TAG]) continue;
    const role = typeof msg.role === 'string' ? msg.role : '';
    if (role !== 'user' && role !== 'assistant') continue;
    const content = typeof msg.content === 'string' ? msg.content.trim() : '';
    if (!content) continue;
    if (role === 'assistant' && Array.isArray((msg as any).tool_calls)) continue;
    turns.push({ role, content });
  }
  // Drop the trailing assistant draft and the current user turn if already pushed
  // so `recentHistory` reflects prior turns cleanly.
  if (turns.length > 0 && turns[turns.length - 1]!.role === 'assistant') {
    turns.pop();
  }
  if (
    turns.length > 0 &&
    turns[turns.length - 1]!.role === 'user' &&
    turns[turns.length - 1]!.content === currentUserMessage.trim()
  ) {
    turns.pop();
  }
  return turns.slice(-12);
}

function extractPremiseKind(metadata: Record<string, unknown> | undefined): PremiseKind | undefined {
  const raw = metadata?.kind;
  if (raw === 'conflict' || raw === 'absent' || raw === 'supported') {
    return raw;
  }
  return undefined;
}

async function resolveVerifierLlmOptions(
  llm: ApplyPremiseGuardArgs['llm'],
): Promise<NonNullable<PremiseContradictionGuardrailOptions['llm']>> {
  if (!llm) return { timeoutMs: 7_500 };

  const providerId = typeof llm.providerId === 'string' ? llm.providerId.trim().toLowerCase() : '';
  // CLI-backed providers are not direct HTTP API providers for the verifier; let
  // AgentOS's `resolveJudgeLlm` pick an available API provider instead.
  const isApiProvider =
    providerId === 'openai' ||
    providerId === 'anthropic' ||
    providerId === 'openrouter' ||
    providerId === 'gemini' ||
    providerId === 'ollama';

  let resolvedKey: string | undefined;
  try {
    if (typeof llm.getApiKey === 'function') {
      const k = await llm.getApiKey();
      if (typeof k === 'string' && k.trim()) resolvedKey = k.trim();
    } else if (llm.apiKey !== undefined) {
      const k = await llm.apiKey;
      if (typeof k === 'string' && k.trim()) resolvedKey = k.trim();
    }
  } catch {
    // Ignore key resolution failure — guardrail fails open.
  }

  return {
    timeoutMs: 7_500,
    ...(isApiProvider ? { provider: providerId } : {}),
    ...(isApiProvider && llm.model ? { model: llm.model } : {}),
    ...(isApiProvider && resolvedKey ? { apiKey: resolvedKey } : {}),
    ...(isApiProvider && llm.baseUrl ? { baseUrl: llm.baseUrl } : {}),
  };
}

/**
 * Evaluate a draft reply through `@framers/agentos`'s cue-gated
 * {@link PremiseContradictionGuardrail}.
 *
 * Non-cue turns return immediately in `< 0.1 ms` without calling any LLM.
 */
export async function applyPremiseContradictionGuard(
  args: ApplyPremiseGuardArgs,
): Promise<PremiseGuardEvaluationOutcome> {
  if (args.premiseGuard === false || process.env['WUNDERLAND_PREMISE_GUARD'] === 'off') {
    return { text: args.draftReply, checked: false, rewritten: false };
  }

  const userMessage = String(args.userMessage ?? '').trim();
  const draftReply = String(args.draftReply ?? '');
  if (!userMessage || !draftReply.trim()) {
    return { text: draftReply, checked: false, rewritten: false };
  }

  let guardrail: PremiseContradictionGuardrail;
  if (args.premiseGuard instanceof PremiseContradictionGuardrail) {
    guardrail = args.premiseGuard;
    if (!guardrail.shouldEvaluateOutputForTurn(userMessage)) {
      return { text: draftReply, checked: false, rewritten: false };
    }
  } else {
    const opts = args.premiseGuard;
    const triggerMode = opts?.triggerMode ?? 'cue-gated';
    if (triggerMode !== 'always' && !hasPriorClaimCue(userMessage, opts?.cuePatterns)) {
      return { text: draftReply, checked: false, rewritten: false };
    }

    const defaultLlm = opts?.checker ? undefined : await resolveVerifierLlmOptions(args.llm);
    guardrail = new PremiseContradictionGuardrail({
      mode: 'sanitize',
      triggerMode,
      failOpen: true,
      timeoutMs: 8_000,
      ...(args.personaContext ? { personaContext: args.personaContext } : {}),
      ...opts,
      ...(opts?.checker ? {} : { llm: { ...defaultLlm, ...(opts?.llm ?? {}) } }),
    });
  }

  const memoryContext = args.memoryContext ?? extractInjectedMemoryContext(args.history);
  const recentHistory = buildRecentHistory(args.history, userMessage);
  const sessionId = args.sessionId ?? 'default';

  try {
    const result = await guardrail.evaluateOutput({
      context: {
        userId: args.userId ?? 'local-user',
        sessionId,
        conversationId: sessionId,
      },
      chunk: {
        type: AgentOSResponseChunkType.FINAL_RESPONSE,
        streamId: sessionId,
        gmiInstanceId: args.agentId ?? 'wunderland',
        personaId: args.agentId ?? 'wunderland',
        isFinal: true,
        timestamp: new Date().toISOString(),
        finalResponseText: draftReply,
      },
      userMessage,
      ...(memoryContext ? { memoryContext } : {}),
      ...(recentHistory.length > 0 ? { recentHistory } : {}),
    });

    const kind = extractPremiseKind(result?.metadata);
    if (
      result?.action === GuardrailAction.SANITIZE &&
      typeof result.modifiedText === 'string' &&
      result.modifiedText.trim().length > 0
    ) {
      const candidate = result.modifiedText.trim();
      return {
        text: candidate,
        checked: true,
        rewritten: candidate !== draftReply.trim(),
        ...(kind ? { kind } : {}),
      };
    }

    return {
      text: draftReply,
      checked: true,
      rewritten: false,
      ...(kind ? { kind } : {}),
    };
  } catch {
    return { text: draftReply, checked: true, rewritten: false };
  }
}
