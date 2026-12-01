import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import TreeReview from './TreeReview';
import type { ImportProposal } from '../lib/importFlow';

const proposal: ImportProposal = {
  people: [
    { name: 'Kasson', relationship: 'partner', standing: 'Going well', signifiers: ['Knight of Cups'], kind: 'person' },
    { name: '', relationship: 'mom', standing: '', signifiers: [], kind: 'person' },
  ],
  events: [{ text: 'Made it official.', date: '2026-11-30', people: ['Kasson'] }],
};

function render() {
  return renderToStaticMarkup(
    <TreeReview
      proposal={proposal}
      intro="Here’s what I found."
      confirmLabel="That’s right, save these"
      onConfirm={() => {}}
      onCancel={() => {}}
    />,
  );
}

describe('TreeReview', () => {
  it('lists every proposed person and moment, editable, with a confirm step', () => {
    const html = render();
    expect(html).toContain('Here’s what I found.');
    expect(html).toContain('value="Kasson"');
    expect(html).toContain('value="partner"');
    expect(html).toContain('>Going well</textarea>');
    expect(html).toContain('Signifier: Knight of Cups');
    expect(html).toContain('value="mom"');
    expect(html).toContain('Made it official.');
    expect(html).toContain('value="2026-11-30"');
    expect(html).toContain('With: Kasson');
    expect(html).toContain('That’s right, save these');
    expect(html).toContain('Remove');
    expect(html).toContain('Add someone I missed');
  });
});
