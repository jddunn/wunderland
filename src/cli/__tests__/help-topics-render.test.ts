// @ts-nocheck
import { beforeAll, describe, expect, it } from 'vitest';
import chalk from 'chalk';

import { printHelpTopic } from '../help/topics.js';

function captureLogs(fn: () => void): string {
  const original = console.log;
  const lines: string[] = [];
  console.log = (...args: unknown[]) => {
    lines.push(args.map((arg) => String(arg)).join(' '));
  };
  try {
    fn();
  } finally {
    console.log = original;
  }
  return lines.join('\n');
}

describe('CLI help topic rendering', () => {
  beforeAll(() => {
    chalk.level = 0;
  });

  it('renders the getting-started topic with quickstart and provider-default guidance', () => {
    const output = captureLogs(() => printHelpTopic('getting-started'));
    expect(output).toContain('wunderland quickstart');
    expect(output).toContain('wunderland doctor');
    expect(output).toContain('wunderland extensions configure');
    expect(output).toContain('wunderland help tui');
  });

  it('renders the FAQ topic with image-generation guidance', () => {
    const output = captureLogs(() => printHelpTopic('faq'));
    expect(output).toContain('wunderland extensions configure');
    expect(output).toContain('image generation provider');
    expect(output).toContain('wunderland extensions info image-generation');
  });

  it('renders the workflows topic with orchestration guidance', () => {
    const output = captureLogs(() => printHelpTopic('workflows'));
    expect(output).toContain(`wunderland/workflows`);
    expect(output).toContain('app.runGraph');
    expect(output).toContain('scratch.judge');
  });

  it('renders the emergent topic with the ceiling and no memory limit it does not enforce', () => {
    const output = captureLogs(() => printHelpTopic('emergent'));
    expect(output).toContain('Ceiling for forged code');
    expect(output).toContain('Effect records under a ceiling');
    expect(output).not.toContain('memory/time-bounded');
    expect(output).not.toContain('Sandbox isolation with memory/time limits');
  });

  it('renders the voice topic with the Realtime provider, its variables and the day the speech endpoint models end', () => {
    const output = captureLogs(() => printHelpTopic('voice'));
    expect(output).toContain('gpt-realtime-2.1-mini on the Realtime API — 10 voices');
    expect(output).toContain('(marin, cedar, alloy, ash, ballad, coral, echo, sage, shimmer, verse)');
    expect(output).toContain('gpt-transcribe — transcription of recorded audio');
    expect(output).toContain('OpenAI removes tts-1, tts-1-hd, gpt-4o-mini-tts on 6 January 2027.');
    expect(output).toContain('OPENAI_REALTIME_TTS_MODEL');
    expect(output).toContain('OPENAI_TTS_DEFAULT_VOICE');
    expect(output).toMatch(/OPENAI_TTS_DEFAULT_MODEL\s+names a model of \/v1\/audio\/speech; OpenAI's work only until 6 January 2027/);
    expect(output).toContain('OPENAI_TTS_DEFAULT_MODEL also wins over a saved Realtime voice: while its model runs, /v1/audio/speech speaks.');
    expect(output).toContain('wunderland config set voiceProvider openai-realtime');
    // The one sentence that states the shutdown is the only place an ending model is named.
    expect(output.match(/tts-1|whisper-1/g)).toEqual(['tts-1', 'tts-1']);
  });

  it('renders the FAQ with the settings setup saves for an OpenAI voice', () => {
    const output = captureLogs(() => printHelpTopic('faq'));
    expect(output).toContain('wunderland config set voiceProvider openai-realtime');
    expect(output).toContain('wunderland config set voiceModel gpt-realtime-2.1-mini');
    expect(output).toContain('wunderland config set sttProvider openai-whisper');
    expect(output).toContain('wunderland config set sttModel gpt-transcribe');
    expect(output).not.toMatch(/tts-1|whisper-1/);
  });
});
