// @ts-nocheck
/**
 * `wunderland start` hands the voice settings `wunderland setup` saved to the
 * `speech-runtime` extension: the extension phase of start, run as start runs
 * it, with the pack resolver replaced by one that records the options it is
 * given.
 *
 * The saved settings here do not depend on the day: a Realtime setting, and a
 * model of `/v1/audio/speech` that is not on OpenAI's list of ending models.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';

const resolver = vi.hoisted(() => ({
  /** The extension options of each call to the pack resolver. */
  overrides: [] as Array<Record<string, any>>,
}));

vi.mock('../../../../agents/presets/PresetExtensionResolver.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  resolveExtensionsByNames: vi.fn(async (_tools: string[], _voice: string[], _productivity: string[], overrides: Record<string, any>) => {
    resolver.overrides.push(overrides);
    return { manifest: { packs: [] }, missing: [], blocked: [] };
  }),
}));

import { loadExtensions } from '../extension-loader.js';
import { getPermissionsForSet, normalizeRuntimePolicy } from '../../../../runtime/tools/policy.js';

/** The variables the speech settings read; each test starts with none of them set. */
const SPEECH_VARIABLES = [
  'OPENAI_API_KEY',
  'OPENAI_TTS_DEFAULT_MODEL',
  'OPENAI_TTS_DEFAULT_VOICE',
  'OPENAI_REALTIME_TTS_MODEL',
  'WHISPER_MODEL_DEFAULT',
];

let workspaceBaseDir = '';
let outer: Record<string, string | undefined> = {};

/** Runs start's extension phase for an agent with the `speech-runtime` extension and these saved settings. */
async function startWith(globalConfig: Record<string, unknown>): Promise<Record<string, any>> {
  const cfg = {
    seedId: 'speech_settings_test',
    permissionSet: 'unrestricted',
    toolAccessProfile: 'unrestricted',
    executionMode: 'autonomous',
    extensions: { tools: [], voice: ['speech-runtime'], productivity: [] },
  };
  const policy = normalizeRuntimePolicy(cfg);
  const ctx: any = {
    cfg,
    globalConfig,
    policy,
    permissions: getPermissionsForSet(policy.permissionSet),
    dangerouslySkipCommandSafety: false,
    workspaceAgentId: cfg.seedId,
    workspaceBaseDir,
    lazyTools: false,
    LOCAL_ONLY_CHANNELS: new Set(['webchat']),
    CLI_REQUIRED_CHANNELS: new Set(['signal', 'zalouser']),
  };
  const log = console.log;
  const info = console.info;
  const warn = console.warn;
  try {
    await loadExtensions(ctx);
  } finally {
    // loadExtensions captures the console for the startup panel; put it back.
    console.log = log;
    console.info = info;
    console.warn = warn;
  }
  expect(resolver.overrides.length).toBeGreaterThan(0);
  return resolver.overrides[0]['speech-runtime'].options;
}

beforeEach(async () => {
  workspaceBaseDir = await fs.mkdtemp(path.join(os.tmpdir(), 'wunderland-speech-settings-'));
  resolver.overrides.length = 0;
  outer = {};
  for (const name of SPEECH_VARIABLES) {
    outer[name] = process.env[name];
    delete process.env[name];
  }
});

afterEach(async () => {
  for (const name of SPEECH_VARIABLES) {
    if (outer[name] === undefined) delete process.env[name];
    else process.env[name] = outer[name];
  }
  await fs.rm(workspaceBaseDir, { recursive: true, force: true });
});

describe('wunderland start and the saved voice settings', () => {
  it('prefers the Realtime provider for a saved Realtime voice, and names the extension no model of /v1/audio/speech', async () => {
    const options = await startWith({
      voiceProvider: 'openai-realtime',
      voiceModel: 'gpt-realtime-2.1',
      voiceVoice: 'cedar',
      sttProvider: 'openai-whisper',
      sttModel: 'gpt-transcribe',
    });

    expect(options).toMatchObject({
      preferredTtsProviderId: 'openai-realtime',
      preferredSttProviderId: 'openai-whisper',
      openAIWhisperModel: 'gpt-transcribe',
    });
    expect(options.openAITtsModel).toBeUndefined();
    // The voice saved for the Realtime provider is not handed to the provider on /v1/audio/speech.
    expect(options.openAITtsVoice).toBeUndefined();
  }, 60_000);

  it('hands a saved model and voice of /v1/audio/speech to the speech-runtime extension', async () => {
    const options = await startWith({
      voiceProvider: 'openai-tts',
      voiceModel: 'kokoro',
      voiceVoice: 'af_heart',
    });

    expect(options).toMatchObject({
      preferredTtsProviderId: 'openai-tts',
      openAITtsModel: 'kokoro',
      openAITtsVoice: 'af_heart',
    });
  }, 60_000);
});
