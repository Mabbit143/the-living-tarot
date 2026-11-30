import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import GeminiSettings from './GeminiSettings';
import ReadingInterpretation from './ReadingInterpretation';
import RichText from './RichText';
import SpreadCards from './SpreadCards';
import VoiceInputButton from './VoiceInputButton';
import { appendTranscript } from '../lib/voiceInput';
import { readingDeck } from '../lib/decks';
import { geminiConfigured, requestGeminiReply, requestMemoryDistill } from '../lib/gemini';
import { getCard, getSpread, readerDisplayName } from '../lib/knowledge';
import type { GeminiReply } from '../lib/gemini';
import {
  conversationOpening,
  detectRememberRequest,
  requestsInterpretation,
} from '../lib/reader';
import { suggestMemories } from '../lib/memory';
import type { ChatMessage, Db, DrawnCard, Reading, VoiceId } from '../lib/types';
import { newId, nowIso } from '../lib/types';

interface Props {
  reading: Reading;
  db: Db;
  updateDb: (fn: (db: Db) => Db) => void;
  onDone: () => void;
  onBack: () => void;
  onSetupReader?: () => void;
}

/** Lay a pulled clarifier on the table. Idempotent by card: a re-commit of
 * the same pull never duplicates the card. */
function withPulledCard(d: Db, readingId: string, pull: { id: string; reversed: boolean; reason: string }): Db {
  const current = d.readings.find((r) => r.id === readingId);
  if (!current || current.cards.some((c) => c.cardId === pull.id)) return d;
  const drawn: DrawnCard = {
    cardId: pull.id,
    reversed: pull.reversed,
    position: current.cards.reduce((m, c) => Math.max(m, c.position), 0) + 1,
    positionLabel: 'Clarifier',
    positionMeaning: pull.reason,
  };
  return {
    ...d,
    readings: d.readings.map((r) => (r.id === readingId ? { ...r, cards: [...r.cards, drawn] } : r)),
  };
}

function StartSpreadButton({ name, disabled, onStart }: { name: string; disabled: boolean; onStart: (name: string) => void }) {
  return (
    <div className="row" style={{ marginTop: '0.4rem' }}>
      <button className="primary" disabled={disabled} onClick={() => onStart(name)}>
        Start this spread: {name}
      </button>
    </div>
  );
}

