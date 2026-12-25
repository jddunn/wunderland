// @ts-nocheck
/**
 * @fileoverview Tests for the speech provider catalog utility functions.
 *
 * Validates three core catalog behaviors:
 * - **Alias normalization**: User-facing provider names (e.g. `'openai'`) are
 *   mapped to the canonical runtime provider IDs (e.g. `'openai-tts'` for TTS,
 *   `'openai-whisper'` for STT).
 * - **Extension env overrides**: The `createSpeechExtensionEnvOverrides` helper
 *   correctly populates both `speech-runtime` and `voice-synthesis` extension
 *   option blocks from provider defaults and environment variables.
 * - **Preferred provider resolution**: `getPreferredRuntimeTtsProviderId` honors
 *   an explicit preference before falling back to env-based provider detection.
 *
 * @module wunderland/__tests__/speech-catalog
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createSpeechExtensionEnvOverrides,
  createSpeechRuntimeEnv,
  getPreferredRuntimeTtsProviderId,
  normalizePreferredSpeechProviderId,
  resolveSpeechSettings,
} from '../channels/voice/speech-catalog.js';
import { resetOpenAISpeechModelWarnings } from '../platform/config/openai-speech-models.js';

describe('speech-catalog', () => {
  it('normalizes provider aliases to runtime provider ids', () => {
    expect(normalizePreferredSpeechProviderId('tts', 'openai')).toBe('openai-tts');
    expect(normalizePreferredSpeechProviderId('stt', 'openai')).toBe('openai-whisper');
    expect(normalizePreferredSpeechProviderId('stt', 'deepgram')).toBe('deepgram');
  });

  it('applies configured provider defaults to speech-runtime overrides', () => {
    const overrides = createSpeechExtensionEnvOverrides({
      providerDefaults: {
        tts: 'elevenlabs',
        stt: 'deepgram',
      },
    });

    expect(overrides['speech-runtime']?.options).toMatchObject({
      preferredTtsProviderId: 'elevenlabs',
      preferredSttProviderId: 'deepgram',
    });
  });

  it('maps provider defaults and env vars into voice-synthesis extension overrides', () => {
    const overrides = createSpeechExtensionEnvOverrides({
      env: {
        OPENAI_API_KEY: 'sk-openai',
        DEEPGRAM_API_KEY: 'dg-test',
        WHISPER_LOCAL_BASE_URL: 'http://127.0.0.1:8080/v1',
      },
      providerDefaults: {
        tts: 'openai',
        stt: 'whisper-local',
      },
    });

    expect(overrides['voice-synthesis']?.options).toMatchObject({
      openaiApiKey: 'sk-openai',
      deepgramApiKey: 'dg-test',
      whisperLocalBaseUrl: 'http://127.0.0.1:8080/v1',
      defaultProvider: 'openai',
      defaultSttProvider: 'whisper-local',
    });
  });

  it('honors preferred TTS provider before env fallback order', () => {
    expect(
      getPreferredRuntimeTtsProviderId(
        {
          OPENAI_API_KEY: 'sk-openai',
          ELEVENLABS_API_KEY: 'sk-elevenlabs',
        },
        'elevenlabs',
      ),
    ).toBe('elevenlabs');
  });
});

/**
 * The settings `wunderland setup` saves, on their way to the speech runtime.
 * Every case passes its own clock: OpenAI removes the models of
 * `/v1/audio/speech` on 6 January 2027 and `whisper-1` on 26 February 2027.
 */
