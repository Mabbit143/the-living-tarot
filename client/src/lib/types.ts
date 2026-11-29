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

export interface MemoryItem {
  id: string;
  text: string;
  kind: MemoryKind;
  timeframe: 'current' | 'past';
  status: MemoryStatus;
  source: string;
  confidence: 'high' | 'medium' | 'low';
  createdAt: string;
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
}

export function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}