export default function ChatReader({ reading, db, updateDb, onDone, onBack, onSetupReader }: Props) {
  const spread = getSpread(reading.spreadName);
  const [voice, setVoice] = useState<VoiceId>(db.profile?.preferredVoice ?? 'familiar');
  const [input, setInput] = useState('');
  const [rememberText, setRememberText] = useState<Record<string, string>>({});
  const inputRef = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(false);
  const [readerNotice, setReaderNotice] = useState('');
  const [needsKey, setNeedsKey] = useState(false);
  const activeRequest = useRef<AbortController | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const interpretationHeadingRef = useRef<HTMLHeadingElement>(null);
  const guidanceHeading = useRef<HTMLHeadingElement>(null);
  const hadGuidance = useRef(Boolean(reading.personalizedGuidance));

  useEffect(() => {
    if (!reading.personalizedGuidance || hadGuidance.current) return;
    hadGuidance.current = true;
    if (db.profile) setVoice(db.profile.preferredVoice);
    guidanceHeading.current?.focus();
  }, [reading.personalizedGuidance, db.profile]);

  const messages: ChatMessage[] = db.chat
    .filter((m) => m.readingId === reading.id)
    .sort((a, b) => a.at.localeCompare(b.at));
  const delivered = Boolean(reading.interpretation);
  const originalReply = delivered ? messages.find((message) => (
    message.role === 'reader' && message.text === reading.interpretation
  )) : undefined;
  const conversation = messages.filter((message) => message.id !== originalReply?.id);
  const readOnOpen = reading.firstStep ? reading.firstStep === 'read' : !reading.question.trim();
  const canSkipToReading = Boolean(!delivered && spread && messages.length > 0);
  const hasReply = Boolean(input.trim());
  const userTexts = messages.filter((m) => m.role === 'user').map((m) => m.text);
  // Best-effort distillation: once the reading lands, the model turns the
  // querent's own words into one clean memory line. Until (or unless) it
  // arrives, suggestions keep the verbatim quote.
  const [distilledMemory, setDistilledMemory] = useState<string | null>(null);
  const distillTried = useRef(false);
  useEffect(() => {
    if (!delivered || distillTried.current || userTexts.length === 0) return;
    distillTried.current = true;
    const controller = new AbortController();
    void requestMemoryDistill(reading, db, messages, controller.signal).then((line) => {
      if (line) setDistilledMemory(line);
    });
    return () => controller.abort();
  }, [delivered]);
  const suggestions = delivered ? suggestMemories(reading, userTexts, distilledMemory ?? undefined) : [];
  const newSuggestionCount = suggestions.filter(
    (suggestion) => !db.memories.some((memory) => memory.text === suggestion.text),
  ).length;

  function messagesForReply(text: string, userText?: string, gemini?: ChatMessage['gemini'], suggestedSpread?: string): ChatMessage[] {
    const fields = { readingId: reading.id, at: nowIso() };
    const reply: ChatMessage = { ...fields, id: newId(), role: 'reader', text, gemini, suggestedSpread };
    return userText
      ? [{ ...fields, id: newId(), role: 'user', text: userText }, reply]
      : [reply];
  }

  function reply(
    text: string,
    userText?: string,
    interpretation?: string,
    gemini?: ChatMessage['gemini'],
    suggestedSpread?: string,
  ) {
    const turn = messagesForReply(text, userText, gemini, suggestedSpread);
    updateDb((d) => ({
      ...d,
      chat: [...d.chat, ...turn],
      readings: interpretation
        ? d.readings.map((r) => r.id === reading.id ? { ...r, interpretation } : r)
        : d.readings,
    }));
  }

  async function respond(mode: 'reading' | 'follow-up', userText?: string) {
    if (activeRequest.current) return;
    const write = (text: string, suggestedSpread: string | undefined, gemini?: ChatMessage['gemini']) =>
      reply(text, userText, mode === 'reading' ? text : undefined, gemini, suggestedSpread);

    const controller = new AbortController();
    activeRequest.current = controller;
    setReaderNotice('');
    setLoading(true);
    // A clarifier pull lays a real card on the table, then asks the reader
    // to interpret it — the same two-call rhythm as a talk-first answer.
    // Returns false when the request was aborted midway.
    async function interpretPull(
      baseMessages: ChatMessage[],
      pull: NonNullable<GeminiReply['pulledCard']>,
      gemini: ChatMessage['gemini'],
    ): Promise<boolean> {
      const interp = await requestGeminiReply(reading, db, voice, baseMessages, 'follow-up',
        `Interpret the clarifier for: ${pull.reason}`, controller.signal, { clarifier: pull });
      if (controller.signal.aborted) return false;
      reply(interp.text, undefined, undefined, gemini, interp.suggestedSpread);
      return true;
    }
    try {
      // A talk-first answer earns a reply in the chat first, so the reader
      // talks back instead of silently dealing the reading it shaped.
      if (mode === 'reading' && userText) {
        const gemini = db.geminiSavedContext ? 'with-saved-context' : 'current-reading';
        const chatReply = await requestGeminiReply(reading, db, voice, messages, 'follow-up', userText, controller.signal);
        if (controller.signal.aborted) return;
        const firstTurn = messagesForReply(chatReply.text, userText, gemini, chatReply.suggestedSpread);
        const readingReply = await requestGeminiReply(reading, db, voice, [...messages, ...firstTurn], 'reading', userText, controller.signal);
        if (controller.signal.aborted) return;
        const readingTurn = messagesForReply(readingReply.text, undefined, gemini, readingReply.suggestedSpread ?? chatReply.suggestedSpread);
        const pull = readingReply.pulledCard ?? chatReply.pulledCard;
        if (pull && getCard(pull.id)) {
          updateDb((d) => withPulledCard({
            ...d,
            chat: [...d.chat, ...firstTurn, ...readingTurn],
            readings: d.readings.map((r) => (r.id === reading.id ? { ...r, interpretation: readingReply.text } : r)),
          }, reading.id, pull));
          await interpretPull([...messages, ...firstTurn, ...readingTurn], pull, gemini);
          return;
        }
        updateDb((d) => ({
          ...d,
          chat: [...d.chat, ...firstTurn, ...readingTurn],
          readings: d.readings.map((r) => (r.id === reading.id ? { ...r, interpretation: readingReply.text } : r)),
        }));
        return;
      }
      const followUp = await requestGeminiReply(reading, db, voice, messages, mode, userText, controller.signal);
      if (controller.signal.aborted) return;
      const gemini = db.geminiSavedContext ? 'with-saved-context' : 'current-reading';
      const followPull = followUp.pulledCard;
      if (followPull && getCard(followPull.id)) {
        const pullTurn = messagesForReply(followUp.text, userText, gemini, followUp.suggestedSpread);
        updateDb((d) => withPulledCard({ ...d, chat: [...d.chat, ...pullTurn] }, reading.id, followPull));
        await interpretPull([...messages, ...pullTurn], followPull, gemini);
        return;
      }
      write(followUp.text, followUp.suggestedSpread, gemini);
    } catch (error) {
      if (!controller.signal.aborted) {
        // No local fallback is offered: readings come from Gemini. Keep the
        // reader's words in the box so nothing they typed is lost.
        if (userText) setInput(userText);
        if ((error as { status?: number } | null)?.status === 503) setNeedsKey(true);
        setReaderNotice(error instanceof Error ? error.message : 'Gemini is unavailable right now. Try again shortly.');
      }
    } finally {
      if (!controller.signal.aborted) {
        activeRequest.current = null;
        setLoading(false);
      }
    }
  }

  // A saved draft already has its last prompt or interpretation in the transcript.
  useLayoutEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, []);

  useLayoutEffect(() => {
    if (!delivered) return;
    const heading = interpretationHeadingRef.current;
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: 'nearest' });
  }, [delivered]);

  useEffect(() => {
    if (messages.length > 0 || delivered) return;
    // Defer the first turn so React can discard its development-only rehearsal.
    const start = window.setTimeout(() => {
      if (readOnOpen) void respond('reading');
      else if (spread) reply(conversationOpening(reading.question, voice));
    }, 0);
    return () => window.clearTimeout(start);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => () => activeRequest.current?.abort(), []);

  // Surface the connect step where the reading happens: first-timers should
  // never have to back out to the table to discover it.
  useEffect(() => {
    const controller = new AbortController();
    void geminiConfigured(controller.signal).then((configured) => {
      if (!configured) setNeedsKey(true);
    }).catch(() => {
      // No API route (static build) or unreachable server: no banner.
    });
    return () => controller.abort();
  }, []);

  function send() {
    const text = input.trim();
    if (!text || loading) return;
    setInput('');

    if (!delivered && spread && requestsInterpretation(text)) {
      void respond('reading', text);
      return;
    }

    // Did the user ask the reader to remember a meaning for a card?
    const remember = detectRememberRequest(text, reading.cards);
    if (remember) {
      const card = getCard(remember.cardId);
      savePersonalMeaning(
        remember.cardId,
        remember.meaning,
        `Remembered — ${card?.name ?? 'that card'} is now "${remember.meaning}" in your lexicon. It will read that way from here on, until you change it.`,
        text,
      );
      return;
    }

    if (!delivered && spread) {
      void respond('reading', text);
      return;
    }
    void respond('follow-up', text);
  }

  function completeReading() {
    const createdAt = nowIso();
    const newMemories = suggestions.map((suggestion) => ({ ...suggestion, id: newId(), createdAt }));
    updateDb((d) => ({
      ...d,
      readings: d.readings.map((r) =>
        r.id === reading.id ? { ...r, status: 'complete' as const } : r,
      ),
      memories: [
        ...d.memories,
        ...newMemories.filter((s) => !d.memories.some((m) => m.text === s.text)),
      ],
    }));
    onDone();
  }

  function savePersonalMeaning(cardId: string, text: string, response: string, userText?: string) {
    const turn = messagesForReply(response, userText);
    const at = nowIso();
    updateDb((d) => {
      const entry = d.lexicon[cardId] ?? { cardId, personalAssociations: [] };
      return {
        ...d,
        chat: [...d.chat, ...turn],
        lexicon: {
          ...d.lexicon,
          [cardId]: {
            ...entry,
            personalMeaning: text,
            personalAssociations: [...entry.personalAssociations, { text, at }],
          },
        },
      };
    });
  }

  function rememberMeaning(cardId: string) {
    const text = (rememberText[cardId] ?? '').trim();
    if (!text) return;
    savePersonalMeaning(cardId, text, `Noted — I will remember that meaning for ${getCard(cardId)?.name}.`);
    setRememberText((r) => ({ ...r, [cardId]: '' }));
  }

  /** Seed the reading table with the reader's suggested spread and take the
   * user there, keeping this reading's question so they can edit it. */
  function startSuggestedSpread(spreadName: string) {
    if (!getSpread(spreadName)) return;
    updateDb((d) => ({
      ...d,
      readingSetup: { question: reading.question, spreadName, mode: 'draw', drawn: [], physical: {} },
    }));
    onBack();
  }

  const cards = <SpreadCards cards={reading.cards} deck={readingDeck(reading)} />;

  return (
    <div className="reader-view">
      <div className="row space-between reader-toolbar">
        <button className="ghost" onClick={onBack}>
          ← Back to the table
        </button>
        <div className="row">
          <label htmlFor="chat-reader-voice" style={{ margin: 0 }} title="Applies to follow-up replies; the reading above stays as written.">Voice for follow-ups:</label>
          <select
            id="chat-reader-voice"
            value={voice}
            disabled={loading}
            onChange={(e) => setVoice(e.target.value as VoiceId)}
            style={{ width: 'auto' }}
          >
            <option value="familiar">The Familiar</option>
            <option value="mystic">The Mystic</option>
            <option value="interpreter">The Interpreter</option>
          </select>
        </div>
      </div>

      <div className="card reader-sheet">
        <h2 ref={headingRef} tabIndex={-1} style={{ overflowWrap: 'anywhere' }}>
          {reading.spreadName}
        </h2>
        {reading.question && <p className="reading-question muted">“{reading.question}”</p>}
        {loading && messages.length === 0 && <p className="small muted" role="status">Reading the cards…</p>}
        <div className={`reader-columns${delivered ? ' reader-columns--delivered' : ''}`}>
          {delivered && (
            <article className="reader-main-reading">
              <ReadingInterpretation reading={reading} headingRef={interpretationHeadingRef} onAnswerQuestion={() => inputRef.current?.focus()} />
              {reading.personalizedGuidance && !reading.interpretation.includes('A question for your situation') ? (
                <section className="personalized-guidance" aria-labelledby="personalized-guidance-heading">
                  <h3 id="personalized-guidance-heading" tabIndex={-1} ref={guidanceHeading}>Personalized guidance</h3>
                  <p className="reading-copy">{reading.personalizedGuidance}</p>
                </section>
              ) : onSetupReader && (
                <section className="personalized-guidance" aria-labelledby="reader-setup-invitation">
                  <h3 id="reader-setup-invitation">Guidance for your situation</h3>
                  <p>Share a little about what’s on your mind to get a follow-up for this spread.</p>
                  <button className="ghost" onClick={onSetupReader} disabled={loading}>Set up my reader</button>
                </section>
              )}
              <div className="row reading-finish">
                <button className="primary" onClick={completeReading} disabled={loading}>
                  Complete this reading
                </button>
                {newSuggestionCount > 0 && (
                  <span className="small muted">
                    {newSuggestionCount} memory {newSuggestionCount === 1 ? 'suggestion' : 'suggestions'} to review after completing.
                  </span>
                )}
              </div>
            </article>
          )}
          <div className="reader-companion">
            {delivered && reading.cards.length > 3 ? (
              <details className="reading-disclosure reader-support">
                <summary>Cards in this spread</summary>
                {cards}
              </details>
            ) : <div className={delivered ? 'reading-card-strip reader-support' : undefined}>{!delivered && reading.firstStep === 'talk' && !reading.physicalDeck
                ? 'Your cards are face down for now - they will be revealed when you ask for the reading.'
                : cards}</div>}
            {!delivered && reading.firstStep === 'talk' && !reading.physicalDeck && (
              <p className="muted small" role="status" style={{ marginTop: '0.5rem' }}>
                Talk as much as you like first.
              </p>
            )}

            <div className={delivered ? 'reader-support' : undefined}>
              {delivered && <h3>Talk about this reading</h3>}
              {needsKey && (
                <div className="banner" role="status">
                  <strong className="gold">Connect Gemini to get this reading.</strong>
                  <GeminiSettings db={db} updateDb={updateDb} onConnected={() => {
                    setNeedsKey(false);
                    setReaderNotice('');
                  }} />
                </div>
              )}
              <div className="chat" role="log" aria-label="Reading conversation">
                {conversation.map((m) => (
                  <div key={m.id} className={`chat-msg ${m.role}`}>
                    <strong className="chat-speaker">{m.role === 'reader' ? readerDisplayName(db.profile, voice) : 'You'}</strong>
                    {m.role === 'reader' ? <RichText text={m.text} /> : m.text}
                    {m.role === 'reader' && m.suggestedSpread && getSpread(m.suggestedSpread) && (
                      <StartSpreadButton name={m.suggestedSpread} disabled={loading} onStart={startSuggestedSpread} />
                    )}
                  </div>
                ))}
              </div>

              {canSkipToReading && (
                <div className="row" style={{ marginBottom: '0.6rem' }}>
                  <button className={hasReply ? 'ghost' : 'primary'} onClick={() => void respond('reading')} disabled={loading}>
                    Read the cards
                  </button>
                </div>
              )}
              <div className="chat-input-row">
                <input
                  ref={inputRef}
                  value={input}
                  disabled={loading}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') send();
                  }}
                  placeholder="Talk to the reader…"
                  aria-label="Talk to the reader"
                />
                <VoiceInputButton
                  onTranscript={(text) => setInput((prev) => appendTranscript(prev, text))}
                  disabled={loading}
                />
                <button className={!canSkipToReading || hasReply ? 'primary' : 'ghost'} onClick={send} disabled={loading || !hasReply}>
                  Send
                </button>
              </div>
              {((loading && messages.length > 0) || readerNotice) && (
                <p className="small muted" role="status">
                  {loading ? 'Gemini is preparing a reply…' : readerNotice}
                </p>
              )}
            </div>
          </div>
        </div>
      </div>

      {delivered && (
        <details className="reading-disclosure card personal-meanings">
          <summary>Add personal card meanings</summary>
          <p className="small muted">
            If a card means something of your own to you, tell the reader and it will remember —
            that meaning becomes part of your lexicon. You can also just type it in chat, e.g.
            “remember the Star means hope after a long night for me”.
          </p>
          {reading.cards.map((d) => {
            const card = getCard(d.cardId);
            const entry = db.lexicon[d.cardId];
            return (
              <div key={d.position} style={{ marginBottom: '0.8rem' }}>
                <label htmlFor={`remember-${d.cardId}`}>
                  {card?.name}
                  {entry?.personalMeaning ? ` — yours: “${entry.personalMeaning}”` : ''}
                </label>
                <div className="chat-input-row">
                  <input
                    id={`remember-${d.cardId}`}
                    value={rememberText[d.cardId] ?? ''}
                    onChange={(e) =>
                      setRememberText((r) => ({ ...r, [d.cardId]: e.target.value }))
                    }
                    placeholder={`What does ${card?.name} mean to you?`}
                  />
                  <VoiceInputButton
                    label={`Speak what ${card?.name} means to you`}
                    onTranscript={(text) =>
                      setRememberText((r) => ({
                        ...r,
                        [d.cardId]: appendTranscript(r[d.cardId] ?? '', text),
                      }))
                    }
                  />
                  <button onClick={() => rememberMeaning(d.cardId)}>Remember</button>
                </div>
              </div>
            );
          })}
        </details>
      )}
    </div>
  );
}
