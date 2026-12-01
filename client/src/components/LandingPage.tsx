import { useEffect, useRef } from 'react';
import SpreadCards from './SpreadCards';
import { getSpread } from '../lib/knowledge';
import mountWordHighlight from '../taste/moments/word-highlight/moment';
import * as momentsLib from '../taste/moments/lib';
import '../taste/moments/word-highlight/moment.css';
import './welcome.css';

const cards = ['the-fool', 'strength', 'the-star'];
const spread = getSpread('Three-Card Spread')!;
const preview = spread.positions.map(({ position, label, meaning }, index) => ({
  cardId: cards[index], position, positionLabel: label, positionMeaning: meaning, reversed: false,
}));

export default function LandingPage(
  { onSetup, treeOffer = false, onTreeFile, onDismissTreeOffer, treeFileError }: {
    onSetup: () => void;
    /** True on a fresh start with no tree yet: offer a tree file. */
    treeOffer?: boolean;
    onTreeFile?: (file: File) => void;
    onDismissTreeOffer?: () => void;
    treeFileError?: string | null;
  },
) {
  const statement = useRef<HTMLElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  // The word-highlight moment is bundled (dev servers refuse source imports
  // of /public files). If it fails, the statement simply shows in full ink.
  useEffect(() => {
    const root = statement.current;
    if (!root) return;
    let handle: { destroy?: () => void } | undefined;
    try {
      handle = mountWordHighlight(root, {}, momentsLib) as { destroy?: () => void };
    } catch (error: unknown) {
      console.warn('Could not start the landing page text animation.', error);
    }
    return () => {
      try {
        handle?.destroy?.();
      } catch (error: unknown) {
        console.warn('Could not stop the landing page text animation.', error);
      }
    };
  }, []);

  return (
    <div className="welcome">
      <a className="welcome-skip" href="#welcome-main">Skip to content</a>
      <header className="welcome-header">
        <div className="wrap welcome-header-inner">
          <span className="wordmark">The Living Tarot</span>
          <span className="welcome-tagline">A reader that remembers you.</span>
        </div>
      </header>
      <main id="welcome-main" tabIndex={-1}>
        <section className="hero welcome-hero" data-enter aria-labelledby="welcome-heading">
          <div className="wrap">
            <div className="hero-text welcome-hero-inner">
              <div className="welcome-copy">
                <h1 id="welcome-heading">A tarot reader<br /> of your own</h1>
                <div className="welcome-intro">
                  <p>Personal tarot guidance, without the cost of booking a private reading. Start with a 1-, 3-, or 5-card spread.</p>
                  <div className="welcome-actions">
                    <button className="primary" onClick={onSetup}>Set up my reader</button>
                  </div>
                  {treeOffer && (
                    <div className="recap-item" style={{ marginTop: '1rem' }}>
                      <h3 style={{ marginTop: 0 }}>Bring your people with you</h3>
                      <p className="small muted">
                        If you already have a relationships file — a JSON file with your people
                        and moments in it — choose it here. Nothing is bundled in the app: the
                        file comes from you, and nothing saves until you check every line and confirm.
                      </p>
                      <input
                        ref={fileInput}
                        type="file"
                        accept=".json,application/json"
                        hidden
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          if (file) onTreeFile?.(file);
                        }}
                      />
                      <div className="row">
                        <button className="primary" onClick={() => fileInput.current?.click()}>Choose a relationships file</button>
                        <button className="ghost" onClick={onDismissTreeOffer}>Not now</button>
                      </div>
                      {treeFileError && (
                        <p className="small" role="alert" style={{ marginTop: '0.5rem' }}>{treeFileError}</p>
                      )}
                    </div>
                  )}
                  <p className="small muted">Your reader is personal from the first spread — it starts by learning a little about you.</p>
                  <p className="small"><a href="#welcome-context-heading">See how it works ↓</a></p>
                </div>
              </div>
              <div className="welcome-spread" data-visual>
                <div className="app-frame welcome-window" data-ui aria-label="Reading Table preview">
                  <p>Example reading <span className="muted">{spread.name}</span></p>
                  <SpreadCards cards={preview} deck="rws" />
                </div>
              </div>
            </div>
          </div>
        </section>
        <section className="welcome-statement" ref={statement} data-moment="word-highlight" aria-labelledby="welcome-context-heading">
          <div className="wrap welcome-wrap">
            <h2 id="welcome-context-heading">Guidance for your situation</h2>
            <p className="mo-wh__text">Ask what’s on your mind. After your reading, share as much as you like and get <strong>personal guidance</strong> for the cards you already drew.</p>
            <button className="primary welcome-close" onClick={onSetup}>Set up my reader</button>
          </div>
        </section>
      </main>
    </div>
  );
}
