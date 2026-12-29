import { describe, expect, it } from 'vitest';
import { apiKeyForProvider, envKeyFor, providerOfKey } from '../provider-keys.js';

const env = { OPENAI_API_KEY: ' sk-openai ', ANTHROPIC_API_KEY: 'sk-ant', OPENROUTER_API_KEY: '  ' };

describe('providerOfKey', () => {
  it('names the provider whose variable holds the key, and none for a key no variable holds', () => {
    expect(providerOfKey('sk-openai', env)).toBe('openai');
    expect(providerOfKey('sk-ant ', env)).toBe('anthropic');
    expect(providerOfKey('sk-of-nobody', env)).toBeUndefined();
    expect(providerOfKey('   ', env)).toBeUndefined();
  });

  it('names none for a key two variables hold, such as one key of a gateway', () => {
    expect(providerOfKey('sk-gateway', { OPENAI_API_KEY: 'sk-gateway', ANTHROPIC_API_KEY: 'sk-gateway' })).toBeUndefined();
  });
});

describe('envKeyFor', () => {
  it('reads a blank variable, and a provider with no variable, as no key', () => {
    expect(envKeyFor('openrouter', env)).toBeUndefined();
    expect(envKeyFor('ollama', env)).toBeUndefined();
    expect(envKeyFor('constructor', env)).toBeUndefined();
  });
});

describe('apiKeyForProvider', () => {
  const primary = { providerId: 'anthropic', apiKey: 'sk-of-the-agent' };

  it("takes the provider's secret first, then its variable, then the agent's key for its own provider", () => {
    const getSecret = (id: string) => (id === 'anthropic.apiKey' ? 'sk-secret' : undefined);
    expect(apiKeyForProvider('anthropic', { getSecret, primary, env })).toBe('sk-secret');
    expect(apiKeyForProvider('anthropic', { primary, env })).toBe('sk-ant');
    expect(apiKeyForProvider('anthropic', { primary, env: {} })).toBe('sk-of-the-agent');
  });

  it("never gives another vendor the agent's key", () => {
    expect(apiKeyForProvider('openai', { primary, env: {} })).toBeUndefined();
    expect(apiKeyForProvider('gemini', { primary, env })).toBeUndefined();
  });
});
