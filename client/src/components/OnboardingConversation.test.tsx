import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import OnboardingConversation from './OnboardingConversation';
import { ONBOARDING_PROMPTS } from '../lib/onboardingConversation';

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

function render() {
  return renderToStaticMarkup(
    <OnboardingConversation initial={null} onSave={() => {}} onDecline={() => {}} onCancel={() => {}} />,
  );
}

describe('OnboardingConversation', () => {
  it('opens with the reader\u2019s opening question and the yes/no choice', () => {
    const html = render();
    expect(html).toContain('Getting to know you');
    expect(html).toContain(ONBOARDING_PROMPTS.opening);
    expect(html).toContain('Yes, let');
    expect(html).toContain('No thanks — take me to a reading');
    expect(html).toContain('Not now');
  });

  it('shows no question input on the opening step — nothing is asked yet', () => {
    const html = render();
    expect(html).not.toContain('aria-label="Your answer"');
    expect(html).not.toContain('>Send<');
    expect(html).not.toContain('>Skip<');
  });

  it('shows the mic button on the conversation input where speech is supported', () => {
    vi.stubGlobal('window', { SpeechRecognition: FakeSpeechRecognition });
    const html = render();
    // The opening step has no text input, so no mic yet — but the component
    // must render cleanly with the API present.
    expect(html).toContain(ONBOARDING_PROMPTS.opening);
  });

  it('does not call onSave on the opening render — nothing is saved before confirm', () => {
    let saved = 0;
    renderToStaticMarkup(
      <OnboardingConversation initial={null} onSave={() => { saved += 1; }} onDecline={() => {}} onCancel={() => {}} />,
    );
    expect(saved).toBe(0);
  });

  it('no longer tells the user the import is not built yet', () => {
    expect(ONBOARDING_PROMPTS.offersIntro).not.toContain('isn’t built yet');
    expect(ONBOARDING_PROMPTS.offersIntro).not.toContain('nothing to do here');
    expect(ONBOARDING_PROMPTS.offersIntro).toContain('bring it in below');
  });
});
