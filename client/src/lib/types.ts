// Shared data model for The Living Tarot.
// Persistence lives behind the StoreAdapter interface (see store.ts); the
// React code only ever talks to the Db shape below.

export type VoiceId = 'familiar' | 'mystic' | 'interpreter';
export type DeckId = 'rws' | 'marseille' | 'midnight';

export interface Profile {
  name: string;
  lifeContext: string;
  people: string;
  goals: string;
  concerns: string;
  themes: string[];
  preferredVoice: VoiceId;
  /** The medium's chosen name. Optional so older saved profiles keep working. */
  readerName?: string;
  createdAt: string;
}

/** True when the reader knows nothing about the person's life yet — no
 * profile at all, or one with only a name. Those readings deserve the
 * "set up my reader" invitation, not just brand-new accounts. */
export function profileLacksContext(profile: Profile | null | undefined): boolean {
  if (!profile) return true;
  const fields = [profile.lifeContext, profile.goals, profile.concerns, profile.people];
  return !fields.some((field) => (field ?? '').trim()) && (profile.themes ?? []).length === 0;
}

export interface DrawnCard {
  cardId: string;
  position: number;
  positionLabel: string;
  positionMeaning: string;
  reversed: boolean;
}

export type CardSelection = Pick<DrawnCard, 'cardId' | 'reversed'>;

export interface ReadingSetup {
  question: string;
  spreadName: string;
  mode: 'draw' | 'physical';
  drawn: CardSelection[];
  physical: Partial<Record<number, CardSelection>>;
}

export interface Reflection {
  text: string;
  at: string;
}

export interface Reading {
  id: string;
  spreadName: string;
  question: string;
  cards: DrawnCard[];
  interpretation: string;
  personalizedGuidance?: string;
  createdAt: string;
  status: 'draft' | 'complete';
  reflections: Reflection[];
  physicalDeck: boolean;
  deckId?: DeckId;
  firstStep?: 'read' | 'talk';
  nextPromptIndex?: number;
}

export interface PersonalAssociation {
  text: string;
  at: string;
}

export interface Signifier {
  kind: 'self' | 'other' | 'relationship' | 'period' | 'situation';
  label: string;
  temporary: boolean;
}

export interface LexiconEntry {
  cardId: string;
  /** The user's own working meaning for this card, set when they ask the
   * reader to remember one. It sits on top of the synthesized meaning. */
  personalMeaning?: string;
  personalAssociations: PersonalAssociation[];
  signifier?: Signifier;
}

export type MemoryKind = 'person' | 'relationship' | 'goal' | 'concern' | 'event';
export type MemoryStatus = 'confirmed' | 'suggested' | 'hidden';

// --- Relationship tree -----------------------------------------------------
// People are nodes; memories and readings link to nodes instead of
// mentioning names in flat text. Nothing about a real person goes in
// without the user confirming it first — the tree is only ever written
// from a confirmed proposal (onboarding recap, import review, tree-file load).

export interface TreePerson {
  id: string;
  name: string;
  kind: 'person' | 'dog';
  /** Who they are to the user, in the user's words. Blank when unknown —
   * never guessed, never filled with something plausible. */
  relationship: string;
  /** Where things stand, in the user's words. */
  standing: string;
  /** Cards that stand for them, in the user's words (e.g. "Knight of Cups"). */
  signifiers: string[];
  alsoKnownAs: string[];
  keyFacts: string[];
  currentThreads: string[];
}

export interface TreeEdge {
  from: string;
  to: string;
  /** How the two are connected, in the user's words. */
  label: string;
}

export interface TreeEvent {
  id: string;
  /** Date as stated, e.g. "2026-11-15" or "2026-11-13~14". Blank when unknown. */
  date: string;
  text: string;
  /** Ids of the people involved. */
  people: string[];
}

export interface RelationshipTree {
  people: TreePerson[];
  edges: TreeEdge[];
  events: TreeEvent[];
}

export interface MemoryItem {
  id: string;
  text: string;
  kind: MemoryKind;
  timeframe: 'current' | 'past';
  status: MemoryStatus;
  source: string;
  confidence: 'high' | 'medium' | 'low';
  createdAt: string;
  /** Ids of tree people this memory is about, matched from names in the
   * text at filing time. Only people the tree actually knows — a name
   * with no node gets no link, never guessed. The user can remove a
   * wrong link in review; the stored links are the source of truth. */
  people?: string[];
  /** Card this memory's theme attaches to, when the cards suggested the
   * memory and the text names the card. Surfaces with the card's
   * personal lexicon entry when that card is drawn. */
  cardId?: string;
}

export interface ChatMessage {
  id: string;
  readingId: string;
  role: 'reader' | 'user';
  text: string;
  at: string;
  gemini?: 'current-reading' | 'with-saved-context';
  /** A catalog spread the reader suggested in this message. The chat renders
   * it as a button that seeds the reading table. */
  suggestedSpread?: string;
}

export interface JournalEntry {
  id: string;
  text: string;
  cardIds: string[];
  at: string;
}

export const DB_VERSION = 1;

export interface Db {
  version: number;
  profile: Profile | null;
  hasStarted?: boolean;
  preferredDeck?: DeckId;
  allowReversals?: boolean;
  useGeminiReader?: boolean;
  geminiSavedContext?: boolean;
  readingSetup?: ReadingSetup;
  readings: Reading[];
  lexicon: Record<string, LexiconEntry>;
  memories: MemoryItem[];
  chat: ChatMessage[];
  journal: JournalEntry[];
  /** Structured relationship tree. Absent until the user confirms one. */
  tree?: RelationshipTree;
  /** True once the "bring your people with you" file offer has been shown
   * and answered (loaded or dismissed), so it never nags. */
  treeOffered?: boolean;
}

export function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}
