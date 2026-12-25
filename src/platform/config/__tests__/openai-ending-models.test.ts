/**
 * No default names an OpenAI model that ends: the chat models on 14 January
 * 2027, the speech models on 6 January 2027 and the speech-to-text models on
 * 26 February 2027. The source, the presets and the examples are read for the
 * names, so a default that comes back fails here. The files that may hold them
 * are listed one by one.
 */
import { readdirSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

import { OPENAI_ENDING_MODELS } from '../openai-request.js';
import {
  OPENAI_ENDING_SPEECH_MODELS,
  OPENAI_ENDING_TRANSCRIPTION_MODELS,
} from '../openai-speech-models.js';

const ROOT = path.resolve(__dirname, '../../../..');

const MAY_NAME_THEM = new Set([
  // The list itself.
  'src/platform/config/openai-request.ts',
  // The price table: a session that ran on one of them is still priced.
  'src/platform/observability/TokenUsageTracker.ts',
]);

const MAY_NAME_SPEECH_MODELS = new Set([
  // The list itself, with each model's day and what a saved one settles to.
  'src/platform/config/openai-speech-models.ts',
]);

/** `id` as a pattern that matches it letter for letter. */
function literal(id: string): string {
  return id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** A search for any of `ids`, alone or behind `openai/`: not a longer id that starts the same way. */
function search(ids: Iterable<string>): RegExp {
  const longestFirst = [...ids].sort((a, b) => b.length - a.length);
  return new RegExp(`(?<![\\w.-])(?:${longestFirst.map(literal).join('|')})(?![\\w-]|\\.\\d)`);
}

/** An ending chat model's id: not `gpt-4o-mini-tts` and not a dated id. */
const ENDING = search(OPENAI_ENDING_MODELS);

/** An ending speech or speech-to-text model's id. */
const ENDING_SPEECH = search([
  ...Object.keys(OPENAI_ENDING_SPEECH_MODELS),
  ...Object.keys(OPENAI_ENDING_TRANSCRIPTION_MODELS),
]);

function linesThatMatch(dir: string, pattern: RegExp, mayNameThem: ReadonlySet<string>): string[] {
  return readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const file = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : linesThatMatch(file, pattern, mayNameThem);
    if (!/\.(?:ts|tsx|mjs|js|json|md|ya?ml)$/.test(entry.name) || entry.name.endsWith('.test.ts')) return [];
    if (mayNameThem.has(file)) return [];
    return readFileSync(path.join(ROOT, file), 'utf8')
      .split('\n')
      .flatMap((line, index) => (pattern.test(line) ? [`${file}:${index + 1}`] : []));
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
    expect(['src', 'presets', 'examples'].flatMap((dir) => linesThatMatch(dir, ENDING, MAY_NAME_THEM))).toEqual([]);
  });
});

describe('OpenAI speech models that end on 6 January and 26 February 2027', () => {
  it.each([
    "model: 'tts-1',",
    "{ value: 'tts-1-hd', label: 'TTS-1 HD' }",
    '"openai/gpt-4o-mini-tts"',
    "model || 'gpt-4o-mini-tts-2025-12-15'",
    "state.stt = { provider: 'openai-whisper', model: 'whisper-1' };",
    'OpenAI Whisper (whisper-1, batch)',
    "'gpt-4o-transcribe'",
    "'gpt-4o-mini-transcribe'",
    "'gpt-4o-transcribe-diarize'",
    'It speaks on tts-1.',
  ])('the search finds %s', (line) => {
    expect(ENDING_SPEECH.test(line)).toBe(true);
  });

  it.each([
    "'gpt-realtime-2.1-mini'",
    "'gpt-transcribe'",
    "provider: 'openai-whisper'",
    "'whisper-local'",
    "'whisper-chunked'",
    "'tts-output-openai-tts-1700000000000.mp3'",
    "'eleven_turbo_v2_5'",
    "'gpt-4o'",
    "'whisper-1.5'",
  ])('the search passes over %s', (line) => {
    expect(ENDING_SPEECH.test(line)).toBe(false);
  });

  it('are named by no file of the source, the presets or the examples', () => {
    expect(['src', 'presets', 'examples'].flatMap((dir) => linesThatMatch(dir, ENDING_SPEECH, MAY_NAME_SPEECH_MODELS))).toEqual([]);
  });
});