describe('saved speech settings', () => {
  const BEFORE_SPEECH_END = new Date('2027-01-05T12:00:00Z');
  const SPEECH_END = new Date('2027-01-06T00:00:00Z');
  const TRANSCRIPTION_END = new Date('2027-02-26T00:00:00Z');
  const KEY = { OPENAI_API_KEY: 'sk-openai' };
  const SAVED_BY_AN_EARLIER_SETUP = {
    voiceProvider: 'openai',
    voiceModel: 'tts-1-hd',
    voiceVoice: 'onyx',
    sttProvider: 'openai-whisper',
    sttModel: 'whisper-1',
  };
  const SAVED_BY_SETUP = {
    voiceProvider: 'openai-realtime',
    voiceModel: 'gpt-realtime-2.1-mini',
    voiceVoice: 'cedar',
    sttProvider: 'openai-whisper',
    sttModel: 'gpt-transcribe',
  };

  beforeEach(() => {
    resetOpenAISpeechModelWarnings();
  });

  it('reach the speech-runtime options as saved before 6 January 2027, with one line for each ending model', () => {
    const warn = vi.fn();
    const source = { env: KEY, saved: SAVED_BY_AN_EARLIER_SETUP, now: BEFORE_SPEECH_END, warn };

    const options = createSpeechExtensionEnvOverrides(source)['speech-runtime'].options;
    createSpeechExtensionEnvOverrides(source);

    expect(options).toMatchObject({
      openAITtsModel: 'tts-1-hd',
      openAITtsVoice: 'onyx',
      openAIWhisperModel: 'whisper-1',
      preferredTtsProviderId: 'openai-tts',
      preferredSttProviderId: 'openai-whisper',
    });
    expect(warn.mock.calls.map(([line]) => line)).toEqual([
      expect.stringContaining('tts-1-hd (set by voiceModel) on 6 January 2027'),
      expect.stringContaining('whisper-1 (set by sttModel) on 26 February 2027'),
    ]);
  });

  it('prefer the Realtime provider and name no speech model from 6 January 2027', () => {
    const options = createSpeechExtensionEnvOverrides({
      env: KEY,
      saved: SAVED_BY_AN_EARLIER_SETUP,
      now: SPEECH_END,
      warn: () => {},
    })['speech-runtime'].options;

    expect(options.preferredTtsProviderId).toBe('openai-realtime');
    expect(options.openAITtsModel).toBeUndefined();
    expect(options.openAIWhisperModel).toBe('whisper-1');
  });

  it('send gpt-transcribe from 26 February 2027, saved model or none', () => {
    const settle = { env: KEY, now: TRANSCRIPTION_END, warn: () => {} };

    expect(createSpeechExtensionEnvOverrides({ ...settle, saved: SAVED_BY_AN_EARLIER_SETUP })['speech-runtime'].options.openAIWhisperModel)
      .toBe('gpt-transcribe');
    expect(createSpeechExtensionEnvOverrides(settle)['speech-runtime'].options.openAIWhisperModel)
      .toBe('gpt-transcribe');
    expect(createSpeechExtensionEnvOverrides({ ...settle, now: BEFORE_SPEECH_END })['speech-runtime'].options.openAIWhisperModel)
      .toBeUndefined();
  });

  it('give way to the environment, which is settled by the same rule', () => {
    const env = { ...KEY, OPENAI_TTS_DEFAULT_MODEL: 'tts-1', OPENAI_TTS_DEFAULT_VOICE: 'echo', WHISPER_MODEL_DEFAULT: 'gpt-transcribe' };
    const warn = vi.fn();

    const before = createSpeechExtensionEnvOverrides({ env, saved: SAVED_BY_AN_EARLIER_SETUP, now: BEFORE_SPEECH_END, warn })['speech-runtime'].options;
    const from = createSpeechExtensionEnvOverrides({ env, saved: SAVED_BY_AN_EARLIER_SETUP, now: SPEECH_END, warn: () => {} })['speech-runtime'].options;

    expect(before).toMatchObject({ openAITtsModel: 'tts-1', openAITtsVoice: 'echo', openAIWhisperModel: 'gpt-transcribe' });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('tts-1 (set by OPENAI_TTS_DEFAULT_MODEL) on 6 January 2027'));
    expect(from.openAITtsModel).toBeUndefined();
    expect(from.preferredTtsProviderId).toBe('openai-realtime');
  });

  it('keep a model that is not on the list on both sides of the day', () => {
    const saved = { voiceProvider: 'openai-tts', voiceModel: 'kokoro', voiceVoice: 'af_heart' };

    for (const now of [BEFORE_SPEECH_END, SPEECH_END]) {
      expect(createSpeechExtensionEnvOverrides({ env: KEY, saved, now, warn: () => {} })['speech-runtime'].options)
        .toMatchObject({ openAITtsModel: 'kokoro', openAITtsVoice: 'af_heart', preferredTtsProviderId: 'openai-tts' });
    }
  });

  it('stand behind providerDefaults, and leave the voice-synthesis tools to it', () => {
    const overrides = createSpeechExtensionEnvOverrides({
      env: KEY,
      providerDefaults: { tts: 'elevenlabs', stt: 'deepgram' },
      saved: SAVED_BY_SETUP,
      now: BEFORE_SPEECH_END,
      warn: () => {},
    });
    const savedOnly = createSpeechExtensionEnvOverrides({ env: KEY, saved: SAVED_BY_SETUP, now: BEFORE_SPEECH_END, warn: () => {} });

    expect(overrides['speech-runtime'].options).toMatchObject({ preferredTtsProviderId: 'elevenlabs', preferredSttProviderId: 'deepgram' });
    expect(overrides['voice-synthesis'].options).toMatchObject({ defaultProvider: 'elevenlabs', defaultSttProvider: 'deepgram' });
    expect(savedOnly['speech-runtime'].options).toMatchObject({ preferredTtsProviderId: 'openai-realtime', preferredSttProviderId: 'openai-whisper' });
    expect(savedOnly['voice-synthesis'].options.defaultProvider).toBeUndefined();
    expect(savedOnly['voice-synthesis'].options.defaultSttProvider).toBeUndefined();
  });

  it('name the voice-synthesis tools their OpenAI provider when providerDefaults asks for the Realtime one', () => {
    const overrides = createSpeechExtensionEnvOverrides({ env: KEY, providerDefaults: { tts: 'openai-realtime' }, now: BEFORE_SPEECH_END });

    expect(overrides['voice-synthesis'].options.defaultProvider).toBe('openai');
    expect(overrides['speech-runtime'].options.preferredTtsProviderId).toBe('openai-realtime');
  });

  it('of another vendor are not read', () => {
    const options = createSpeechExtensionEnvOverrides({
      env: KEY,
      saved: { voiceProvider: 'elevenlabs', voiceModel: 'eleven_turbo_v2_5', sttProvider: 'deepgram', sttModel: 'nova-2' },
      now: BEFORE_SPEECH_END,
      warn: () => {},
    })['speech-runtime'].options;

    expect(options.preferredTtsProviderId).toBeUndefined();
    expect(options.preferredSttProviderId).toBeUndefined();
    expect(options.openAITtsModel).toBeUndefined();
    expect(options.openAIWhisperModel).toBeUndefined();
  });

  it('reach the speech runtime of `wunderland voice test` through the variables it reads', () => {
    const speech = resolveSpeechSettings({ env: KEY, saved: SAVED_BY_SETUP, now: BEFORE_SPEECH_END, warn: () => {} });
    const env = createSpeechRuntimeEnv(KEY, speech);

    expect(speech.runtimeTtsProviderId).toBe('openai-realtime');
    expect(env).toMatchObject({
      OPENAI_API_KEY: 'sk-openai',
      OPENAI_REALTIME_TTS_MODEL: 'gpt-realtime-2.1-mini',
      OPENAI_TTS_DEFAULT_VOICE: 'cedar',
      WHISPER_MODEL_DEFAULT: 'gpt-transcribe',
    });
    expect(env.OPENAI_TTS_DEFAULT_MODEL).toBeUndefined();
  });

  it('of an earlier setup speak on the saved model until the day, and on the Realtime provider with a Realtime voice from it', () => {
    const saved = { voiceProvider: 'openai', voiceModel: 'tts-1', voiceVoice: 'nova' };
    const env = { ...KEY, OPENAI_TTS_DEFAULT_MODEL: 'tts-1' };

    const before = resolveSpeechSettings({ env: KEY, saved, now: BEFORE_SPEECH_END, warn: () => {} });
    const from = resolveSpeechSettings({ env, saved, now: SPEECH_END, warn: () => {} });

    expect(before.runtimeTtsProviderId).toBe('openai-tts');
    expect(createSpeechRuntimeEnv(KEY, before)).toMatchObject({ OPENAI_TTS_DEFAULT_MODEL: 'tts-1', OPENAI_TTS_DEFAULT_VOICE: 'nova' });
    expect(createSpeechRuntimeEnv(KEY, before)).not.toHaveProperty('OPENAI_REALTIME_TTS_MODEL');

    expect(from.runtimeTtsProviderId).toBe('openai-realtime');
    expect(createSpeechRuntimeEnv(env, from)).toMatchObject({ OPENAI_REALTIME_TTS_MODEL: 'gpt-realtime-2.1-mini', OPENAI_TTS_DEFAULT_VOICE: 'marin' });
    expect(createSpeechRuntimeEnv(env, from).OPENAI_TTS_DEFAULT_MODEL).toBeUndefined();
  });

  it('let OPENAI_REALTIME_TTS_MODEL name the Realtime model', () => {
    const env = { ...KEY, OPENAI_REALTIME_TTS_MODEL: 'gpt-realtime-2.1' };

    expect(resolveSpeechSettings({ env, saved: SAVED_BY_SETUP, now: BEFORE_SPEECH_END }).openAIRealtimeModel).toBe('gpt-realtime-2.1');
    expect(resolveSpeechSettings({ env, now: SPEECH_END }).openAIRealtimeModel).toBe('gpt-realtime-2.1');
  });

  it('are not needed: an OpenAI key alone speaks through the Realtime provider, and a named speech model through /v1/audio/speech until its day', () => {
    const named = { ...KEY, OPENAI_TTS_DEFAULT_MODEL: 'gpt-4o-mini-tts' };
    const settle = (now: Date) => ({ now, warn: () => {} });

    expect(getPreferredRuntimeTtsProviderId(KEY, undefined, settle(BEFORE_SPEECH_END))).toBe('openai-realtime');
    expect(getPreferredRuntimeTtsProviderId(KEY, 'openai', settle(BEFORE_SPEECH_END))).toBe('openai-realtime');
    expect(getPreferredRuntimeTtsProviderId(named, undefined, settle(BEFORE_SPEECH_END))).toBe('openai-tts');
    expect(getPreferredRuntimeTtsProviderId(named, 'openai', settle(SPEECH_END))).toBe('openai-realtime');
    expect(getPreferredRuntimeTtsProviderId({ ELEVENLABS_API_KEY: 'sk-elevenlabs' }, undefined, settle(SPEECH_END))).toBe('elevenlabs');
    expect(getPreferredRuntimeTtsProviderId({}, undefined, settle(SPEECH_END))).toBeUndefined();
  });
});
