import { describe, expect, it } from 'vitest';
import { emptyTree } from './relationshipTree';
import { suggestMemories } from './memory';
import { LocalStorageStore, beginSuggestedSpread, completeReading, deleteReading, emptyDb, migrate } from './store';
import type { Db, Reading } from './types';

// Minimal localStorage mock so these run in the node environment too.
const data = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    get length() { return data.size; },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (k: string) => (data.has(k) ? data.get(k)! : null),
    setItem: (k: string, v: string) => { data.set(k, String(v)); },
    removeItem: (k: string) => { data.delete(k); },
    clear: () => { data.clear(); },
  },
  configurable: true,
});

const KEY = 'living-tarot-db-v1';
const quarantineKeys = () => [...data.keys()].filter((k) => k.startsWith(`${KEY}.corrupt-`));

describe('LocalStorageStore corruption handling', () => {
  it('quarantines malformed JSON and starts clean with the flag set', async () => {
    data.clear();
    data.set(KEY, '{broken json');
    const store = new LocalStorageStore(KEY);
    expect(await store.load()).toEqual(emptyDb());
    expect(store.recoveredFromCorruptStorage()).toBe(true);
    expect(quarantineKeys()).toHaveLength(1);
    expect(data.get(quarantineKeys()[0])).toBe('{broken json');
  });

  it('quarantines valid JSON with the wrong shape', async () => {
    data.clear();
    data.set(KEY, JSON.stringify({ readings: 'nope' }));
    const store = new LocalStorageStore(KEY);
    expect(await store.load()).toEqual(emptyDb());
    expect(store.recoveredFromCorruptStorage()).toBe(true);
    expect(quarantineKeys()).toHaveLength(1);
  });

  it('never overwrites the quarantine copy on reload or save', async () => {
    data.clear();
    data.set(KEY, '{broken json');
    const store = new LocalStorageStore(KEY);
    await store.load();
    await store.load();
    expect(quarantineKeys()).toHaveLength(1);
    const before = data.get(quarantineKeys()[0]);
    await store.save({ ...emptyDb(), hasStarted: true });
    expect(data.get(quarantineKeys()[0])).toBe(before);
    expect((await store.load()).hasStarted).toBe(true);
    expect(store.recoveredFromCorruptStorage()).toBe(false);
  });

  it('migrates a v0 payload with all user content intact', async () => {
    data.clear();
    const v0 = {
      profile: { name: 'June' },
      hasStarted: true,
      readings: [{ id: 'r1' }],
      lexicon: { 'the-fool': {} },
      memories: [{ id: 'm1' }],
      chat: [],
      journal: [],
    };
    const migrated = migrate(v0);
    expect(migrated.version).toBe(1);
    expect(migrated.profile).toEqual({ name: 'June' });
    expect(migrated.readings).toHaveLength(1);
    expect(migrated.memories).toHaveLength(1);
    // And through the store: v0 on disk loads with content intact, no flag.
    data.set(KEY, JSON.stringify(v0));
    const store = new LocalStorageStore(KEY);
    const loaded = await store.load();
    expect(loaded.version).toBe(1);
    expect(loaded.profile).toEqual({ name: 'June' });
    expect(store.recoveredFromCorruptStorage()).toBe(false);
    expect(quarantineKeys()).toHaveLength(0);
  });

  it('quarantines unknown future versions instead of force-migrating', async () => {
    data.clear();
    data.set(KEY, JSON.stringify({ ...emptyDb(), version: 999 }));
    const store = new LocalStorageStore(KEY);
    expect(await store.load()).toEqual(emptyDb());
    expect(store.recoveredFromCorruptStorage()).toBe(true);
    expect(quarantineKeys()).toHaveLength(1);
  });

  it('loads healthy data with no quarantine and no flag', async () => {
    data.clear();
    const store = new LocalStorageStore(KEY);
    await store.save({ ...emptyDb(), hasStarted: true });
    expect((await store.load()).hasStarted).toBe(true);
    expect(store.recoveredFromCorruptStorage()).toBe(false);
    expect(quarantineKeys()).toHaveLength(0);
  });
});

