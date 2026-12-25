// @ts-nocheck
/**
 * What `wunderland setup` saves for voice, against scripted prompts: the
 * QuickStart voice step and the Advanced voice wizard, through the real
 * `runSetupWizard` down to the settings it writes and the keys it stores.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const script = vi.hoisted(() => ({
  /** Answers by a part of the prompt's message. A prompt with no answer takes its fallback. */
  answers: {} as Record<string, unknown>,
  /** Every prompt asked, in order. */
  asked: [] as Array<{ kind: string; message: string; options?: Array<{ value: string; label?: string; hint?: string }> }>,
  /** What the LLM step leaves in the wizard state. */
  llm: { provider: 'openai', model: 'gpt-6-luna', apiKeys: {} as Record<string, string> },
}));

vi.mock('@clack/prompts', () => {
  const prompt = (kind: string, fallback: (opts: any) => unknown) => async (opts: any) => {
    script.asked.push({ kind, message: opts.message, options: opts.options });
    const key = Object.keys(script.answers).find((part) => opts.message.includes(part));
    return key ? script.answers[key] : fallback(opts);
  };
  return {
    select: prompt('select', (opts) => opts.options[0].value),
    confirm: prompt('confirm', () => false),
    text: prompt('text', (opts) => opts.defaultValue ?? ''),
    password: prompt('password', () => 'sk-typed'),
    multiselect: prompt('multiselect', () => []),
    isCancel: () => false,
    cancel: () => {},
  };
});

vi.mock('../api-keys-wizard.js', () => ({
  runApiKeysWizard: vi.fn(async (state: any) => {
    state.llmProvider = script.llm.provider;
    state.llmModel = script.llm.model;
    Object.assign(state.apiKeys, script.llm.apiKeys);
  }),
}));
vi.mock('../channels-wizard.js', () => ({ runChannelsWizard: vi.fn(async () => {}) }));
vi.mock('../personality-wizard.js', () => ({ runPersonalityWizard: vi.fn(async () => {}) }));
vi.mock('../extensions-wizard.js', () => ({ runExtensionsWizard: vi.fn(async () => {}) }));
vi.mock('../../ollama/ollama-manager.js', () => ({
  autoConfigureOllama: vi.fn(),
  pullModel: vi.fn(),
}));
vi.mock('../../config/config-manager.js', () => ({
  updateConfig: vi.fn(async (updates: unknown) => updates),
}));
vi.mock('../../config/env-manager.js', () => ({
  mergeEnv: vi.fn(async () => {}),
}));

import { updateConfig } from '../../config/config-manager.js';
import { mergeEnv } from '../../config/env-manager.js';
import { runSetupWizard } from '../setup-wizard.js';
import {
  OPENAI_ENDING_SPEECH_MODELS,
  OPENAI_ENDING_TRANSCRIPTION_MODELS,
  OPENAI_REALTIME_VOICES,
} from '../../../platform/config/openai-speech-models.js';

const globals: any = { yes: true, dryRun: false, config: undefined };
const KEY_VARIABLES = ['OPENAI_API_KEY', 'ELEVENLABS_API_KEY'];
const ENDING_MODELS = [...Object.keys(OPENAI_ENDING_SPEECH_MODELS), ...Object.keys(OPENAI_ENDING_TRANSCRIPTION_MODELS)];

let outer: Record<string, string | undefined>;
let log: ReturnType<typeof vi.spyOn>;

/** The settings the wizard wrote, and the keys it stored. */
function written(): { config: Record<string, unknown>; env: Record<string, string> } {
  expect(updateConfig).toHaveBeenCalledTimes(1);
  expect(mergeEnv).toHaveBeenCalledTimes(1);
  return {
    config: vi.mocked(updateConfig).mock.calls[0][0] as Record<string, unknown>,
    env: vi.mocked(mergeEnv).mock.calls[0][0] as Record<string, string>,
  };
}

function optionsOf(messagePart: string): string[] {
  const asked = script.asked.find((prompt) => prompt.message.includes(messagePart));
  expect(asked, `a prompt with "${messagePart}"`).toBeDefined();
  return (asked?.options ?? []).map((option) => option.value);
}

/** Every word of every prompt the wizard showed: messages, option values, labels and hints. */
function everythingShown(): string {
  return script.asked
    .flatMap((prompt) => [
      prompt.message,
      ...(prompt.options ?? []).flatMap((option) => [option.value, option.label ?? '', option.hint ?? '']),
    ])
    .join('\n');
}

beforeEach(() => {
  // The wizards read the keys of the machine they run on.
  outer = {};
  for (const name of KEY_VARIABLES) {
    outer[name] = process.env[name];
    delete process.env[name];
  }
  script.answers = {};
  script.asked.length = 0;
  script.llm = { provider: 'openai', model: 'gpt-6-luna', apiKeys: { OPENAI_API_KEY: 'sk-llm' } };
  vi.mocked(updateConfig).mockClear();
  vi.mocked(mergeEnv).mockClear();
  log = vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  log.mockRestore();
  for (const name of KEY_VARIABLES) {
    if (outer[name] === undefined) delete process.env[name];
    else process.env[name] = outer[name];
  }
});

