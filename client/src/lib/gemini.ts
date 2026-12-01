import { getCard, getSpread } from './knowledge';
import { linkedMemoryLines } from './memory';
import { validateImportProposal, type ImportProposal } from './importFlow';
import { personalAssociation } from './readingContext';
import { treeContextLines } from './relationshipTree';
import { memoryCandidates, rankCandidates } from './relevance';
import type { ChatMessage, Db, Reading, VoiceId } from './types';

export interface GeminiReply {
  text: string;
  /** A catalog spread the reader recommended, validated against the local
   * catalog. Set only when the reply carries a usable suggestion. */
  suggestedSpread?: string;
  /** A clarifier card the reader pulled, drawn server-side. The caller lays
   * it on the table and asks for its interpretation. */
  pulledCard?: { id: string; reversed: boolean; reason: string };
}

// Same-origin dev server by default; set VITE_TAROT_API_URL to point at the
// hosted proxy (no trailing slash) for builds that have no local server.
const apiBase = (import.meta.env.VITE_TAROT_API_URL as string | undefined ?? '').replace(/\/$/, '');
const keyEndpoint = `${apiBase}/api/reader/gemini-key`;
const readingEndpoint = `${apiBase}/api/reader/gemini`;

// Closed-test builds bake the proxy's shared secret in at build time
// (VITE_TAROT_PROXY_SECRET). The secret is the beta auth mechanism from
// P1-4; release builds move to per-install identity instead.
const proxySecret = (import.meta.env.VITE_TAROT_PROXY_SECRET as string | undefined ?? '').trim();
const proxyAuthHeaders: Record<string, string> = proxySecret ? { Authorization: `Bearer ${proxySecret}` } : {};

/** What travels with a drawn card: the reader's own association for it,
 * plus any memories whose theme attaches to this card. Card-linked
 * memories surface with the card's personal lexicon entry. */
function cardAssociation(db: Db, cardId: string): string | undefined {
  const personal = personalAssociation(db.lexicon[cardId])?.slice(0, 800);
  const linked = db.memories
    .filter((memory) => memory.status !== 'hidden' && memory.cardId === cardId)
    .map((memory) => `Memory: ${memory.text}`.slice(0, 500));
  const parts = [personal, ...linked].filter((part): part is string => Boolean(part));
  return parts.length > 0 ? parts.join('\n') : undefined;
}

export async function geminiConfigured(signal?: AbortSignal): Promise<boolean> {
  const response = await fetch(keyEndpoint, { signal, cache: 'no-store', headers: proxyAuthHeaders });
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return false;
  return (await response.json()).configured === true;
}

export async function connectGemini(key: string): Promise<void> {
  const response = await fetch(keyEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...proxyAuthHeaders },
    body: JSON.stringify({ key }),
  });
  if (response.headers.get('content-type')?.includes('application/json')) {
    const result = await response.json();
    if (response.ok && result.configured === true) return;
    if (typeof result.error === 'string') throw new Error(result.error);
  }
  throw new Error('Could not reach the local Gemini connection.');
}

