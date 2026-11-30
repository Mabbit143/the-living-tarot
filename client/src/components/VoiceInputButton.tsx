import { useVoiceRecorder } from '../lib/voiceInput';

interface Props {
  /** Called with each finished transcript. The caller puts it in the text
   * input for review — the button never sends anything itself. */
  onTranscript: (text: string) => void;
  disabled?: boolean;
  /** Accessible label when idle. Defaults to "Speak instead of typing". */
  label?: string;
}

function MicIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="currentColor">
      <path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2z" />
    </svg>
  );
}

function StopIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="currentColor">
      <rect x="6" y="6" width="12" height="12" rx="2" />
    </svg>
  );
}

/**
 * One-tap voice input, next to the text box, everywhere the user talks to
 * the reader. Returns null where the Web Speech API is missing (Firefox,
 * non-HTTPS contexts, older Safari) — the button hides instead of
 * pretending to work.
 */
export default function VoiceInputButton({ onTranscript, disabled, label }: Props) {
  const { supported, listening, error, toggle } = useVoiceRecorder(onTranscript);
  if (!supported) return null;
  return (
    <>
      <button
        type="button"
        className={listening ? 'voice-button voice-button--listening' : 'voice-button'}
        aria-label={listening ? 'Stop listening' : (label ?? 'Speak instead of typing')}
        aria-pressed={listening}
        title={listening ? 'Listening — tap to stop' : 'Speak instead of typing'}
        disabled={disabled}
        onClick={toggle}
      >
        {listening ? <StopIcon /> : <MicIcon />}
      </button>
      {listening && (
        <span className="voice-status" role="status">
          Listening… tap the mic to stop.
        </span>
      )}
      {error && (
        <span className="voice-status voice-status--error" role="status">
          {error}
        </span>
      )}
    </>
  );
}
