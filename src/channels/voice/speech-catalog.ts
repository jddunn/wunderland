// @ts-nocheck
import {
  findSpeechProviderCatalogEntry,
  getSpeechProviderCatalog,
  type SpeechProviderCatalogEntry,
  type SpeechProviderKind,
} from '@framers/agentos/speech';

import {
  OPENAI_REALTIME_PROVIDER,
  OPENAI_SPEECH_ENDPOINT_PROVIDER,
  isOpenAISpeechProvider,
  isOpenAITranscriptionProvider,
  openAISpeechEndpointModelRuns,
  openAISpeechEndpointTakesVoice,
  settleOpenAITranscriptionModel,
  settleOpenAIVoice,
} from '../../platform/config/openai-speech-models.js';

export const DEFAULT_VOICE_EXTENSIONS = ['speech-runtime', 'voice-synthesis'] as const;
export type SpeechProviderDefaults = {
  tts?: string;
  stt?: string;
};

/** The voice and speech-to-text settings `wunderland setup` saves in `~/.wunderland/config.json`. */
export type SavedSpeechSettings = {
  voiceProvider?: string;
  voiceModel?: string;
  voiceVoice?: string;
  sttProvider?: string;
  sttModel?: string;
};

/** Where the speech settings come from, and the clock they are settled at. */
export type SpeechSettingsSource = {
  env?: Record<string, string | undefined>;
  providerDefaults?: SpeechProviderDefaults;
  saved?: SavedSpeechSettings;
  /** The moment to settle at. Defaults to now. */
  now?: Date;
  /** Receives the one line per process that names an ending OpenAI model. Defaults to `console.warn`. */
  warn?: (line: string) => void;
};

/** The speech settings after the environment, the saved settings and OpenAI's ending models are settled. */
export type ResolvedSpeechSettings = {
  /** The speech provider that was chosen, as the speech runtime names it. Unset when none was. */
  ttsProviderId?: string;
  /** The speech-to-text provider that was chosen, as the speech runtime names it. */
  sttProviderId?: string;
  /** The speech provider `wunderland voice test` speaks through: the chosen one when its key is set, else by key. */
  runtimeTtsProviderId?: string;
  /** What OpenAI speech resolves to: `openai-tts` while a named model of `/v1/audio/speech` runs, else `openai-realtime`. */
  openAISpeechProviderId: string;
  /** The model of `/v1/audio/speech` to send. Unset when none is named or the named one has ended. */
  openAISpeechEndpointModel?: string;
  /**
   * The voice of `/v1/audio/speech` to send. While that provider speaks it is
   * the settled voice: one its model lacks is left out. While the Realtime
   * provider speaks it is the named voice when every model of the endpoint
   * takes it: the `speech-runtime` extension builds an `openai-tts` provider
   * whichever provider is preferred, and names its model by itself when it is
   * given none.
   */
  openAISpeechEndpointVoice?: string;
  /** The model the Realtime provider speaks with. Unset while `/v1/audio/speech` speaks. */
  openAIRealtimeModel?: string;
  /** The voice of the provider that speaks; a Realtime voice when that is `openai-realtime`. */
  openAIVoice?: string;
  /** The OpenAI speech-to-text model to send. Unset leaves the choice to the speech runtime. */
  openAITranscriptionModel?: string;
};

const TTS_PROVIDER_ALIASES: Record<string, string> = {
  openai: 'openai-tts',
  'openai-tts': 'openai-tts',
  'openai-realtime': 'openai-realtime',
  elevenlabs: 'elevenlabs',
};

const STT_PROVIDER_ALIASES: Record<string, string> = {
  openai: 'openai-whisper',
  'openai-whisper': 'openai-whisper',
  deepgram: 'deepgram',
  'whisper-local': 'whisper-local',
};

export function getDefaultVoiceExtensions(): string[] {
  return [...DEFAULT_VOICE_EXTENSIONS];
}

export function getSpeechProviders(kind: SpeechProviderKind): SpeechProviderCatalogEntry[] {
  return getSpeechProviderCatalog(kind);
}

export function getSpeechProviderEntry(id: string): SpeechProviderCatalogEntry {
  const entry = findSpeechProviderCatalogEntry(id);
  if (!entry) {
    throw new Error(`Unknown speech provider catalog entry: ${id}`);
  }
  return entry;
}

