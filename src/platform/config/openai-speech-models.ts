/**
 * @fileoverview The OpenAI speech models that OpenAI removes from its API, the
 * day each one ends, and the functions that settle a saved voice or
 * speech-to-text setting against that list.
 *
 * OpenAI removes the models of `/v1/audio/speech` on 6 January 2027. The
 * replacement it names, `gpt-realtime-2.1-mini`, runs on the Realtime API only,
 * so the provider changes with the model: `openai-tts` becomes
 * `openai-realtime`. OpenAI removes `whisper-1`, `gpt-4o-transcribe`,
 * `gpt-4o-mini-transcribe` and `gpt-4o-transcribe-diarize` on 26 February 2027
 * and names `gpt-transcribe` in their place. One snapshot ends earlier:
 * `gpt-4o-mini-transcribe-2025-03-20`, on 20 January 2027.
 * Source: https://developers.openai.com/api/docs/deprecations, read on
 * 25 December 2026.
 *
 * This file is the only one in `src` that may name an ending speech model:
 * `openai-ending-models.test.ts` reads the source for them.
 *
 * @module wunderland/platform/config/openai-speech-models
 */

/** The day OpenAI removes the models of `/v1/audio/speech`. */
export const OPENAI_SPEECH_ENDPOINT_END = '2027-01-06';

/**
 * OpenAI's text-to-speech models that end, each with its day (`YYYY-MM-DD`).
 * All of them run on `/v1/audio/speech`.
 */
export const OPENAI_ENDING_SPEECH_MODELS: Readonly<Record<string, string>> = {
  'tts-1': OPENAI_SPEECH_ENDPOINT_END,
  'tts-1-hd': OPENAI_SPEECH_ENDPOINT_END,
  'gpt-4o-mini-tts': OPENAI_SPEECH_ENDPOINT_END,
  'gpt-4o-mini-tts-2025-03-20': OPENAI_SPEECH_ENDPOINT_END,
  'gpt-4o-mini-tts-2025-12-15': OPENAI_SPEECH_ENDPOINT_END,
};

/**
 * The day OpenAI removes `whisper-1`, `gpt-4o-transcribe`,
 * `gpt-4o-mini-transcribe` (with its snapshot of 15 December 2025) and
 * `gpt-4o-transcribe-diarize`. It is the last day of the list below, not the
 * day of every model on it.
 */
export const OPENAI_TRANSCRIPTION_END = '2027-02-26';

/** The day OpenAI removes the snapshot `gpt-4o-mini-transcribe-2025-03-20`. */
export const OPENAI_EARLY_TRANSCRIPTION_SNAPSHOT_END = '2027-01-20';

/** OpenAI's speech-to-text models that end, each with its day (`YYYY-MM-DD`). */
export const OPENAI_ENDING_TRANSCRIPTION_MODELS: Readonly<Record<string, string>> = {
  'whisper-1': OPENAI_TRANSCRIPTION_END,
  'gpt-4o-transcribe': OPENAI_TRANSCRIPTION_END,
  'gpt-4o-mini-transcribe': OPENAI_TRANSCRIPTION_END,
  'gpt-4o-mini-transcribe-2025-12-15': OPENAI_TRANSCRIPTION_END,
  'gpt-4o-transcribe-diarize': OPENAI_TRANSCRIPTION_END,
  'gpt-4o-mini-transcribe-2025-03-20': OPENAI_EARLY_TRANSCRIPTION_SNAPSHOT_END,
};

/** The speech provider on `/v1/audio/speech`, as the speech runtime names it. */
export const OPENAI_SPEECH_ENDPOINT_PROVIDER = 'openai-tts';

/** The speech provider on the Realtime API, as the speech runtime names it. */
export const OPENAI_REALTIME_PROVIDER = 'openai-realtime';

/** The model OpenAI names in place of the ending speech models. */
export const OPENAI_REALTIME_SPEECH_MODEL = 'gpt-realtime-2.1-mini';

