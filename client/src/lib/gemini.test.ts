import { afterEach, describe, expect, it } from 'vitest';
import { requestGeminiReply, requestImportExtraction, requestMemoryDistill } from './gemini';
import { emptyTree } from './relationshipTree';
import { emptyDb } from './store';
import type { Reading } from './types';

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

let lastRequestBody: unknown = null;

function stubFetch(status: number, body: unknown, contentType = 'application/json') {
  lastRequestBody = null;
  globalThis.fetch = ((_input: unknown, init?: { body?: string }) => {
    lastRequestBody = init?.body ? JSON.parse(init.body) : null;
    return Promise.resolve(new Response(
      typeof body === 'string' ? body : JSON.stringify(body),
      { status, headers: { 'Content-Type': contentType } },
    ));
  }) as typeof fetch;
}

function sentBody(): Record<string, any> {
  return lastRequestBody as Record<string, any>;
}

const reading: Reading = {
  id: 'r1',
  spreadName: 'Three-Card Spread',
  question: 'What next?',
  cards: [],
  interpretation: '',
  createdAt: '2026-11-26T00:00:00.000Z',
  status: 'draft',
  reflections: [],
  physicalDeck: false,
};

const call = () => requestGeminiReply(
  reading, emptyDb(), 'familiar', [], 'reading', 'hi', new AbortController().signal,
);