export function isSpeechProviderConfigured(
  provider: Pick<SpeechProviderCatalogEntry, 'envVars' | 'local'>,
  env: Record<string, string | undefined> = process.env,
): boolean {
  return provider.local || provider.envVars.every((envVar) => Boolean(env[envVar] || process.env[envVar]));
}

export function normalizePreferredSpeechProviderId(
  kind: 'tts' | 'stt',
  providerId: string | undefined,
): string | undefined {
  if (typeof providerId !== 'string') return undefined;
  const normalized = providerId.trim().toLowerCase();
  if (!normalized) return undefined;
  return kind === 'tts'
    ? (TTS_PROVIDER_ALIASES[normalized] ?? normalized)
    : (STT_PROVIDER_ALIASES[normalized] ?? normalized);
}

function present(value: string | undefined): string | undefined {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  return trimmed || undefined;
}

/**
 * Settles the speech settings of a process: the environment first, then the
 * settings `wunderland setup` saved, then the defaults.
 *
 * `providerDefaults` keeps its place before the saved provider. A saved
 * provider counts when it is OpenAI's (`openai`, `openai-tts`,
 * `openai-realtime`, and `openai-whisper` for speech-to-text); the saved
 * settings of other vendors are not read here.
 *
 * OpenAI's models are settled against the list of ending ones
 * (`platform/config/openai-speech-models.ts`). Which of OpenAI's two speech
 * providers speaks is decided in this order:
 *
 * 1. `providerDefaults.tts` names `openai-realtime`: that provider. It names
 *    the provider and stands, as it does when it names another vendor.
 * 2. `OPENAI_TTS_DEFAULT_MODEL` names a model of `/v1/audio/speech` that runs:
 *    `openai-tts` with that model, until the model's day. The variable wins
 *    over the saved settings, also over a saved `voiceProvider` of
 *    `openai-realtime`.
 * 3. The saved `voiceProvider` is `openai-realtime`: that provider.
 * 4. The saved `voiceProvider` is `openai` or `openai-tts` and its
 *    `voiceModel` runs: `openai-tts` with that model, until the model's day.
 * 5. Otherwise `openai-realtime`: no model is named, or the named one ended.
 *
 * A line about an ending model is printed only for a model that is sent, or
 * for one whose end moved the provider: while the Realtime provider is chosen
 * by 1 or 3, a model named for `/v1/audio/speech` is not read.
 *
 * The model and the voice of `/v1/audio/speech` are handed on only while that
 * provider speaks, with one exception for the voice (see
 * `openAISpeechEndpointVoice`).
 */
