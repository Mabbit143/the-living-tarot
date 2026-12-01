import { describe, expect, it } from 'vitest';
import { findCardMentioned, linkMemory, linkedMemoryLines, removeCardLink, removePersonLink, suggestMemories } from './memory';
import { emptyTree } from './relationshipTree';
import type { MemoryItem, Reading, RelationshipTree } from './types';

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

describe('linkMemory — the five suggestions from her Nov 30 review screen', () => {
  // The real five: after the Kasson Three-Card Spread and the Hidden
  // Meaning Reading, the review screen showed a flat list with no links.
  // Each one below must map itself to what it is about — or to nothing,
  // when it names nobody and no card.
  function fixtureTree(): RelationshipTree {
    const tree = emptyTree('Mabbit');
    tree.people.push(
      {
        id: 'kyle', name: 'Kyle', kind: 'person', relationship: 'roommate, like a little brother',
        standing: '', signifiers: [], alsoKnownAs: [], keyFacts: [], currentThreads: [],
      },
      {
        id: 'kasson', name: 'Kasson', kind: 'person', relationship: 'boyfriend',
        standing: '', signifiers: [], alsoKnownAs: [], keyFacts: [], currentThreads: [],
      },
    );
    return tree;
  }

  const tree = fixtureTree();

  it('links the Kyle frustration to the Kyle node', () => {
    expect(linkMemory(
      {
        text: "Feeling frustrated that Kyle takes more than he contributes and wanting him to clean shared spaces. since he doesn't pay rent",
        source: 'you shared in Three-Card Spread',
      },
      tree,
    )).toEqual({ people: ['kyle'] });
  });

  it('links the Kasson comfort question to the Kasson node', () => {
    expect(linkMemory(
      {
        text: 'You are trying to figure out how to finally feel comfortable with Kasson and what step to take next.',
        source: 'you shared in Three-Card Spread',
      },
      tree,
    )).toEqual({ people: ['kasson'] });
  });

  it('links the Magician theme to the magician card', () => {
    expect(linkMemory(
      {
        text: 'The cards suggest watching this theme from The Magician (Present): You already have what you need — the skills, resources, and focus — to turn an idea into something real.',
        source: 'cards suggested in Three-Card Spread',
      },
      tree,
    )).toEqual({ people: [], cardId: 'the-magician' });
  });

  it('links the Lovers theme to the lovers card', () => {
    expect(linkMemory(
      {
        text: 'The cards suggest watching this theme from The Lovers (Card 3): A conscious, soul-honoring connection — romantic, platonic, familial, or a calling — built on love, respect, open communication, and raw vulnerability.',
        source: 'cards suggested in Hidden Meaning Reading',
      },
      tree,
    )).toEqual({ people: [], cardId: 'the-lovers' });
  });

  it('links the out-of-sync quote to nobody and no card', () => {
    expect(linkMemory(
      {
        text: 'You shared: “the friction of being out of sync. its like it should be easier to talk to him”',
        source: 'you shared in Hidden Meaning Reading',
      },
      tree,
    )).toEqual({ people: [] });
  });

  it('links a made-up name to nobody', () => {
    expect(linkMemory(
      { text: 'Zorblax and I talked for hours about the move.', source: 'you shared in Three-Card Spread' },
      tree,
    )).toEqual({ people: [] });
  });

  it('never links a card from a user-shared memory, even when it names one', () => {
    expect(linkMemory(
      { text: 'The Magician keeps jumping out of the deck.', source: 'you shared in Three-Card Spread' },
      tree,
    )).toEqual({ people: [] });
  });

  it('finds the card named earliest in the text', () => {
    expect(findCardMentioned('The Magician (Present): you already have what you need.')).toBe('the-magician');
    expect(findCardMentioned('no card here at all')).toBeUndefined();
    // A bare word is never a card, even when it is a card name.
    expect(findCardMentioned('I need strength to get through this week.')).toBeUndefined();
    // The generated card-suggested form names the card capitalized.
    expect(findCardMentioned('The cards suggest watching this theme from Strength (Present): hold steady.')).toBe('strength');
  });
});

describe('linkedMemoryLines', () => {
  function fixtureTree(): RelationshipTree {
    const tree = emptyTree('Mabbit');
    tree.people.push(
      {
        id: 'kyle', name: 'Kyle', kind: 'person', relationship: 'roommate, like a little brother',
        standing: '', signifiers: [], alsoKnownAs: [], keyFacts: [], currentThreads: [],
      },
      {
        id: 'kasson', name: 'Kasson', kind: 'person', relationship: 'boyfriend',
        standing: '', signifiers: [], alsoKnownAs: [], keyFacts: [], currentThreads: [],
      },
    );
    return tree;
  }

  const memory = (over: Partial<MemoryItem> & { text: string }): MemoryItem => ({
    id: `m-${Math.random()}`,
    kind: 'concern',
    timeframe: 'current',
    status: 'confirmed',
    source: 'you shared in Three-Card Spread',
    confidence: 'low',
    createdAt: '2026-12-01T04:06:05.249Z',
    ...over,
  });

  const tree = fixtureTree();
  const memories: MemoryItem[] = [
    memory({ text: "Feeling frustrated that Kyle takes more than he contributes and wanting him to clean shared spaces. since he doesn't pay rent", people: ['kyle'] }),
    memory({ text: 'You are trying to figure out how to finally feel comfortable with Kasson and what step to take next.', people: ['kasson'], status: 'suggested' }),
    memory({ text: 'A hidden Kyle note.', people: ['kyle'], status: 'hidden' }),
    memory({ text: 'A general worry about money.' }),
  ];

  it('includes the linked memory when its person is named, and not the others', () => {
    const lines = linkedMemoryLines(memories, tree, 'What about Kyle?');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('Memory about Kyle:');
    expect(lines[0]).toContain('clean shared spaces');
    expect(lines.join(' ')).not.toContain('Kasson');
    expect(lines.join(' ')).not.toContain('hidden Kyle');
  });

  it('returns nothing when the question names nobody', () => {
    expect(linkedMemoryLines(memories, tree, 'What does the week hold?')).toEqual([]);
  });

  it('puts confirmed memories before suggested ones', () => {
    const both = [
      memory({ text: 'A suggested Kyle note.', people: ['kyle'], status: 'suggested' }),
      memory({ text: 'A confirmed Kyle note.', people: ['kyle'], status: 'confirmed' }),
    ];
    const lines = linkedMemoryLines(both, tree, 'Kyle again?');
    expect(lines[0]).toContain('confirmed Kyle note');
    expect(lines[1]).toContain('suggested Kyle note');
  });
});

describe('removing a link in review', () => {
  const memory: MemoryItem = {
    id: 'm1',
    text: 'Kyle and Kasson both need to hear this.',
    kind: 'concern',
    timeframe: 'current',
    status: 'suggested',
    source: 'you shared in Three-Card Spread',
    confidence: 'low',
    createdAt: '2026-12-01T04:06:05.249Z',
    people: ['kyle', 'kasson'],
    cardId: 'the-magician',
  };

  it('removes one person link and keeps the rest', () => {
    const next = removePersonLink(memory, 'kyle');
    expect(next.people).toEqual(['kasson']);
    expect(next.cardId).toBe('the-magician');
    expect(next.text).toBe(memory.text);
  });

  it('removes the card link and keeps the people', () => {
    const next = removeCardLink(memory);
    expect(next.cardId).toBeUndefined();
    expect(next.people).toEqual(['kyle', 'kasson']);
  });
});
