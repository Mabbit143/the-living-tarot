import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import RichText from './RichText';

const html = (text: string) => renderToStaticMarkup(<RichText text={text} />);

describe('RichText', () => {
  it('renders a plain paragraph', () => {
    expect(html('Just some words.')).toBe('<p>Just some words.</p>');
  });

  it('renders bold lead-ins', () => {
    expect(html('**Equal footing:** keep yourself.')).toBe('<p><strong>Equal footing:</strong> keep yourself.</p>');
  });

  it('leaves unclosed bold literal', () => {
    expect(html('**Never closed')).toBe('<p>**Never closed</p>');
  });

  it('groups numbered lines into one ordered list', () => {
    expect(html('1. Past — Knight\n2. Present — King')).toBe(
      '<ol><li>Past — Knight</li><li>Present — King</li></ol>',
    );
  });

  it('groups dashed lines into one bullet list', () => {
    expect(html('- alpha\n- beta')).toBe('<ul><li>alpha</li><li>beta</li></ul>');
  });

  it('keeps bold working inside list items', () => {
    expect(html('1. **Past** — Knight')).toBe('<ol><li><strong>Past</strong> — Knight</li></ol>');
  });

  it('renders headings and links literally', () => {
    expect(html('# Title')).toBe('<p># Title</p>');
    expect(html('see [this](http://x)')).toBe('<p>see [this](http://x)</p>');
  });

  it('escapes raw HTML', () => {
    expect(html('<script>alert(1)</script>')).toBe('<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>');
  });

  it('renders nothing for blank input', () => {
    expect(html('   \n  ')).toBe('');
  });

  it('passes emoji through untouched', () => {
    expect(html('🕯️ Take a breath.')).toBe('<p>🕯️ Take a breath.</p>');
  });

  it('splits a list out of a mixed block', () => {
    expect(html('1. Past — Knight\nA facet line.\n\n2. Present — King')).toBe(
      '<ol><li>Past — Knight</li></ol><p>A facet line.</p><ol><li>Present — King</li></ol>'
    );
  });
});