export function resolveSpeechSettings(opts: SpeechSettingsSource = {}): ResolvedSpeechSettings {
  const env = opts.env ?? process.env;
  const saved = opts.saved ?? {};
  const now = opts.now ?? new Date();
  const clock = { now, warn: opts.warn };

  const savedVoiceIsOpenAI = isOpenAISpeechProvider(saved.voiceProvider);
  const savedVoiceIsRealtime = present(saved.voiceProvider)?.toLowerCase() === OPENAI_REALTIME_PROVIDER;
  const savedVoiceIsEndpoint = savedVoiceIsOpenAI && !savedVoiceIsRealtime;
  const defaultTts = present(opts.providerDefaults?.tts);
  const chosenTts = defaultTts ?? (savedVoiceIsOpenAI ? present(saved.voiceProvider) : undefined);

  // The model and voice of /v1/audio/speech: the environment, then a setting saved for that provider.
  const envVoice = present(env['OPENAI_TTS_DEFAULT_VOICE']);
  const envSpeechModel = present(env['OPENAI_TTS_DEFAULT_MODEL']);
  const endpointVoice = envVoice ?? (savedVoiceIsEndpoint ? present(saved.voiceVoice) : undefined);
  const savedEndpointModel = savedVoiceIsEndpoint ? present(saved.voiceModel) : undefined;
  const envSpeechModelRuns = openAISpeechEndpointModelRuns(envSpeechModel, now);
  // The environment's model while it runs, then the saved one. An ended model of the
  // environment is named only when nothing is saved, so its line is printed.
  const endpointModelIsTheEnvironments = Boolean(envSpeechModel) && (envSpeechModelRuns || !savedEndpointModel);
  // providerDefaults names the provider and stands. A saved Realtime provider
  // gives way to a model of the environment while that model runs.
  const realtimeIsChosen =
    defaultTts?.toLowerCase() === OPENAI_REALTIME_PROVIDER || (savedVoiceIsRealtime && !envSpeechModelRuns);
  const endpoint = realtimeIsChosen
    ? undefined
    : settleOpenAIVoice(
      {
        provider: OPENAI_SPEECH_ENDPOINT_PROVIDER,
        model: endpointModelIsTheEnvironments ? envSpeechModel : savedEndpointModel,
        voice: endpointVoice,
      },
      { ...clock, namedBy: endpointModelIsTheEnvironments ? 'OPENAI_TTS_DEFAULT_MODEL' : 'voiceModel' },
    );
  const endpointSpeaks = endpoint?.provider === OPENAI_SPEECH_ENDPOINT_PROVIDER;

  const openai = endpoint && endpointSpeaks
    ? endpoint
    : settleOpenAIVoice(
      {
        provider: OPENAI_REALTIME_PROVIDER,
        model: present(env['OPENAI_REALTIME_TTS_MODEL']) ?? (savedVoiceIsRealtime ? present(saved.voiceModel) : undefined),
        voice: envVoice ?? (savedVoiceIsOpenAI ? present(saved.voiceVoice) : undefined),
      },
      clock,
    );
  const openAISpeechProviderId = openai.provider ?? OPENAI_REALTIME_PROVIDER;

  const ttsProviderId = !chosenTts
    ? undefined
    : isOpenAISpeechProvider(chosenTts)
      ? openAISpeechProviderId
      : normalizePreferredSpeechProviderId('tts', chosenTts);

  const chosenEntry = ttsProviderId ? findSpeechProviderCatalogEntry(ttsProviderId) : undefined;
  const runtimeTtsProviderId = chosenEntry && isSpeechProviderConfigured(chosenEntry, env)
    ? ttsProviderId
    : env['OPENAI_API_KEY']
      ? openAISpeechProviderId
      : env['ELEVENLABS_API_KEY']
        ? 'elevenlabs'
        : undefined;

  const savedSttIsOpenAI = isOpenAITranscriptionProvider(saved.sttProvider);
  const chosenStt = present(opts.providerDefaults?.stt) ?? (savedSttIsOpenAI ? present(saved.sttProvider) : undefined);
  const envTranscriptionModel = present(env['WHISPER_MODEL_DEFAULT']);
  const openAITranscriptionModel = settleOpenAITranscriptionModel(
    envTranscriptionModel ?? (savedSttIsOpenAI ? present(saved.sttModel) : undefined),
    { ...clock, namedBy: envTranscriptionModel ? 'WHISPER_MODEL_DEFAULT' : 'sttModel' },
  );

  return {
    ttsProviderId,
    sttProviderId: normalizePreferredSpeechProviderId('stt', chosenStt),
    runtimeTtsProviderId,
    openAISpeechProviderId,
    openAISpeechEndpointModel: endpoint && endpointSpeaks ? endpoint.model : undefined,
    openAISpeechEndpointVoice: endpoint && endpointSpeaks
      ? endpoint.voice
      : openAISpeechEndpointTakesVoice(undefined, endpointVoice) ? endpointVoice : undefined,
    openAIRealtimeModel: openAISpeechProviderId === OPENAI_REALTIME_PROVIDER ? openai.model : undefined,
    openAIVoice: openai.voice,
    openAITranscriptionModel,
  };
}

/**
 * `env` with the settled speech settings in the variables the speech runtime
 * reads, for `createSpeechRuntimeFromEnv`. A model of `/v1/audio/speech` that
 * has ended is left out, so the runtime is never told to send it.
 */