describe('requestGeminiReply errors', () => {
  it('carries the server message and 503 when no key is connected', async () => {
    stubFetch(503, { error: 'Connect Gemini to get readings.' });
    const failure = await call().then(() => null, (error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toBe('Connect Gemini to get readings.');
    expect((failure as { status?: number }).status).toBe(503);
  });

  it('carries the status for a loopback-only refusal', async () => {
    stubFetch(403, { error: 'Gemini is available on this computer only.' });
    const failure = await call().then(() => null, (error: unknown) => error);
    expect((failure as Error).message).toBe('Gemini is available on this computer only.');
    expect((failure as { status?: number }).status).toBe(403);
  });

  it('falls back to a generic message with status for non-JSON failures', async () => {
    stubFetch(500, 'boom', 'text/plain');
    const failure = await call().then(() => null, (error: unknown) => error);
    expect((failure as Error).message).toBe('Gemini reader unavailable.');
    expect((failure as { status?: number }).status).toBe(500);
  });

  it('returns the reading text on success', async () => {
    stubFetch(200, { text: 'The cards say go.' });
    await expect(call()).resolves.toEqual({ text: 'The cards say go.', suggestedSpread: undefined });
  });

  it('passes through a suggested spread from the catalog', async () => {
    stubFetch(200, { text: 'Try this layout.', suggestedSpread: 'Decision Spread' });
    await expect(call()).resolves.toEqual({ text: 'Try this layout.', suggestedSpread: 'Decision Spread' });
  });

  it('drops a suggested spread outside the catalog but keeps the text', async () => {
    stubFetch(200, { text: 'Try this layout.', suggestedSpread: 'No Such Spread' });
    await expect(call()).resolves.toEqual({ text: 'Try this layout.', suggestedSpread: undefined });
  });

  it('drops a non-string suggestion', async () => {
    stubFetch(200, { text: 'The cards say go.', suggestedSpread: 42 });
    await expect(call()).resolves.toEqual({ text: 'The cards say go.', suggestedSpread: undefined });
  });

  it('passes through a pulled clarifier with a known card', async () => {
    stubFetch(200, { text: 'Pulled one.', pulledCard: { id: 'the-fool', reversed: true, reason: 'the next step' } });
    await expect(call()).resolves.toEqual({
      text: 'Pulled one.',
      suggestedSpread: undefined,
      pulledCard: { id: 'the-fool', reversed: true, reason: 'the next step' },
    });
  });

  it('drops a pulled card outside the deck but keeps the text', async () => {
    stubFetch(200, { text: 'Pulled one.', pulledCard: { id: 'no-such-card', reversed: false, reason: 'why' } });
    await expect(call()).resolves.toEqual({ text: 'Pulled one.', suggestedSpread: undefined });
  });

  it('drops a pulled card with an empty reason', async () => {
    stubFetch(200, { text: 'Pulled one.', pulledCard: { id: 'the-fool', reversed: false, reason: '  ' } });
    await expect(call()).resolves.toEqual({ text: 'Pulled one.', suggestedSpread: undefined });
  });

  it('sends allowReversals and clarifier extras with their own labels', async () => {
    stubFetch(200, { text: 'ok' });
    const withExtra: Reading = {
      ...reading,
      cards: [
        { cardId: 'knight-of-cups', reversed: false, position: 1, positionLabel: 'Past', positionMeaning: 'past' },
        { cardId: 'king-of-wands', reversed: false, position: 2, positionLabel: 'Present', positionMeaning: 'now' },
        { cardId: 'page-of-pentacles', reversed: true, position: 3, positionLabel: 'Future', positionMeaning: 'next' },
        { cardId: 'the-fool', reversed: false, position: 4, positionLabel: 'Clarifier', positionMeaning: 'the next step' },
      ],
    };
    await requestGeminiReply(withExtra, { ...emptyDb(), allowReversals: false }, 'familiar', [], 'follow-up', 'more', new AbortController().signal);
    const body = sentBody();
    expect(body.allowReversals).toBe(false);
    expect(body.cards[0]).toEqual({ id: 'knight-of-cups', position: 1, reversed: false, association: undefined });
    expect(body.cards[3]).toEqual({
      id: 'the-fool', position: 4, reversed: false, association: undefined,
      label: 'Clarifier', meaning: 'the next step',
    });
  });

  it('echoes the clarifier flag for the interpret-after-pull call', async () => {
    stubFetch(200, { text: 'The Fool leaps.' });
    const clarifier = { id: 'the-fool', reversed: false, reason: 'the next step' };
    await requestGeminiReply(reading, emptyDb(), 'familiar', [], 'follow-up', 'go on', new AbortController().signal, { clarifier });
    expect(sentBody().clarifier).toEqual(clarifier);
  });
});

describe('requestMemoryDistill', () => {
  const distill = (messages: { role: string; text: string }[]) => requestMemoryDistill(
    reading, emptyDb(), messages as never, new AbortController().signal,
  );

  it('returns the distilled line and sends only user turns', async () => {
    stubFetch(200, { text: 'Weighing freelance work against a regular job' });
    await expect(distill([
      { role: 'reader', text: 'What weighs on you?' },
      { role: 'user', text: 'freelance or regualr job' },
    ])).resolves.toBe('Weighing freelance work against a regular job');
    expect(sentBody().mode).toBe('distill');
    expect(sentBody().chat).toEqual([{ role: 'user', text: 'freelance or regualr job' }]);
  });

  it('returns null when there is nothing to distill', async () => {
    stubFetch(200, { text: 'Anything' });
    await expect(distill([{ role: 'reader', text: 'Hello?' }])).resolves.toBeNull();
  });

  it('returns null on server refusal instead of throwing', async () => {
    stubFetch(503, { error: 'Connect Gemini to get readings.' });
    await expect(distill([{ role: 'user', text: 'something weighing' }])).resolves.toBeNull();
  });

  it('returns null on an empty or missing line', async () => {
    stubFetch(200, { text: '   ' });
    await expect(distill([{ role: 'user', text: 'something weighing' }])).resolves.toBeNull();
  });
});

describe('requestGeminiReply tree context', () => {
  function fixtureTree() {
    const tree = emptyTree('June');
    tree.people.push({
      id: 'mara', name: 'Mara', kind: 'person', relationship: 'my sister', standing: 'Going well',
      signifiers: [], alsoKnownAs: [], keyFacts: [], currentThreads: [],
    });
    tree.events.push({ id: 'e1', date: '', text: 'Mara called.', people: ['mara'] });
    return tree;
  }

  it('sends the named person’s subgraph ahead of the general memory pile', async () => {
    const db = {
      ...emptyDb(),
      geminiSavedContext: true,
      tree: fixtureTree(),
      memories: [{
        id: 'm1', text: 'A general worry about money.', kind: 'concern' as const,
        timeframe: 'current' as const, status: 'confirmed' as const, source: 'chat',
        confidence: 'high' as const, createdAt: '2026-11-29T00:00:00.000Z',
      }],
    };
    stubFetch(200, { text: 'The cards say steady.' });
    const named = { ...reading, question: 'What about Mara and me?' };
    await requestGeminiReply(named, db, 'familiar', [], 'reading', 'hi', new AbortController().signal);
    const memories = sentBody().memories as string[];
    expect(memories.length).toBeGreaterThan(0);
    expect(memories[0]).toContain('Mara — my sister');
  });

  it('sends no tree lines when the question names no one', async () => {
    const db = { ...emptyDb(), geminiSavedContext: true, tree: fixtureTree() };
    stubFetch(200, { text: 'The cards say steady.' });
    await requestGeminiReply(reading, db, 'familiar', [], 'reading', 'hi', new AbortController().signal);
    expect(sentBody().memories).toEqual([]);
  });

  it('includes a memory linked to the named person, ahead of the general pile', async () => {
    const db = {
      ...emptyDb(),
      geminiSavedContext: true,
      tree: fixtureTree(),
      memories: [
        {
          id: 'm1', text: 'Mara called about the move.', kind: 'concern' as const,
          timeframe: 'current' as const, status: 'confirmed' as const, source: 'you shared in Three-Card Spread',
          confidence: 'low' as const, createdAt: '2026-11-29T00:00:00.000Z', people: ['mara'],
        },
        {
          id: 'm2', text: 'A general worry about money.', kind: 'concern' as const,
          timeframe: 'current' as const, status: 'confirmed' as const, source: 'chat',
          confidence: 'high' as const, createdAt: '2026-11-29T00:00:00.000Z',
        },
      ],
    };
    stubFetch(200, { text: 'The cards say steady.' });
    const named = { ...reading, question: 'What about Mara and me?' };
    await requestGeminiReply(named, db, 'familiar', [], 'reading', 'hi', new AbortController().signal);
    const memories = sentBody().memories as string[];
    expect(memories.join(' ')).toContain('Memory about Mara: Mara called about the move.');
  });

  it('does not send a linked memory when the question names nobody', async () => {
    const db = {
      ...emptyDb(),
      geminiSavedContext: true,
      tree: fixtureTree(),
      memories: [{
        id: 'm1', text: 'Mara called about the move.', kind: 'concern' as const,
        timeframe: 'current' as const, status: 'confirmed' as const, source: 'you shared in Three-Card Spread',
        confidence: 'low' as const, createdAt: '2026-11-29T00:00:00.000Z', people: ['mara'],
      }],
    };
    stubFetch(200, { text: 'The cards say steady.' });
    await requestGeminiReply(reading, db, 'familiar', [], 'reading', 'hi', new AbortController().signal);
    expect(sentBody().memories).toEqual([]);
  });

  it('carries a card-linked memory with that card’s lexicon entry', async () => {
    const withFool: Reading = {
      ...reading,
      cards: [{ cardId: 'the-fool', reversed: false, position: 1, positionLabel: 'Past', positionMeaning: 'past' }],
    };
    const db = {
      ...emptyDb(),
      geminiSavedContext: true,
      lexicon: {
        'the-fool': { cardId: 'the-fool', personalMeaning: 'My leap card.', personalAssociations: [] },
      },
      memories: [{
        id: 'm1', text: 'The Fool keeps showing up when I am about to jump.', kind: 'event' as const,
        timeframe: 'current' as const, status: 'confirmed' as const, source: 'cards suggested in Three-Card Spread',
        confidence: 'low' as const, createdAt: '2026-11-29T00:00:00.000Z', cardId: 'the-fool',
      }],
    };
    stubFetch(200, { text: 'The cards say go.' });
    await requestGeminiReply(withFool, db, 'familiar', [], 'reading', 'hi', new AbortController().signal);
    const association = sentBody().cards[0].association as string;
    expect(association).toContain('My leap card.');
    expect(association).toContain('Memory: The Fool keeps showing up when I am about to jump.');
  });
});

describe('requestImportExtraction', () => {
  const extract = (text = 'Kasson is my partner. We made it official on November 30.') =>
    requestImportExtraction(text, new AbortController().signal);

  it('sends mode extract with the document and returns the validated proposal', async () => {
    stubFetch(200, {
      text: JSON.stringify({
        people: [{ name: 'Kasson', relationship: 'partner', standing: 'Going well', signifiers: [], kind: 'person' }],
        events: [{ text: 'Made it official.', date: '2026-11-30', people: ['Kasson'] }],
      }),
    });
    await expect(extract()).resolves.toEqual({
      people: [{ name: 'Kasson', relationship: 'partner', standing: 'Going well', signifiers: [], kind: 'person' }],
      events: [{ text: 'Made it official.', date: '2026-11-30', people: ['Kasson'] }],
    });
    expect(sentBody().mode).toBe('extract');
    expect(sentBody().voice).toBe('familiar');
    expect(sentBody().document).toContain('Kasson is my partner.');
  });

  it('throws a plain-words error on server refusal', async () => {
    stubFetch(503, { error: 'The reader proxy is not configured.' });
    const failure = await extract().then(() => null, (error: unknown) => error);
    expect((failure as Error).message).toBe('The reader proxy is not configured.');
    expect((failure as { status?: number }).status).toBe(503);
  });

  it('throws when the reply is not a usable proposal', async () => {
    stubFetch(200, { text: 'not json at all' });
    await expect(extract()).rejects.toThrow('couldn’t pull anyone out of that file');
    stubFetch(200, { text: JSON.stringify({ people: [], events: [] }) });
    await expect(extract()).rejects.toThrow('couldn’t find any people');
  });

  it('throws on an empty document without calling the proxy', async () => {
    const calls: unknown[] = [];
    globalThis.fetch = ((...args: unknown[]) => {
      calls.push(args);
      return Promise.resolve(new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }) as typeof fetch;
    await expect(requestImportExtraction('   ', new AbortController().signal)).rejects.toThrow('came out empty');
    expect(calls).toHaveLength(0);
  });
});