export async function requestGeminiReply(
  reading: Reading,
  db: Db,
  voice: VoiceId,
  messages: ChatMessage[],
  mode: 'reading' | 'follow-up',
  message: string | undefined,
  signal: AbortSignal,
  options?: { clarifier?: { id: string; reversed: boolean; reason: string } },
): Promise<GeminiReply> {
  const context = [reading.question, message].filter(Boolean).join(' ');
  // The kernel decides what the model gets told: ranked by topic overlap,
  // recency, and confirmation status — the same ordering the local reader
  // itself uses. Confirmed memories sharing at least two topics only.
  // The relationship tree goes first: when the question names someone, their
  // node, recent events, and past readings travel ahead of the general pile.
  const rankedMemories = db.geminiSavedContext
    ? rankCandidates(memoryCandidates(db.memories), { question: context })
      .filter(({ candidate, topics }) => candidate.kind === 'memory' && topics.length >= 2)
      .slice(0, 2)
      .map(({ candidate }) => db.memories.find((m) => m.id === candidate.key)?.text.slice(0, 500))
      .filter((text): text is string => Boolean(text))
    : [];
  const treeLines = db.geminiSavedContext ? treeContextLines(db.tree, context, db.readings) : [];
  // Memories linked to a person the question names travel with the
  // subgraph, ahead of the general pile — the same way tree events
  // already surface.
  const linkedLines = db.geminiSavedContext ? linkedMemoryLines(db.memories, db.tree, context) : [];
  // Four short lines is still a small prompt; the subgraph (person,
  // events, linked memories) needs the room before the general pile.
  const memories = [...treeLines, ...linkedLines, ...rankedMemories].slice(0, 4);
  const chat = messages.filter((turn) => turn.role === 'user' || turn.gemini === 'current-reading'
    || (db.geminiSavedContext && turn.gemini === 'with-saved-context'));
  // Cards past the spread's own positions are clarifiers pulled mid-chat:
  // they travel with their own label and reason.
  const spreadSize = getSpread(reading.spreadName)?.cards ?? reading.cards.length;
  const response = await fetch(readingEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...proxyAuthHeaders },
    signal,
    body: JSON.stringify({
      mode,
      voice,
      spread: reading.spreadName,
      question: reading.question.slice(0, 2500),
      allowReversals: db.allowReversals ?? true,
      cards: reading.cards.map((card, index) => ({
        id: card.cardId,
        position: card.position,
        reversed: card.reversed,
        association: db.geminiSavedContext ? cardAssociation(db, card.cardId) : undefined,
        ...(index >= spreadSize ? { label: card.positionLabel, meaning: card.positionMeaning } : {}),
      })),
      ...(options?.clarifier ? { clarifier: options.clarifier } : {}),
      chat: chat.slice(-6).map(({ role, text }) => ({ role, text: text.slice(0, 2400) })),
      message: message?.slice(0, 2500),
      memories,
      profileName: db.geminiSavedContext ? db.profile?.name?.trim() || undefined : undefined,
      mediumName: db.geminiSavedContext ? db.profile?.readerName?.trim() || undefined : undefined,
    }),
  });
  if (!response.ok) {
    let message = 'Gemini reader unavailable.';
    if (response.headers.get('content-type')?.includes('application/json')) {
      const data = await response.json();
      if (typeof data.error === 'string') message = data.error;
    }
    const error = new Error(message) as Error & { status: number };
    error.status = response.status;
    throw error;
  }
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('Gemini reader unavailable.');
  }
  const data = await response.json();
  if (typeof data.text !== 'string' || !data.text.trim()) throw new Error('Gemini returned an empty reading.');
  const suggested = typeof data.suggestedSpread === 'string' ? data.suggestedSpread.trim() : '';
  const pull = data.pulledCard;
  const reason = pull && typeof pull === 'object' && typeof pull.reason === 'string' ? pull.reason.trim().slice(0, 240) : '';
  const pulledCard = pull && typeof pull === 'object' && typeof pull.id === 'string' && getCard(pull.id) && reason
    ? { id: pull.id, reversed: pull.reversed === true, reason }
    : undefined;
  return {
    text: data.text,
    suggestedSpread: suggested && getSpread(suggested) ? suggested : undefined,
    ...(pulledCard ? { pulledCard } : {}),
  };
}

/** Ask the model to distill the querent's own words into one plain-words
 * memory line. Best-effort by design: anything off (no key, offline, bad
 * shape, aborted) resolves null and the caller keeps the verbatim quote. */
export async function requestMemoryDistill(
  reading: Reading,
  db: Db,
  messages: ChatMessage[],
  signal: AbortSignal,
): Promise<string | null> {
  try {
    const chat = messages.filter((turn) => turn.role === 'user')
      .slice(-8)
      .map(({ text }) => ({ role: 'user', text: text.slice(0, 800) }));
    if (chat.length === 0) return null;
    const response = await fetch(readingEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...proxyAuthHeaders },
      signal,
      body: JSON.stringify({
        mode: 'distill',
        voice: db.profile?.preferredVoice ?? 'familiar',
        question: reading.question.slice(0, 500),
        chat,
      }),
    });
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return null;
    const data = await response.json();
    if (typeof data.text !== 'string' || !data.text.trim()) return null;
    return data.text.trim().slice(0, 140);
  } catch {
    return null;
  }
}

/** Extract candidate people and life events from an imported file, through
 * the same Gemini-via-proxy path as readings — never a tester-supplied key.
 * Returns only a proposal: the caller shows every row for confirmation and
 * nothing saves until the user says so. Throws a plain-words error when
 * the proxy is unreachable, the model answers unusably, or nothing
 * extractable comes back. */
export async function requestImportExtraction(
  documentText: string,
  signal: AbortSignal,
): Promise<ImportProposal> {
  const text = documentText.trim();
  if (!text) throw new Error('That file came out empty.');
  let response: Response;
  try {
    response = await fetch(readingEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...proxyAuthHeaders },
      signal,
      body: JSON.stringify({
        mode: 'extract',
        voice: 'familiar',
        document: text.slice(0, 30_000),
      }),
    });
  } catch {
    throw new Error('I couldn’t reach the reader to look through that file. Try again shortly.');
  }
  if (!response.ok) {
    let message = 'I couldn’t look through that file just now. Try again shortly.';
    if (response.headers.get('content-type')?.includes('application/json')) {
      const data = await response.json().catch(() => null);
      if (data && typeof data.error === 'string' && data.error.trim()) message = data.error;
    }
    const error = new Error(message) as Error & { status: number };
    error.status = response.status;
    throw error;
  }
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('I couldn’t look through that file just now. Try again shortly.');
  }
  const data = await response.json();
  if (typeof data.text !== 'string' || !data.text.trim()) {
    throw new Error('I couldn’t pull anyone out of that file. Try a different file, or tell me about them in the conversation instead.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(data.text);
  } catch {
    throw new Error('I couldn’t pull anyone out of that file. Try a different file, or tell me about them in the conversation instead.');
  }
  const proposal = validateImportProposal(parsed);
  if (!proposal) {
    throw new Error('I couldn’t find any people or moments in that file. Try a different file, or tell me about them in the conversation instead.');
  }
  return proposal;
}