export function createSpeechRuntimeEnv(
  env: Record<string, string | undefined>,
  speech: ResolvedSpeechSettings,
): Record<string, string | undefined> {
  const settled: Record<string, string | undefined> = {
    ...env,
    OPENAI_TTS_DEFAULT_MODEL: speech.openAISpeechEndpointModel,
    ...(speech.openAIRealtimeModel ? { OPENAI_REALTIME_TTS_MODEL: speech.openAIRealtimeModel } : null),
    ...(speech.openAITranscriptionModel ? { WHISPER_MODEL_DEFAULT: speech.openAITranscriptionModel } : null),
  };
  // The voice that was settled, or none: a voice the speaking model lacks does not stay in `env`.
  if (speech.openAIVoice) settled['OPENAI_TTS_DEFAULT_VOICE'] = speech.openAIVoice;
  else delete settled['OPENAI_TTS_DEFAULT_VOICE'];
  return settled;
}

/**
 * The options of the `speech-runtime` and `voice-synthesis` extensions, from
 * the settled speech settings (see {@link resolveSpeechSettings}).
 *
 * `wunderland chat` and `wunderland start` pass the settings setup saved. A
 * caller that passes none, such as a host that builds an agent through the
 * library, gets the environment settled by the same rule.
 *
 * The `speech-runtime` extension takes a model and a voice for its
 * `openai-tts` provider and has no option for a Realtime model or voice, so
 * the saved Realtime model and voice travel only in the variables
 * {@link createSpeechRuntimeEnv} writes for a speech runtime built from them.
 */
export function createSpeechExtensionEnvOverrides(
  opts: SpeechSettingsSource = {},
): Record<string, { options: Record<string, string | undefined> }> {
  const env = opts.env ?? process.env;
  const speech = resolveSpeechSettings(opts);
  // The voice-synthesis tools pick their provider from providerDefaults alone.
  const preferredTtsProvider = opts.providerDefaults?.tts?.trim().toLowerCase();
  const preferredSttProvider = opts.providerDefaults?.stt?.trim().toLowerCase();

  return {
    'speech-runtime': {
      options: {
        openAIWhisperModel: speech.openAITranscriptionModel,
        openAITtsModel: speech.openAISpeechEndpointModel,
        openAITtsVoice: speech.openAISpeechEndpointVoice,
        elevenLabsModel: env['ELEVENLABS_TTS_MODEL'],
        elevenLabsVoiceId: env['ELEVENLABS_VOICE_ID'],
        preferredTtsProviderId: speech.ttsProviderId,
        preferredSttProviderId: speech.sttProviderId,
      },
    },
    'voice-synthesis': {
      options: {
        openaiApiKey: env['OPENAI_API_KEY'],
        openaiBaseUrl: env['OPENAI_BASE_URL'],
        elevenLabsApiKey: env['ELEVENLABS_API_KEY'],
        deepgramApiKey: env['DEEPGRAM_API_KEY'],
        deepgramBaseUrl: env['DEEPGRAM_BASE_URL'],
        whisperLocalBaseUrl: env['WHISPER_LOCAL_BASE_URL'],
        defaultProvider:
          preferredTtsProvider === 'openai-tts' || preferredTtsProvider === 'openai-realtime' ? 'openai'
            : preferredTtsProvider === 'elevenlabs' ? 'elevenlabs'
              : preferredTtsProvider,
        defaultSttProvider:
          preferredSttProvider === 'openai-whisper' ? 'openai' : preferredSttProvider,
      },
    },
  };
}

/**
 * The speech provider a process speaks through: the preferred one when its key
 * is set, else OpenAI's when `OPENAI_API_KEY` is set, else ElevenLabs'.
 * OpenAI's is `openai-tts` while a named model of `/v1/audio/speech` runs, and
 * `openai-realtime` otherwise (see {@link resolveSpeechSettings}).
 */
export function getPreferredRuntimeTtsProviderId(
  env: Record<string, string | undefined> = process.env,
  preferredProviderId?: string,
  settle: Pick<SpeechSettingsSource, 'saved' | 'now' | 'warn'> = {},
): string | undefined {
  return resolveSpeechSettings({
    ...settle,
    env,
    providerDefaults: { tts: preferredProviderId },
  }).runtimeTtsProviderId;
}

export function fileExtensionForSpeechMimeType(mimeType: string | undefined): string {
  switch (mimeType) {
    case 'audio/wav':
      return 'wav';
    case 'audio/flac':
      return 'flac';
    case 'audio/opus':
      return 'opus';
    case 'audio/aac':
      return 'aac';
    case 'audio/L16':
      return 'pcm';
    default:
      return 'mp3';
  }
}