describe('wunderland setup, QuickStart voice step', () => {
  it('saves the Realtime provider, its model, a Realtime voice and gpt-transcribe for the OpenAI key already entered', async () => {
    script.answers = {
      'How would you like to get started?': 'quickstart',
      'Enable voice capabilities': 'openai-auto',
      'Choose a default voice': 'cedar',
    };

    await runSetupWizard(globals);

    expect(written().config).toMatchObject({
      voiceProvider: 'openai-realtime',
      voiceModel: 'gpt-realtime-2.1-mini',
      voiceVoice: 'cedar',
      sttProvider: 'openai-whisper',
      sttModel: 'gpt-transcribe',
    });
    expect(written().env).toMatchObject({ OPENAI_API_KEY: 'sk-llm' });
    expect(optionsOf('Choose a default voice')).toEqual([...OPENAI_REALTIME_VOICES]);
  });

  it('saves the same settings and stores the key when the OpenAI key is typed in the voice step', async () => {
    script.llm = { provider: 'anthropic', model: 'claude-sonnet-5-5', apiKeys: {} };
    script.answers = {
      'How would you like to get started?': 'quickstart',
      'Enable voice capabilities': 'openai-new',
      'OpenAI API Key': 'sk-voice',
      'Choose a default voice': 'marin',
    };

    await runSetupWizard(globals);

    expect(written().config).toMatchObject({
      voiceProvider: 'openai-realtime',
      voiceModel: 'gpt-realtime-2.1-mini',
      voiceVoice: 'marin',
      sttProvider: 'openai-whisper',
      sttModel: 'gpt-transcribe',
    });
    expect(written().env).toMatchObject({ OPENAI_API_KEY: 'sk-voice' });
    expect(optionsOf('Choose a default voice')).toEqual([...OPENAI_REALTIME_VOICES]);
  });

  it('saves gpt-transcribe beside an ElevenLabs voice when an OpenAI key is there', async () => {
    script.answers = {
      'How would you like to get started?': 'quickstart',
      'Enable voice capabilities': 'elevenlabs',
      'ElevenLabs API Key': 'sk-eleven',
    };

    await runSetupWizard(globals);

    expect(written().config).toMatchObject({
      voiceProvider: 'elevenlabs',
      sttProvider: 'openai-whisper',
      sttModel: 'gpt-transcribe',
    });
    expect(written().env).toMatchObject({ ELEVENLABS_API_KEY: 'sk-eleven' });
  });

  it('shows no ending model in any prompt', async () => {
    script.answers = {
      'How would you like to get started?': 'quickstart',
      'Enable voice capabilities': 'openai-auto',
    };

    await runSetupWizard(globals);

    const shown = everythingShown();
    expect(shown).toContain('Enable voice capabilities');
    for (const model of ENDING_MODELS) expect(shown).not.toContain(model);
    expect(shown).not.toMatch(/newest/i);
  });
});

describe('wunderland setup, Advanced voice wizard', () => {
  const ADVANCED = {
    'How would you like to get started?': 'advanced',
    'Risk threshold': '0.7',
    'Configure voice synthesis': true,
  };

  it('saves the Realtime provider, its model, a Realtime voice and gpt-transcribe, and stores the key typed for it', async () => {
    script.llm = { provider: 'anthropic', model: 'claude-sonnet-5-5', apiKeys: {} };
    script.answers = {
      ...ADVANCED,
      'Select a TTS': 'openai',
      'OpenAI API Key': 'sk-voice',
      'Default voice': 'ballad',
      'Select an STT': 'openai',
    };

    await runSetupWizard(globals);

    expect(written().config).toMatchObject({
      voiceProvider: 'openai-realtime',
      voiceModel: 'gpt-realtime-2.1-mini',
      voiceVoice: 'ballad',
      sttProvider: 'openai-whisper',
      sttModel: 'gpt-transcribe',
    });
    expect(written().env).toMatchObject({ OPENAI_API_KEY: 'sk-voice' });
    expect(optionsOf('Default voice')).toEqual([...OPENAI_REALTIME_VOICES]);
    // The key typed for the voice serves speech-to-text: it is not asked for twice.
    expect(script.asked.filter((prompt) => prompt.message.includes('OpenAI API Key'))).toHaveLength(1);
  });

  it('shows no ending model in any prompt, and asks for no speech model', async () => {
    script.answers = { ...ADVANCED, 'Select a TTS': 'openai', 'Select an STT': 'openai' };

    await runSetupWizard(globals);

    const shown = everythingShown();
    expect(shown).toContain('Select a TTS');
    expect(shown).toContain('Select an STT');
    for (const model of ENDING_MODELS) expect(shown).not.toContain(model);
    expect(shown).not.toMatch(/newest/i);
    expect(script.asked.map((prompt) => prompt.message)).not.toContain('TTS model:');
  });

  it('leaves the other vendors as they were', async () => {
    script.answers = {
      ...ADVANCED,
      'Select a TTS': 'piper',
      'Select an STT': 'whisper-local',
    };

    await runSetupWizard(globals);

    expect(written().config).toMatchObject({
      voiceProvider: 'piper',
      voiceModel: 'en_US-lessac-medium',
      sttProvider: 'whisper-local',
      sttModel: 'base',
    });
  });
});
