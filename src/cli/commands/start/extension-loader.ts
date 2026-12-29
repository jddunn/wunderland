// @ts-nocheck
/**
 * @fileoverview Extension packs, tools, channels, wallet, console capture.
 * Extracted from start.ts lines 486-829.
 */

import { randomUUID } from 'node:crypto';
import * as path from 'node:path';
import * as fmt from '../../ui/format.js';
import { type ToolInstance, getGuardrailsInstance } from '../../../runtime/tools/tool-calling.js';
import { createSchemaOnDemandTools } from '../../../runtime/execution/schema-on-demand.js';
import { filterToolMapByPolicy } from '../../../runtime/tools/policy.js';
import { confineToolMap, resolveToolAllowList } from '../../../runtime/tools/tool-allow-list.js';
import { createEnvSecretResolver } from '../../../security/env-secrets.js';
import { normalizeExtensionList } from '../../extensions/aliases.js';
import { mergeExtensionOverrides } from '../../extensions/settings.js';
import {
  createPackagePack,
  packageHttpServiceOf,
  packagePackEntries,
  takePackagePacks,
  toolsDroppedFrom,
} from '../../extensions/package-packs.js';
import { createConfiguredRagTools } from '../../../memory/rag/runtime-tools.js';
import { createLocalMemoryReadTool } from './local-memory-tool.js';
import { resolveHydeFromAgentConfig } from '../../../memory/rag/hyde-integration.js';
import { createRequestFolderAccessTool } from '../../../runtime/tools/RequestFolderAccessTool.js';
import { HumanInteractionManager, type IChannelAdapter } from '@framers/agentos';
import { MarkdownWorkingMemory, UpdateWorkingMemoryTool, ReadWorkingMemoryTool } from '@framers/agentos/memory';
import {
  createSpeechExtensionEnvOverrides,
  getDefaultVoiceExtensions,
} from '../../../channels/voice/speech-catalog.js';
import { getRecommendations, formatRecommendations } from '../../extensions/recommender.js';
import {
  createTurnGuardrails,
  guardrailPackNamesFor,
  guardrailServicesOf,
  loadGuardrailPacks,
  takeGuardrailPacks,
} from './guardrail-packs.js';

type ExtensionHttpHandler = (
  req: import('node:http').IncomingMessage,
  res: import('node:http').ServerResponse,
) => Promise<boolean> | boolean;

function toToolInstance(tool: {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  hasSideEffects?: boolean;
  category?: string;
  requiredCapabilities?: string[];
  execute: (...args: any[]) => any;
}): ToolInstance {
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema as any,
    hasSideEffects: tool.hasSideEffects === true,
    category: typeof tool.category === 'string' && tool.category.trim() ? tool.category : 'productivity',
    requiredCapabilities: tool.requiredCapabilities,
    execute: tool.execute as any,
  };
}

