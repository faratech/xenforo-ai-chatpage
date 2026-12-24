import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatAPI } from '../services/api';
import {
  AudioService,
  DEFAULT_TTS_PREFERENCES,
  MAX_TTS_CHUNKS,
  MAX_TTS_CHUNK_BYTES,
  configureSpeechRecognition,
  loadStoredTTSPreferences,
  markdownToSpeechText,
  normalizeDictationLanguage,
  normalizeTTSPreferences,
  resolveDictationLanguage,
  saveStoredTTSPreferences,
  splitSpeechChunks,
} from '../services/speech';

const utf8Length = (value: string): number => new TextEncoder().encode(value).length;

describe('speech preferences', () => {
  it('validates TTS voice and clamps synthesis speed', () => {
    expect(normalizeTTSPreferences({ voice: 'marin', speed: 1.25 })).toEqual({
      voice: 'marin',
      speed: 1.25,
    });
    expect(normalizeTTSPreferences({
      voice: 'unknown' as 'alloy',
      speed: 20,
    })).toEqual({ voice: 'alloy', speed: 4 });
  });

  it('round-trips validated device voice preferences and tolerates broken storage', () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
    };

    expect(saveStoredTTSPreferences({ voice: 'cedar', speed: 1.25 }, storage))
      .toEqual({ voice: 'cedar', speed: 1.25 });
    expect(loadStoredTTSPreferences(storage)).toEqual({ voice: 'cedar', speed: 1.25 });
    expect(loadStoredTTSPreferences({ getItem: () => '{broken' }))
      .toEqual(DEFAULT_TTS_PREFERENCES);
  });

  it('canonicalizes dictation language and applies shared recognizer defaults', () => {
    expect(normalizeDictationLanguage('fr-ca')).toBe('fr-CA');
    expect(normalizeDictationLanguage('not a locale')).toBe('en-US');
    expect(resolveDictationLanguage(undefined, ['de-de'])).toBe('de-DE');

    const recognition = {
      continuous: false,
      interimResults: false,
      lang: '',
    } as SpeechRecognition;
    expect(configureSpeechRecognition(recognition, 'es-mx')).toBe(recognition);
    expect(recognition).toMatchObject({
      continuous: true,
      interimResults: true,
      lang: 'es-MX',
    });
  });
});

