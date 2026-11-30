import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Voice input via the Web Speech API (SpeechRecognition /
 * webkitSpeechRecognition). The transcript goes into the text input for
 * review and edit — nothing auto-sends. One tap to talk, no app-switching,
 * no separate recorder.
 *
 * Support, honestly: Chrome on Android and desktop Chrome/Edge, over HTTPS
 * (or localhost) — the API is only exposed in secure contexts. Firefox does
 * not ship SpeechRecognition, and Safari's support is partial and
 * version-dependent; where the API is missing the mic button hides itself
 * instead of pretending to work.
 */

// Minimal shapes for the Web Speech API, which TypeScript's DOM lib does
// not ship. Kept deliberately narrow: only what VoiceRecorder touches.
export interface SpeechRecognitionAlternative {
  readonly transcript: string;
  readonly confidence: number;
}

export interface SpeechRecognitionResult {
  readonly isFinal: boolean;
  readonly length: number;
  readonly [index: number]: SpeechRecognitionAlternative;
}

export interface SpeechRecognitionResultList {
  readonly length: number;
  readonly [index: number]: SpeechRecognitionResult;
}

export interface SpeechRecognitionResultEvent {
  readonly results: SpeechRecognitionResultList;
  readonly resultIndex: number;
}

export interface SpeechRecognitionErrorEvent {
  readonly error: string;
  readonly message?: string;
}

export interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionResultEvent) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

/** The slice of window the voice input cares about. */
export interface VoiceInputWindow {
  SpeechRecognition?: SpeechRecognitionConstructor;
  webkitSpeechRecognition?: SpeechRecognitionConstructor;
}

function voiceWindow(): VoiceInputWindow | undefined {
  if (typeof window === 'undefined') return undefined;
  return window as unknown as VoiceInputWindow;
}

export function isVoiceInputSupported(win: VoiceInputWindow | undefined = voiceWindow()): boolean {
  return Boolean(win?.SpeechRecognition ?? win?.webkitSpeechRecognition);
}

export const VOICE_UNSUPPORTED_MESSAGE =
  'Voice input is not available in this browser. Typing still works — try Chrome on Android or desktop.';

/** Plain-language versions of the SpeechRecognition error codes. */
export function describeVoiceError(code: string): string {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone access is blocked. Allow microphone access for this site in your browser settings, then try again.';
    case 'no-speech':
      return "I didn't catch that — try again when you're ready.";
    case 'audio-capture':
      return 'No microphone was found on this device.';
    case 'network':
      return 'Speech recognition needs a connection right now — check you are online and try again.';
    case 'aborted':
      return '';
    default:
      return 'Something went wrong with the microphone — try again.';
  }
}

/**
 * Append a spoken transcript to whatever is already in the input, so a
 * second tap to talk adds to the first instead of replacing it.
 */
export function appendTranscript(existing: string, transcript: string): string {
  const clean = transcript.trim();
  if (!clean) return existing;
  const base = existing.trimEnd();
  if (!base) return clean;
  return `${base} ${clean}`;
}

function defaultCreateRecognition(): SpeechRecognitionLike | null {
  const win = voiceWindow();
  const Ctor = win?.SpeechRecognition ?? win?.webkitSpeechRecognition;
  if (!Ctor) return null;
  return new Ctor();
}

function defaultLanguage(): string {
  if (typeof navigator !== 'undefined' && navigator.language) return navigator.language;
  return 'en-US';
}

export interface VoiceRecorderCallbacks {
  onTranscript: (text: string) => void;
  onListeningChange?: (listening: boolean) => void;
  onError?: (message: string) => void;
}

/**
 * One dictation session. Single utterance per tap (continuous: false):
 * the recognizer ends by itself when the speaker pauses, and interim
 * results are ignored for the input — only final transcripts land in the
 * text box, where the user reviews and edits them before sending.
 */
export class VoiceRecorder {
  private recognition: SpeechRecognitionLike | null = null;
  private listening = false;

  constructor(
    private callbacks: VoiceRecorderCallbacks,
    private createRecognition: () => SpeechRecognitionLike | null = defaultCreateRecognition,
  ) {}

  get isListening(): boolean {
    return this.listening;
  }

  /** Start listening. Returns false (and reports a plain-language error)
   * when the browser has no SpeechRecognition to use. */
  start(): boolean {
    if (this.listening) return true;
    const recognition = this.createRecognition();
    if (!recognition) {
      this.callbacks.onError?.(VOICE_UNSUPPORTED_MESSAGE);
      return false;
    }
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.lang = defaultLanguage();
    recognition.onresult = (event) => {
      const finals: string[] = [];
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        if (result.isFinal) finals.push(result[0]?.transcript ?? '');
      }
      const text = finals.join(' ').trim();
      if (text) this.callbacks.onTranscript(text);
    };
    recognition.onerror = (event) => {
      this.setListening(false);
      if (event.error === 'aborted') return;
      this.callbacks.onError?.(describeVoiceError(event.error));
    };
    recognition.onend = () => {
      this.setListening(false);
    };
    this.recognition = recognition;
    try {
      recognition.start();
    } catch {
      this.recognition = null;
      this.callbacks.onError?.(describeVoiceError('network'));
      return false;
    }
    this.setListening(true);
    return true;
  }

  /** Stop listening. The recognizer's own onend fires too; both are safe. */
  stop(): void {
    if (this.recognition) {
      try {
        this.recognition.stop();
      } catch {
        // Already stopped.
      }
    }
    this.setListening(false);
  }

  dispose(): void {
    if (this.recognition) {
      try {
        this.recognition.abort();
      } catch {
        // Already finished.
      }
      this.recognition = null;
    }
    this.setListening(false);
  }

  private setListening(value: boolean): void {
    if (this.listening === value) return;
    this.listening = value;
    this.callbacks.onListeningChange?.(value);
  }
}

export interface VoiceRecorderState {
  supported: boolean;
  listening: boolean;
  error: string;
  toggle: () => void;
  clearError: () => void;
}

/**
 * React hook around VoiceRecorder. `supported` is computed once at mount,
 * so server/static rendering is safe — the button simply hides where the
 * API is missing.
 */
export function useVoiceRecorder(onTranscript: (text: string) => void): VoiceRecorderState {
  const [supported] = useState(() => isVoiceInputSupported());
  const [listening, setListening] = useState(false);
  const [error, setError] = useState('');
  const callbacksRef = useRef({ onTranscript });
  callbacksRef.current = { onTranscript };
  const recorderRef = useRef<VoiceRecorder | null>(null);
  if (!recorderRef.current) {
    recorderRef.current = new VoiceRecorder({
      onTranscript: (text) => callbacksRef.current.onTranscript(text),
      onListeningChange: setListening,
      onError: setError,
    });
  }
  useEffect(() => () => recorderRef.current?.dispose(), []);

  const toggle = useCallback(() => {
    setError('');
    const recorder = recorderRef.current;
    if (!recorder) return;
    if (recorder.isListening) recorder.stop();
    else recorder.start();
  }, []);

  const clearError = useCallback(() => setError(''), []);

  return { supported, listening, error, toggle, clearError };
}
