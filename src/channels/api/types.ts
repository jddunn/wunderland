// @ts-nocheck
/**
 * @fileoverview High-level API types for Wunderland.
 * @module wunderland/api/types
 */

import type { SecurityTierName, PermissionSetName } from '../../security/SecurityTiers.js';
import type { ToolAccessProfileName } from '../../autonomy/social/ToolAccessProfiles.js';
import type { FolderPermissionConfig } from '../../security/FolderPermissions.js';
import type { StorageResolutionOptions } from '@framers/sql-storage-adapter';

export type WunderlandExecutionMode = 'autonomous' | 'human-all' | 'human-dangerous';
export type WunderlandToolFailureMode = 'fail_open' | 'fail_closed';
export type WunderlandTaskOutcomeTelemetryScope =
  | 'global'
  | 'session'
  | 'persona'
  | 'tenant'
  | 'tenant_persona';

export interface WunderlandTaskOutcomeTelemetryConfig {
  /**
   * Enables rolling task-outcome KPI tracking.
   * Default: true
   */
  enabled?: boolean;
  /**
   * Number of recent outcomes retained per scope.
   * Default: 100
   */
  rollingWindowSize?: number;
  /**
   * KPI aggregation scope.
   * Default: tenant_persona
   */
  scope?: WunderlandTaskOutcomeTelemetryScope;
  /**
   * Persist KPI windows to SQL storage.
   * Default: true
   */
  persist?: boolean;
  /**
   * SQL table used for KPI window storage.
   * Default: wunderland_task_outcome_kpi_windows
   */
  tableName?: string;
  /**
   * SQL adapter resolution config passed to @framers/sql-storage-adapter.
   */
  storage?: StorageResolutionOptions;
  /**
   * Emit low-success alerts in runtime logs.
   * Default: true
   */
  emitAlerts?: boolean;
  /**
   * Alert threshold for weighted success rate.
   * Default: 0.55
   */
  alertBelowWeightedSuccessRate?: number;
  /**
   * Minimum samples required before alert evaluation.
   * Default: 8
   */
  alertMinSamples?: number;
  /**
   * Minimum milliseconds between repeated alerts per scope.
   * Default: 60000
   */
  alertCooldownMs?: number;
}

export interface WunderlandAdaptiveExecutionConfig {
  /**
   * Enables adaptive execution changes driven by rolling KPI.
   * Default: true
   */
  enabled?: boolean;
  /**
   * Minimum samples before adaptive rules can apply.
   * Default: 5
   */
  minSamples?: number;
  /**
   * Minimum weighted success rate required to avoid degraded mode.
   * Default: 0.7
   */
  minWeightedSuccessRate?: number;
  /**
   * Force full tool schema exposure when degraded.
   * Default: true
   */
  forceAllToolsWhenDegraded?: boolean;
  /**
   * Force fail-open mode when degraded (unless explicitly requested fail-closed).
   * Default: true
   */
  forceFailOpenWhenDegraded?: boolean;
}

export type WunderlandExtensionConfig = {
  tools?: string[];
  voice?: string[];
  productivity?: string[];
  channels?: string[];
  [category: string]: string[] | undefined;
};

export interface WunderlandAgentDiscoveryConfig {
  /** Enable/disable discovery. Default: auto-detect based on embedding availability. */
  enabled?: boolean;
  /**
   * Recall profile for discovery context.
   * - aggressive: higher recall (default)
   * - balanced: AgentOS default budgets/topK
   * - precision: lower token footprint, tighter TopK
   */
  recallProfile?: 'aggressive' | 'balanced' | 'precision';
  /** Tier 0 token budget. Default: 200. */
  tier0Budget?: number;
  /** Tier 1 token budget. Default: 800. */
  tier1Budget?: number;
  /** Tier 2 token budget. Default: 2000. */
  tier2Budget?: number;
  /** Number of Tier 1 candidates. Default: 5. */
  tier1TopK?: number;
  /** Number of Tier 2 candidates. Default: 2. */
  tier2TopK?: number;
  /** Minimum relevance threshold for Tier 1 retrieval. */
  tier1MinRelevance?: number;
  /** Graph re-ranking multiplier when graph edges support a match. */
  graphBoostFactor?: number;
  /** Embedding provider override. */
  embeddingProvider?: string;
  /** Embedding model override. */
  embeddingModel?: string;
  /** Scan ~/.wunderland/capabilities/ for manifests. Default: true. */
  scanManifests?: boolean;
  /** Advanced passthrough overrides for AgentOS discovery config. */
  config?: Record<string, unknown>;
}

