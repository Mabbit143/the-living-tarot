import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import VoiceInputButton from './VoiceInputButton';

class FakeSpeechRecognition {
  continuous = false;
  interimResults = false;
  lang = '';
  onresult = null;
  onerror = null;
  onend = null;

  start() {}
  stop() {}
  abort() {}
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('VoiceInputButton', () => {
  it('renders nothing where the Web Speech API is missing', () => {
    const html = renderToStaticMarkup(<VoiceInputButton onTranscript={() => {}} />);
    expect(html).toBe('');
  });

  it('renders a labelled mic button where SpeechRecognition exists', () => {
    vi.stubGlobal('window', { SpeechRecognition: FakeSpeechRecognition });
    const html = renderToStaticMarkup(<VoiceInputButton onTranscript={() => {}} />);
    expect(html).toContain('<button');
    expect(html).toContain('aria-label="Speak instead of typing"');
    expect(html).toContain('type="button"');
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain('voice-button');
  });

  it('renders a labelled mic button for webkitSpeechRecognition too', () => {
    vi.stubGlobal('window', { webkitSpeechRecognition: FakeSpeechRecognition });
    const html = renderToStaticMarkup(<VoiceInputButton onTranscript={() => {}} />);
    expect(html).toContain('aria-label="Speak instead of typing"');
  });

  it('uses a custom label when one is given', () => {
    vi.stubGlobal('window', { SpeechRecognition: FakeSpeechRecognition });
    const html = renderToStaticMarkup(
      <VoiceInputButton onTranscript={() => {}} label="Speak your name" />,
    );
    expect(html).toContain('aria-label="Speak your name"');
  });

  it('passes disabled through to the button', () => {
    vi.stubGlobal('window', { SpeechRecognition: FakeSpeechRecognition });
    const html = renderToStaticMarkup(<VoiceInputButton onTranscript={() => {}} disabled />);
    expect(html).toContain('disabled=""');
  });
});
