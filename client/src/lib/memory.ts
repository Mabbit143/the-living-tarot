// memory.ts — memory extraction from readings.
// The reader suggests memories; every suggestion starts UNCONFIRMED. Nothing
// becomes a lasting fact about the user's life until they keep it. Sensitive
// inferences are never auto-confirmed.
//
// Memories link to what they are about: the tree people named in the text
// and — for card-suggested memories — the card named in the text. Links are
// derived from the memory's own words at filing time, never guessed, and
// the user can remove a wrong link in review. The reader's context pull
// then includes a linked memory when its person is named, the same way
// tree events already surface.

import { CARDS, getCard } from './knowledge';
import { findPeopleMentioned, SELF_ID } from './relationshipTree';
import type { MemoryItem, Reading, RelationshipTree } from './types';

export function suggestMemories(reading: Reading, userTexts: string[] = [], distilled?: string): Omit<MemoryItem, 'id' | 'createdAt'>[] {
  const suggestions: Omit<MemoryItem, 'id' | 'createdAt'>[] = [];

  // Note: the question itself is deliberately NOT suggested as a memory.
  // Past readings already carry their questions into ranked retrieval, so a
  // separate "you asked about" entry only clutters review without adding
  // anything the reader can use. The user's own WORDS are different: the
  // situation in their terms is the one thing the cards can't supply, and
  // without it the reader never accumulates a picture of their life — so
  // the first substantive thing they said becomes a suggestion, still
  // unconfirmed until they keep it.
  const distilledLine = distilled?.trim() || null;
  const said = userTexts.map((text) => text.trim()).find((text) => text.length >= 12);
  if (distilledLine || said) {
    const excerpt = said && said.length > 180 ? `${said.slice(0, 177).trimEnd()}…` : said;
    suggestions.push({
      text: distilledLine ?? `You shared: “${excerpt}”`,
      kind: 'concern',
      timeframe: 'current',
      status: 'suggested',
      source: `you shared in ${reading.spreadName}`,
      confidence: 'low',
    });
  }
  // Major Arcana cards carry the reading's themes; suggest the first as a
  // theme to watch, framed as a suggestion from the cards — never as
  // something that happened in the reader's life.
  const major = reading.cards.find((c) => getCard(c.cardId)?.arcana === 'major');
  if (major) {
    const card = getCard(major.cardId);
    if (card) {
      suggestions.push({
        text: `The cards suggest watching this theme from ${card.name} (${major.positionLabel}): ${card.upright.split('.')[0]}.`,
        kind: 'event',
        timeframe: 'current',
        status: 'suggested',
        source: `cards suggested in ${reading.spreadName}`,
        confidence: 'low',
      });
    }
  }

  return suggestions;
}

export interface MemoryLinks {
  /** Ids of tree people named in the memory's text. */
  people: string[];
  /** Card named in the text, only for card-suggested memories. */
  cardId?: string;
}

/** The card named in the text, if any. Full names only ("The Magician",
 * "Ace of Cups"), word-boundary — a bare word is never a card on its
 * own, and a one-word name ("Strength", "Justice", "Death", "Temperance",
 * "Judgement") only counts when capitalized, since lowercase it is just
 * an ordinary word. Multi-word names are distinctive enough to match in
 * any case. When several names appear, the one named earliest in the
 * text wins. */
export function findCardMentioned(text: string): string | undefined {
  if (!text.trim()) return undefined;
  let best: { id: string; at: number } | undefined;
  for (const card of CARDS) {
    const escaped = card.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const flags = card.name.includes(' ') ? 'i' : '';
    const at = text.search(new RegExp(`\\b${escaped}\\b`, flags));
    if (at >= 0 && (best === undefined || at < best.at)) best = { id: card.id, at };
  }
  return best?.id;
}

/** Work out what a memory links to, from its own text and source — never
 * guessed. People: names in the text that the tree actually knows (the
 * self node is the querent, not a link). Card: only when the cards
 * suggested the memory and the text names the card. */
export function linkMemory(
  memory: { text: string; source: string },
  tree: RelationshipTree | undefined,
): MemoryLinks {
  const people = findPeopleMentioned(tree, memory.text)
    .filter((person) => person.id !== SELF_ID)
    .map((person) => person.id);
  const cardId = memory.source.startsWith('cards suggested in')
    ? findCardMentioned(memory.text)
    : undefined;
  return cardId ? { people, cardId } : { people };
}

/** Plain-words lines for the reader when the question names someone whose
 * memories are linked: the linked memory text, named so the reader knows
 * whose it is. Hidden memories never surface; confirmed ones come first.
 * A memory about someone nobody named stays in the general pile. */
export function linkedMemoryLines(
  memories: MemoryItem[],
  tree: RelationshipTree | undefined,
  text: string,
): string[] {
  const people = findPeopleMentioned(tree, text).filter((person) => person.id !== SELF_ID);
  if (people.length === 0) return [];
  const ids = new Set(people.map((person) => person.id));
  const byId = new Map(people.map((person) => [person.id, person.name]));
  const linked = memories
    .filter((memory) => memory.status !== 'hidden' && (memory.people ?? []).some((id) => ids.has(id)))
    .sort((a, b) => (a.status === b.status ? 0 : a.status === 'confirmed' ? -1 : 1));
  return linked.map((memory) => {
    const names = [...new Set(
      (memory.people ?? [])
        .filter((id) => ids.has(id))
        .map((id) => byId.get(id) ?? '')
        .filter(Boolean),
    )].join(' and ');
    return `Memory about ${names || 'them'}: ${memory.text}`.slice(0, 500);
  });
}

/** Remove one person link from a memory (the review ×). The stored links
 * are the source of truth, so the removal sticks. */
export function removePersonLink(memory: MemoryItem, personId: string): MemoryItem {
  return { ...memory, people: (memory.people ?? []).filter((id) => id !== personId) };
}

/** Remove the card link from a memory (the review ×). */
export function removeCardLink(memory: MemoryItem): MemoryItem {
  const { cardId: _dropped, ...rest } = memory;
  return rest;
}
