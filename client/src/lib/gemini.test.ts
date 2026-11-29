import { afterEach, describe, expect, it } from 'vitest';
import { requestGeminiReply, requestMemoryDistill } from './gemini';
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
