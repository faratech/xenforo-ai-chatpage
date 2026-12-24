/**
 * Text-to-speech pipeline.
 *
 * Markdown is converted to plain speech text, split into sentence-bounded
 * UTF-8-safe chunks (the TTS backend caps request size), and played
 * strictly in order. Mute, navigation, and cancellation stop the whole
 * queue, not just the chunk in flight.
 */

import { ChatAPI } from './api';
import { reportClientEvent } from './telemetry';

/** Speech takes about 10 ms per character to make and arrives only when all of it is ready. */
export const MAX_TTS_CHUNK_BYTES = 1200;
/** Shorter, so the voice starts sooner. It still speaks longer than the next chunk takes to make. */
const FIRST_TTS_CHUNK_BYTES = 400;
export const MAX_TTS_CHUNKS = 12;

export const TTS_VOICES = [
  'alloy',
  'ash',
  'ballad',
  'cedar',
  'coral',
  'echo',
  'fable',
  'marin',
  'nova',
  'onyx',
  'sage',
  'shimmer',
  'verse',
] as const;

export type TTSVoice = typeof TTS_VOICES[number];

export interface TTSPreferences {
  voice: TTSVoice;
  /** Playback speed. */
  speed: number;
}

export const DEFAULT_TTS_PREFERENCES: TTSPreferences = {
  voice: 'alloy',
  speed: 1,
};

export const TTS_PREFERENCES_STORAGE_KEY = 'wf_chat_tts_preferences:v1';

