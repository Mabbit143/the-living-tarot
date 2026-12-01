import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import ImportFlow from './ImportFlow';

function render() {
  return renderToStaticMarkup(<ImportFlow selfName="Mabbit" onImport={() => {}} />);
}

describe('ImportFlow', () => {
  it('opens on a plain file picker with the privacy line, no keys, no setup', () => {
    const html = render();
    expect(html).toContain('Choose a file');
    expect(html).toContain('ChatGPT, Claude, or Gemini');
    expect(html).toContain('Nothing about real people leaves');
    expect(html).toContain('accept=".txt,.md,.json,.html,.htm,.docx,.zip"');
    expect(html).not.toContain('Coming next');
    expect(html).not.toContain('isn’t built yet');
  });
});