describe('markdownToSpeechText', () => {
  it('strips markdown structure down to speakable text', () => {
    const text = markdownToSpeechText([
      '# Heading',
      '',
      'Some **bold** and _italic_ text with `inline code`.',
      '',
      '```ts',
      'const secret = "never spoken";',
      '```',
      '',
      '- First item',
      '1. Numbered item',
      '> A quote',
      '',
      '[WindowsForum](https://windowsforum.com) and ![screenshot](https://windowsforum.com/x.png)',
      '',
      '| A | B |',
      '| - | - |',
      '| 1 | 2 |',
    ].join('\n'));

    expect(text).toContain('Heading');
    expect(text).toContain('Some bold and italic text with inline code.');
    expect(text).toContain('First item');
    expect(text).toContain('Numbered item');
    expect(text).toContain('A quote');
    expect(text).toContain('WindowsForum');
    expect(text).toContain('screenshot');
    expect(text).not.toContain('never spoken');
    expect(text).not.toMatch(/[#*_`>|[\]]/);
    expect(text).not.toContain('https://');
  });

  it('never speaks citation markup, finished or cut off', () => {
    const cite = '\uE200cite\uE202https://learn.microsoft.com/x\uE201';
    expect(markdownToSpeechText('Turn it off.' + cite + ' Done.')).toBe('Turn it off. Done.');
    expect(markdownToSpeechText('Stop here.\uE200cite\uE202https://learn.micro')).toBe('Stop here.');
    expect(markdownToSpeechText('One \uE200cite\uE202https://a.example then two.' + cite)).toBe('One then two.');
  });

  it.each([
    ['Stop code IRQL_NOT_LESS_OR_EQUAL under HKEY_LOCAL_MACHINE.', 'Stop code IRQL NOT LESS OR EQUAL under HKEY LOCAL MACHINE.'],
    ['If free space is <20 GB, run cleanup. If it is >50 GB, skip this step.', 'If free space is <20 GB, run cleanup. If it is >50 GB, skip this step.'],
    ['Delete *.tmp and *.log files', 'Delete *.tmp and *.log files'],
    ['Use **bold**, __strong__, *soft* and _light_ text', 'Use bold, strong, soft and light text'],
    ['<strong>Restart</strong> now<br>see <https://example.com/a_b>', 'Restart now see'],
  ])('reads names and comparisons in full: %s', (source, expected) => {
    expect(markdownToSpeechText(source)).toBe(expected);
  });

  it('returns empty text for empty or code-only markdown', () => {
    expect(markdownToSpeechText('')).toBe('');
    expect(markdownToSpeechText('```\nonly code\n```')).toBe('');
  });

  it('processes a long whitespace run in linear time (no catastrophic backtracking)', () => {
    // A long space run followed by a non-matching character used to trigger
    // cubic regex backtracking that froze the main thread for minutes.
    const input = `Answer:\n${' '.repeat(8_000)}y\nDone.`;
    const start = performance.now();
    const output = markdownToSpeechText(input);
    const elapsed = performance.now() - start;
    expect(elapsed).toBeLessThan(500);
    expect(output).toContain('y');
    expect(output).toContain('Done.');
  });
});

describe('splitSpeechChunks', () => {
  it('starts with a short chunk and ends every chunk at a sentence', () => {
    const sentence = `${'a'.repeat(97)}. `;
    const chunks = splitSpeechChunks(sentence.repeat(51));
    expect(chunks.map(utf8Length)).toEqual([395, 1187, 1187, 1187, 1088]);
    for (const chunk of chunks) {
      expect(utf8Length(chunk)).toBeLessThanOrEqual(MAX_TTS_CHUNK_BYTES);
      expect(chunk).toMatch(/\.$/);
    }
  });

  it('does not cut a long first sentence', () => {
    const sentence = `${'a'.repeat(900)}.`;
    expect(splitSpeechChunks(`${sentence} Next one.`)).toEqual([sentence, 'Next one.']);
  });

  it('never splits a multibyte character across chunks', () => {
    // 4-byte emoji and 2-byte accented characters in one giant "word":
    // forces the code-point fallback path.
    const text = '😀é'.repeat(1_600); // 9,600 bytes in one token
    const chunks = splitSpeechChunks(text, 100, 100);

    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(utf8Length(chunk)).toBeLessThanOrEqual(100);
      // encodeURIComponent throws on lone surrogates, i.e. on a broken split.
      expect(() => encodeURIComponent(chunk)).not.toThrow();
    }
    expect(chunks.join('')).toBe(text.slice(0, chunks.join('').length));
  });

  it('caps the queue and drops the remainder', () => {
    const sentence = `${'b'.repeat(4_000)}. `;
    const chunks = splitSpeechChunks(sentence.repeat(6));
    expect(chunks.length).toBe(MAX_TTS_CHUNKS);
  });

  it('returns no chunks for whitespace-only text', () => {
    expect(splitSpeechChunks('   \n  ')).toEqual([]);
  });

  it('never ends a clip inside a file name or a version number', () => {
    const steps = 'Run DISM.exe first. Then open services.msc and check driver 22.40.1 or later. '.repeat(8);
    const words = new Set(steps.split(' '));
    for (let shift = 0; shift < 80; shift += 1) {
      const text = 'x'.repeat(shift) + ' ' + steps;
      const spoken = splitSpeechChunks(text).flatMap(chunk => chunk.split(' '));
      expect(spoken.filter(word => word && !/^x+$/.test(word) && !words.has(word))).toEqual([]);
    }
  });

  it('starts with whole sentences when the text has no spaces', () => {
    const chunks = splitSpeechChunks('简短回答\n\n' + '请先打开设置，然后进入更新页面查看具体的错误代码。'.repeat(12));
    expect(chunks[0].length).toBeGreaterThan(60);
    expect(chunks.every(chunk => chunk.endsWith('。'))).toBe(true);
  });
});

describe('AudioService queue lifecycle', () => {
  class FakeAudio extends EventTarget {
    src = '';
    defaultPlaybackRate = 1;
    playbackRate = 1;
    onended: (() => void) | null = null;
    onerror: (() => void) | null = null;
    pause = vi.fn();
    removeAttribute = vi.fn();
    load = vi.fn();
    play = vi.fn(() => Promise.resolve());
  }
  let element: FakeAudio;
  let requests: string[];
  let requestTTS: ReturnType<typeof vi.spyOn>;
  const createObjectURL = vi.fn();
  const revokeObjectURL = vi.fn();
  const play = (text: string) => AudioService.playTTS(text, element as unknown as HTMLAudioElement);
  const clips = (count: number) => vi.waitFor(() => expect(element.play).toHaveBeenCalledTimes(count));
  /** Each letter becomes a chunk of its own. */
  const spoken = (letters: string) => [...letters].map(letter => `${letter.repeat(1_100)}. `).join('');

  beforeEach(() => {
    element = new FakeAudio();
    requests = [];
    createObjectURL.mockReset().mockImplementation(() => `blob:${createObjectURL.mock.calls.length}`);
    revokeObjectURL.mockReset();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    requestTTS = vi.spyOn(ChatAPI, 'requestTTS').mockImplementation(text => {
      requests.push(text.slice(0, 1));
      return Promise.resolve(new Blob(['audio'], { type: 'audio/ogg' }));
    });
    AudioService.setMuted(false);
    AudioService.configure(DEFAULT_TTS_PREFERENCES);
  });

  afterEach(() => {
    AudioService.stop();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('plays chunks in order on one element and fetches only the next one ahead', async () => {
    const playback = play(spoken('abc'));
    await clips(1);
    expect(requests).toEqual(['a', 'b']);
    expect(element.src).toBe('blob:1');
    element.onended!();
    await clips(2);
    expect(requests).toEqual(['a', 'b', 'c']);
    expect(element.src).toBe('blob:2');
    element.onended!();
    await clips(3);
    element.onended!();
    await playback;
    expect(requests).toEqual(['a', 'b', 'c']);
    expect(revokeObjectURL.mock.calls).toEqual([['blob:1'], ['blob:2'], ['blob:3']]);
  });

  it('uses the chosen voice and plays at the chosen speed', async () => {
    AudioService.configure({ voice: 'cedar', speed: 1.5 });
    const playback = play('Speak this sentence.');
    await clips(1);
    expect(requestTTS).toHaveBeenCalledWith('Speak this sentence.', { voice: 'cedar', signal: expect.any(AbortSignal) });
    // Loading a source sets the rate back to the default one.
    expect([element.defaultPlaybackRate, element.playbackRate]).toEqual([1.5, 1.5]);
    element.onended!();
    await playback;
  });

  it.each([
    ['stopped', () => AudioService.stop()],
    ['muted', () => AudioService.setMuted(true)],
  ])('drops the whole queue when %s, with the chunk being fetched', async (_name, halt) => {
    const playback = play(spoken('abc'));
    await clips(1);
    halt();
    await playback;
    expect(element.pause).toHaveBeenCalled();
    expect(element.removeAttribute).toHaveBeenCalledWith('src');
    expect(element.load).toHaveBeenCalled();
    expect(requestTTS.mock.calls.map((call: unknown[]) => (call[1] as { signal: AbortSignal }).signal.aborted)).toEqual([true, true]);
    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(element.play).toHaveBeenCalledTimes(1);
  });

  it('gives way to a newer answer', async () => {
    const first = play(spoken('ab'));
    await clips(1);
    const second = play('Newer answer.');
    await first;
    await clips(2);
    expect(element.src).toBe('blob:2');
    element.onended!();
    await second;
    expect(requests).toEqual(['a', 'b', 'N']);
  });

  it('plays what it has, then reports a later chunk that failed', async () => {
    requestTTS.mockImplementationOnce(() => Promise.resolve(new Blob(['audio'])))
      .mockImplementationOnce(() => Promise.reject(new Error('synthesis failed')));
    const playback = play(spoken('abc'));
    const outcome = expect(playback).rejects.toThrow('synthesis failed');
    await clips(1);
    element.onended!();
    await outcome;
    expect(requestTTS).toHaveBeenCalledTimes(2);
    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['the clip is unusable', () => { element.onerror!(); }, 'Audio playback failed'],
    ['the browser refuses to play', () => {}, 'refused'],
  ])('cleans up when %s', async (_name, fail, message) => {
    if (message === 'refused') element.play.mockRejectedValue(new DOMException('refused', 'NotAllowedError'));
    const playback = play(spoken('ab'));
    const outcome = expect(playback).rejects.toThrow(message);
    await clips(1);
    fail();
    await outcome;
    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
    expect((requestTTS.mock.calls[1][1] as { signal: AbortSignal }).signal.aborted).toBe(true);
  });
});