const defaultTTSStorage = (): Storage | null => {
  if (import.meta.env.MODE === 'test') return null;
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

const MIN_TTS_SPEED = 0.25;
const MAX_TTS_SPEED = 4;

export const normalizeTTSPreferences = (
  preferences: Partial<TTSPreferences> = {},
): TTSPreferences => {
  const voice = TTS_VOICES.includes(preferences.voice as TTSVoice)
    ? preferences.voice as TTSVoice
    : DEFAULT_TTS_PREFERENCES.voice;
  const requestedSpeed = typeof preferences.speed === 'number' && Number.isFinite(preferences.speed)
    ? preferences.speed
    : DEFAULT_TTS_PREFERENCES.speed;
  const speed = Math.round(
    Math.min(MAX_TTS_SPEED, Math.max(MIN_TTS_SPEED, requestedSpeed)) * 100,
  ) / 100;
  return { voice, speed };
};

export const loadStoredTTSPreferences = (
  storage: Pick<Storage, 'getItem'> | null = defaultTTSStorage(),
): TTSPreferences => {
  if (!storage) return { ...DEFAULT_TTS_PREFERENCES };
  try {
    const raw = storage.getItem(TTS_PREFERENCES_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_TTS_PREFERENCES };
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object'
      ? normalizeTTSPreferences(parsed as Partial<TTSPreferences>)
      : { ...DEFAULT_TTS_PREFERENCES };
  } catch {
    return { ...DEFAULT_TTS_PREFERENCES };
  }
};

export const saveStoredTTSPreferences = (
  preferences: Partial<TTSPreferences>,
  storage: Pick<Storage, 'setItem'> | null = defaultTTSStorage(),
): TTSPreferences => {
  const normalized = normalizeTTSPreferences(preferences);
  if (!storage) return normalized;
  try {
    storage.setItem(TTS_PREFERENCES_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Playback still uses the selection for this session when storage is full
    // or unavailable in a privacy-restricted browser.
  }
  return normalized;
};

export const DEFAULT_DICTATION_LANGUAGE = 'en-US';

/** Canonicalizes a BCP-47 language without accepting arbitrary long input. */
export const normalizeDictationLanguage = (
  value: string | undefined,
  fallback = DEFAULT_DICTATION_LANGUAGE,
): string => {
  const candidate = value?.trim();
  if (!candidate || candidate.length > 35) return fallback;
  try {
    return Intl.getCanonicalLocales(candidate)[0] ?? fallback;
  } catch {
    return fallback;
  }
};

export const resolveDictationLanguage = (
  preferred?: string,
  browserLanguages: readonly string[] = typeof navigator === 'undefined' ? [] : navigator.languages,
): string => normalizeDictationLanguage(preferred || browserLanguages[0]);

/** Applies the shared dictation defaults to a newly created browser recognizer. */
export const configureSpeechRecognition = (
  recognition: SpeechRecognition,
  language?: string,
): SpeechRecognition => {
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.lang = resolveDictationLanguage(language);
  return recognition;
};

const encoder = new TextEncoder();
const utf8Length = (value: string): number => encoder.encode(value).length;

/**
 * Converts Markdown to speakable plain text: code blocks are dropped,
 * links and images collapse to their labels, and structural syntax
 * (headings, emphasis, quotes, tables, HTML tags) is stripped.
 */
export const markdownToSpeechText = (markdown: string): string => {
  if (!markdown) return '';
  return markdown
    // Inline citation tokens (see normalizeAssistantMarkup) are not speakable.
    // A cut-off token has no closing mark, so it ends at the next space.
    .replace(/\uE200[A-Za-z]*(?:\uE202(?:[^\uE200\uE201]*\uE201|\S*))?/g, ' ')
    // Fenced code blocks are not speakable; drop them entirely.
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    // Images before links: keep the alt text.
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    // Real tags and autolinks only: "<20 GB … >50 GB" is part of the sentence.
    .replace(/<!--.*?-->|<https?:[^<>\s]*>/g, ' ')
    .replace(/<\/?(?:a|b|blockquote|br|code|del|div|em|h[1-6]|hr|i|img|kbd|li|ol|p|pre|small|span|strong|su[bp]|t(?:able|body|d|h|head|r)|u|ul)(?:\s[^<>\n]*|\/)?>/gi, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^(?:\s*[-*_]){3,}\s*$/gm, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(\*{1,2})(?=\S)(.*?\S)\1/g, '$2')
    .replace(/(^|\W)(_{1,2})(?=\S)(.*?\S)\2(?!\w)/gm, '$1$3')
    // IRQL_NOT_LESS_OR_EQUAL is read as separate words.
    .replace(/([^\W_])_+(?=[^\W_])/g, '$1 ')
    .replace(/~~(.*?)~~/g, '$1')
    // Table pipes and header separators read as noise. The separator-row
    // rule uses a single character class with one quantifier and excludes
    // newlines: overlapping quantifiers over the space character caused
    // cubic backtracking that could freeze the main thread on a long
    // whitespace run followed by a non-matching character.
    .replace(/^\s*\|/gm, '')
    .replace(/\|\s*$/gm, '')
    .replace(/\|/g, ', ')
    .replace(/^[ \t:\-,]+$/gm, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
};

/**
 * Splits an oversized sentence at word boundaries, falling back to
 * code-point boundaries (never inside a surrogate pair) for single
 * tokens longer than the byte budget.
 */
const splitOversizedSentence = (sentence: string, maxBytes: number): string[] => {
  const parts: string[] = [];
  let current = '';

  for (const token of sentence.split(/(\s+)/)) {
    if (!token) continue;
    if (utf8Length(current + token) <= maxBytes) {
      current += token;
      continue;
    }
    if (current.trim()) parts.push(current.trim());
    current = '';
    if (utf8Length(token) <= maxBytes) {
      if (token.trim()) current = token;
      continue;
    }
    // A single token beyond the budget: split per code point so a
    // multi-byte character can never straddle two chunks.
    let piece = '';
    for (const character of token) {
      if (utf8Length(piece + character) > maxBytes) {
        if (piece) parts.push(piece);
        piece = character;
      } else {
        piece += character;
      }
    }
    current = piece;
  }

  if (current.trim()) parts.push(current.trim());
  return parts;
};

/**
 * Packs sentences into at most `maxChunks` chunks of at most `maxBytes`
 * UTF-8 bytes each. Text beyond the chunk limit is dropped — TTS reads
 * the beginning of a long answer, not all of it.
 */
export const splitSpeechChunks = (
  text: string,
  maxBytes: number = MAX_TTS_CHUNK_BYTES,
  maxChunks: number = MAX_TTS_CHUNKS,
): string[] => {
  const chunks: string[] = [];
  let current = '';
  const flush = () => {
    if (current) chunks.push(current.trim());
    current = '';
  };

  // A dot ends a sentence only before white space, so that "DISM.exe" and "22.x" are read whole.
  for (const sentence of text.trim().match(/.+?(?:[.!?](?!\S)|[。！？]|$)\s*/gm) ?? []) {
    if (utf8Length(current + sentence) > (current && !chunks.length ? Math.min(FIRST_TTS_CHUNK_BYTES, maxBytes) : maxBytes)) flush();
    if (utf8Length(sentence) > maxBytes) chunks.push(...splitOversizedSentence(sentence, maxBytes));
    else current += sentence;
  }
  flush();
  return chunks.slice(0, maxChunks);
};

/** Audio Service for ordered TTS playback. */
export class AudioService {
  private static playback?: AbortController;
  private static muted = false;
  private static pagehideRegistered = false;
  private static preferences?: TTSPreferences;

  static configure(preferences: Partial<TTSPreferences>): TTSPreferences {
    this.preferences = normalizeTTSPreferences({ ...this.getPreferences(), ...preferences });
    return { ...this.preferences };
  }

  static getPreferences(): TTSPreferences {
    this.preferences ??= loadStoredTTSPreferences();
    return { ...this.preferences };
  }

  static setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) this.stop();
  }

  private static registerPagehide(): void {
    if (this.pagehideRegistered || typeof window === 'undefined') return;
    this.pagehideRegistered = true;
    window.addEventListener('pagehide', () => this.stop());
  }

  /**
   * Reads the answer out, one chunk after another. `audio` is an element that
   * was loaded during a tap: Safari refuses a new one by the time speech arrives.
   */
  static async playTTS(markdown: string, audio: HTMLAudioElement = new Audio()): Promise<void> {
    this.stop();
    if (this.muted) return;
    this.registerPagehide();

    const chunks = splitSpeechChunks(markdownToSpeechText(markdown));
    if (!chunks.length) return;
    const { voice, speed } = this.getPreferences();
    const playback = new AbortController();
    const { signal } = playback;
    this.playback = playback;
    signal.addEventListener('abort', () => {
      audio.pause();
      // Removing the attribute does nothing until load() runs. Without it
      // Chromium keeps fetching a long clip after mute or navigation.
      audio.removeAttribute('src');
      audio.load();
    });
    const request = (chunk: string): Promise<Blob> => {
      const clip = ChatAPI.requestTTS(chunk, { signal, voice });
      // Awaited later. Until then a failure must not count as unhandled.
      clip.catch(() => {});
      return clip;
    };

    const startedAt = Date.now();
    reportClientEvent('tts_started', { value: chunks.length });
    try {
      let next = request(chunks[0]);
      for (let index = 1; index <= chunks.length; index += 1) {
        const clip = await next;
        if (signal.aborted) return;
        // One chunk ahead, so the voice does not pause between them.
        if (index < chunks.length) next = request(chunks[index]);
        await this.playClip(audio, clip, speed, signal);
        if (signal.aborted) return;
      }
      reportClientEvent('tts_completed', {
        durationMs: Date.now() - startedAt,
        value: chunks.length,
      });
    } catch (error) {
      if (signal.aborted || (error instanceof Error && error.name === 'AbortError')) return;
      reportClientEvent('tts_failed', {
        durationMs: Date.now() - startedAt,
        errorCode: error instanceof Error ? error.name : 'playback_error',
      });
      throw error;
    } finally {
      // Also cancels a chunk that was fetched ahead.
      playback.abort();
    }
  }

  /** Plays one clip to its end, or until the reader stops it. */
  private static async playClip(audio: HTMLAudioElement, clip: Blob, speed: number, signal: AbortSignal): Promise<void> {
    const url = URL.createObjectURL(clip);
    try {
      await new Promise<void>((resolve, reject) => {
        signal.addEventListener('abort', () => resolve());
        audio.onended = () => resolve();
        audio.onerror = () => reject(new Error('Audio playback failed'));
        // Loading a source resets the rate to the default. The speech service has no speed setting.
        audio.defaultPlaybackRate = speed;
        audio.src = url;
        audio.playbackRate = speed;
        audio.play().catch(reject);
      });
    } finally {
      audio.onended = audio.onerror = null;
      URL.revokeObjectURL(url);
    }
  }

  static stop(): void {
    this.playback?.abort();
  }
}