/** OpenAI's speech-to-text provider, as the speech runtime names it. */
export const OPENAI_TRANSCRIPTION_PROVIDER = 'openai-whisper';

/** The model OpenAI names in place of the ending speech-to-text models. */
export const OPENAI_TRANSCRIPTION_MODEL = 'gpt-transcribe';

/**
 * The voices of the Realtime API, read on 25 December 2026
 * (https://developers.openai.com/api/docs/guides/realtime-conversations#voice-options).
 */
export const OPENAI_REALTIME_VOICES = [
  'marin',
  'cedar',
  'alloy',
  'ash',
  'ballad',
  'coral',
  'echo',
  'sage',
  'shimmer',
  'verse',
] as const;

/** Voices of `/v1/audio/speech` that the Realtime API lacks, and the voice each reads as. */
const REALTIME_VOICE_FOR: Readonly<Record<string, string>> = {
  nova: 'marin',
  onyx: 'cedar',
  fable: 'ballad',
};

/**
 * The voices `tts-1` and `tts-1-hd` take on `/v1/audio/speech`, read on
 * 29 December 2026 (https://developers.openai.com/api/docs/guides/text-to-speech).
 * The guide lists thirteen voices for the endpoint and this smaller set for
 * these two models.
 */
export const OPENAI_SPEECH_ENDPOINT_SMALL_VOICE_SET = [
  'alloy',
  'ash',
  'coral',
  'echo',
  'fable',
  'onyx',
  'nova',
  'sage',
  'shimmer',
] as const;

/** The models of `/v1/audio/speech` that take the smaller voice set. */
const SMALL_VOICE_SET_MODELS: ReadonlySet<string> = new Set(['tts-1', 'tts-1-hd']);

/** The voices the guide lists for `/v1/audio/speech` and not for those two models. */
const VOICES_OUTSIDE_THE_SMALL_SET: ReadonlySet<string> = new Set(['ballad', 'verse', 'marin', 'cedar']);

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** `2027-01-06` as `6 January 2027`. */
export function formatOpenAIModelEnd(day: string): string {
  const [year, month, date] = day.split('-').map(Number);
  return `${date} ${MONTHS[(month ?? 1) - 1]} ${year}`;
}

/** A model ends at 00:00 UTC of its day. */
function hasEnded(day: string, now: Date): boolean {
  return now.getTime() >= Date.parse(`${day}T00:00:00Z`);
}

/** The day `model` ends by `table`, or `undefined` for a model the table does not list. */
function endOf(table: Readonly<Record<string, string>>, model: string | undefined): string | undefined {
  return model && Object.hasOwn(table, model) ? table[model] : undefined;
}

function clean(value: string | undefined): string | undefined {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  return trimmed || undefined;
}

/**
 * Whether `model` can be sent to `/v1/audio/speech` at `now`: a model that is
 * not on the list, or one on the list before its day. No model is none to send.
 */
export function openAISpeechEndpointModelRuns(model: string | undefined, now: Date = new Date()): boolean {
  const named = clean(model);
  if (!named) return false;
  const end = endOf(OPENAI_ENDING_SPEECH_MODELS, named);
  return !end || !hasEnded(end, now);
}

/**
 * Whether `/v1/audio/speech` takes `voice` with `model`, by OpenAI's guide.
 * `ballad`, `verse`, `marin` and `cedar` are voices of the endpoint that
 * `tts-1` and `tts-1-hd` lack. With no model named the answer is the one for
 * those two models: a speech runtime that is given no model can name one of
 * them by itself. A voice the guide does not list, such as one of a compatible
 * server, is taken as given.
 */
export function openAISpeechEndpointTakesVoice(model: string | undefined, voice: string | undefined): boolean {
  const named = clean(voice)?.toLowerCase();
  if (!named || !VOICES_OUTSIDE_THE_SMALL_SET.has(named)) return true;
  const sent = clean(model)?.toLowerCase();
  return Boolean(sent) && !SMALL_VOICE_SET_MODELS.has(sent as string);
}

