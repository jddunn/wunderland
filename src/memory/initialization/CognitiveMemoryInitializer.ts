// @ts-nocheck
/**
 * @fileoverview Shared factory for initializing CognitiveMemoryManager
 * in CLI (`chat.ts`), library (`public/index.ts`), and API (`chat-runtime.ts`)
 * entry points via {@link AgentBootstrap.create}.
 *
 * Uses `@framers/agentos@0.24.7`'s real cognitive memory stack:
 * - {@link CognitiveMemoryManager} with all 8 HEXACO-modulated mechanisms
 * - {@link Brain} SQLite write-through persistence (beside `agent.db` when local)
 * - {@link SqlKnowledgeGraph} (or in-memory {@link KnowledgeGraph} for `:memory:`)
 * - {@link CognitiveWorkingMemory} backed by a lightweight in-process store
 * - Knowledge graph spreading activation & Hebbian co-activation (`graph: {}`)
 *
 * @module wunderland/memory/CognitiveMemoryInitializer
 */

import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';

import type { CognitiveMechanismsConfig } from '@framers/agentos';

/** Minimal IWorkingMemory backend for in-process CognitiveWorkingMemory. */
class LocalInMemoryWorkingMemory {
  readonly id = randomUUID();
  private initialized = false;
  private store = new Map<string, unknown>();

  async initialize(): Promise<void> {
    this.initialized = true;
  }

  async set<T = unknown>(key: string, value: T): Promise<void> {
    if (!this.initialized) this.initialized = true;
    this.store.set(key, value);
  }

  async get<T = unknown>(key: string): Promise<T | undefined> {
    if (!this.initialized) this.initialized = true;
    return this.store.get(key) as T | undefined;
  }

  async delete(key: string): Promise<void> {
    if (!this.initialized) this.initialized = true;
    this.store.delete(key);
  }

  async getAll(): Promise<Record<string, unknown>> {
    if (!this.initialized) this.initialized = true;
    return Object.fromEntries(this.store);
  }

  async clear(): Promise<void> {
    if (!this.initialized) this.initialized = true;
    this.store.clear();
  }

  async size(): Promise<number> {
    if (!this.initialized) this.initialized = true;
    return this.store.size;
  }

  async has(key: string): Promise<boolean> {
    if (!this.initialized) this.initialized = true;
    return this.store.has(key);
  }

  async close(): Promise<void> {
    this.store.clear();
  }
}

/** Input config for cognitive memory initialization. */
export interface CognitiveMemoryInitConfig {
  /** Cognitive mechanisms config from agent.config.json (defaults to `{}` — all 8 mechanisms active). */
  cognitiveMechanisms?: CognitiveMechanismsConfig;
  /** Optional local SQLite agent DB path; when provided, places `cognitive-brain.sqlite` beside it. */
  dbPath?: string;
  /** Vector store from AgentStorageManager. */
  vectorStore: import('@framers/agentos').IVectorStore;
  /** Agent HEXACO personality traits. */
  traits: Partial<{
    honesty?: number;
    emotionality?: number;
    extraversion?: number;
    agreeableness?: number;
    conscientiousness?: number;
    openness?: number;
  }>;
  /** Agent seed ID. */
  agentId: string;
  /** LLM provider config for embedding generation. */
  llm: {
    providerId: string;
    apiKey?: string;
    baseUrl?: string;
  };
  /** Mood provider callback (from MoodEngine or default neutral). */
  moodProvider?: () => { valence: number; arousal: number; dominance: number };
}

/** Result of cognitive memory initialization. */
export interface CognitiveMemoryInitResult {
  /** The initialized CognitiveMemoryManager facade. */
  manager: {
    initialize?: (...args: any[]) => Promise<any>;
    encode: (...args: any[]) => Promise<any>;
    retrieve: (...args: any[]) => Promise<any>;
    assembleForPrompt: (...args: any[]) => Promise<any>;
    observe?: (...args: any[]) => Promise<any>;
    getMemoryHealth?: (...args: any[]) => Promise<any>;
    getTraceCount?: () => number;
    shutdown: () => Promise<void>;
  };
  /** Mood provider (same ref passed in, or a default). */
  moodProvider: () => { valence: number; arousal: number; dominance: number };
}

const DEFAULT_MOOD = { valence: 0, arousal: 0, dominance: 0 };

function sanitizeBrainFilenameSegment(raw: string): string {
  const normalized = String(raw ?? '').replace(/[^a-zA-Z0-9._-]+/g, '_');
  let start = 0;
  let end = normalized.length;
  while (start < end && normalized[start] === '.') start += 1;
  while (end > start && normalized[end - 1] === '.') end -= 1;
  return normalized.slice(start, end) || 'agent';
}

