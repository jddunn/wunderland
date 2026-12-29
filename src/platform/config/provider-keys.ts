/**
 * @fileoverview Whose key is whose: the variable each provider's key is read
 * from, and the key a call to a provider may carry.
 *
 * A call wunderland hands to AgentOS names the provider its key belongs to.
 * AgentOS refuses a key that comes without one, since it would go to whichever
 * provider the environment happens to name, and no call carries another
 * vendor's key: a provider with no key of its own has none.
 *
 * @module wunderland/platform/config/provider-keys
 */

/** The variable each provider's key is read from. A provider that takes no key (Ollama, the CLI providers) is not here. */
export const PROVIDER_API_KEY_ENV = {
  openai: 'OPENAI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
  gemini: 'GEMINI_API_KEY',
  groq: 'GROQ_API_KEY',
  together: 'TOGETHER_API_KEY',
  mistral: 'MISTRAL_API_KEY',
  xai: 'XAI_API_KEY',
} as const;

/** A provider whose key is read from a variable. */
export type KeyedProviderId = keyof typeof PROVIDER_API_KEY_ENV;

type Env = Record<string, string | undefined>;

/** Whether `providerId` reads its key from a variable. */
export function isKeyedProvider(providerId: string): providerId is KeyedProviderId {
  return Object.prototype.hasOwnProperty.call(PROVIDER_API_KEY_ENV, providerId);
}

/** The key in the provider's variable, trimmed, or `undefined` when it is unset, blank or the provider has none. */
export function envKeyFor(providerId: string, env: Env = process.env): string | undefined {
  if (!isKeyedProvider(providerId)) return undefined;
  return env[PROVIDER_API_KEY_ENV[providerId]]?.trim() || undefined;
}

/**
 * The provider a key belongs to, for a key given without one: the provider
 * whose variable holds it.
 *
 * @returns The provider, or `undefined` when no variable holds the key, or
 *   more than one does (a gateway's key, say), which leaves it to the caller.
 */
export function providerOfKey(apiKey: string, env: Env = process.env): KeyedProviderId | undefined {
  const key = apiKey.trim();
  if (!key) return undefined;
  const holders = (Object.keys(PROVIDER_API_KEY_ENV) as KeyedProviderId[]).filter((id) => envKeyFor(id, env) === key);
  return holders.length === 1 ? holders[0] : undefined;
}

/** Where {@link apiKeyForProvider} looks for a key. */
export interface ProviderKeySources {
  /** Reads a secret by id (`anthropic.apiKey`), from the agent config's secrets or the environment. */
  getSecret?: (secretId: string) => string | undefined;
  /** The agent's primary provider and the key it runs on. */
  primary?: { providerId?: string; apiKey?: string };
  env?: Env;
}

/**
 * The key a call to `providerId` carries: the provider's secret, else its
 * variable, else the agent's own key when the provider is the agent's primary
 * one. The primary provider's key is never handed to another vendor.
 *
 * @returns The key, or `undefined` when the provider has none of its own.
 */
export function apiKeyForProvider(providerId: string, sources: ProviderKeySources = {}): string | undefined {
  const { getSecret, primary, env } = sources;
  return (
    getSecret?.(`${providerId}.apiKey`) ||
    envKeyFor(providerId, env) ||
    (primary?.providerId === providerId ? primary.apiKey || undefined : undefined)
  );
}
