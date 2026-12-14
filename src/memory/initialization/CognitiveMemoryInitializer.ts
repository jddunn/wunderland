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
import { dirname, join } from 'node:path';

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

function resolveEmbeddingProvider(llm: CognitiveMemoryInitConfig['llm']): {
  providerId: string;
  apiKey?: string;
  baseUrl?: string;
  modelId: string;
} {
  const id = (llm.providerId || 'openai').trim().toLowerCase();
  if (id === 'openai' || id === 'openrouter' || id === 'ollama') {
    return {
      providerId: id,
      apiKey: llm.apiKey,
      baseUrl: llm.baseUrl,
      modelId: id === 'ollama' ? 'nomic-embed-text' : 'text-embedding-3-small',
    };
  }
  // Providers without native OpenAI-compatible embeddings (e.g. anthropic, CLI backends)
  // fall back to OpenAI embeddings when OPENAI_API_KEY is present, or stub config for offline boot.
  return {
    providerId: 'openai',
    apiKey: process.env['OPENAI_API_KEY'] || llm.apiKey || '',
    modelId: 'text-embedding-3-small',
  };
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
  const {
    AIModelProviderManager,
    EmbeddingManager,
    KnowledgeGraph,
  } = await import('@framers/agentos');

  let brain: any = null;
  if (config.dbPath !== ':memory:') {
    let brainPath: string;
    if (config.dbPath && config.dbPath.trim()) {
      const dir = dirname(config.dbPath);
      await mkdir(dir, { recursive: true });
      brainPath = join(dir, 'cognitive-brain.sqlite');
    } else {
      const brainDir = join(tmpdir(), 'wunderland-cognitive-memory');
      await mkdir(brainDir, { recursive: true });
      brainPath = join(brainDir, `${config.agentId}.sqlite`);
    }
    brain = await Brain.openSqlite(brainPath);
  }

  const knowledgeGraph = brain ? new SqlKnowledgeGraph(brain) : new KnowledgeGraph();
  await knowledgeGraph.initialize();

  const embedCfg = resolveEmbeddingProvider(config.llm);
  const providerManager = new AIModelProviderManager();
  await providerManager.initialize({
    providers: [
      {
        providerId: embedCfg.providerId,
        enabled: true,
        isDefault: true,
        config: {
          apiKey: embedCfg.apiKey,
          ...(embedCfg.baseUrl ? { baseURL: embedCfg.baseUrl, baseUrl: embedCfg.baseUrl } : {}),
        },
      },
    ],
  });

  const embeddingManager = new EmbeddingManager();
  await embeddingManager.initialize(
    {
      defaultModelId: embedCfg.modelId,
      embeddingModels: [
        {
          modelId: embedCfg.modelId,
          providerId: embedCfg.providerId,
          dimension: 1536,
          isDefault: true,
        },
      ],
    },
    providerManager,
  );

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
}
