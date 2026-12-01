/**
 * Tests for the hosted reader proxy (api/reader/gemini.js and
 * api/reader/gemini-key.js). The handlers are plain Node functions, so they
 * are exercised directly with mock req/res objects and a stubbed global
 * fetch — no server, no network, no Gemini key.
 *
 * Run from client/:  npm test -- src/lib/proxy.test.js
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import geminiHandler from '../../../api/reader/gemini.js';
import keyHandler from '../../../api/reader/gemini-key.js';

const SECRET = 'test-shared-secret';
const KEY = 'test-gemini-key';

function mockReq({ method = 'POST', headers = {}, body = undefined, ip = '203.0.113.7' } = {}) {
  return {
    method,
    headers: { ...headers },
    body,
    socket: { remoteAddress: ip },
    url: '/api/reader/gemini',
  };
}

function mockRes() {
  const res = {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
    writeHead(status, headers) {
      this.statusCode = status;
      if (headers) {
        for (const [k, v] of Object.entries(headers)) this.headers[k.toLowerCase()] = v;
      }
    },
    end(chunk) {
      if (chunk !== undefined) this.body += chunk;
    },
  };
  return res;
}

function parseBody(res) {
  try {
    return JSON.parse(res.body);
  } catch {
    return null;
  }
}

function authHeaders() {
  return { authorization: `Bearer ${SECRET}` };
}

function validReadingBody(overrides = {}) {
  return {
    mode: 'reading',
    voice: 'familiar',
    spread: 'Three-Card Spread',
    question: 'What should I focus on this week?',
    allowReversals: true,
    cards: [
      { id: 'the-fool', position: 1, reversed: false },
      { id: 'the-magician', position: 2, reversed: false },
      { id: 'the-high-priestess', position: 3, reversed: true },
    ],
    chat: [],
    memories: [],
    ...overrides,
  };
}

/** A Gemini-shaped generateContent response carrying `text` as the reply. */
function mockGeminiReply(text) {
  return vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }],
    }),
  }));
}

beforeEach(() => {
  process.env.PROXY_SHARED_SECRET = SECRET;
  process.env.GEMINI_API_KEY = KEY;
  delete process.env.DAILY_READING_CAP;
  delete process.env.TAROT_ALLOWED_ORIGINS;
  geminiHandler.__resetQuotasForTests();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('auth', () => {
  it('rejects a reading with no Authorization header (401) and never calls Gemini', async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error('must not be called');
    });
    vi.stubGlobal('fetch', fetchMock);
    const req = mockReq({ headers: {}, body: validReadingBody() });
    const res = mockRes();
    await geminiHandler(req, res);
    expect(res.statusCode).toBe(401);
    expect(parseBody(res)).toEqual({ error: 'Unauthorized.' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a wrong shared secret (401)', async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error('must not be called');
    });
    vi.stubGlobal('fetch', fetchMock);
    const req = mockReq({ headers: { authorization: 'Bearer nope' }, body: validReadingBody() });
    const res = mockRes();
    await geminiHandler(req, res);
    expect(res.statusCode).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fails closed with 503 when PROXY_SHARED_SECRET is unset', async () => {
    delete process.env.PROXY_SHARED_SECRET;
    const fetchMock = vi.fn(async () => {
      throw new Error('must not be called');
    });
    vi.stubGlobal('fetch', fetchMock);
    const req = mockReq({ headers: authHeaders(), body: validReadingBody() });
    const res = mockRes();
    await geminiHandler(req, res);
    expect(res.statusCode).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects the key endpoint without auth (401)', async () => {
    const req = mockReq({ method: 'GET', headers: {} });
    const res = mockRes();
    await keyHandler(req, res);
    expect(res.statusCode).toBe(401);
  });
});

describe('key endpoint', () => {
  it('GET reports configured: true when GEMINI_API_KEY is set', async () => {
    const req = mockReq({ method: 'GET', headers: authHeaders() });
    const res = mockRes();
    await keyHandler(req, res);
    expect(res.statusCode).toBe(200);
    expect(parseBody(res)).toEqual({ configured: true });
  });

  it('GET reports configured: false when GEMINI_API_KEY is unset', async () => {
    delete process.env.GEMINI_API_KEY;
    const req = mockReq({ method: 'GET', headers: authHeaders() });
    const res = mockRes();
    await keyHandler(req, res);
    expect(res.statusCode).toBe(200);
    expect(parseBody(res)).toEqual({ configured: false });
  });

  it('POST returns 405 — no user keys are accepted', async () => {
    const req = mockReq({ method: 'POST', headers: authHeaders(), body: { key: 'AIza-anything' } });
    const res = mockRes();
    await keyHandler(req, res);
    expect(res.statusCode).toBe(405);
    expect(parseBody(res).error).toMatch(/managed on the server/);
  });
});

