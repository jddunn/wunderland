// @ts-nocheck
/**
 * @fileoverview Voice wizard — multi-provider TTS and STT configuration.
 * @module wunderland/cli/wizards/voice-wizard
 */

import * as p from '@clack/prompts';
import type { WizardState } from '../types.js';
import * as fmt from '../ui/format.js';
import { getSpeechProviderEntry } from '../../channels/voice/speech-catalog.js';
import {
  OPENAI_REALTIME_PROVIDER,
  OPENAI_REALTIME_SPEECH_MODEL,
  OPENAI_REALTIME_VOICES,
  OPENAI_TRANSCRIPTION_MODEL,
  OPENAI_TRANSCRIPTION_PROVIDER,
  isOpenAISpeechProvider,
} from '../../platform/config/openai-speech-models.js';

// OpenAI speech runs on the Realtime API: OpenAI removes the models of
// /v1/audio/speech on 6 January 2027 (platform/config/openai-speech-models.ts).
const OPENAI_TTS = getSpeechProviderEntry(OPENAI_REALTIME_PROVIDER);
const ELEVENLABS_TTS = getSpeechProviderEntry('elevenlabs');
const PIPER_TTS = getSpeechProviderEntry('piper');
const OPENAI_WHISPER = getSpeechProviderEntry(OPENAI_TRANSCRIPTION_PROVIDER);
const DEEPGRAM_STT = getSpeechProviderEntry('deepgram');
const WHISPER_LOCAL = getSpeechProviderEntry('whisper-local');

/** The voices of the Realtime API, as the choices of a voice prompt. */
export const OPENAI_REALTIME_VOICE_OPTIONS = OPENAI_REALTIME_VOICES.map((voice) => ({
  value: voice,
  label: voice.charAt(0).toUpperCase() + voice.slice(1),
}));

/** What setup saves for an OpenAI voice: the Realtime provider, its model and the chosen voice. */
export function openAIVoiceSetting(apiKey: string | undefined, voice: string): NonNullable<WizardState['voice']> {
  return {
    provider: OPENAI_REALTIME_PROVIDER,
    apiKey,
    model: OPENAI_REALTIME_SPEECH_MODEL,
    voice,
  };
}

/** What setup saves for OpenAI speech-to-text. */
export function openAITranscriptionSetting(): NonNullable<WizardState['stt']> {
  return { provider: OPENAI_TRANSCRIPTION_PROVIDER, model: OPENAI_TRANSCRIPTION_MODEL };
}

// ── TTS Provider Setup ──

async function configureTtsProvider(state: WizardState): Promise<void> {
  const ttsChoice = await p.select({
    message: 'Select a TTS (Text-to-Speech) provider:',
    options: [
      {
        value: 'openai',
        label: OPENAI_TTS.label,
        hint: `${OPENAI_REALTIME_SPEECH_MODEL}, ${OPENAI_REALTIME_VOICES.length} voices`,
      },
      { value: 'elevenlabs', label: ELEVENLABS_TTS.label, hint: 'turbo v2.5, voice cloning' },
      { value: 'piper', label: PIPER_TTS.label, hint: 'free, offline, ONNX models' },
      { value: 'skip', label: 'Skip TTS setup' },
    ],
  });

  if (p.isCancel(ttsChoice) || ttsChoice === 'skip') return;

  if (ttsChoice === 'openai') {
    const existing = process.env['OPENAI_API_KEY'];
    let apiKey: string;

    if (existing) {
      fmt.ok('OpenAI API Key: already set in environment');
      apiKey = existing;
    } else {
      const keyInput = await p.password({
        message: 'OpenAI API Key:',
        validate: (val: string) => {
          if (!val.trim()) return 'API key is required';
          return undefined;
        },
      });
      if (p.isCancel(keyInput)) return;
      apiKey = keyInput as string;
      fmt.note('Get one at: https://platform.openai.com/api-keys');
    }

    const voice = await p.select({
      message: 'Default voice:',
      options: OPENAI_REALTIME_VOICE_OPTIONS,
    });
    if (p.isCancel(voice)) return;

    state.voice = openAIVoiceSetting(apiKey, voice as string);
  }

  if (ttsChoice === 'elevenlabs') {
    const existing = process.env['ELEVENLABS_API_KEY'];
    let apiKey: string;

    if (existing) {
      fmt.ok('ElevenLabs API Key: already set in environment');
      apiKey = existing;
    } else {
      const keyInput = await p.password({
        message: 'ElevenLabs API Key:',
        validate: (val: string) => {
          if (!val.trim()) return 'API key is required';
          return undefined;
        },
      });
      if (p.isCancel(keyInput)) return;
      apiKey = keyInput as string;
      fmt.note('Get one at: https://elevenlabs.io/docs/api-reference/authentication');
    }

    const model = await p.select({
      message: 'Voice model:',
      options: [
        { value: 'eleven_turbo_v2_5', label: 'Turbo v2.5', hint: 'fast, recommended' },
        { value: 'eleven_multilingual_v2', label: 'Multilingual v2', hint: '29 languages' },
        { value: 'eleven_monolingual_v1', label: 'Monolingual v1', hint: 'English only' },
      ],
    });
    if (p.isCancel(model)) return;

    state.voice = {
      provider: 'elevenlabs',
      apiKey,
      model: model as string,
    };
  }

  if (ttsChoice === 'piper') {
    fmt.note(
      'Piper runs locally - no API key required.\n' +
      '    Install: https://github.com/rhasspy/piper\n' +
      '    Ensure the `piper` binary is on your PATH.',
    );

    const voiceModel = await p.select({
      message: 'Piper voice model:',
      options: [
        { value: 'en_US-lessac-medium', label: 'Lessac (Medium)', hint: 'US English, recommended' },
        { value: 'en_US-amy-medium', label: 'Amy (Medium)', hint: 'US English, female' },
        { value: 'en_GB-alan-medium', label: 'Alan (Medium)', hint: 'British English, male' },
      ],
    });
    if (p.isCancel(voiceModel)) return;

    state.voice = {
      provider: 'piper',
      model: voiceModel as string,
    };
  }
}