export async function loadExtensions(ctx: any): Promise<void> {
  const {
    cfg,
    permissions,
    policy,
    dangerouslySkipCommandSafety,
    workspaceAgentId,
    workspaceBaseDir,
    lazyTools,
    LOCAL_ONLY_CHANNELS,
    CLI_REQUIRED_CHANNELS,
  } = ctx;

  // tools.allow: the only packs this agent may load and the only tools it may
  // keep, whatever the permission set, tool access profile or defaults say.
  const toolAllowList = resolveToolAllowList(cfg);
  const allowedPacks = toolAllowList ? new Set(toolAllowList.packs) : undefined;
  const confinePacks = (names: string[]): string[] =>
    allowedPacks ? names.filter((name) => allowedPacks.has(name)) : names;

  const preloadedPackages: string[] = [];
  let activePacks: any[] = [];
  let allTools: ToolInstance[] = [];
  const globalConfig = ctx.globalConfig ?? {};
  let schemaOnDemandSecrets: Record<string, string> | undefined;
  let schemaOnDemandGetSecret: ((secretId: string) => string | undefined) | undefined;
  let schemaOnDemandOptions: Record<string, Record<string, unknown>> = {};
  const loadedChannelAdapters: IChannelAdapter[] = [];
  const loadedHttpHandlers: ExtensionHttpHandler[] = [];
  // The HTTP handlers of package packs (package-packs.ts), which serve the pack's own tools to
  // callers outside the agent's turns; checked against the tools the agent keeps, below.
  const packageHttpHandlers: Array<{ pack: string; tools: string[]; handlers: ExtensionHttpHandler[] }> = [];
  // Guardrail packs an extension list names; start loads them itself, below.
  const listedGuardrailPacks: string[] = [];
  const hitlSecret = (() => {
    const fromCfg = (cfg?.hitl && typeof cfg.hitl === 'object' && !Array.isArray(cfg.hitl))
      ? String((cfg.hitl as any).secret || '').trim()
      : '';
    const fromEnv = String(process.env['WUNDERLAND_HITL_SECRET'] || '').trim();
    return fromCfg || fromEnv || randomUUID();
  })();
  const chatSecret = (() => {
    const fromCfg = (cfg?.chat && typeof cfg.chat === 'object' && !Array.isArray(cfg.chat))
      ? String((cfg.chat as any).secret || '').trim()
      : '';
    const fromEnv = String(process.env['WUNDERLAND_CHAT_SECRET'] || '').trim();
    return fromCfg || fromEnv || '';
  })();
  const feedSecret = (() => {
    const fromEnv = String(process.env['WUNDERLAND_FEED_SECRET'] || '').trim();
    return fromEnv || chatSecret; // fall back to chat secret if no feed secret
  })();
  const sseClients = new Set<import('node:http').ServerResponse>();

  async function broadcastHitlUpdate(payload: Record<string, unknown>): Promise<void> {
    const data = JSON.stringify(payload);
    for (const client of Array.from(sseClients)) {
      try {
        client.write(`event: hitl\ndata: ${data}\n\n`);
      } catch {
        sseClients.delete(client);
      }
    }
  }
  const hitlManager = new HumanInteractionManager({
    defaultTimeoutMs: 5 * 60_000,
    autoRejectOnTimeout: true,
    notificationHandler: async (notification) => {
      await broadcastHitlUpdate({ type: 'notification', notification });
    },
  });

  // ── Capture startup output into a bordered panel ──────────────────────────
  const startupLines: string[] = [];
  const origLog = console.log;
  const origInfo = console.info;
  const captureLog = (...args: unknown[]) => {
    const line = args.map(String).join(' ');
    startupLines.push(line);
  };
  const origWarn = console.warn;
  console.log = captureLog as typeof console.log;
  console.info = captureLog as typeof console.info;
  console.warn = captureLog as typeof console.warn;

  if (!lazyTools) {
    // Load extensions dynamically from agent.config.json or use defaults
    const extensionsFromConfig = cfg.extensions;
    const cfgSecrets =
      cfg?.secrets && typeof cfg.secrets === 'object' && !Array.isArray(cfg.secrets)
        ? (cfg.secrets as Record<string, string>)
        : undefined;
    const getSecret = createEnvSecretResolver({ configSecrets: cfgSecrets });
    let toolExtensions: string[] = [];
    let voiceExtensions: string[] = [];
    let productivityExtensions: string[] = [];

    // Merge: agent config > global config > hardcoded defaults
    const globalExts = globalConfig?.extensions;
    // With tools.allow, its packs are the default in place of this list.
    const hardcodedTools = toolAllowList
      ? [...toolAllowList.packs]
      : ['cli-executor', 'web-search', 'web-browser', 'browser-automation', 'content-extraction', 'credential-vault', 'giphy', 'image-search', 'image-generation', 'video-generation', 'audio-generation', 'vision-pipeline', 'news-search', 'weather', 'skills', 'deep-research', 'github', 'web-scraper', 'document-export', 'widget-generator'];

    // Category-aware loading: if agent config defines extensionCategories,
    // expand categories to extension IDs instead of using hardcoded defaults.
    const extensionCategories = cfg?.extensionCategories as string[] | undefined;
    if (extensionCategories && extensionCategories.length > 0 && !extensionsFromConfig?.tools) {
      const { expandCategories } = await import('../../extensions/categories.js');
      const categoryTools = expandCategories(extensionCategories as any);
      toolExtensions = normalizeExtensionList(categoryTools);
    } else {
      toolExtensions = normalizeExtensionList(
        extensionsFromConfig?.tools ?? globalExts?.tools ?? hardcodedTools,
      );
    }
    voiceExtensions = normalizeExtensionList(
      extensionsFromConfig?.voice ?? globalExts?.voice ?? getDefaultVoiceExtensions(),
    );
    productivityExtensions = normalizeExtensionList(
      extensionsFromConfig?.productivity ?? globalExts?.productivity ?? [],
    );

    // A config or global extension list can narrow tools.allow, never widen it.
    if (allowedPacks) {
      const configured = [...toolExtensions, ...voiceExtensions, ...productivityExtensions];
      toolExtensions = confinePacks(toolExtensions);
      voiceExtensions = confinePacks(voiceExtensions);
      productivityExtensions = confinePacks(productivityExtensions);
      const skipped = configured.filter((name) => !allowedPacks.has(name));
      if (skipped.length > 0) {
        fmt.note(`tools.allow: not loading ${[...new Set(skipped)].join(', ')}`);
      }
    }

    // Smart extension recommendations based on detected credentials
    const allEnabled = [
      ...(toolExtensions ?? []),
      ...(voiceExtensions ?? []),
      ...(productivityExtensions ?? []),
    ];

    // Credential-based recommendations stay inside tools.allow too.
    const recs = (await getRecommendations({
      env: process.env,
      enabledExtensions: allEnabled,
    })).filter((r) => !allowedPacks || allowedPacks.has(r.extensionId));

    if (recs.length > 0) {
      const summary = formatRecommendations(recs);
      console.log(summary);
      // Auto-add recommended extensions (user sees the summary)
      for (const r of recs) {
        toolExtensions.push(r.extensionId);
      }
    }

    if (extensionsFromConfig) {
      fmt.note(`Loading ${toolExtensions.length + voiceExtensions.length + productivityExtensions.length} extensions from agent config...`);
    } else if (globalExts) {
      fmt.note('Loading extensions from global config...');
    } else {
      fmt.note('No extensions configured, using defaults...');
    }

    // Resolve extensions to manifests using PresetExtensionResolver
    try {
      const { resolveExtensionsByNames } = await import('../../../agents/presets/PresetExtensionResolver.js');
      // Merge overrides: global < agent (agent wins)
      const globalOverrides = (globalConfig?.extensionOverrides && typeof globalConfig.extensionOverrides === 'object')
        ? (globalConfig.extensionOverrides as Record<string, any>)
        : {};
      const agentOverrides = (cfg?.extensionOverrides && typeof cfg.extensionOverrides === 'object')
        ? (cfg.extensionOverrides as Record<string, any>)
        : {};
      const configOverrides: Record<string, any> = mergeExtensionOverrides(globalOverrides, agentOverrides);

      // Apply global provider defaults
      const providerDefaults = globalConfig?.providerDefaults;
      if (providerDefaults) {
        if (providerDefaults.imageGeneration && !configOverrides['image-generation']?.options?.defaultProvider) {
          configOverrides['image-generation'] = {
            ...configOverrides['image-generation'],
            options: { ...configOverrides['image-generation']?.options, defaultProvider: providerDefaults.imageGeneration },
          };
        }
        if (providerDefaults.webSearch && !configOverrides['web-search']?.options?.defaultProvider) {
          configOverrides['web-search'] = {
            ...configOverrides['web-search'],
            options: { ...configOverrides['web-search']?.options, defaultProvider: providerDefaults.webSearch },
          };
        }
      }

      // Build filesystem roots: agent workspace + user's home directory + cwd.
      // Without explicit roots, the cli-executor defaults to [workspaceDir] only,
      // which locks the agent out of the rest of the user's filesystem.
      const homeDir = (await import('node:os')).homedir();
      const workspaceDir = path.resolve(workspaceBaseDir, workspaceAgentId);
      const cwd = process.cwd();
      const readRoots = [workspaceDir, homeDir, cwd, '/tmp'];
      const writeRoots = [workspaceDir, homeDir, cwd, '/tmp'];

      const runtimeOverrides: Record<string, any> = {
        'cli-executor': {
          options: {
            workingDirectory: cwd,
            filesystem: {
              allowRead: permissions.filesystem.read,
              allowWrite: permissions.filesystem.write,
              readRoots: permissions.filesystem.read ? readRoots : undefined,
              writeRoots: permissions.filesystem.write ? writeRoots : undefined,
            },
            agentWorkspace: {
              agentId: workspaceAgentId,
              baseDir: workspaceBaseDir,
              createIfMissing: true,
              subdirs: ['assets', 'exports', 'tmp'],
            },
            dangerouslySkipSecurityChecks: dangerouslySkipCommandSafety,
          },
        },
        'web-search': {
          options: {
            serperApiKey: process.env['SERPER_API_KEY'],
            serpApiKey: process.env['SERPAPI_API_KEY'],
            braveApiKey: process.env['BRAVE_API_KEY'],
          },
        },
        'web-browser': {
          options: {
            headless: true,
            executablePath:
              process.env['PUPPETEER_EXECUTABLE_PATH'] ||
              process.env['CHROME_EXECUTABLE_PATH'] ||
              process.env['CHROME_PATH'],
          },
        },
        giphy: { options: { giphyApiKey: process.env['GIPHY_API_KEY'] } },
        'image-search': {
          options: {
            pexelsApiKey: process.env['PEXELS_API_KEY'],
            unsplashApiKey: process.env['UNSPLASH_ACCESS_KEY'],
            pixabayApiKey: process.env['PIXABAY_API_KEY'],
          },
        },
        ...createSpeechExtensionEnvOverrides({ providerDefaults, saved: globalConfig, warn: fmt.warning }),
        'news-search': { options: { newsApiKey: process.env['NEWSAPI_API_KEY'] } },
        'browser-automation': {
          options: {
            headless: true,
            userDataDir: workspaceBaseDir ? `${workspaceBaseDir}/${workspaceAgentId}/browser-data` : undefined,
          },
        },
        'content-extraction': { options: {} },
        'credential-vault': { options: {} },
        'email-gmail': {
          options: {
            clientId: process.env['GOOGLE_CLIENT_ID'],
            clientSecret: process.env['GOOGLE_CLIENT_SECRET'],
            refreshToken: process.env['GOOGLE_REFRESH_TOKEN'],
          },
        },
        'calendar-google': {
          options: {
            clientId: process.env['GOOGLE_CLIENT_ID'],
            clientSecret: process.env['GOOGLE_CLIENT_SECRET'],
            refreshToken:
              process.env['GOOGLE_REFRESH_TOKEN'] ||
              process.env['GOOGLE_CALENDAR_REFRESH_TOKEN'],
          },
        },
        'wunderbot-feeds': {
          options: {
            feeds: (cfg as any)?.feeds ?? {},
          },
        },
      };

      function mergeOverride(base: any, extra: any): any {
        const out = { ...(base || {}), ...(extra || {}) };
        if ((base && base.options) || (extra && extra.options)) {
          out.options = { ...(base?.options || {}), ...(extra?.options || {}) };
        }
        return out;
      }

      const mergedOverrides: Record<string, any> = { ...configOverrides };
      for (const [name, override] of Object.entries(runtimeOverrides)) {
        mergedOverrides[name] = mergeOverride(configOverrides[name], override);
      }

      schemaOnDemandSecrets = cfgSecrets;
      schemaOnDemandGetSecret = getSecret;
      schemaOnDemandOptions = Object.fromEntries(
        Object.entries(mergedOverrides).map(([name, value]) => [
          name,
          value && typeof value === 'object' && !Array.isArray(value)
            ? (value as Record<string, unknown>)
            : {},
        ]),
      );
      const secrets = new Proxy<Record<string, string>>({} as any, {
        get: (_target, prop) => (typeof prop === 'string' ? getSecret(prop) : undefined),
      });

      const channelsFromConfig = Array.isArray((cfg as any)?.channels)
        ? ((cfg as any).channels as unknown[])
        : Array.isArray((cfg as any)?.suggestedChannels)
          ? ((cfg as any).suggestedChannels as unknown[])
          : [];
      const channelsToLoad = Array.from(new Set(
        channelsFromConfig
          .map((v) => String(v ?? '').trim())
          .filter((v) => v.length > 0),
      ));

      const blockedChannels: Array<{ platform: string; reason: string }> = [];

      const allowedChannels = channelsToLoad.filter((platform) => {
        if (LOCAL_ONLY_CHANNELS.has(platform)) return true;
        if (permissions.network.externalApis !== true) {
          blockedChannels.push({ platform, reason: 'blocked_by_permission_set:network.externalApis=false' });
          return false;
        }
        if (CLI_REQUIRED_CHANNELS.has(platform) && permissions.system.cliExecution !== true) {
          blockedChannels.push({ platform, reason: 'blocked_by_permission_set:system.cliExecution=false' });
          return false;
        }
        return true;
      });

      if (blockedChannels.length > 0) {
        const list = blockedChannels.map((c) => c.platform).join(', ');
        fmt.warning(`Permission set blocks some configured channels - skipping: ${list}`);
      }

      // A guardrail pack the registry does not list loads with the guards below.
      for (const list of [toolExtensions, voiceExtensions, productivityExtensions]) {
        const { guardrails, rest } = takeGuardrailPacks(list);
        listedGuardrailPacks.push(...guardrails);
        list.splice(0, list.length, ...rest);
      }

      // A pack the registry does not list (package-packs.ts) is imported from npm by its package below.
      const packageNames: string[] = [];
      for (const list of [toolExtensions, voiceExtensions, productivityExtensions]) {
        const { packagePacks, rest } = takePackagePacks(list);
        packageNames.push(...packagePacks);
        list.splice(0, list.length, ...rest);
      }

      const resolved = await resolveExtensionsByNames(
        toolExtensions,
        voiceExtensions,
        productivityExtensions,
        mergedOverrides,
        { secrets: secrets as any, channels: allowedChannels.length > 0 ? allowedChannels : 'none' }
      );
      // A new list: the resolver can answer a shared empty manifest, which must not be changed.
      // The token of a package pack's HTTP endpoint comes from the agent's secrets, as its key does.
      const packageEntries = packagePackEntries(packageNames, mergedOverrides, getSecret);
      for (const entry of packageEntries) if (entry.note) fmt.note(entry.note);
      const manifestPacks: any[] = [...resolved.manifest.packs, ...packageEntries];

      const packs: any[] = [];
      const packagePacks = new Set<any>();

      for (const packEntry of manifestPacks) {
        if ((packEntry as any)?.enabled === false) continue;

        try {
          // A package pack loads as extensions_enable loads one under lazyTools.
          if (packageEntries.includes(packEntry)) {
            const pack = await createPackagePack(packEntry, { getSecret, logger: console });
            packs.push(pack);
            packagePacks.add(pack);
            if (typeof pack?.name === 'string') preloadedPackages.push(pack.name);
            continue;
          }

          if (typeof (packEntry as any)?.factory === 'function') {
            const pack = await (packEntry as any).factory();
            if (pack) {
              packs.push(pack);
              if (typeof pack?.name === 'string') preloadedPackages.push(pack.name);
            }
            continue;
          }

          // Back-compat for manifests that still emit {package}/{module} resolvers.
          let packageName: string | undefined;
          if ('package' in (packEntry as any)) packageName = (packEntry as any).package as string;
          else if ('module' in (packEntry as any)) packageName = (packEntry as any).module as string;
          if (!packageName) continue;

          const extModule = await import(packageName);
          const factory = extModule.createExtensionPack ?? extModule.default?.createExtensionPack ?? extModule.default;
          if (typeof factory !== 'function') {
            fmt.warning(`Extension ${packageName} does not export createExtensionPack`);
            continue;
          }
          const options: any = (packEntry as any).options || {};
          const pack = await factory({ options, logger: console, getSecret });
          packs.push(pack);
          if (typeof pack?.name === 'string') preloadedPackages.push(pack.name);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          fmt.warning(`Failed to load extension pack: ${msg}`);
        }
      }

      // Activate all packs (graceful — don't let one bad extension crash everything)
      const activationResults = await Promise.allSettled(
        packs
          .map((p: any) =>
            typeof p?.onActivate === 'function'
              ? p.onActivate({ logger: console, getSecret })
              : null
          )
          .filter(Boolean),
      );
      for (const result of activationResults) {
        if (result.status === 'rejected') {
          const msg = result.reason instanceof Error ? result.reason.message : String(result.reason);
          fmt.warning(`Extension activation failed: ${msg}`);
        }
      }

      activePacks = packs;

      // Extract messaging-channel adapters (if any) for inbound/outbound channel runtime.
      const adapters = packs
        .flatMap((p: any) => (p?.descriptors || []))
        .filter((d: { kind?: string; payload?: unknown }) => d?.kind === 'messaging-channel')
        .map((d: { payload: unknown }) => d.payload)
        .filter(Boolean) as IChannelAdapter[];
      loadedChannelAdapters.push(...adapters);

      // Extract HTTP handlers from packs (e.g., webhook endpoints).
      const httpHandlers = packs
        .flatMap((p: any) => (p?.descriptors || []))
        .filter((d: { kind?: string; payload?: unknown }) => d?.kind === 'http-handler')
        .map((d: { payload: unknown }) => d.payload)
        .filter(Boolean) as ExtensionHttpHandler[];
      loadedHttpHandlers.push(...httpHandlers);
      for (const pack of packagePacks) {
        const service = packageHttpServiceOf<ExtensionHttpHandler>(pack);
        if (service) packageHttpHandlers.push(service);
      }

      // Extract tools from packs
      allTools = packs
        .flatMap((p: any) => (p?.descriptors || []).filter((d: { kind: string }) => d?.kind === 'tool').map((d: { payload: unknown }) => d.payload))
        .filter(Boolean) as ToolInstance[];

      fmt.ok(`Loaded ${allTools.length} tools from ${packs.length} extensions`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      fmt.warning(`Extension loading failed, using empty toolset: ${msg}`);
    }
  }

  // The agent config's secrets, then the environment: the guardrail packs' and the
  // package packs' secret reader.
  const configSecretResolver = createEnvSecretResolver({
    configSecrets:
      cfg?.secrets && typeof cfg.secrets === 'object' && !Array.isArray(cfg.secrets)
        ? (cfg.secrets as Record<string, string>)
        : undefined,
  });

  // ── Guardrail packs ──────────────────────────────────────────────────────
  // The packs extensions.guardrails, tools.allow.packs or an extension list
  // names, loaded here with their options from extensionOverrides, whether or
  // not tools load. A pack that does not load stops startup: an agent that
  // asks for a guard never runs without it. Every loaded pack's guardrail
  // descriptors run on each turn (agent-turn.ts, channel-handler.ts,
  // routes/chat.ts); a guard adds no tool.
  const guardrailPackNames = guardrailPackNamesFor({
    cfg,
    globalConfig,
    allowedPacks: toolAllowList?.packs,
    extensionLists: listedGuardrailPacks,
  });
  // extensionOverrides, global then agent: the guardrail packs' and the package packs' options.
  const agentExtensionOverrides = mergeExtensionOverrides(
    (globalConfig?.extensionOverrides && typeof globalConfig.extensionOverrides === 'object')
      ? (globalConfig.extensionOverrides as Record<string, any>)
      : {},
    (cfg?.extensionOverrides && typeof cfg.extensionOverrides === 'object')
      ? (cfg.extensionOverrides as Record<string, any>)
      : {},
  );
  const guardrailPacks = await loadGuardrailPacks({
    names: guardrailPackNames,
    overrides: agentExtensionOverrides,
    host: {
      providerId: ctx.providerId,
      llmApiKey: ctx.llmApiKey,
      getSecret: configSecretResolver,
    },
    logger: console,
  });
  // Guards run in this order, and the first block wins: the named packs first.
  activePacks = [...guardrailPacks, ...activePacks];
  const turnGuardrails = createTurnGuardrails(guardrailServicesOf(activePacks));
  if (turnGuardrails) fmt.ok(`Guardrails on every turn: ${turnGuardrails.ids.join(', ')}`);

  const toolMap = new Map<string, ToolInstance>();
  for (const tool of allTools) {
    if (!tool?.name) continue;
    toolMap.set(tool.name, tool);
  }
  // Schema-on-demand meta tools (always available; policy-filtered below).
  for (const meta of createSchemaOnDemandTools({
    toolMap,
    runtimeDefaults: {
      workingDirectory: process.cwd(),
      headlessBrowser: true,
      dangerouslySkipCommandSafety,
      agentWorkspace: { agentId: workspaceAgentId, baseDir: workspaceBaseDir },
    },
    initialEnabledPackages: preloadedPackages,
    secrets: schemaOnDemandSecrets,
    getSecret: schemaOnDemandGetSecret,
    defaultExtensionOptions: schemaOnDemandOptions,
    // With tools.allow: no packages by npm name, and only the listed packs.
    allowPackages: !toolAllowList,
    ...(toolAllowList ? { allowedPackages: toolAllowList.packs } : {}),
    // A package pack extensions_enable loads (under lazyTools, or one the agent did not list) gets
    // what the loader above gives it: its overrides, its secrets, the same narrowing of its tools
    // and the same rule for its HTTP handler.
    packagePacks: {
      overrides: agentExtensionOverrides,
      getSecret: configSecretResolver,
      confine: (map: Map<string, ToolInstance>, names: readonly string[]): string[] => {
        const fresh = new Map<string, ToolInstance>();
        for (const name of names) if (map.has(name)) fresh.set(name, map.get(name)!);
        const kept = filterToolMapByPolicy({ toolMap: fresh, toolAccessProfile: policy.toolAccessProfile, permissions }).toolMap;
        if (toolAllowList) confineToolMap(kept, toolAllowList.tools);
        const dropped = names.filter((name) => map.has(name) && !kept.has(name));
        for (const name of dropped) map.delete(name);
        if (dropped.length > 0) fmt.note(`tools.allow and the tool settings: dropped ${dropped.join(', ')}`);
        return dropped;
      },
      mountHttpHandlers: (handlers: unknown[]): void => {
        loadedHttpHandlers.push(...(handlers as ExtensionHttpHandler[]));
      },
      onPackLoaded: (pack: unknown): void => {
        activePacks.push(pack);
      },
    },
    logger: console,
    onToolsChanged: () => {
      ctx.discoveryManager?.reindex?.({ toolMap }).catch(() => {});
    },
  })) {
    toolMap.set(meta.name, meta);
  }

  const ragTools = createConfiguredRagTools(cfg ?? {});
  for (const ragTool of ragTools) {
    if (!ragTool?.name) continue;
    toolMap.set(ragTool.name, toToolInstance(ragTool as any));
  }

  // Fallback: if no HTTP RAG backend configured, create a local vector store memory_read tool
  if (ragTools.length === 0 && ctx.agentStorageManager) {
    const openaiKey = process.env['OPENAI_API_KEY'];
    if (openaiKey) {
      try {
        const vectorStore = ctx.agentStorageManager.getVectorStore();
        const localMemoryTool = createLocalMemoryReadTool({
          vectorStore,
          openaiApiKey: openaiKey,
          embeddingModel: cfg?.discovery?.embeddingModel || 'text-embedding-3-small',
          hyde: {
            ...resolveHydeFromAgentConfig(cfg?.rag),
            llm:
              ctx.canUseLLM && ctx.llmApiKey && ctx.model
                ? {
                    apiKey: ctx.llmApiKey,
                    model: ctx.model,
                    baseUrl: ctx.llmBaseUrl,
                    extraHeaders:
                      ctx.providerId === 'openrouter'
                        ? {
                            'HTTP-Referer': 'https://wunderland.sh',
                            'X-Title': 'Wunderbot',
                          }
                        : undefined,
                  }
                : undefined,
          },
        });
        toolMap.set(localMemoryTool.name, toToolInstance(localMemoryTool as any));
        fmt.ok('Local memory_read tool enabled (SqlVectorStore)');
      } catch {
        // Storage not ready — skip silently
      }
    }
  }

  // --- Persistent markdown working memory ---
  const wmPath = path.join(workspaceBaseDir, 'agents', workspaceAgentId, 'working-memory.md');
  const wmTemplate = cfg?.workingMemoryTemplate as string | undefined;
  const markdownMemory = new MarkdownWorkingMemory(wmPath, wmTemplate);
  markdownMemory.ensureFile();

  const updateWmTool = new UpdateWorkingMemoryTool(markdownMemory);
  const readWmTool = new ReadWorkingMemoryTool(markdownMemory);
  toolMap.set(updateWmTool.name, updateWmTool as any);
  toolMap.set(readWmTool.name, readWmTool as any);

  // Store reference for prompt injection
  ctx.markdownWorkingMemory = markdownMemory;

  // Enforce tool access profile + permission set so the model only sees allowed tools.
  const filtered = filterToolMapByPolicy({
    toolMap,
    toolAccessProfile: policy.toolAccessProfile,
    permissions,
  });
  toolMap.clear();
  for (const [k, v] of filtered.toolMap.entries()) toolMap.set(k, v);

  // tools.allow: keep only the listed tools, whatever registered the others.
  const confineToAllowList = (): void => {
    if (!toolAllowList) return;
    const dropped = confineToolMap(toolMap, toolAllowList.tools);
    if (dropped.length > 0) fmt.note(`tools.allow: dropped ${dropped.join(', ')}`);
  };
  confineToAllowList();

  // ── Agent wallet extension (opt-in via agent.config.json wallet.enabled) ──
  // With tools.allow, the wallet pack loads only when the list names `wallet`.
  if (cfg?.wallet?.enabled && (!allowedPacks || allowedPacks.has('wallet'))) {
    try {
      const { createExtensionPack: createWalletPack } = await import(
        '@framers/agentos-ext-wallet' as string
      );
      const walletPack = createWalletPack({
        options: cfg.wallet,
        secrets: cfg.secrets,
        getSecret: (k: string) => process.env[k],
        logger: { info: (m: string) => console.log(`[Server] ${m}`) },
      });
      for (const desc of walletPack.descriptors) {
        if (desc.kind === 'tool' && desc.payload) {
          const t = desc.payload as any;
          toolMap.set(t.name, t);
        }
      }
      await walletPack.onActivate?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[Server] Wallet extension failed to load: ${msg}`);
    }
  }

  // ── Runtime folder access request tool ──
  if (!ctx.dangerouslySkipPermissions) {
    // Extract ShellService from a CLI executor tool so we can propagate folder grants
    const cliTool = toolMap.get('list_directory') || toolMap.get('file_read') || toolMap.get('file_write');
    const cliShellService: any = cliTool ? (cliTool as any).shellService : undefined;

    const folderAccessTool = createRequestFolderAccessTool({
      guardrails: getGuardrailsInstance(),
      agentId: ctx.seedId ?? workspaceAgentId,
      onFolderGranted: (resolvedPath, operation) => {
        if (cliShellService && typeof cliShellService.addReadRoot === 'function') {
          cliShellService.addReadRoot(resolvedPath);
          if (operation === 'write' && typeof cliShellService.addWriteRoot === 'function') {
            cliShellService.addWriteRoot(resolvedPath);
          }
        }
      },
      requestPermission: async (req) => {
        const actionId = `folder-access-${randomUUID()}`;
        const decision = await hitlManager.requestApproval({
          actionId,
          description: `Grant ${req.operation.toUpperCase()} access to ${req.path}${req.recursive ? '/**' : ''}?\nReason: ${req.reason}`,
          severity: req.operation === 'write' ? 'high' : 'medium',
          category: 'folder-permission',
          agentId: ctx.seedId ?? workspaceAgentId,
          context: { path: req.path, operation: req.operation, reason: req.reason },
          reversible: true,
          requestedAt: new Date(),
          timeoutMs: 5 * 60_000,
        } as any);
        return (decision as any)?.approved === true;
      },
    });
    toolMap.set('request_folder_access', folderAccessTool as any);
  }

  // The wallet pack and the folder-access tool register after the policy
  // filter; the list holds for them too.
  confineToAllowList();

  // A package pack's HTTP handler serves all of the pack's tools,
  // and tools.allow, the tool access profile and the permission set do not reach its callers. It
  // is mounted only when they keep every one of those tools.
  for (const served of packageHttpHandlers) {
    const dropped = toolsDroppedFrom(served, toolMap);
    if (dropped.length === 0) continue;
    for (const handler of served.handlers) {
      const at = loadedHttpHandlers.indexOf(handler);
      if (at !== -1) loadedHttpHandlers.splice(at, 1);
    }
    fmt.note(
      `${served.pack}: HTTP endpoint not mounted; the agent's tool settings drop ${dropped.length} of its ${served.tools.length} tools`,
    );
  }

  ctx.toolMap = toolMap;
  ctx.activePacks = activePacks;
  ctx.guardrailPackNames = guardrailPackNames;
  ctx.turnGuardrails = turnGuardrails;
  ctx.loadedChannelAdapters = loadedChannelAdapters;
  ctx.loadedHttpHandlers = loadedHttpHandlers;
  ctx.hitlSecret = hitlSecret;
  ctx.chatSecret = chatSecret;
  ctx.feedSecret = feedSecret;
  ctx.sseClients = sseClients;
  ctx.broadcastHitlUpdate = broadcastHitlUpdate;
  ctx.hitlManager = hitlManager;
  ctx.startupLines = startupLines;
  ctx.origLog = origLog;
  ctx.origInfo = origInfo;
  ctx.origWarn = origWarn;
}