/** Whether `providerId` is one of the names a saved setting gives OpenAI speech. */
export function isOpenAISpeechProvider(providerId: string | undefined): boolean {
  const id = clean(providerId)?.toLowerCase();
  return id === 'openai' || id === OPENAI_SPEECH_ENDPOINT_PROVIDER || id === OPENAI_REALTIME_PROVIDER;
}

/** Whether `providerId` is one of the names a saved setting gives OpenAI speech-to-text. */
export function isOpenAITranscriptionProvider(providerId: string | undefined): boolean {
  const id = clean(providerId)?.toLowerCase();
  return id === 'openai' || id === OPENAI_TRANSCRIPTION_PROVIDER;
}

/**
 * The Realtime voice a saved voice reads as: `nova` as `marin`, `onyx` as
 * `cedar`, `fable` as `ballad`. Every other voice is returned as given.
 */
export function toOpenAIRealtimeVoice(voice: string | undefined): string | undefined {
  const named = clean(voice);
  if (!named) return undefined;
  return REALTIME_VOICE_FOR[named.toLowerCase()] ?? named;
}

/** The lines this process has printed, so each is printed once. */
const printed = new Set<string>();

function printOnce(line: string, warn: (line: string) => void): void {
  if (printed.has(line)) return;
  printed.add(line);
  warn(line);
}

/** Forgets which lines this process has printed. For tests. */
export function resetOpenAISpeechModelWarnings(): void {
  printed.clear();
}

/** What settles a setting: the clock, and where the one line per process goes. */
export interface SettleOpenAISpeechOptions {
  /** The moment to settle at. Defaults to now. */
  now?: Date;
  /** Receives the line that names an ending model. Defaults to `console.warn`. */
  warn?: (line: string) => void;
  /** What named the model, for the line: `voiceModel`, `OPENAI_TTS_DEFAULT_MODEL`. */
  namedBy?: string;
}

/** A voice setting: a speech provider with the model and voice it speaks with. */
export interface OpenAIVoiceSetting {
  provider?: string;
  model?: string;
  voice?: string;
}

/**
 * Settles a voice setting against the list of ending speech models.
 *
 * A provider that is not OpenAI's is returned as given. For `openai` and
 * `openai-tts`:
 *
 * - a model that is not on the list is used as given, on `openai-tts`;
 * - a model on the list is used as given until its day, and `warn` receives
 *   one line per process that names the day and the replacement; a voice the
 *   model lacks (`marin` with `tts-1`) is not sent, so the speech runtime's
 *   default voice speaks, and one line says so;
 * - from its day, and whenever no model is named, the setting resolves to
 *   `openai-realtime` with `gpt-realtime-2.1-mini`, and the voice to one the
 *   Realtime API has. No speech model of `/v1/audio/speech` outlives the day,
 *   so there is none to fall back to.
 *
 * A setting that names `openai-realtime` keeps it; its voice is mapped too.
 */
