// @ts-nocheck
/**
 * `wunderland voice test` against a stub of the speech runtime: which provider
 * it asks for and which variables the runtime is built from, for the settings
 * `wunderland setup` saves and for the ones an earlier setup saved, on both
 * sides of 6 January 2027.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import chalk from 'chalk';

const stub = vi.hoisted(() => ({
  /** The provider ids the stub runtime has registered. */
  registered: new Set<string>(),
  /** One entry per runtime built: the environment it was built from, and its session calls. */
  runtimes: [] as Array<{ env: Record<string, string | undefined>; sessions: Array<{ ttsProviderId?: string }> }>,
}));

vi.mock('../config/env-manager.js', () => ({
  loadEnv: vi.fn().mockResolvedValue({}),
}));

vi.mock('../config/config-manager.js', () => ({
  loadConfig: vi.fn().mockResolvedValue({}),
}));

vi.mock('../config/secrets.js', () => ({
  checkEnvSecrets: vi.fn().mockReturnValue([]),
}));

vi.mock('node:fs/promises', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs/promises')>()),
  writeFile: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@framers/agentos/speech', () => {
  const entries = [
    { id: 'openai-tts', kind: 'tts', label: 'OpenAI TTS', envVars: ['OPENAI_API_KEY'], local: false },
    { id: 'openai-realtime', kind: 'tts', label: 'OpenAI Realtime TTS', envVars: ['OPENAI_API_KEY'], local: false },
    { id: 'elevenlabs', kind: 'tts', label: 'ElevenLabs', envVars: ['ELEVENLABS_API_KEY'], local: false },
    { id: 'openai-whisper', kind: 'stt', label: 'OpenAI Whisper', envVars: ['OPENAI_API_KEY'], local: false },
  ];
  return {
    getSpeechProviderCatalog: (kind?: string) => (kind ? entries.filter((entry) => entry.kind === kind) : entries),
    findSpeechProviderCatalogEntry: (id: string) => entries.find((entry) => entry.id === id),
    createSpeechRuntimeFromEnv: (env: Record<string, string | undefined>) => {
      const built = { env, sessions: [] as Array<{ ttsProviderId?: string }> };
      stub.runtimes.push(built);
      return {
        getProvider: (id: string) => (stub.registered.has(id) ? { id } : undefined),
        createSession: (config: { ttsProviderId?: string }) => {
          built.sessions.push(config);
          return {
            speak: async () => ({ audioBuffer: Buffer.from('audio'), mimeType: 'audio/wav' }),
          };
        },
      };
    },
  };
});

import { writeFile } from 'node:fs/promises';
import { loadEnv } from '../config/env-manager.js';
import { loadConfig } from '../config/config-manager.js';
import cmdVoice from '../commands/voice.js';
import { resetOpenAISpeechModelWarnings } from '../../platform/config/openai-speech-models.js';

const globals: any = { config: '/nonexistent/wunderland-test-config', verbose: false };

const SPEECH_VARIABLES = [
  'OPENAI_API_KEY',
  'ELEVENLABS_API_KEY',
  'OPENAI_TTS_DEFAULT_MODEL',
  'OPENAI_TTS_DEFAULT_VOICE',
  'OPENAI_REALTIME_TTS_MODEL',
  'WHISPER_MODEL_DEFAULT',
];

let outer: Record<string, string | undefined>;
let exitCode: typeof process.exitCode;
let printed: string[];
let log: ReturnType<typeof vi.spyOn>;

beforeAll(() => {
  chalk.level = 0;
});

beforeEach(() => {
  // The command reads process.env over the env file, so the machine's own speech settings are set aside.
  outer = {};
  for (const name of SPEECH_VARIABLES) {
    outer[name] = process.env[name];
    delete process.env[name];
  }
  exitCode = process.exitCode;
  process.exitCode = undefined;
  printed = [];
  log = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    printed.push(args.map(String).join(' '));
  });
  stub.registered = new Set(['openai-tts', 'openai-realtime', 'elevenlabs']);
  stub.runtimes.length = 0;
  resetOpenAISpeechModelWarnings();
  vi.mocked(writeFile).mockClear();
  vi.mocked(loadEnv).mockResolvedValue({ OPENAI_API_KEY: 'sk-test' });
  vi.mocked(loadConfig).mockResolvedValue({});
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-01-05T12:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
  log.mockRestore();
  process.exitCode = exitCode;
  for (const name of SPEECH_VARIABLES) {
    if (outer[name] === undefined) delete process.env[name];
    else process.env[name] = outer[name];
  }
});

