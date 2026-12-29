// @ts-nocheck
/**
 * `wunderland chat` and `wunderland start` each settle the speech settings in
 * one call, inside the long function that builds their extension options. This
 * reads the two call sites: each must hand over `providerDefaults` and the
 * saved settings, or an agent set up with an ending speech model would go on
 * naming it while the tests of the function pass.
 *
 * Start's call is also run for real in
 * `commands/start/__tests__/speech-settings.integration.test.ts`. The chat
 * command is one function that ends in a prompt loop and has no harness, so
 * its call is held here.
 */
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../../..');

/** Every call to `createSpeechExtensionEnvOverrides` in `file`, with its arguments. */
function speechSettingsCalls(file: string): string[] {
  const source = readFileSync(path.join(ROOT, file), 'utf8');
  return source.match(/createSpeechExtensionEnvOverrides\([^)]*\)/g) ?? [];
}

describe('the call that settles the speech settings', () => {
  it.each([
    'src/cli/commands/chat.ts',
    'src/cli/commands/start/extension-loader.ts',
  ])('in %s hands over providerDefaults and the saved settings', (file) => {
    const calls = speechSettingsCalls(file);

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatch(/[{,]\s*providerDefaults\s*[,}]/);
    expect(calls[0]).toMatch(/\bsaved:\s*globalConfig\b/);
    expect(calls[0]).toMatch(/\bwarn:\s*fmt\.warning\b/);
  });
});