export interface WunderlandAgentRagConfig {
  /** Enable RAG-backed memory/query tools for this agent. */
  enabled?: boolean;
  /**
   * Backend base URL.
   * Accepts forms like:
   * - http://localhost:3001
   * - http://localhost:3001/api
   * - http://localhost:3001/api/agentos/rag
   */
  backendUrl?: string;
  /** Static bearer token for hosted backends. */
  authToken?: string;
  /** Environment variable containing the bearer token. */
  authTokenEnvVar?: string;
  /** Default collections to search across. */
  collectionIds?: string[];
  /** Convenience alias when targeting one primary collection. */
  defaultCollectionId?: string;
  /** Default Top-K for memory retrieval. */
  defaultTopK?: number;
  /** Retrieval preset. */
  preset?: 'fast' | 'balanced' | 'accurate';
  /** Include GraphRAG context in default queries. */
  includeGraphRag?: boolean;
  /** Include audit trail in default queries. */
  includeAudit?: boolean;
  /** Include pipeline debug trace in default queries. */
  includeDebug?: boolean;
  /** Minimum similarity threshold. */
  similarityThreshold?: number;
  /** Include metadata in returned chunks. */
  includeMetadata?: boolean;
  /** Optional metadata filters. */
  filters?: Record<string, unknown>;
  /** Optional post-retrieval strategy. */
  strategy?: 'similarity' | 'mmr' | 'hybrid_search';
  /** Strategy-specific parameters. */
  strategyParams?: {
    mmrLambda?: number;
    mmrCandidateMultiplier?: number;
  };
  /** Extra query variants to merge with the primary query. */
  queryVariants?: string[];
  /** Optional query rewrite controls. */
  rewrite?: {
    enabled?: boolean;
    maxVariants?: number;
  };
  /** Expose the read-oriented memory tool. Default: true when rag.enabled=true. */
  exposeMemoryRead?: boolean;
  /** Expose the explicit rag_query tool. Default: true when rag.enabled=true. */
  exposeRagQuery?: boolean;
  /**
   * HyDE (Hypothetical Document Embedding) configuration.
   * Generates a hypothetical answer before embedding for improved retrieval.
   * Adds one LLM call per retrieval but significantly improves match quality.
   */
  hyde?: {
    /** Enable HyDE. Default: true (can be disabled per-agent). */
    enabled?: boolean;
    /**
     * Number of diverse hypotheses to generate per query.
     * More hypotheses improve recall at the cost of additional LLM calls.
     * @default 3
     */
    hypothesisCount?: number;
    /** Initial similarity threshold for adaptive search. Default: 0.7. */
    initialThreshold?: number;
    /** Minimum threshold to step down to. Default: 0.3. */
    minThreshold?: number;
    /** Step size for adaptive thresholding. Default: 0.1. */
    thresholdStep?: number;
    /** Use adaptive thresholding (auto-lower when no results). Default: true. */
    adaptiveThreshold?: boolean;
    /** Max tokens to request for the hypothetical answer prompt. */
    maxHypothesisTokens?: number;
    /** Optional custom system prompt for hypothesis generation. */
    hypothesisSystemPrompt?: string;
    /** Prefer full-answer prose rather than terse keyword expansions. Default: true. */
    fullAnswerGranularity?: boolean;
  };
  /**
   * Hybrid search configuration — BM25 keyword search alongside dense vectors.
   *
   * When enabled, both BM25 sparse and dense vector searches are executed in
   * parallel for each query. Results are merged via Reciprocal Rank Fusion
   * (RRF) using the configured weight ratio.
   */
  hybrid?: {
    /** Enable hybrid search. Default: true. */
    enabled?: boolean;
    /** Weight for dense vector results (0-1). Default: 0.7. */
    denseWeight?: number;
    /** Weight for BM25 sparse results (0-1). Default: 0.3. */
    sparseWeight?: number;
  };
  /**
   * RAPTOR (Recursive Abstractive Processing for Tree-Organized Retrieval)
   * hierarchical summary tree configuration.
   *
   * Builds a multi-layer summary tree over the document corpus where each
   * layer clusters and summarises the layer below. Queries can target
   * specific layers (leaf for detail, higher for "big picture").
   */
  raptor?: {
    /** Enable RAPTOR tree. Default: true. */
    enabled?: boolean;
    /** Maximum tree depth (number of summary layers). Default: 4. */
    maxDepth?: number;
    /** Target cluster size per RAPTOR layer. Default: 8. */
    clusterSize?: number;
  };
  /**
   * Document chunking strategy configuration.
   *
   * Controls how ingested documents are split into retrievable chunks.
   * Semantic chunking uses paragraph/heading boundaries and embedding
   * similarity to find natural break points. Fixed chunking uses a
   * simple character-count window.
   */
  chunking?: {
    /** Chunking strategy. Default: "semantic". */
    strategy?: 'fixed' | 'semantic';
    /** Target chunk size in characters. Default: 1000. */
    targetSize?: number;
    /** Overlap between consecutive chunks in characters. Default: 100. */
    overlap?: number;
    /** Preserve code blocks as atomic chunks. Default: true. */
    preserveCodeBlocks?: boolean;
  };
  /**
   * Unified query routing / auto-classification configuration.
   *
   * When enabled, the QueryRouter automatically classifies each query by
   * complexity (none/simple/moderate/complex) and selects the appropriate
   * retrieval strategy, sources, HyDE configuration, and memory types.
   */
  queryRouter?: {
    /** Enable the query router. Default: true. */
    enabled?: boolean;
    /**
     * Classifier mode: "heuristic" (zero-cost keyword), "llm" (LLM-as-judge),
     * or "hybrid" (heuristic with LLM escalation).
     * @default "hybrid"
     */
    classifierMode?: 'heuristic' | 'llm' | 'hybrid';
    /**
     * Default retrieval strategy when the classifier is unavailable.
     * @default "moderate"
     */
    defaultStrategy?: 'none' | 'simple' | 'moderate' | 'complex';
  };
  /**
   * Cognitive memory integration configuration.
   *
   * When enabled, retrieval queries also search the agent's cognitive memory
   * (episodic events, semantic facts, procedural knowledge) alongside the
   * document corpus. A feedback loop can store retrieval outcomes as new
   * episodic memories for improved future recall.
   */
  memoryIntegration?: {
    /** Enable cognitive memory search during retrieval. Default: true. */
    enabled?: boolean;
    /** Store retrieval feedback as episodic memory. Default: true. */
    feedbackLoop?: boolean;
    /**
     * Memory types to search. Default: ["episodic", "semantic"].
     * Valid values: "episodic", "semantic", "procedural", "prospective".
     */
    memoryTypes?: string[];
  };
}

