import { describe, it, expect } from 'vitest';
import { missionCallerOptions, resolveMissionModel, assertQualityFloor, type MissionModel } from '../mission-model-flags.js';

const runtime: MissionModel = {
  providerId: 'openai',
  model: 'gpt-4o',
  apiKey: 'rt-key',
  baseUrl: 'https://api.openai.com/v1',
};

const providerEnv: Record<string, string | undefined> = {
  OPENAI_API_KEY: 'oa',
  ANTHROPIC_API_KEY: 'an',
  ANTHROPIC_BASE_URL: 'https://api.anthropic.com',
  OPENROUTER_API_KEY: 'or',
};

describe('resolveMissionModel', () => {
  it('returns runtime defaults when no flag is given', () => {
    expect(resolveMissionModel(undefined, runtime, providerEnv)).toEqual(runtime);
  });

  it('splits provider/model on the FIRST slash only (multi-segment model ids survive)', () => {
    const r = resolveMissionModel('openrouter/anthropic/claude-sonnet-5.5', runtime, providerEnv);
    expect(r.providerId).toBe('openrouter');
    expect(r.model).toBe('anthropic/claude-sonnet-5.5');
  });

  it('resolves the API key + baseUrl for the SELECTED provider, not the runtime default', () => {
    const r = resolveMissionModel('anthropic/claude-sonnet-5-5', runtime, providerEnv);
    expect(r.providerId).toBe('anthropic');
    expect(r.apiKey).toBe('an'); // NOT 'rt-key' — no cross-provider key leak
    // ANTHROPIC_BASE_URL names the host root; the planner's OpenAI-compatible
    // request needs Anthropic's /v1 root.
    expect(r.baseUrl).toBe('https://api.anthropic.com/v1');
  });

  it('always resolves a base URL so the shared caller cannot default to OpenAI', () => {
    // chatCompletionsRequest routes on baseUrl alone; a provider without one
    // would send its key to api.openai.com and 401.
    for (const flag of ['anthropic/claude-sonnet-5-5', 'openai/gpt-4o', 'openrouter/x/y']) {
      const r = resolveMissionModel(flag, runtime, providerEnv);
      expect(r.baseUrl, `${flag} must carry a baseUrl`).toBeTruthy();
    }
    expect(resolveMissionModel('anthropic/claude-sonnet-5-5', runtime, { ANTHROPIC_API_KEY: 'an' }).baseUrl)
      .toContain('anthropic');
  });

  it('bare model with no slash keeps the runtime provider + key', () => {
    const r = resolveMissionModel('gpt-4o-mini', runtime, providerEnv);
    expect(r.providerId).toBe('openai');
    expect(r.model).toBe('gpt-4o-mini');
    expect(r.apiKey).toBe('rt-key');
  });

  it('honors an unknown provider but keeps runtime credentials', () => {
    const r = resolveMissionModel('customcloud/some-model', runtime, providerEnv);
    expect(r.providerId).toBe('customcloud');
    expect(r.model).toBe('some-model');
    expect(r.apiKey).toBe('rt-key');
  });

  it('throws when the selected known provider has no key in env', () => {
    expect(() => resolveMissionModel('anthropic/x', runtime, {})).toThrow(/no API key/i);
  });
});

describe('missionCallerOptions', () => {
  it.each([
    [undefined, { provider: 'openai', model: 'gpt-4o' }],
    ['gpt-4o-mini', { provider: 'openai', model: 'gpt-4o-mini' }],
    ['openrouter/anthropic/claude-sonnet-5.5', { provider: 'openrouter', model: 'anthropic/claude-sonnet-5.5' }],
    ['claude-code-cli/claude-opus-5-6', { provider: 'claude-code-cli', model: 'claude-opus-5-6' }],
  ])('reads %s as a provider and a model, and carries no key', (flag, expected) => {
    expect(missionCallerOptions(flag, runtime, {})).toEqual(expected);
  });

  it("gives AgentOS's Anthropic provider the host root, which adds /v1/messages itself", () => {
    const env = { ANTHROPIC_BASE_URL: 'https://gateway.example/v1/' };
    expect(missionCallerOptions('anthropic/claude-sonnet-5-5', runtime, env).baseUrl).toBe('https://gateway.example');
    expect(resolveMissionModel('anthropic/claude-sonnet-5-5', runtime, { ...env, ANTHROPIC_API_KEY: 'an' }).baseUrl).toBe('https://gateway.example/v1');
  });
});

describe('missionCallerOptions: base-URL variables', () => {
  it("passes on the variable of a provider AgentOS does not read one for, and not Gemini's OpenAI-compatible root", () => {
    expect(missionCallerOptions('groq/llama-3.3-70b-versatile', runtime, { GROQ_BASE_URL: ' https://gateway.example/groq ' }).baseUrl).toBe('https://gateway.example/groq');
    expect(missionCallerOptions('groq/llama-3.3-70b-versatile', runtime, {}).baseUrl).toBeUndefined();
    expect(missionCallerOptions('gemini/gemini-3.8-flash', runtime, { GEMINI_BASE_URL: 'https://gateway.example/v1beta/openai' }).baseUrl).toBeUndefined();
  });
});

describe('assertQualityFloor', () => {
  it('rejects a local model when the assistant floor is required', () => {
    expect(() =>
      assertQualityFloor(
        { providerId: 'ollama', model: 'qwen2.5:7b', apiKey: 'x' },
        { requireNonLocal: true, source: 'config.json' },
      ),
    ).toThrow(/below the assistant quality floor.*config\.json/i);
  });

  it('passes a cloud model', () => {
    expect(
      assertQualityFloor(
        { providerId: 'anthropic', model: 'claude-sonnet-5-5', apiKey: 'x' },
        { requireNonLocal: true, source: 'flag' },
      ).model,
    ).toBe('claude-sonnet-5-5');
  });

  it('is a no-op when the floor is not required', () => {
    const m: MissionModel = { providerId: 'ollama', model: 'qwen2.5:7b', apiKey: 'x' };
    expect(assertQualityFloor(m, { requireNonLocal: false })).toBe(m);
  });
});
