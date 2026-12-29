/**
 * The list of OpenAI speech models that end, and what a saved voice or
 * speech-to-text setting settles to on each side of a model's day. Every case
 * passes its own clock.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  OPENAI_ENDING_SPEECH_MODELS,
  OPENAI_ENDING_TRANSCRIPTION_MODELS,
  OPENAI_REALTIME_VOICES,
  OPENAI_SPEECH_ENDPOINT_SMALL_VOICE_SET,
  formatOpenAIModelEnd,
  isOpenAISpeechProvider,
  isOpenAITranscriptionProvider,
  openAISpeechEndpointModelRuns,
  openAISpeechEndpointTakesVoice,
  resetOpenAISpeechModelWarnings,
  settleOpenAITranscriptionModel,
  settleOpenAIVoice,
  toOpenAIRealtimeVoice,
} from '../openai-speech-models.js';

const LAST_SPEECH_SECOND = new Date('2027-01-05T23:59:59Z');
const SPEECH_END = new Date('2027-01-06T00:00:00Z');
const LAST_TRANSCRIPTION_SECOND = new Date('2027-02-25T23:59:59Z');
const TRANSCRIPTION_END = new Date('2027-02-26T00:00:00Z');

beforeEach(() => {
  resetOpenAISpeechModelWarnings();
});

describe('the list of ending OpenAI speech models', () => {
  it('holds the speech models with 6 January 2027', () => {
    expect(OPENAI_ENDING_SPEECH_MODELS).toEqual({
      'tts-1': '2027-01-06',
      'tts-1-hd': '2027-01-06',
      'gpt-4o-mini-tts': '2027-01-06',
      'gpt-4o-mini-tts-2025-03-20': '2027-01-06',
      'gpt-4o-mini-tts-2025-12-15': '2027-01-06',
    });
  });

  it('holds the speech-to-text models with their days', () => {
    expect(OPENAI_ENDING_TRANSCRIPTION_MODELS).toEqual({
      'whisper-1': '2027-02-26',
      'gpt-4o-transcribe': '2027-02-26',
      'gpt-4o-mini-transcribe': '2027-02-26',
      'gpt-4o-mini-transcribe-2025-12-15': '2027-02-26',
      'gpt-4o-transcribe-diarize': '2027-02-26',
      'gpt-4o-mini-transcribe-2025-03-20': '2027-01-20',
    });
  });

  it('writes a day the way the warning prints it', () => {
    expect(formatOpenAIModelEnd('2027-01-06')).toBe('6 January 2027');
    expect(formatOpenAIModelEnd('2027-02-26')).toBe('26 February 2027');
  });

  it('knows the names a saved setting gives OpenAI', () => {
    expect(['openai', 'openai-tts', 'openai-realtime', ' OpenAI '].map(isOpenAISpeechProvider)).toEqual([true, true, true, true]);
    expect(['elevenlabs', 'piper', '', undefined].map(isOpenAISpeechProvider)).toEqual([false, false, false, false]);
    expect(['openai', 'openai-whisper'].map(isOpenAITranscriptionProvider)).toEqual([true, true]);
    expect(['deepgram', 'whisper-local', undefined].map(isOpenAITranscriptionProvider)).toEqual([false, false, false]);
  });
});

describe('a saved voice setting', () => {
  it.each(Object.keys(OPENAI_ENDING_SPEECH_MODELS))('speaks on %s as saved until 6 January 2027', (model) => {
    const settled = settleOpenAIVoice(
      { provider: 'openai', model, voice: 'nova' },
      { now: LAST_SPEECH_SECOND, warn: () => {} },
    );

    expect(settled).toEqual({ provider: 'openai-tts', model, voice: 'nova' });
  });

  it.each(Object.keys(OPENAI_ENDING_SPEECH_MODELS))('moves %s to the Realtime provider from 6 January 2027', (model) => {
    const settled = settleOpenAIVoice(
      { provider: 'openai', model, voice: 'alloy' },
      { now: SPEECH_END, warn: () => {} },
    );

    expect(settled).toEqual({ provider: 'openai-realtime', model: 'gpt-realtime-2.1-mini', voice: 'alloy' });
  });

  it('settles the provider name openai-tts the same way', () => {
    const saved = { provider: 'openai-tts', model: 'tts-1', voice: 'echo' };

    expect(settleOpenAIVoice(saved, { now: LAST_SPEECH_SECOND, warn: () => {} }))
      .toEqual({ provider: 'openai-tts', model: 'tts-1', voice: 'echo' });
    expect(settleOpenAIVoice(saved, { now: SPEECH_END, warn: () => {} }))
      .toEqual({ provider: 'openai-realtime', model: 'gpt-realtime-2.1-mini', voice: 'echo' });
  });

  it.each([
    ['nova', 'marin'],
    ['onyx', 'cedar'],
    ['fable', 'ballad'],
    ['Nova', 'marin'],
    ['shimmer', 'shimmer'],
  ])('reads the voice %s as %s once the model has ended', (saved, spoken) => {
    const settled = settleOpenAIVoice(
      { provider: 'openai', model: 'tts-1', voice: saved },
      { now: SPEECH_END, warn: () => {} },
    );

    expect(settled.voice).toBe(spoken);
  });

  it('keeps a voice the Realtime API lacks while the saved model runs', () => {
    const settled = settleOpenAIVoice(
      { provider: 'openai', model: 'tts-1-hd', voice: 'onyx' },
      { now: LAST_SPEECH_SECOND, warn: () => {} },
    );

    expect(settled.voice).toBe('onyx');
  });

  it.each([LAST_SPEECH_SECOND, SPEECH_END])('resolves a setting with no model to the Realtime provider (%s)', (now) => {
    const warn = vi.fn();

    expect(settleOpenAIVoice({ provider: 'openai', voice: 'fable' }, { now, warn }))
      .toEqual({ provider: 'openai-realtime', model: 'gpt-realtime-2.1-mini', voice: 'ballad' });
    expect(settleOpenAIVoice({ provider: 'openai-tts', model: '  ' }, { now, warn }))
      .toEqual({ provider: 'openai-realtime', model: 'gpt-realtime-2.1-mini', voice: undefined });
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([LAST_SPEECH_SECOND, SPEECH_END])('uses a model that is not on the list as saved (%s)', (now) => {
    const warn = vi.fn();

    expect(settleOpenAIVoice({ provider: 'openai', model: 'kokoro', voice: 'nova' }, { now, warn }))
      .toEqual({ provider: 'openai-tts', model: 'kokoro', voice: 'nova' });
    expect(warn).not.toHaveBeenCalled();
  });

  it('keeps a setting that names the Realtime provider, and gives it a model and a Realtime voice', () => {
    const warn = vi.fn();

    expect(settleOpenAIVoice({ provider: 'openai-realtime', model: 'gpt-realtime-2.1', voice: 'cedar' }, { now: LAST_SPEECH_SECOND, warn }))
      .toEqual({ provider: 'openai-realtime', model: 'gpt-realtime-2.1', voice: 'cedar' });
    expect(settleOpenAIVoice({ provider: 'openai-realtime', voice: 'nova' }, { now: LAST_SPEECH_SECOND, warn }))
      .toEqual({ provider: 'openai-realtime', model: 'gpt-realtime-2.1-mini', voice: 'marin' });
    expect(settleOpenAIVoice({ provider: 'openai-realtime', model: 'tts-1' }, { now: LAST_SPEECH_SECOND, warn }).model)
      .toBe('gpt-realtime-2.1-mini');
    expect(warn).not.toHaveBeenCalled();
  });

  it('returns another vendor\'s setting as given on both sides of the day', () => {
    const saved = { provider: 'elevenlabs', model: 'eleven_turbo_v2_5', voice: 'nova' };

    expect(settleOpenAIVoice(saved, { now: LAST_SPEECH_SECOND })).toEqual(saved);
    expect(settleOpenAIVoice(saved, { now: SPEECH_END })).toEqual(saved);
    expect(settleOpenAIVoice({}, { now: SPEECH_END })).toEqual({});
  });

  it('warns once per process before the day, with the day and the replacement', () => {
    const warn = vi.fn();
    const saved = { provider: 'openai', model: 'tts-1', voice: 'nova' };

    settleOpenAIVoice(saved, { now: LAST_SPEECH_SECOND, warn, namedBy: 'voiceModel' });
    settleOpenAIVoice(saved, { now: LAST_SPEECH_SECOND, warn, namedBy: 'voiceModel' });
    settleOpenAIVoice(saved, { now: new Date('2026-12-25T00:00:00Z'), warn, namedBy: 'voiceModel' });

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      'OpenAI removes the speech model tts-1 (set by voiceModel) on 6 January 2027. ' +
        'From that day wunderland speaks through openai-realtime (gpt-realtime-2.1-mini). ' +
        'Run "wunderland setup" to save the new voice settings.',
    );
  });

  it('says once per process, from the day, that the model ended and which voice speaks', () => {
    const warn = vi.fn();
    const saved = { provider: 'openai', model: 'tts-1', voice: 'nova' };

    settleOpenAIVoice(saved, { now: SPEECH_END, warn });
    settleOpenAIVoice(saved, { now: new Date('2027-03-01T12:00:00Z'), warn });

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      'OpenAI removed the speech model tts-1 on 6 January 2027. ' +
        'wunderland speaks through openai-realtime (gpt-realtime-2.1-mini). ' +
        'The Realtime API has no voice nova; marin speaks in its place. ' +
        'Run "wunderland setup" to save the new voice settings.',
    );
  });

  it('maps only the three voices the Realtime API lacks', () => {
    expect(OPENAI_REALTIME_VOICES).toEqual(['marin', 'cedar', 'alloy', 'ash', 'ballad', 'coral', 'echo', 'sage', 'shimmer', 'verse']);
    expect(OPENAI_REALTIME_VOICES.map((voice) => toOpenAIRealtimeVoice(voice))).toEqual([...OPENAI_REALTIME_VOICES]);
    expect(toOpenAIRealtimeVoice(undefined)).toBeUndefined();
    expect(toOpenAIRealtimeVoice('  ')).toBeUndefined();
  });
});

describe('a saved speech-to-text model', () => {
  it.each([
    ['whisper-1', LAST_TRANSCRIPTION_SECOND, TRANSCRIPTION_END],
    ['gpt-4o-transcribe', LAST_TRANSCRIPTION_SECOND, TRANSCRIPTION_END],
    ['gpt-4o-mini-transcribe', LAST_TRANSCRIPTION_SECOND, TRANSCRIPTION_END],
    ['gpt-4o-mini-transcribe-2025-12-15', LAST_TRANSCRIPTION_SECOND, TRANSCRIPTION_END],
    ['gpt-4o-transcribe-diarize', LAST_TRANSCRIPTION_SECOND, TRANSCRIPTION_END],
    ['gpt-4o-mini-transcribe-2025-03-20', new Date('2027-01-19T23:59:59Z'), new Date('2027-01-20T00:00:00Z')],
  ])('%s is sent as saved until its day and gpt-transcribe from it', (model, before, from) => {
    expect(settleOpenAITranscriptionModel(model, { now: before, warn: () => {} })).toBe(model);
    expect(settleOpenAITranscriptionModel(model, { now: from, warn: () => {} })).toBe('gpt-transcribe');
  });

  it('leaves the choice to the runtime when no model is named, until 26 February 2027', () => {
    const warn = vi.fn();

    expect(settleOpenAITranscriptionModel(undefined, { now: LAST_TRANSCRIPTION_SECOND, warn })).toBeUndefined();
    expect(settleOpenAITranscriptionModel('  ', { now: LAST_TRANSCRIPTION_SECOND, warn })).toBeUndefined();
    expect(settleOpenAITranscriptionModel(undefined, { now: TRANSCRIPTION_END, warn })).toBe('gpt-transcribe');
    expect(warn).not.toHaveBeenCalled();
  });

  it.each(['gpt-transcribe', 'base', 'large-v3'])('sends %s, which is not on the list, as saved', (model) => {
    const warn = vi.fn();

    expect(settleOpenAITranscriptionModel(model, { now: LAST_TRANSCRIPTION_SECOND, warn })).toBe(model);
    expect(settleOpenAITranscriptionModel(model, { now: TRANSCRIPTION_END, warn })).toBe(model);
    expect(warn).not.toHaveBeenCalled();
  });

  it('warns once per process before the day, with the day and the replacement', () => {
    const warn = vi.fn();

    settleOpenAITranscriptionModel('whisper-1', { now: LAST_TRANSCRIPTION_SECOND, warn, namedBy: 'sttModel' });
    settleOpenAITranscriptionModel('whisper-1', { now: LAST_TRANSCRIPTION_SECOND, warn, namedBy: 'sttModel' });

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      'OpenAI removes the speech-to-text model whisper-1 (set by sttModel) on 26 February 2027. ' +
        'From that day wunderland sends gpt-transcribe. ' +
        'Run "wunderland setup" to save the new speech-to-text settings.',
    );
  });

  it('says once per process, from the day, that the model ended', () => {
    const warn = vi.fn();

    settleOpenAITranscriptionModel('whisper-1', { now: TRANSCRIPTION_END, warn });
    settleOpenAITranscriptionModel('whisper-1', { now: TRANSCRIPTION_END, warn });

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      'OpenAI removed the speech-to-text model whisper-1 on 26 February 2027. ' +
        'wunderland sends gpt-transcribe. ' +
        'Run "wunderland setup" to save the new speech-to-text settings.',
    );
  });
});

/**
 * OpenAI's guide lists thirteen voices for `/v1/audio/speech` and a smaller
 * set for `tts-1` and `tts-1-hd`
 * (https://developers.openai.com/api/docs/guides/text-to-speech).
 */