describe('deleteReading', () => {
  const reading = (id: string, status: Reading['status'] = 'draft'): Reading => ({
    id,
    spreadName: 'Three-Card Spread',
    question: 'q',
    cards: [],
    interpretation: '',
    createdAt: '2026-11-26T00:00:00.000Z',
    status,
    reflections: [],
    physicalDeck: false,
  });

  function dbWithTwoReadings(): Db {
    return {
      ...emptyDb(),
      readings: [reading('r1'), reading('r2', 'complete')],
      chat: [
        { id: 'm1', readingId: 'r1', role: 'user', text: 'hi', at: '2026-11-26T00:00:00.000Z' },
        { id: 'm2', readingId: 'r2', role: 'reader', text: 'hello', at: '2026-11-26T00:00:00.000Z' },
      ],
    };
  }

  it('removes the reading and its conversation, keeping everything else', () => {
    const next = deleteReading(dbWithTwoReadings(), 'r1');
    expect(next.readings.map((r) => r.id)).toEqual(['r2']);
    expect(next.chat.map((m) => m.id)).toEqual(['m2']);
  });

  it('leaves the database untouched for an unknown id', () => {
    const db = dbWithTwoReadings();
    expect(deleteReading(db, 'missing')).toEqual(db);
  });
});

describe('beginSuggestedSpread', () => {
  // The real session that prompted this: the Kasson Three-Card Spread
  // (Knight of Wands / Magician reversed / The World) stayed a draft while
  // the reader's suggested Hidden Meaning Reading started anyway, so the
  // table and the chat diverged. Taking a suggested spread must finish the
  // open reading first — complete it, file its memory suggestions for
  // review — and seed the table with the new spread.
  const kassonReading = (): Reading => ({
    id: 'mx46dnu9-rjngwuq',
    spreadName: 'Three-Card Spread',
    question: "Kasson and I can't seem to reach actually comfortable",
    cards: [
      { cardId: 'knight-of-wands', reversed: false, position: 1, positionLabel: 'Past', positionMeaning: 'What shaped the situation?' },
      { cardId: 'the-magician', reversed: true, position: 2, positionLabel: 'Present', positionMeaning: 'What is happening now?' },
      { cardId: 'the-world', reversed: false, position: 3, positionLabel: 'Future', positionMeaning: 'Where things are headed?' },
    ],
    interpretation: 'That makes a lot of sense — wanting that ease with Kasson so badly that the very trying ends up getting in the way.',
    createdAt: '2026-12-01T04:06:47.025Z',
    status: 'draft',
    reflections: [],
    physicalDeck: false,
  });

  const kassonUserTexts = [
    "Kasson and I can't seem to reach actually comfortable",
    'yeah but what step',
    "I dont know thats what im trying to figure out",
  ];

  function dbWithKassonDraft(): Db {
    return {
      ...emptyDb(),
      readings: [kassonReading()],
      chat: [
        { id: 'm1', readingId: 'mx46dnu9-rjngwuq', role: 'user', text: kassonUserTexts[0], at: '2026-12-01T04:07:28.428Z' },
        { id: 'm2', readingId: 'mx46dnu9-rjngwuq', role: 'reader', text: 'That makes a lot of sense.', at: '2026-12-01T04:07:29.292Z' },
        { id: 'm3', readingId: 'mx46dnu9-rjngwuq', role: 'user', text: 'yeah but what step', at: '2026-12-01T04:08:23.087Z' },
      ],
    };
  }

  it('completes the previous draft, files its memory suggestions for review, and seeds the table with the suggested spread', () => {
    const db = dbWithKassonDraft();
    const suggestions = suggestMemories(db.readings[0], kassonUserTexts);
    expect(suggestions.length).toBeGreaterThan(0);
    const next = beginSuggestedSpread(
      db,
      'mx46dnu9-rjngwuq',
      suggestions,
      'Hidden Meaning Reading',
      "Kasson and I can't seem to reach actually comfortable",
    );
    // The old reading is finished, not left as a draft.
    expect(next.readings[0].status).toBe('complete');
    // Its memory suggestions are filed for review, not lost.
    expect(next.memories.map((m) => m.text)).toEqual(suggestions.map((s) => s.text));
    expect(next.memories.every((m) => m.status === 'suggested')).toBe(true);
    // The new reading starts on the table, seeded with the suggested spread.
    expect(next.readingSetup).toEqual({
      question: "Kasson and I can't seem to reach actually comfortable",
      spreadName: 'Hidden Meaning Reading',
      mode: 'draw',
      drawn: [],
      physical: {},
    });
    // The old reading's chat stays attached to the old reading.
    expect(next.chat).toEqual(db.chat);
    expect(next.chat.every((m) => m.readingId === 'mx46dnu9-rjngwuq')).toBe(true);
  });

  it('never files the same suggestion twice', () => {
    const db = dbWithKassonDraft();
    const suggestions = suggestMemories(db.readings[0], kassonUserTexts);
    const alreadySaved = {
      ...suggestions[0],
      id: 'saved-1',
      createdAt: '2026-12-01T04:06:05.249Z',
      status: 'confirmed' as const,
    };
    const withSaved = { ...db, memories: [alreadySaved] };
    const next = beginSuggestedSpread(withSaved, 'mx46dnu9-rjngwuq', suggestions, 'Hidden Meaning Reading', 'q');
    expect(next.memories.filter((m) => m.text === suggestions[0].text)).toHaveLength(1);
    expect(next.memories).toHaveLength(suggestions.length);
  });

  it('completeReading marks a reading complete and files its suggestions', () => {
    const db = dbWithKassonDraft();
    const suggestions = suggestMemories(db.readings[0], kassonUserTexts);
    const next = completeReading(db, 'mx46dnu9-rjngwuq', suggestions);
    expect(next.readings[0].status).toBe('complete');
    expect(next.memories.map((m) => m.text)).toEqual(suggestions.map((s) => s.text));
    expect(next.readingSetup).toBeUndefined();
    expect(completeReading(db, 'missing', suggestions)).toEqual(db);
  });
});

