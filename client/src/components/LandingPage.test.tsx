import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import LandingPage from './LandingPage';

function render(props: {
  treeOffer?: boolean;
  treeFileError?: string | null;
} = {}) {
  return renderToStaticMarkup(
    <LandingPage
      onSetup={() => {}}
      treeOffer={props.treeOffer}
      onTreeFile={() => {}}
      onDismissTreeOffer={() => {}}
      treeFileError={props.treeFileError ?? null}
    />,
  );
}

describe('LandingPage tree-file offer', () => {
  it('offers a relationships file — never a bundled tree', () => {
    const html = render({ treeOffer: true });
    expect(html).toContain('Bring your people with you');
    expect(html).toContain('Choose a relationships file');
    expect(html).toContain('Nothing is bundled in the app');
    expect(html).toContain('the file comes from you');
    expect(html).toContain('type="file"');
    expect(html).toContain('accept=".json,application/json"');
    expect(html).toContain('Not now');
    expect(html).not.toContain('Load my saved tree');
    expect(html).not.toContain('Pick up where you left off');
  });

  it('shows no offer when there is already a tree or the offer was dismissed', () => {
    expect(render({ treeOffer: false })).not.toContain('Choose a relationships file');
    expect(render({})).not.toContain('Choose a relationships file');
  });

  it('shows a file error under the offer', () => {
    const html = render({
      treeOffer: true,
      treeFileError: 'That file doesn’t look like a relationships file I can read.',
    });
    expect(html).toContain('That file doesn’t look like a relationships file I can read.');
  });
});