function resolveEmbeddingProvider(llm: CognitiveMemoryInitConfig['llm']): {
  providerId: string;
  apiKey?: string;
  baseUrl?: string;
  modelId: string;
} {
  const id = (llm.providerId || 'openai').trim().toLowerCase();
  if (id === 'openai') {
    return {
      providerId: 'openai',
      apiKey: llm.apiKey,
      baseUrl: llm.baseUrl,
      modelId: 'text-embedding-3-small',
    };
  }
  if (id === 'openrouter') {
    return {
      providerId: 'openrouter',
      apiKey: llm.apiKey,
      baseUrl: llm.baseUrl,
      modelId: 'openai/text-embedding-3-small',
    };
  }
  if (id === 'ollama') {
    return {
      providerId: 'ollama',
      apiKey: llm.apiKey,
      baseUrl: llm.baseUrl,
      modelId: 'nomic-embed-text',
    };
  }
  // Providers without native OpenAI-compatible embeddings (e.g. anthropic, gemini, CLI backends)
  // use local deterministic embeddings rather than silently routing user conversation data
  // or chat credentials to a third-party provider the operator did not configure.
  return {
    providerId: 'local',
    modelId: 'local-hash-1536',
  };
}

/**
 * Lightweight, zero-startup-network IEmbeddingManager for CognitiveMemoryManager.
 *
 * Avoids `AIModelProviderManager.initialize()`'s eager `GET /v1/models` probe
 * on cold start: embeddings are only computed lazily when `generateEmbeddings()`
 * is called, using `@framers/agentos`'s `embedText` with a deterministic local
 * fallback vector when running offline or without embedding credentials.
 */
class LazyEmbeddingManager {
  private readonly providerId: string;
  private readonly modelId: string;
  private readonly apiKey?: string;
  private readonly baseUrl?: string;
  private dimension: number;

  constructor(opts: {
    providerId: string;
    modelId: string;
    apiKey?: string;
    baseUrl?: string;
    dimension?: number;
  }) {
    this.providerId = opts.providerId;
    this.modelId = opts.modelId;
    this.apiKey = opts.apiKey;
    this.baseUrl = opts.baseUrl;
    this.dimension = opts.dimension ?? 1536;
  }

  async initialize(): Promise<void> {
    // Zero network calls on bootstrap.
  }

  private deterministicFallbackVector(text: string): number[] {
    const dim = this.dimension;
    const vec = new Array<number>(dim).fill(0);
    const input = String(text ?? '').toLowerCase();
    for (let i = 0; i < input.length; i += 1) {
      const code = input.charCodeAt(i);
      const idx = (code * 31 + i * 17) % dim;
      vec[idx] = (vec[idx] ?? 0) + 1;
    }
    let norm = 0;
    for (let i = 0; i < dim; i += 1) norm += vec[i]! * vec[i]!;
    norm = Math.sqrt(norm) || 1;
    for (let i = 0; i < dim; i += 1) vec[i] = vec[i]! / norm;
    return vec;
  }

  async generateEmbeddings(request: { texts: string | string[] }): Promise<{
    embeddings: number[][];
    modelId: string;
    providerId: string;
    usage: { totalTokens: number };
  }> {
    const texts = Array.isArray(request.texts) ? request.texts : [request.texts];
    const embeddings: number[][] = [];
    let totalTokens = 0;

    let embedTextFn: ((opts: any) => Promise<any>) | null = null;
    if (this.apiKey || this.providerId === 'ollama') {
      try {
        const mod = await import('@framers/agentos');
        if (typeof (mod as any).embedText === 'function') {
          embedTextFn = (mod as any).embedText;
        }
      } catch {
        embedTextFn = null;
      }
    }

    for (const text of texts) {
      if (embedTextFn) {
        try {
          const res = await embedTextFn({
            provider: this.providerId,
            model: this.modelId,
            input: text,
            ...(this.apiKey ? { apiKey: this.apiKey } : {}),
            ...(this.baseUrl ? { baseUrl: this.baseUrl } : {}),
          });
          const vec = Array.isArray(res?.embedding)
            ? res.embedding
            : Array.isArray(res?.embeddings?.[0])
              ? res.embeddings[0]
              : null;
          if (vec && vec.length > 0) {
            this.dimension = vec.length;
            embeddings.push(vec);
            if (typeof res?.usage?.totalTokens === 'number') {
              totalTokens += res.usage.totalTokens;
            }
            continue;
          }
        } catch {
          // Fall through to deterministic local vector so offline / mocked sessions still work.
        }
      }
      embeddings.push(this.deterministicFallbackVector(text));
    }

    return {
      embeddings,
      modelId: this.modelId,
      providerId: this.providerId,
      usage: { totalTokens },
    };
  }