describe('the voices of /v1/audio/speech', () => {
  it('holds the nine voices tts-1 and tts-1-hd take', () => {
    expect(OPENAI_SPEECH_ENDPOINT_SMALL_VOICE_SET)
      .toEqual(['alloy', 'ash', 'coral', 'echo', 'fable', 'onyx', 'nova', 'sage', 'shimmer']);
  });

  it.each(['ballad', 'verse', 'marin', 'cedar', 'Marin', ' cedar '])('knows that tts-1 and tts-1-hd lack %s', (voice) => {
    expect(openAISpeechEndpointTakesVoice('tts-1', voice)).toBe(false);
    expect(openAISpeechEndpointTakesVoice('tts-1-hd', voice)).toBe(false);
    // With no model named, a speech runtime may name one of those two by itself.
    expect(openAISpeechEndpointTakesVoice(undefined, voice)).toBe(false);
    expect(openAISpeechEndpointTakesVoice('gpt-4o-mini-tts', voice)).toBe(true);
    expect(openAISpeechEndpointTakesVoice('kokoro', voice)).toBe(true);
  });

  it.each(['nova', 'onyx', 'alloy', 'af_heart', undefined])('takes %s with every model, named or not', (voice) => {
    for (const model of ['tts-1', 'tts-1-hd', 'gpt-4o-mini-tts', 'kokoro', undefined]) {
      expect(openAISpeechEndpointTakesVoice(model, voice)).toBe(true);
    }
  });

  it('sends no voice the saved model lacks before its day, and says so once per process', () => {
    const warn = vi.fn();
    const setting = { provider: 'openai', model: 'tts-1', voice: 'marin' };

    const settled = settleOpenAIVoice(setting, { now: LAST_SPEECH_SECOND, warn });
    settleOpenAIVoice(setting, { now: LAST_SPEECH_SECOND, warn });

    expect(settled).toEqual({ provider: 'openai-tts', model: 'tts-1', voice: undefined });
    expect(warn.mock.calls.map(([line]) => line)).toEqual([
      expect.stringContaining('OpenAI removes the speech model tts-1 on 6 January 2027.'),
      'The speech model tts-1 has no voice marin. wunderland sends no voice with it, ' +
        'so the default voice of the speech runtime speaks. ' +
        'tts-1 takes alloy, ash, coral, echo, fable, onyx, nova, sage, shimmer.',
    ]);
  });

  it('sends marin with a model that takes it, and a voice OpenAI does not list with any model', () => {
    const quiet = { now: LAST_SPEECH_SECOND, warn: () => {} };

    expect(settleOpenAIVoice({ provider: 'openai', model: 'gpt-4o-mini-tts', voice: 'marin' }, quiet).voice).toBe('marin');
    expect(settleOpenAIVoice({ provider: 'openai', model: 'tts-1', voice: 'af_heart' }, quiet).voice).toBe('af_heart');
    expect(settleOpenAIVoice({ provider: 'openai', model: 'kokoro', voice: 'cedar' }, quiet).voice).toBe('cedar');
  });

  it('gives the Realtime provider the voice from the day, when the model has ended', () => {
    expect(settleOpenAIVoice({ provider: 'openai', model: 'tts-1', voice: 'marin' }, { now: SPEECH_END, warn: () => {} }))
      .toEqual({ provider: 'openai-realtime', model: 'gpt-realtime-2.1-mini', voice: 'marin' });
  });
});

describe('a model of /v1/audio/speech', () => {
  it('runs until its day, runs on when it is not on the list, and none is none to send', () => {
    expect(openAISpeechEndpointModelRuns('tts-1', LAST_SPEECH_SECOND)).toBe(true);
    expect(openAISpeechEndpointModelRuns('tts-1', SPEECH_END)).toBe(false);
    expect(openAISpeechEndpointModelRuns('gpt-4o-mini-tts-2025-12-15', SPEECH_END)).toBe(false);
    expect(openAISpeechEndpointModelRuns('kokoro', SPEECH_END)).toBe(true);
    expect(openAISpeechEndpointModelRuns(undefined, LAST_SPEECH_SECOND)).toBe(false);
    expect(openAISpeechEndpointModelRuns('  ', LAST_SPEECH_SECOND)).toBe(false);
  });
});