export function settleOpenAIVoice(
  setting: OpenAIVoiceSetting,
  options: SettleOpenAISpeechOptions = {},
): OpenAIVoiceSetting {
  if (!isOpenAISpeechProvider(setting.provider)) return { ...setting };

  const now = options.now ?? new Date();
  const warn = options.warn ?? ((line: string) => console.warn(line));
  const model = clean(setting.model);
  const voice = clean(setting.voice);
  const end = endOf(OPENAI_ENDING_SPEECH_MODELS, model);
  const replacement = `${OPENAI_REALTIME_PROVIDER} (${OPENAI_REALTIME_SPEECH_MODEL})`;
  const namedBy = options.namedBy ? ` (set by ${options.namedBy})` : '';
  const save = 'Run "wunderland setup" to save the new voice settings.';

  if (clean(setting.provider)?.toLowerCase() === OPENAI_REALTIME_PROVIDER) {
    return {
      provider: OPENAI_REALTIME_PROVIDER,
      // A model of /v1/audio/speech cannot run on the Realtime API.
      model: model && !end ? model : OPENAI_REALTIME_SPEECH_MODEL,
      voice: toOpenAIRealtimeVoice(voice),
    };
  }

  if (model && !end) {
    return { provider: OPENAI_SPEECH_ENDPOINT_PROVIDER, model, voice };
  }

  if (model && end && !hasEnded(end, now)) {
    printOnce(
      `OpenAI removes the speech model ${model}${namedBy} on ${formatOpenAIModelEnd(end)}. ` +
        `From that day wunderland speaks through ${replacement}. ${save}`,
      warn,
    );
    if (!openAISpeechEndpointTakesVoice(model, voice)) {
      printOnce(
        `The speech model ${model} has no voice ${voice}. wunderland sends no voice with it, ` +
          `so the default voice of the speech runtime speaks. ` +
          `${model} takes ${OPENAI_SPEECH_ENDPOINT_SMALL_VOICE_SET.join(', ')}.`,
        warn,
      );
      return { provider: OPENAI_SPEECH_ENDPOINT_PROVIDER, model, voice: undefined };
    }
    return { provider: OPENAI_SPEECH_ENDPOINT_PROVIDER, model, voice };
  }

  const realtimeVoice = toOpenAIRealtimeVoice(voice);
  if (model && end) {
    const voiceNote = voice && realtimeVoice !== voice
      ? ` The Realtime API has no voice ${voice}; ${realtimeVoice} speaks in its place.`
      : '';
    printOnce(
      `OpenAI removed the speech model ${model}${namedBy} on ${formatOpenAIModelEnd(end)}. ` +
        `wunderland speaks through ${replacement}.${voiceNote} ${save}`,
      warn,
    );
  }
  return {
    provider: OPENAI_REALTIME_PROVIDER,
    model: OPENAI_REALTIME_SPEECH_MODEL,
    voice: realtimeVoice,
  };
}

/**
 * Settles an OpenAI speech-to-text model against the list of ending models.
 *
 * A model that is not on the list is returned as given. A model on the list is
 * returned as given until its day, and `warn` receives one line per process
 * that names the day and the replacement; from its day `gpt-transcribe` is
 * returned. With no model named the answer is `undefined` until
 * 26 February 2027, which leaves the choice to the speech runtime, and
 * `gpt-transcribe` from that day, so a runtime whose own default has ended is
 * told what to send.
 */
export function settleOpenAITranscriptionModel(
  model: string | undefined,
  options: SettleOpenAISpeechOptions = {},
): string | undefined {
  const now = options.now ?? new Date();
  const warn = options.warn ?? ((line: string) => console.warn(line));
  const named = clean(model);
  if (!named) return hasEnded(OPENAI_TRANSCRIPTION_END, now) ? OPENAI_TRANSCRIPTION_MODEL : undefined;

  const end = endOf(OPENAI_ENDING_TRANSCRIPTION_MODELS, named);
  if (!end) return named;

  const namedBy = options.namedBy ? ` (set by ${options.namedBy})` : '';
  const save = 'Run "wunderland setup" to save the new speech-to-text settings.';
  if (!hasEnded(end, now)) {
    printOnce(
      `OpenAI removes the speech-to-text model ${named}${namedBy} on ${formatOpenAIModelEnd(end)}. ` +
        `From that day wunderland sends ${OPENAI_TRANSCRIPTION_MODEL}. ${save}`,
      warn,
    );
    return named;
  }
  printOnce(
    `OpenAI removed the speech-to-text model ${named}${namedBy} on ${formatOpenAIModelEnd(end)}. ` +
      `wunderland sends ${OPENAI_TRANSCRIPTION_MODEL}. ${save}`,
    warn,
  );
  return OPENAI_TRANSCRIPTION_MODEL;
}