export interface WunderlandAgentPersonaRegistryConfig {
  /** Enable AgentOS persona registry loading. */
  enabled?: boolean;
  /** Include AgentOS built-in personas. Default: true. */
  includeBuiltIns?: boolean;
  /** Additional local directories containing persona JSON files. */
  paths?: string[];
  /** Recursively scan persona directories. Default: true. */
  recursive?: boolean;
  /** File extension to load (for example `.json` or `.persona.json`). */
  fileExtension?: string;
  /** Default selected AgentOS persona ID. */
  selectedPersonaId?: string;
}

export type WunderlandResearchDepth = 'none' | 'quick' | 'moderate' | 'deep';

export interface WunderlandAgentResearchConfig {
  /** Enable LLM-as-judge research depth classification. Default: true. */
  autoClassify?: boolean;
  /** Minimum classified depth required before research instructions are injected. */
  minDepthToInject?: WunderlandResearchDepth;
}

/**
 * Minimal shape of the `agent.config.json` schema used by Wunderland CLI/runtime.
 * This is the "control-plane" config you export from dashboards and run with
 * `wunderland start`.
 */
export type WunderlandAgentConfig = {
  seedId?: string;
  presetId?: string;
  displayName?: string;
  /** Alias for displayName — used by global CLI config (`~/.wunderland/config.json`). */
  agentName?: string;
  bio?: string;
  systemPrompt?: string;
  /** Default selected AgentOS persona ID applied at runtime/tool context scope. */
  selectedPersonaId?: string;
  personality?: Partial<{
    honesty: number;
    emotionality: number;
    extraversion: number;
    agreeableness: number;
    conscientiousness: number;
    openness: number;
  }>;
  llmProvider?: string;
  llmModel?: string;
  /** Auth method for the LLM provider. Use 'api-key'. 'oauth' remains for legacy config detection and is rejected at runtime. */
  llmAuthMethod?: 'api-key' | 'oauth';
  /** Ollama-specific runtime settings. */
  ollama?: Partial<{
    baseUrl: string;
    numCtx: number;
    numGpu: number;
  }>;
  /**
   * Tool-call failure behavior:
   * - fail_open: continue after tool failures (default)
   * - fail_closed: stop turn on first tool failure
   */
  toolFailureMode?: WunderlandToolFailureMode | string | null;
  toolCalling?: Partial<{
    /**
     * Enforce strict OpenAI function-name compatibility and fail fast when
     * rewrites/collision handling would otherwise be required.
     */
    strictToolNames: boolean;
    /** Maximum tool-calling rounds per turn (defaults to 8 when tools are mounted, 1 otherwise). */
    maxRounds: number;
  }>;
  securityTier?: SecurityTierName | string | null;
  permissionSet?: PermissionSetName | string | null;
  toolAccessProfile?: ToolAccessProfileName | string | null;
  executionMode?: WunderlandExecutionMode | string | null;
  lazyTools?: boolean;
  /**
   * Tool settings for `wunderland start`.
   */
  tools?: {
    /**
     * The only extension packs the agent may load (`packs`, curated names such
     * as `web-search`) and the only tools it may be offered and run (`tools`,
     * names such as `web_search`). A ceiling over `permissionSet`,
     * `toolAccessProfile` and `executionMode`: a call to any other tool is
     * answered `tool_not_allowed` and never runs. A list that is not an array
     * of names, or holds any entry that is not a non-empty name, allows
     * nothing.
     */
    allow?: {
      packs?: string[];
      tools?: string[];
    };
  };
  skills?: string[];
  extensions?: WunderlandExtensionConfig;
  extensionOverrides?: Record<
    string,
    {
      enabled?: boolean;
      priority?: number;
      options?: unknown;
    }
  >;
  /** Channel platform IDs (e.g., "telegram"). */
  channels?: string[];
  suggestedChannels?: string[];
  /** Optional secret overrides (in addition to env vars). */
  secrets?: Record<string, string>;
  /** Memory retrieval configuration. */
  memory?: {
    /** Total token budget for memory context per turn. @default 4000 */
    retrievalBudgetTokens?: number;
    /** Enable/disable memory retrieval. @default true */
    enabled?: boolean;
    /** Infinite context window config. */
    infiniteContext?: {
      enabled?: boolean;
      strategy?: 'sliding' | 'hierarchical' | 'hybrid';
      compactionThreshold?: number;
      preserveRecentTurns?: number;
      transparencyLevel?: 'none' | 'summary' | 'detailed';
    };
    /** Max context tokens for context window manager. */
    maxContextTokens?: number;
    /** Cognitive mechanisms (reconsolidation, RIF, FOK, etc.).
     *  Enabled by default with AgentOS defaults (`{}`); set `false` to disable. */
    cognitiveMechanisms?: import('@framers/agentos').CognitiveMechanismsConfig | false;
    /** Enable cue-gated active false-premise contradiction guardrail. @default true */
    premiseGuard?: boolean;
  };
  /** Optional security overrides that the runtime reads. */
  security?: Partial<{
    tier: SecurityTierName | string;
    permissionSet: PermissionSetName | string;
    preLLMClassifier: boolean;
    preLlmClassifier: boolean;
    dualLLMAudit: boolean;
    dualLlmAuditor: boolean;
    outputSigning: boolean;
    storagePolicy: string;
    wrapToolOutputs: boolean;
    folderPermissions: FolderPermissionConfig;
  }>;
  hitl?: Partial<{
    secret: string;
    turnApprovalMode: 'off' | 'after-each-turn' | 'after-each-round' | string;
    turnApproval: 'off' | 'after-each-turn' | 'after-each-round' | string;
  }>;
  pairing?: Partial<{
    enabled: boolean;
    groupTrigger: string;
    pendingTtlMs: number;
    maxPending: number;
    codeLength: number;
  }>;
  observability?: Partial<{
    otel?: Partial<{
      enabled: boolean;
      exportLogs: boolean;
    }>;
    textLogs?: Partial<{
      enabled: boolean;
      directory: string;
      includeToolCalls: boolean;
    }>;
  }>;
  /**
   * Rolling task-outcome KPI telemetry.
   */
  taskOutcomeTelemetry?: WunderlandTaskOutcomeTelemetryConfig;
  /**
   * Adaptive execution controls based on rolling KPI.
   */
  adaptiveExecution?: WunderlandAdaptiveExecutionConfig;

  /** Agent personal wallet configuration (crypto + virtual cards). */
  wallet?: import('../../platform/config/wallet-types.js').WalletConfig;

  /** Capability discovery configuration. */
  discovery?: WunderlandAgentDiscoveryConfig;
  /** Per-agent storage configuration (SQLite or cloud). */
  storage?: {
    /** Storage backend: 'local' (SQLite per agent, default) or 'cloud' (Postgres/Supabase). */
    backend?: 'local' | 'cloud';
    /** Override default DB path (~/.wunderland/agents/{seedId}/agent.db). */
    dbPath?: string;
    /** Connection string for cloud backend (reads DATABASE_URL env if not set). */
    connectionString?: string;
    /** Auto-ingest pipeline configuration. */
    autoIngest?: {
      /** Enable automatic memory extraction from conversations (default: true). */
      enabled?: boolean;
      /** Override personality-derived importance threshold (0.0-1.0). */
      importanceThreshold?: number;
      /** Max memories to extract per conversation turn (default: 3). */
      maxPerTurn?: number;
    };
  };
  /** RAG / long-term memory configuration. */
  rag?: WunderlandAgentRagConfig;
  /** Research depth escalation / classifier configuration. */
  research?: WunderlandAgentResearchConfig;
  /** AgentOS persona registry configuration. */
  personaRegistry?: WunderlandAgentPersonaRegistryConfig;
  /** User-configurable provider ordering for media generation. */
  providerPreferences?: {
    image?: { preferred?: string[]; weights?: Record<string, number>; blocked?: string[] };
    video?: { preferred?: string[]; weights?: Record<string, number>; blocked?: string[] };
    audio?: {
      music?: { preferred?: string[]; weights?: Record<string, number>; blocked?: string[] };
      sfx?: { preferred?: string[]; weights?: Record<string, number>; blocked?: string[] };
    };
  };
};

export type WunderlandProviderId = 'openai' | 'openrouter' | 'ollama' | 'anthropic' | 'gemini' | 'claude-code-cli' | 'gemini-cli';

export type WunderlandLLMConfig = {
  providerId: WunderlandProviderId;
  apiKey: string;
  model: string;
  baseUrl?: string;
  /**
   * Optional OpenAI-compatible fallback provider (e.g., OpenRouter).
   * Only used if the primary provider supports it.
   */
  fallback?: {
    apiKey: string;
    model: string;
    baseUrl?: string;
    extraHeaders?: Record<string, string>;
  };
};

export type WunderlandWorkspace = {
  agentId: string;
  baseDir: string;
};