describe('readings', () => {
  it('sends the grounded prompt and returns the contract, extracting a suggested spread', async () => {
    const reply =
      '**Past — The Fool:** a leap worth taking, even before the path is clear.\n\n' +
      '**Putting It Together:** the story so far.\n\n' +
      'Suggested spread: Three-Card Spread';
    const fetchMock = mockGeminiReply(reply);
    vi.stubGlobal('fetch', fetchMock);

    const req = mockReq({ headers: authHeaders(), body: validReadingBody() });
    const res = mockRes();
    await geminiHandler(req, res);

    expect(res.statusCode).toBe(200);
    const data = parseBody(res);
    expect(data.suggestedSpread).toBe('Three-Card Spread');
    expect(data.text).toContain('**Past — The Fool:**');
    expect(data.text).not.toContain('Suggested spread:');
    expect(data.pulledCard).toBeUndefined();

    // The upstream call: grounded prompt, key in header, default model.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('generativelanguage.googleapis.com');
    expect(url).toContain('gemini-3.5-flash-lite');
    expect(url).toContain(':generateContent');
    expect(init.headers['x-goog-api-key']).toBe(KEY);
    const payload = JSON.parse(init.body);
    const systemPrompt = payload.systemInstruction.parts[0].text;
    expect(systemPrompt).toContain('never name, cite, quote, or allude to any books or authors');
    expect(systemPrompt).toContain('Do not draw on other books, traditions, schools');
    const context = JSON.parse(payload.contents[0].parts[0].text);
    expect(context.spread.name).toBe('Three-Card Spread');
    expect(context.spread.draw.map((d) => d.card)).toEqual(['The Fool', 'The Magician', 'The High Priestess']);
    expect(context.spread.draw[2].orientation).toBe('reversed');
    expect(context.availableSpreads.length).toBeGreaterThan(100);
  });

  it('distill mode returns the line only', async () => {
    const fetchMock = mockGeminiReply('Weighing whether to take the new job.');
    vi.stubGlobal('fetch', fetchMock);
    const req = mockReq({
      headers: authHeaders(),
      body: {
        mode: 'distill',
        voice: 'familiar',
        question: 'Should I take the job?',
        chat: [{ role: 'user', text: 'I keep going back and forth about the job offer.' }],
      },
    });
    const res = mockRes();
    await geminiHandler(req, res);
    expect(res.statusCode).toBe(200);
    expect(parseBody(res)).toEqual({ text: 'Weighing whether to take the new job.' });
    const payload = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(payload.systemInstruction.parts[0].text).toContain('ONE line, at most 140 characters');
  });

  it('returns 400 for a malformed body', async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error('must not be called');
    });
    vi.stubGlobal('fetch', fetchMock);
    for (const body of [{}, { mode: 'reading', voice: 'familiar', spread: 'No Such Spread', cards: [] }]) {
      const req = mockReq({ headers: authHeaders(), body });
      const res = mockRes();
      await geminiHandler(req, res);
      expect(res.statusCode).toBe(400);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns 400 when the body exceeds 40KB', async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error('must not be called');
    });
    vi.stubGlobal('fetch', fetchMock);
    const req = mockReq({
      headers: { ...authHeaders(), 'content-length': '50000' },
      body: validReadingBody(),
    });
    const res = mockRes();
    await geminiHandler(req, res);
    expect(res.statusCode).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns 502 with a human message on upstream timeout', async () => {
    const timeoutError = Object.assign(new Error('The operation timed out.'), { name: 'TimeoutError' });
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw timeoutError;
    }));
    const req = mockReq({ headers: authHeaders(), body: validReadingBody() });
    const res = mockRes();
    await geminiHandler(req, res);
    expect(res.statusCode).toBe(502);
    expect(parseBody(res).error).toMatch(/took too long/);
  });

  it('returns 503 when GEMINI_API_KEY is unset', async () => {
    delete process.env.GEMINI_API_KEY;
    const fetchMock = vi.fn(async () => {
      throw new Error('must not be called');
    });
    vi.stubGlobal('fetch', fetchMock);
    const req = mockReq({ headers: authHeaders(), body: validReadingBody() });
    const res = mockRes();
    await geminiHandler(req, res);
    expect(res.statusCode).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('follow-ups', () => {
  // The real session that prompted these rules: a Three-Card Spread
  // (Knight of Wands / Magician reversed / The World) closed with a
  // **Putting It Together** synthesis and a question; the user then asked
  // "yeah but what step" and got another question back plus the same
  // synthesis re-printed. The follow-up prompt must now instruct a direct
  // answer and forbid re-printing the synthesis.
  const followUpBody = (overrides = {}) => ({
    mode: 'follow-up',
    voice: 'familiar',
    spread: 'Three-Card Spread',
    question: "Kasson and I can't seem to reach actually comfortable",
    allowReversals: true,
    cards: [
      { id: 'knight-of-wands', position: 1, reversed: false },
      { id: 'the-magician', position: 2, reversed: true },
      { id: 'the-world', position: 3, reversed: false },
    ],
    chat: [
      { role: 'user', text: "Kasson and I can't seem to reach actually comfortable" },
      {
        role: 'reader',
        text: '**1. Past — Knight of Wands:** bold start, speed without listening.\n\n'
          + '**Putting It Together:** the energy that brought you here was bold and passionate, but now things are stuck in scattered efforts.',
      },
    ],
    message: 'yeah but what step',
    memories: [],
    ...overrides,
  });

  it('sends a direct-question follow-up prompt: answer directly, never re-print the synthesis', async () => {
    const fetchMock = mockGeminiReply('Do this one thing today: sit down and name one small comfort you both want, out loud.');
    vi.stubGlobal('fetch', fetchMock);
    const req = mockReq({ headers: authHeaders(), body: followUpBody() });
    const res = mockRes();
    await geminiHandler(req, res);
    expect(res.statusCode).toBe(200);
    expect(parseBody(res).text).toContain('Do this one thing today');

    const payload = JSON.parse(fetchMock.mock.calls[0][1].body);
    const systemPrompt = payload.systemInstruction.parts[0].text;
    // Rule 1: a direct question gets a direct answer first, never a counter-question —
    // and never a spread suggestion instead of the answer.
    expect(systemPrompt).toContain('answer it first');
    expect(systemPrompt).toContain('Never answer a direct question with another question');
    expect(systemPrompt).toContain('never answer it with a spread suggestion');
    expect(systemPrompt).toContain('the suggestion comes after the answer, never instead of it');
    // Rule 2: the synthesis already given stays given.
    expect(systemPrompt).toContain('Never write a **Putting It Together** synthesis');
    expect(systemPrompt).toContain('at most one sentence carrying it forward');
    // The model still sees the question and the earlier synthesis in context.
    const context = JSON.parse(payload.contents[0].parts[0].text);
    expect(context.mode).toBe('follow-up');
    expect(context.latestMessage).toBe('yeah but what step');
    expect(context.chat.some((turn) => turn.text.includes('**Putting It Together:**'))).toBe(true);
  });

  it('still permits a closing question when the user has not asked a direct question', async () => {
    const fetchMock = mockGeminiReply('That landing is the point — the speed can rest now.');
    vi.stubGlobal('fetch', fetchMock);
    const req = mockReq({
      headers: authHeaders(),
      body: followUpBody({ message: 'that landed, thank you' }),
    });
    const res = mockRes();
    await geminiHandler(req, res);
    expect(res.statusCode).toBe(200);
    const payload = JSON.parse(fetchMock.mock.calls[0][1].body);
    const systemPrompt = payload.systemInstruction.parts[0].text;
    expect(systemPrompt).toContain('A closing question is only for turns where the user has not asked a direct question');
  });

  it('answers a direct question with a step BEFORE any spread suggestion — the suggestion never substitutes for the answer', async () => {
    // The real 04:37 turn: she had asked "yeah but what step" twice and
    // got a counter-question back, then said "I dont know thats what im
    // trying to figure out" — and the reader dodged again by suggesting
    // the Hidden Meaning Reading instead of answering. The prompt must now
    // order it: step first, spread suggestion only after, never instead.
    const fetchMock = mockGeminiReply('Do this one thing today: tell Kasson one small comfort you want, out loud, and let that be the whole step.');
    vi.stubGlobal('fetch', fetchMock);
    const req = mockReq({
      headers: authHeaders(),
      body: followUpBody({
        message: "I dont know thats what im trying to figure out",
        chat: [
          { role: 'user', text: "Kasson and I can't seem to reach actually comfortable" },
          { role: 'reader', text: '**Putting It Together:** the energy was bold and passionate, but now things are stuck in scattered efforts.' },
          { role: 'user', text: 'yeah but what step' },
          { role: 'reader', text: 'What is the one small, deliberate thing you can do today that requires zero striving?' },
          { role: 'user', text: 'yeah but what step' },
          { role: 'reader', text: 'What is the one small, deliberate thing you can do today that requires zero striving?' },
        ],
      }),
    });
    const res = mockRes();
    await geminiHandler(req, res);
    expect(res.statusCode).toBe(200);
    const payload = JSON.parse(fetchMock.mock.calls[0][1].body);
    const systemPrompt = payload.systemInstruction.parts[0].text;
    // Ordering: the step comes first; a spread may only follow it.
    expect(systemPrompt).toContain('answer it first');
    expect(systemPrompt).toContain('never answer it with a spread suggestion');
    expect(systemPrompt).toContain('Only after you have given the step may you suggest a follow-up spread');
    expect(systemPrompt).toContain('the suggestion comes after the answer, never instead of it');
    // Guard on the spread paragraph itself: a direct question is not a spread moment.
    expect(systemPrompt).toContain('A spread suggestion is never the answer to a direct question');
    const context = JSON.parse(payload.contents[0].parts[0].text);
    expect(context.latestMessage).toBe("I dont know thats what im trying to figure out");
  });

  it('still permits a spread suggestion when the user asks for a new spread', async () => {
    const fetchMock = mockGeminiReply("Let's use the Hidden Meaning Reading for this.");
    vi.stubGlobal('fetch', fetchMock);
    const req = mockReq({
      headers: authHeaders(),
      body: followUpBody({ message: 'can we lay out a spread to look closer at this?' }),
    });
    const res = mockRes();
    await geminiHandler(req, res);
    expect(res.statusCode).toBe(200);
    const payload = JSON.parse(fetchMock.mock.calls[0][1].body);
    const systemPrompt = payload.systemInstruction.parts[0].text;
    expect(systemPrompt).toContain('asks for a new spread');
    expect(systemPrompt).toContain('recommend exactly one spread from the supplied catalog');
  });

  it('leaves the initial-reading shape untouched: per-card facets, synthesis, either/or close', async () => {
    const fetchMock = mockGeminiReply('**Past — The Fool:** a leap.\\n\\n**Putting It Together:** done.');
    vi.stubGlobal('fetch', fetchMock);
    const req = mockReq({ headers: authHeaders(), body: validReadingBody() });
    const res = mockRes();
    await geminiHandler(req, res);
    expect(res.statusCode).toBe(200);
    const payload = JSON.parse(fetchMock.mock.calls[0][1].body);
    const systemPrompt = payload.systemInstruction.parts[0].text;
    expect(systemPrompt).toContain('Close with one concrete either/or offer');
    expect(systemPrompt).toContain('Then write **Putting It Together**');
  });
});

describe('extract', () => {
  const extractBody = (overrides = {}) => ({
    mode: 'extract',
    voice: 'familiar',
    document: 'Kasson is my partner. We made it official on November 30, 2026.',
    ...overrides,
  });

  it('returns the validated proposal as JSON text', async () => {
    const reply = JSON.stringify({
      people: [{ name: 'Kasson', relationship: 'partner', standing: 'Going well', signifiers: [], kind: 'person' }],
      events: [{ text: 'Made it official.', date: '2026-11-30', people: ['Kasson'] }],
    });
    const fetchMock = mockGeminiReply(reply);
    vi.stubGlobal('fetch', fetchMock);
    const req = mockReq({ headers: authHeaders(), body: extractBody() });
    const res = mockRes();
    await geminiHandler(req, res);
    expect(res.statusCode).toBe(200);
    const data = parseBody(res);
    expect(JSON.parse(data.text)).toEqual({
      people: [{ name: 'Kasson', relationship: 'partner', standing: 'Going well', signifiers: [], kind: 'person' }],
      events: [{ text: 'Made it official.', date: '2026-11-30', people: ['Kasson'] }],
    });
    const payload = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(payload.systemInstruction.parts[0].text).toContain('Return ONLY a JSON object');
    expect(payload.systemInstruction.parts[0].text).toContain('Never guess');
  });

  it('strips fences and drops shapeless rows', async () => {
    const reply = '```json\n'
      + JSON.stringify({
        people: [
          { name: 'Kasson', relationship: 'partner', standing: '', signifiers: [], kind: 'person' },
          { name: '', relationship: '', standing: '', signifiers: [], kind: 'person' },
        ],
        events: [{ text: '', date: '', people: [] }, { text: 'Made it official.', date: '', people: ['Kasson'] }],
      })
      + '\n```';
    const fetchMock = mockGeminiReply(reply);
    vi.stubGlobal('fetch', fetchMock);
    const req = mockReq({ headers: authHeaders(), body: extractBody() });
    const res = mockRes();
    await geminiHandler(req, res);
    expect(res.statusCode).toBe(200);
    const data = JSON.parse(parseBody(res).text);
    expect(data.people).toHaveLength(1);
    expect(data.events).toHaveLength(1);
  });

  it('returns 502 when the model answers unusable JSON', async () => {
    const fetchMock = mockGeminiReply('just some prose, no JSON here');
    vi.stubGlobal('fetch', fetchMock);
    const req = mockReq({ headers: authHeaders(), body: extractBody() });
    const res = mockRes();
    await geminiHandler(req, res);
    expect(res.statusCode).toBe(502);
    expect(parseBody(res).error).toContain('usable extraction');
  });

  it('returns 400 for a missing or tiny document, without calling Gemini', async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error('must not be called');
    });
    vi.stubGlobal('fetch', fetchMock);
    for (const body of [
      extractBody({ document: '' }),
      extractBody({ document: 'too short' }),
      { mode: 'extract', voice: 'familiar' },
    ]) {
      const req = mockReq({ headers: authHeaders(), body });
      const res = mockRes();
      await geminiHandler(req, res);
      expect(res.statusCode).toBe(400);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('quotas', () => {
  it('returns 429 over the daily cap without touching Gemini', async () => {
    process.env.DAILY_READING_CAP = '2';
    const fetchMock = mockGeminiReply('**Past — The Fool:** a leap.\n\n**Putting It Together:** done.');
    vi.stubGlobal('fetch', fetchMock);
    const statuses = [];
    for (let i = 0; i < 3; i++) {
      const req = mockReq({ headers: authHeaders(), body: validReadingBody() });
      const res = mockRes();
      await geminiHandler(req, res);
      statuses.push(res.statusCode);
    }
    expect(statuses).toEqual([200, 200, 429]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('returns 429 over the per-IP hourly window (20/hour)', async () => {
    process.env.DAILY_READING_CAP = '1000';
    const fetchMock = mockGeminiReply('**Past — The Fool:** a leap.\n\n**Putting It Together:** done.');
    vi.stubGlobal('fetch', fetchMock);
    let lastStatus = 0;
    for (let i = 0; i < 21; i++) {
      const req = mockReq({ headers: authHeaders(), body: validReadingBody(), ip: '203.0.113.7' });
      const res = mockRes();
      await geminiHandler(req, res);
      lastStatus = res.statusCode;
    }
    expect(lastStatus).toBe(429);
    expect(fetchMock).toHaveBeenCalledTimes(20);
  });
});

describe('CORS', () => {
  it('allows requests with no Origin header', async () => {
    const req = mockReq({ method: 'GET', headers: authHeaders() });
    const res = mockRes();
    await keyHandler(req, res);
    expect(res.statusCode).toBe(200);
  });

  it('refuses a present Origin that is not on the allowlist (403)', async () => {
    process.env.TAROT_ALLOWED_ORIGINS = 'https://allowed.example.com';
    const req = mockReq({ method: 'GET', headers: { ...authHeaders(), origin: 'https://evil.example.com' } });
    const res = mockRes();
    await keyHandler(req, res);
    expect(res.statusCode).toBe(403);
  });

  it('reflects an allowed Origin back', async () => {
    process.env.TAROT_ALLOWED_ORIGINS = 'https://allowed.example.com';
    const req = mockReq({ method: 'GET', headers: { ...authHeaders(), origin: 'https://allowed.example.com' } });
    const res = mockRes();
    await keyHandler(req, res);
    expect(res.statusCode).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe('https://allowed.example.com');
  });
});
