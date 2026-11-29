import { describe, expect, it } from 'vitest';
import { suggestMemories } from './memory';
import type { Reading } from './types';

const reading: Reading = {
  id: 'r1',
  spreadName: 'Three-Card Spread',
  question: 'what career choice to make',
  cards: [
    { cardId: 'knight-of-cups', reversed: false, position: 1, positionLabel: 'Past', positionMeaning: 'past' },
    { cardId: 'king-of-wands', reversed: false, position: 2, positionLabel: 'Present', positionMeaning: 'now' },
    { cardId: 'page-of-pentacles', reversed: true, position: 3, positionLabel: 'Future', positionMeaning: 'next' },
  ],
  interpretation: '',
  createdAt: '2026-11-26T00:00:00.000Z',
  status: 'draft',
  reflections: [],
  physicalDeck: false,
};

describe('suggestMemories from user words', () => {
  it('suggests the first substantive thing the user said', () => {
    const [first] = suggestMemories(reading, ['i have options for career choice, freelance or a regular job']);
    expect(first.text).toBe('You shared: “i have options for career choice, freelance or a regular job”');
    expect(first.status).toBe('suggested');
    expect(first.confidence).toBe('low');
    expect(first.source).toBe('you shared in Three-Card Spread');
  });

  it('skips one-liners and empty turns', () => {
    const suggestions = suggestMemories(
      { ...reading, cards: [] },
      ['ok', '  ', 'thanks'],
    );
    expect(suggestions).toEqual([]);
  });

  it('trims a long statement to an excerpt', () => {
    const [first] = suggestMemories(reading, [`word ${'x'.repeat(300)}`]);
    expect(first.text.length).toBeLessThan(200);
    expect(first.text.endsWith('…”')).toBe(true);
  });

  it('prefers the distilled line over the verbatim quote', () => {
    const [first] = suggestMemories(
      reading,
      ['freelance or regualr job'],
      'Weighing freelance work against a regular job',
    );
    expect(first.text).toBe('Weighing freelance work against a regular job');
    expect(first.status).toBe('suggested');
  });

  it('ignores a blank distillation and keeps the quote', () => {
    const [first] = suggestMemories(reading, ['freelance or a regular job'], '   ');
    expect(first.text).toBe('You shared: “freelance or a regular job”');
  });

  it('never suggests the reading question itself', () => {
    const suggestions = suggestMemories({ ...reading, cards: [] }, []);
    expect(suggestions).toEqual([]);
  });
});