describe('completeReading files memory links', () => {
  // The Nov 30 review screen showed a flat list: the Kyle frustration, the
  // Kasson comfort question, and the Magician theme had no links to
  // anything. Filing a suggestion must attach what it maps to — the tree
  // people named in its words, and the card for card-suggested themes —
  // so the review screen can show them and the reader can use them.
  function dbWithTreeAndDraft(): Db {
    const tree = emptyTree('Mabbit');
    tree.people.push({
      id: 'kyle', name: 'Kyle', kind: 'person', relationship: 'roommate, like a little brother',
      standing: '', signifiers: [], alsoKnownAs: [], keyFacts: [], currentThreads: [],
    });
    return {
      ...emptyDb(),
      tree,
      readings: [{
        id: 'r1',
        spreadName: 'Three-Card Spread',
        question: 'What next?',
        cards: [
          { cardId: 'the-magician', reversed: true, position: 1, positionLabel: 'Present', positionMeaning: 'now' },
        ],
        interpretation: '',
        createdAt: '2026-12-01T04:06:47.025Z',
        status: 'draft',
        reflections: [],
        physicalDeck: false,
      }],
    };
  }

  it('links the Kyle suggestion to the Kyle node and the card theme to the card', () => {
    const db = dbWithTreeAndDraft();
    const suggestions = suggestMemories(db.readings[0], [
      "Feeling frustrated that Kyle takes more than he contributes and wanting him to clean shared spaces. since he doesn't pay rent",
    ]);
    expect(suggestions).toHaveLength(2);
    const next = completeReading(db, 'r1', suggestions);
    const [kyleMemory, themeMemory] = next.memories;
    expect(kyleMemory.people).toEqual(['kyle']);
    expect(kyleMemory.cardId).toBeUndefined();
    expect(themeMemory.cardId).toBe('the-magician');
    expect(themeMemory.people).toEqual([]);
  });

  it('links nothing when the suggestion names nobody and no card', () => {
    const db = dbWithTreeAndDraft();
    const suggestions = suggestMemories(db.readings[0], [
      'the friction of being out of sync. its like it should be easier to talk to him',
    ]);
    const next = completeReading(db, 'r1', suggestions);
    expect(next.memories[0].people).toEqual([]);
    expect(next.memories[0].cardId).toBeUndefined();
  });
});

describe('LocalStorageStore relationship tree', () => {
  function fixtureTree() {
    const tree = emptyTree('June');
    tree.people.push({
      id: 'mara', name: 'Mara', kind: 'person', relationship: 'my sister', standing: '',
      signifiers: [], alsoKnownAs: [], keyFacts: [], currentThreads: [],
    });
    tree.events.push({ id: 'e1', date: '', text: 'Mara called.', people: ['mara'] });
    return tree;
  }

  it('round-trips a valid tree', async () => {
    data.clear();
    const store = new LocalStorageStore(KEY);
    const db = { ...emptyDb(), tree: fixtureTree() };
    await store.save(db);
    const loaded = await store.load();
    expect(loaded.tree?.people.map((p) => p.id)).toContain('mara');
    expect(loaded.tree?.events).toHaveLength(1);
  });

  it('drops a malformed stored tree instead of quarantining the database', async () => {
    data.clear();
    const store = new LocalStorageStore(KEY);
    const bad = { ...emptyDb(), hasStarted: true, tree: { ...fixtureTree(), edges: [{ from: 'mara', to: 'ghost', label: 'x' }] } };
    data.set(KEY, JSON.stringify(bad));
    const loaded = await store.load();
    expect(loaded.tree).toBeUndefined();
    expect(loaded.hasStarted).toBe(true);
    expect(store.recoveredFromCorruptStorage()).toBe(false);
    expect(quarantineKeys()).toHaveLength(0);
  });
});
