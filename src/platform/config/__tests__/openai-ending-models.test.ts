/**
 * No default names an OpenAI model that ends on 14 January 2027. The source, the
 * presets and the examples are read for the names, so a default that comes back
 * fails here. The files that may hold them are listed one by one.
 */
import { readdirSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

import { OPENAI_ENDING_MODELS } from '../openai-request.js';

const ROOT = path.resolve(__dirname, '../../../..');

const MAY_NAME_THEM = new Set([
  // The list itself.
  'src/platform/config/openai-request.ts',
  // The price table: a session that ran on one of them is still priced.
  'src/platform/observability/TokenUsageTracker.ts',
]);

/** An ending model's id, alone or behind `openai/`: not `gpt-4o-mini-tts` and not a dated id. */
const ENDING = new RegExp(
  `(?<![\\w.-])(?:${[...OPENAI_ENDING_MODELS].map((id) => id.replace('.', '\\.')).join('|')})(?![\\w-]|\\.\\d)`,
);

function namesAnEndingModel(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const file = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : namesAnEndingModel(file);
    if (!/\.(?:ts|tsx|mjs|js|json|md|ya?ml)$/.test(entry.name) || entry.name.endsWith('.test.ts')) return [];
    if (MAY_NAME_THEM.has(file)) return [];
    return readFileSync(path.join(ROOT, file), 'utf8')
      .split('\n')
      .flatMap((line, index) => (ENDING.test(line) ? [`${file}:${index + 1}`] : []));
  });
}

describe('OpenAI models that end on 14 January 2027', () => {
  it.each(["model || 'gpt-4o'", '"openai/gpt-4o-mini"', 'OpenAI (gpt-4o, gpt-6-luna)', 'It writes on gpt-4.1.'])('the search finds %s', (line) => {
    expect(ENDING.test(line)).toBe(true);
  });

  it.each(["'gpt-4o-mini-tts'", "'gpt-4o-2024-08-06'", "'gpt-4.15'", "'gpt-6-luna'"])('the search passes over %s', (line) => {
    expect(ENDING.test(line)).toBe(false);
  });

  it('are named by no file of the source, the presets or the examples', () => {
    expect(['src', 'presets', 'examples'].flatMap(namesAnEndingModel)).toEqual([]);
  });
});