  async getEmbeddingModelInfo() {
    return {
      modelId: this.modelId,
      providerId: this.providerId,
      dimension: this.dimension,
      maxInputTokens: 8192,
    };
  }

  async getEmbeddingDimension(): Promise<number> {
    return this.dimension;
  }

  async checkHealth() {
    return { isHealthy: true };
  }

  async shutdown(): Promise<void> {
    // No-op.
  }
}

/**
 * Initialize {@link CognitiveMemoryManager} with SQLite write-through
 * persistence, associative knowledge graph, and working memory.
 */
export async function initializeCognitiveMemory(
  config: CognitiveMemoryInitConfig,
): Promise<CognitiveMemoryInitResult> {
  const {
    CognitiveMemoryManager,
    CognitiveWorkingMemory,
    Brain,
    SqlKnowledgeGraph,
  } = await import('@framers/agentos/memory');
  const { KnowledgeGraph } = await import('@framers/agentos');

  let brain: any = null;
  if (config.dbPath !== ':memory:') {
    let brainPath: string;
    if (config.dbPath && config.dbPath.trim()) {
      const resolvedDbPath = resolve(config.dbPath);
      const dir = dirname(resolvedDbPath);
      await mkdir(dir, { recursive: true });
      const stem = sanitizeBrainFilenameSegment(basename(resolvedDbPath, extname(resolvedDbPath)));
      brainPath = join(dir, `${stem}.cognitive-brain.sqlite`);
    } else {
      const brainDir = resolve(join(tmpdir(), 'wunderland-cognitive-memory'));
      await mkdir(brainDir, { recursive: true });
      const safeId = sanitizeBrainFilenameSegment(config.agentId);
      const candidate = resolve(brainDir, `${safeId}.sqlite`);
      if (!candidate.startsWith(brainDir + sep)) {
        throw new Error(`Invalid cognitive memory agentId: ${config.agentId}`);
      }
      brainPath = candidate;
    }
    brain = await Brain.openSqlite(brainPath);
  }

  try {
    const knowledgeGraph = brain ? new SqlKnowledgeGraph(brain) : new KnowledgeGraph();
    await knowledgeGraph.initialize();

    const embedCfg = resolveEmbeddingProvider(config.llm);
    const embeddingManager = new LazyEmbeddingManager({
      providerId: embedCfg.providerId,
      modelId: embedCfg.modelId,
      apiKey: embedCfg.apiKey,
      baseUrl: embedCfg.baseUrl,
      dimension: 1536,
    });
    await embeddingManager.initialize();

    const localWorkingStore = new LocalInMemoryWorkingMemory();
    await localWorkingStore.initialize();
    const workingMemory = new CognitiveWorkingMemory(localWorkingStore as any, {
      traits: config.traits as any,
    });

    const moodProvider = config.moodProvider ?? (() => DEFAULT_MOOD);

    const manager = new CognitiveMemoryManager();
    await manager.initialize({
      workingMemory,
      knowledgeGraph,
      vectorStore: config.vectorStore,
      embeddingManager,
      agentId: config.agentId,
      traits: config.traits as any,
      moodProvider: moodProvider as any,
      featureDetectionStrategy: 'keyword',
      graph: {},
      ...(brain ? { brain } : {}),
      cognitiveMechanisms: config.cognitiveMechanisms ?? {},
    } as any);

    return {
      manager: {
        initialize: (...args: any[]) => (manager.initialize as any).apply(manager, args),
        encode: (...args: any[]) => (manager.encode as any).apply(manager, args),
        retrieve: (...args: any[]) => (manager.retrieve as any).apply(manager, args),
        assembleForPrompt: (...args: any[]) => (manager.assembleForPrompt as any).apply(manager, args),
        ...(typeof (manager as any).observe === 'function'
          ? {
              observe: (...args: any[]) => (manager as any).observe.apply(manager, args),
            }
          : {}),
        ...(typeof (manager as any).getMemoryHealth === 'function'
          ? {
              getMemoryHealth: (...args: any[]) => (manager as any).getMemoryHealth.apply(manager, args),
            }
          : {}),
        getTraceCount: () =>
          typeof (manager as any).getTraceCount === 'function' ? (manager as any).getTraceCount() : 0,
        shutdown: async () => {
          await manager.shutdown().catch(() => {});
          if (brain && typeof brain.close === 'function') {
            await brain.close().catch(() => {});
          }
        },
      },
      moodProvider,
    };
  } catch (err) {
    if (brain && typeof brain.close === 'function') {
      await brain.close().catch(() => {});
    }
    throw err;
  }
}