describe('wunderland voice test', () => {
  it('speaks through the Realtime provider with the settings setup saves', async () => {
    vi.mocked(loadConfig).mockResolvedValue({
      voiceProvider: 'openai-realtime',
      voiceModel: 'gpt-realtime-2.1-mini',
      voiceVoice: 'cedar',
    });

    await cmdVoice(['test', 'Hello'], {}, globals);

    expect(process.exitCode).toBeUndefined();
    expect(stub.runtimes).toHaveLength(1);
    expect(stub.runtimes[0].sessions).toEqual([{ ttsProviderId: 'openai-realtime' }]);
    expect(stub.runtimes[0].env).toMatchObject({
      OPENAI_API_KEY: 'sk-test',
      OPENAI_REALTIME_TTS_MODEL: 'gpt-realtime-2.1-mini',
      OPENAI_TTS_DEFAULT_VOICE: 'cedar',
    });
    expect(stub.runtimes[0].env.OPENAI_TTS_DEFAULT_MODEL).toBeUndefined();
    expect(writeFile).toHaveBeenCalledTimes(1);
    expect(String(vi.mocked(writeFile).mock.calls[0][0])).toMatch(/tts-output-openai-realtime-\d+\.wav$/);
  });

  it('speaks on a saved ending model until 6 January 2027 and says when it ends', async () => {
    vi.mocked(loadConfig).mockResolvedValue({ voiceProvider: 'openai', voiceModel: 'tts-1', voiceVoice: 'nova' });

    await cmdVoice(['test', 'Hello'], {}, globals);

    expect(process.exitCode).toBeUndefined();
    expect(stub.runtimes[0].sessions).toEqual([{ ttsProviderId: 'openai-tts' }]);
    expect(stub.runtimes[0].env).toMatchObject({ OPENAI_TTS_DEFAULT_MODEL: 'tts-1', OPENAI_TTS_DEFAULT_VOICE: 'nova' });
    expect(stub.runtimes[0].env).not.toHaveProperty('OPENAI_REALTIME_TTS_MODEL');
    expect(printed.filter((line) => line.includes('OpenAI removes the speech model tts-1 (set by voiceModel) on 6 January 2027'))).toHaveLength(1);
  });

  it('speaks the same saved settings through the Realtime provider from 6 January 2027', async () => {
    vi.setSystemTime(new Date('2027-01-06T00:00:00Z'));
    vi.mocked(loadConfig).mockResolvedValue({ voiceProvider: 'openai', voiceModel: 'tts-1', voiceVoice: 'nova' });

    await cmdVoice(['test', 'Hello'], {}, globals);

    expect(process.exitCode).toBeUndefined();
    expect(stub.runtimes[0].sessions).toEqual([{ ttsProviderId: 'openai-realtime' }]);
    expect(stub.runtimes[0].env).toMatchObject({
      OPENAI_REALTIME_TTS_MODEL: 'gpt-realtime-2.1-mini',
      OPENAI_TTS_DEFAULT_VOICE: 'marin',
    });
    expect(stub.runtimes[0].env.OPENAI_TTS_DEFAULT_MODEL).toBeUndefined();
    expect(writeFile).toHaveBeenCalledTimes(1);
  });

  it('speaks through the Realtime provider with an OpenAI key and nothing saved', async () => {
    await cmdVoice(['test', 'Hello'], {}, globals);

    expect(stub.runtimes[0].sessions).toEqual([{ ttsProviderId: 'openai-realtime' }]);
    expect(stub.runtimes[0].env).toMatchObject({ OPENAI_REALTIME_TTS_MODEL: 'gpt-realtime-2.1-mini' });
  });

  it('keeps providerDefaults before the saved voice provider', async () => {
    vi.mocked(loadEnv).mockResolvedValue({ OPENAI_API_KEY: 'sk-test', ELEVENLABS_API_KEY: 'sk-elevenlabs' });
    vi.mocked(loadConfig).mockResolvedValue({
      providerDefaults: { tts: 'elevenlabs' },
      voiceProvider: 'openai-realtime',
      voiceModel: 'gpt-realtime-2.1-mini',
    });

    await cmdVoice(['test', 'Hello'], {}, globals);

    expect(stub.runtimes[0].sessions).toEqual([{ ttsProviderId: 'elevenlabs' }]);
  });

  it('stops with exit code 1 when the installed speech runtime has no Realtime provider', async () => {
    stub.registered = new Set(['openai-tts', 'elevenlabs']);

    await cmdVoice(['test', 'Hello'], {}, globals);

    expect(process.exitCode).toBe(1);
    expect(stub.runtimes[0].sessions).toEqual([]);
    expect(writeFile).not.toHaveBeenCalled();
    expect(printed.join('\n')).toContain('Speech provider missing');
  });
});