// ── STT Provider Setup ──

async function configureSttProvider(state: WizardState): Promise<void> {
  const sttChoice = await p.select({
    message: 'Select an STT (Speech-to-Text) provider:',
    options: [
      { value: 'openai', label: OPENAI_WHISPER.label, hint: `${OPENAI_TRANSCRIPTION_MODEL}, recorded audio` },
      { value: 'deepgram', label: DEEPGRAM_STT.label, hint: 'real-time streaming, nova-2' },
      { value: 'whisper-local', label: WHISPER_LOCAL.label, hint: 'free, offline' },
      { value: 'skip', label: 'Skip STT setup' },
    ],
  });

  if (p.isCancel(sttChoice) || sttChoice === 'skip') return;

  if (sttChoice === 'openai') {
    const existing = process.env['OPENAI_API_KEY'];
    if (existing || isOpenAISpeechProvider(state.voice?.provider)) {
      fmt.ok('OpenAI API Key: already configured');
    } else {
      const keyInput = await p.password({
        message: 'OpenAI API Key:',
        validate: (val: string) => {
          if (!val.trim()) return 'API key is required';
          return undefined;
        },
      });
      if (p.isCancel(keyInput)) return;
    }

    state.stt = openAITranscriptionSetting();
  }

  if (sttChoice === 'deepgram') {
    const existing = process.env['DEEPGRAM_API_KEY'];
    let apiKey: string;

    if (existing) {
      fmt.ok('Deepgram API Key: already set in environment');
      apiKey = existing;
    } else {
      const keyInput = await p.password({
        message: 'Deepgram API Key:',
        validate: (val: string) => {
          if (!val.trim()) return 'API key is required';
          return undefined;
        },
      });
      if (p.isCancel(keyInput)) return;
      apiKey = keyInput as string;
      fmt.note('Get one at: https://console.deepgram.com/');
    }

    state.stt = { provider: 'deepgram', apiKey, model: 'nova-2' };
  }

  if (sttChoice === 'whisper-local') {
    fmt.note(
      'Whisper.cpp runs locally - no API key required.\n' +
      '    Install: https://github.com/ggerganov/whisper.cpp\n' +
      '    Ensure the `whisper` binary is on your PATH.',
    );

    const model = await p.select({
      message: 'Whisper model size:',
      options: [
        { value: 'base', label: 'Base', hint: '~150MB, fast, decent accuracy' },
        { value: 'small', label: 'Small', hint: '~500MB, good balance' },
        { value: 'medium', label: 'Medium', hint: '~1.5GB, better accuracy' },
        { value: 'large-v3', label: 'Large v3', hint: '~3GB, best accuracy' },
      ],
    });
    if (p.isCancel(model)) return;

    state.stt = { provider: 'whisper-local', model: model as string };
  }
}

// ── Main Wizard Entry ──

export async function runVoiceWizard(state: WizardState): Promise<void> {
  const wantVoice = await p.confirm({
    message: 'Configure voice synthesis (TTS) and transcription (STT)?',
    initialValue: false,
  });

  if (p.isCancel(wantVoice) || !wantVoice) return;

  await configureTtsProvider(state);
  await configureSttProvider(state);
}
