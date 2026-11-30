import { describe, expect, it, vi } from 'vitest';
import {
  appendTranscript,
  describeVoiceError,
  isVoiceInputSupported,
  VoiceRecorder,
  VOICE_UNSUPPORTED_MESSAGE,
  type SpeechRecognitionErrorEvent,
  type SpeechRecognitionLike,
  type SpeechRecognitionResultEvent,
} from './voiceInput';

function fakeResult(transcript: string, isFinal: boolean) {
  return { isFinal, length: 1, 0: { transcript, confidence: 0.9 } };
}

/** A stand-in recognizer the tests can drive by hand. */
class FakeRecognition implements SpeechRecognitionLike {
  continuous = false;
  interimResults = false;
  lang = '';
  onresult: ((event: SpeechRecognitionResultEvent) => void) | null = null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null = null;
  onend: (() => void) | null = null;
  startCalls = 0;
  stopCalls = 0;
  abortCalls = 0;

  start() {
    this.startCalls += 1;
  }

  stop() {
    this.stopCalls += 1;
  }

  abort() {
    this.abortCalls += 1;
  }

  emitResult(transcripts: { text: string; isFinal: boolean }[]) {
    const list: Record<number, unknown> & { length: number } = { length: transcripts.length };
    transcripts.forEach((t, i) => {
      list[i] = fakeResult(t.text, t.isFinal);
    });
    this.onresult?.({
      resultIndex: 0,
      results: list as unknown as SpeechRecognitionResultEvent['results'],
    });
  }

  emitError(error: string) {
    this.onerror?.({ error });
  }

  emitEnd() {
    this.onend?.();
  }
}

describe('isVoiceInputSupported', () => {
  it('is true with SpeechRecognition', () => {
    expect(isVoiceInputSupported({ SpeechRecognition: FakeRecognition as never })).toBe(true);
  });

  it('is true with webkitSpeechRecognition', () => {
    expect(isVoiceInputSupported({ webkitSpeechRecognition: FakeRecognition as never })).toBe(true);
  });

  it('is false with neither constructor', () => {
    expect(isVoiceInputSupported({})).toBe(false);
  });

  it('is false with no window at all', () => {
    expect(isVoiceInputSupported(undefined)).toBe(false);
  });
});

describe('describeVoiceError', () => {
  it('explains a blocked microphone plainly', () => {
    expect(describeVoiceError('not-allowed')).toContain('Microphone access is blocked');
    expect(describeVoiceError('service-not-allowed')).toContain('Microphone access is blocked');
  });

  it('explains no speech without blaming the user', () => {
    expect(describeVoiceError('no-speech')).toContain("didn't catch that");
  });

  it('explains a missing microphone', () => {
    expect(describeVoiceError('audio-capture')).toContain('No microphone was found');
  });

  it('explains a network failure', () => {
    expect(describeVoiceError('network')).toContain('needs a connection');
  });

  it('stays silent on abort — the user stopped it on purpose', () => {
    expect(describeVoiceError('aborted')).toBe('');
  });

  it('has a plain fallback for unknown codes', () => {
    expect(describeVoiceError('weird-code')).toContain('try again');
  });
});

describe('appendTranscript', () => {
  it('fills an empty input', () => {
    expect(appendTranscript('', 'hello there')).toBe('hello there');
  });

  it('joins a second utterance with a space', () => {
    expect(appendTranscript('first thought', 'second thought')).toBe('first thought second thought');
  });

  it('does not double a trailing space', () => {
    expect(appendTranscript('first thought ', 'second thought')).toBe('first thought second thought');
  });

  it('leaves the input alone for a blank transcript', () => {
    expect(appendTranscript('keep me', '   ')).toBe('keep me');
  });
});

describe('VoiceRecorder', () => {
  function setup() {
    const recognition = new FakeRecognition();
    const onTranscript = vi.fn();
    const onListeningChange = vi.fn();
    const onError = vi.fn();
    const recorder = new VoiceRecorder(
      { onTranscript, onListeningChange, onError },
      () => recognition,
    );
    return { recognition, onTranscript, onListeningChange, onError, recorder };
  }

  it('starts the recognizer and reports listening', () => {
    const { recognition, onListeningChange, recorder } = setup();
    expect(recorder.start()).toBe(true);
    expect(recognition.startCalls).toBe(1);
    expect(recorder.isListening).toBe(true);
    expect(onListeningChange).toHaveBeenCalledWith(true);
  });

  it('delivers only final results as transcripts', () => {
    const { recognition, onTranscript, recorder } = setup();
    recorder.start();
    recognition.emitResult([{ text: 'half a ', isFinal: false }]);
    expect(onTranscript).not.toHaveBeenCalled();
    recognition.emitResult([{ text: 'half a thought', isFinal: true }]);
    expect(onTranscript).toHaveBeenCalledWith('half a thought');
  });

  it('joins several final results from one event', () => {
    const { recognition, onTranscript, recorder } = setup();
    recorder.start();
    recognition.emitResult([
      { text: 'first bit', isFinal: true },
      { text: 'second bit', isFinal: true },
    ]);
    expect(onTranscript).toHaveBeenCalledWith('first bit second bit');
  });

  it('stops listening when the recognizer ends on its own', () => {
    const { recognition, onListeningChange, recorder } = setup();
    recorder.start();
    recognition.emitEnd();
    expect(recorder.isListening).toBe(false);
    expect(onListeningChange).toHaveBeenCalledWith(false);
  });

  it('stop() calls the recognizer and clears listening', () => {
    const { recognition, recorder } = setup();
    recorder.start();
    recorder.stop();
    expect(recognition.stopCalls).toBe(1);
    expect(recorder.isListening).toBe(false);
  });

  it('turns a no-speech error into a plain message', () => {
    const { recognition, onError, recorder } = setup();
    recorder.start();
    recognition.emitError('no-speech');
    expect(onError).toHaveBeenCalledWith(expect.stringContaining("didn't catch that"));
    expect(recorder.isListening).toBe(false);
  });

  it('says nothing when the user aborts', () => {
    const { recognition, onError, recorder } = setup();
    recorder.start();
    recognition.emitError('aborted');
    expect(onError).not.toHaveBeenCalled();
  });

  it('reports unsupported browsers plainly instead of starting', () => {
    const onTranscript = vi.fn();
    const onError = vi.fn();
    const recorder = new VoiceRecorder({ onTranscript, onError }, () => null);
    expect(recorder.start()).toBe(false);
    expect(onError).toHaveBeenCalledWith(VOICE_UNSUPPORTED_MESSAGE);
    expect(recorder.isListening).toBe(false);
  });

  it('dispose aborts the recognizer', () => {
    const { recognition, recorder } = setup();
    recorder.start();
    recorder.dispose();
    expect(recognition.abortCalls).toBe(1);
    expect(recorder.isListening).toBe(false);
  });
});
