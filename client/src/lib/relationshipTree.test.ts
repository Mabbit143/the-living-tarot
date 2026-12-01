import { describe, expect, it } from 'vitest';
import {
  applyConfirmedProposal,
  emptyTree,
  findPeopleMentioned,
  mergeTree,
  proposalToTree,
  subgraphFor,
  treeContextLines,
  treeFileToTree,
  treeToProposal,
  validateTree,
} from './relationshipTree';
import type { RelationshipTree } from './types';

// A draft-shaped relationships file with invented people — the shape the
// file picker accepts. Never real personal data: nothing here ships, and
// no bundled tree exists to test against anymore.
const draftFile = {
  people: [
    {
      id: 'mara', name: 'Mara', kind: 'person',
      relationship_to_user: 'my sister',
      relationships: [
        { to: 'theo', label: 'her partner' },
        { to: 'pip', label: 'her dog' },
      ],
      signifiers: ['The Star'],
      also_known_as: ['Mars'],
      key_facts: ['Grew up two streets over.'],
      current_threads: ['Planning a visit in spring.'],
    },
    {
      id: 'theo', name: 'Theo', kind: 'person',
      relationship_to_user: 'my brother-in-law',
      relationships: [{ to: 'mara', label: 'his partner' }],
      signifiers: [],
      key_facts: [],
      current_threads: [],
    },
    {
      id: 'pip', name: 'Pip', kind: 'dog',
      relationship_to_user: "Mara's dog",
      relationships: [],
      signifiers: ['The Moon'],
      key_facts: [],
      current_threads: [],
    },
  ],
  life_events: [
    { date: '2026-11-15', people: ['mara', 'theo'], event: 'Mara and Theo got engaged.' },
    { date: '', people: ['pip'], event: 'Pip learned to sit.' },
  ],
};

function fixtureTree(): RelationshipTree {
  const tree = treeFileToTree(draftFile, 'June');
  if (!tree) throw new Error('fixture file should load');
  return tree;
}

describe('treeFileToTree', () => {
  it('loads a draft-shaped file, mapping its fields to the stored shape', () => {
    const tree = treeFileToTree(draftFile, 'June');
    expect(tree).not.toBeNull();
    const byId = new Map(tree!.people.map((p) => [p.id, p]));
    expect(byId.get('mara')?.relationship).toBe('my sister');
    expect(byId.get('mara')?.alsoKnownAs).toContain('Mars');
    expect(byId.get('mara')?.keyFacts).toContain('Grew up two streets over.');
    expect(byId.get('mara')?.currentThreads).toContain('Planning a visit in spring.');
    expect(byId.get('mara')?.signifiers).toContain('The Star');
    expect(byId.get('pip')?.kind).toBe('dog');
    // Per-person relationships become edges.
    expect(tree!.edges).toContainEqual({ from: 'mara', to: 'theo', label: 'her partner' });
    expect(tree!.edges).toContainEqual({ from: 'theo', to: 'mara', label: 'his partner' });
    // Life events become events, linked by id.
    expect(tree!.events).toHaveLength(2);
    expect(tree!.events[0].text).toBe('Mara and Theo got engaged.');
    expect(tree!.events[0].date).toBe('2026-11-15');
    expect(tree!.events[0].people).toEqual(['mara', 'theo']);
    // A file with no self node gets one, named for the user.
    expect(byId.get('self')?.name).toBe('June');
  });

  it('never guesses a standing the file never stated', () => {
    const tree = treeFileToTree(draftFile, 'June');
    expect(tree!.people.find((p) => p.id === 'mara')?.standing).toBe('');
  });

  it('keeps a self node the file already has instead of adding a second', () => {
    const withSelf = {
      ...draftFile,
      people: [
        {
          id: 'self', name: 'June', kind: 'person', relationship_to_user: 'you — the center of the tree',
          relationships: [], signifiers: [], key_facts: [], current_threads: [],
        },
        ...draftFile.people,
      ],
    };
    const tree = treeFileToTree(withSelf, 'June');
    expect(tree!.people.filter((p) => p.id === 'self')).toHaveLength(1);
    expect(tree!.people.find((p) => p.id === 'self')?.name).toBe('June');
  });

  it('accepts an already-normalized tree file too', () => {
    const stored = emptyTree('June');
    stored.people.push({
      id: 'mara', name: 'Mara', kind: 'person', relationship: 'my sister', standing: '',
      signifiers: [], alsoKnownAs: [], keyFacts: [], currentThreads: [],
    });
    expect(treeFileToTree(stored, 'June')).not.toBeNull();
    expect(treeFileToTree(stored, 'June')!.people.map((p) => p.id)).toContain('mara');
  });

  it('rejects files that are not relationships files', () => {
    expect(treeFileToTree(null, 'June')).toBeNull();
    expect(treeFileToTree('nope', 'June')).toBeNull();
    expect(treeFileToTree([], 'June')).toBeNull();
    expect(treeFileToTree({}, 'June')).toBeNull();
    expect(treeFileToTree({ people: 'nope' }, 'June')).toBeNull();
    expect(treeFileToTree({ people: [{ id: 'x' }] }, 'June')).toBeNull();
    expect(treeFileToTree({ people: [{ name: 'No Id' }] }, 'June')).toBeNull();
    // A relationship to someone not in the file.
    const ghostEdge = {
      people: [
        { ...draftFile.people[0], relationships: [{ to: 'ghost', label: 'x' }] },
        draftFile.people[1], draftFile.people[2],
      ],
      life_events: [],
    };
    expect(treeFileToTree(ghostEdge, 'June')).toBeNull();
    // An event naming someone not in the file.
    const ghostEvent = { ...draftFile, life_events: [{ date: '', people: ['ghost'], event: 'x' }] };
    expect(treeFileToTree(ghostEvent, 'June')).toBeNull();
    // Duplicate ids.
    const dup = { ...draftFile, people: [...draftFile.people, { ...draftFile.people[0] }] };
    expect(treeFileToTree(dup, 'June')).toBeNull();
    // A life event with no text.
    const noText = { ...draftFile, life_events: [{ date: '', people: ['mara'] }] };
    expect(treeFileToTree(noText, 'June')).toBeNull();
  });
});

describe('treeToProposal', () => {
  it('covers every file person and event for review, but never the self node', () => {
    const proposal = treeToProposal(fixtureTree());
    expect(proposal.people).toHaveLength(3);
    expect(proposal.people.find((p) => p.name === 'Mara')?.relationship).toBe('my sister');
    expect(proposal.events).toHaveLength(2);
    expect(proposal.events[0].people).toEqual(['Mara', 'Theo']);
    expect(proposal.people.some((p) => p.name === 'June')).toBe(false);
  });
});

describe('validateTree', () => {
  it('accepts the loaded file tree and an empty tree', () => {
    expect(validateTree(fixtureTree())).not.toBeNull();
    expect(validateTree(emptyTree('June'))).not.toBeNull();
  });

  it('rejects edges and events that point at strangers', () => {
    const tree = fixtureTree();
    expect(validateTree({ ...tree, edges: [{ from: 'mara', to: 'ghost', label: 'x' }] })).toBeNull();
    expect(validateTree({ ...tree, events: [{ id: 'e', date: '', text: 'x', people: ['ghost'] }] })).toBeNull();
  });

  it('rejects duplicate ids, a missing self node, and non-objects', () => {
    const tree = fixtureTree();
    const dup = { ...tree, people: [...tree.people, { ...tree.people[0] }] };
    expect(validateTree(dup)).toBeNull();
    expect(validateTree({ ...tree, people: tree.people.filter((p) => p.id !== 'self') })).toBeNull();
    expect(validateTree(null)).toBeNull();
    expect(validateTree('nope')).toBeNull();
  });
});

describe('mergeTree', () => {
  it('adds new people and fills blanks, never overwriting what she said', () => {
    const existing = emptyTree('Mabbit');
    const incoming: RelationshipTree = {
      people: [
        {
          id: 'x', name: 'Mara', kind: 'person', relationship: 'my sister',
          standing: '', signifiers: [], alsoKnownAs: [], keyFacts: [], currentThreads: [],
        },
      ],
      edges: [],
      events: [{ id: 'e1', date: '', text: 'Mara called.', people: ['x'] }],
    };
    const merged = mergeTree(existing, incoming);
    expect(merged.people).toHaveLength(2);
    expect(merged.events).toHaveLength(1);
    expect(merged.events[0].people).toHaveLength(1);
    // A second merge of the same proposal adds nothing twice.
    expect(mergeTree(merged, incoming).people).toHaveLength(2);
    expect(mergeTree(merged, incoming).events).toHaveLength(1);
  });

  it('fills a blank relationship but keeps a stated one', () => {
    const base = emptyTree('Mabbit');
    base.people.push({
      id: 'a', name: 'Anne', kind: 'person', relationship: '', standing: 'Old standing',
      signifiers: [], alsoKnownAs: [], keyFacts: [], currentThreads: [],
    });
    const incoming: RelationshipTree = {
      people: [{
        id: 'b', name: 'anne', kind: 'person', relationship: 'friend', standing: 'New standing',
        signifiers: ['The Star'], alsoKnownAs: [], keyFacts: [], currentThreads: [],
      }],
      edges: [],
      events: [],
    };
    const merged = mergeTree(base, incoming);
    const anne = merged.people.find((p) => p.name === 'Anne')!;
    expect(anne.relationship).toBe('friend');
    expect(anne.standing).toBe('Old standing');
    expect(anne.signifiers).toContain('The Star');
  });
});

describe('findPeopleMentioned', () => {
  it('matches names and also-known-as names on word boundaries', () => {
    const tree = fixtureTree();
    expect(findPeopleMentioned(tree, 'What should I do about Mara?').map((p) => p.id)).toEqual(['mara']);
    expect(findPeopleMentioned(tree, 'Mars called today').map((p) => p.id)).toEqual(['mara']);
    // "Mar" must never match "Mara".
    expect(findPeopleMentioned(tree, 'Mar called').map((p) => p.id)).toEqual([]);
    expect(findPeopleMentioned(tree, 'Nothing about anyone').map((p) => p.id)).toEqual([]);
    expect(findPeopleMentioned(undefined, 'Mara')).toEqual([]);
  });
});

describe('subgraphFor and treeContextLines', () => {
  it('pulls the named person’s node, events, and past readings first', () => {
    const tree = fixtureTree();
    const readings = [{
      id: 'r1', spreadName: 'Three-Card Spread', question: 'Should I trust Mara?',
      cards: [], interpretation: 'The cards say steady.', createdAt: '2026-11-29T00:00:00.000Z',
      status: 'complete' as const, reflections: [], physicalDeck: false,
    }];
    const sub = subgraphFor(tree, 'What about Mara and me?', readings);
    expect(sub.people.map((p) => p.id)).toContain('mara');
    expect(sub.events.length).toBeGreaterThan(0);
    expect(sub.events.every((e) => e.people.includes('mara'))).toBe(true);
    expect(sub.readings.map((r) => r.id)).toEqual(['r1']);
    const lines = treeContextLines(tree, 'What about Mara and me?', readings);
    expect(lines[0]).toContain('Mara — my sister');
    expect(lines.some((line) => line.includes('got engaged'))).toBe(true);
  });

  it('returns nothing when no one is named', () => {
    const tree = fixtureTree();
    expect(subgraphFor(tree, 'What does the week hold?', []).people).toEqual([]);
    expect(treeContextLines(tree, 'What does the week hold?', [])).toEqual([]);
  });
});

describe('proposalToTree and applyConfirmedProposal', () => {
  it('builds a tree from a confirmed proposal, linking events by name', () => {
    const tree = proposalToTree(
      {
        people: [{ name: 'Mara', relationship: 'my sister', standing: 'Going well', signifiers: [], kind: 'person' }],
        events: [{ text: 'Mara called.', date: '2026-11-30', people: ['Mara'] }],
      },
      'Mabbit',
    );
    expect(tree.people.map((p) => p.name)).toEqual(['Mabbit', 'Mara']);
    expect(tree.events[0].people).toEqual([tree.people[1].id]);
  });

  it('applies a reviewed file load on top of the file tree without losing edges or detail', () => {
    const base = fixtureTree();
    const proposal = treeToProposal(base);
    // The user deletes Pip and edits Mara's standing in review.
    const reviewed = {
      people: proposal.people
        .filter((p) => p.name !== 'Pip')
        .map((p) => (p.name === 'Mara' ? { ...p, standing: 'Going steady, taking it slow.' } : p)),
      events: proposal.events.filter((e) => !e.text.includes('Pip learned')),
    };
    const loaded = applyConfirmedProposal(base, reviewed);
    expect(loaded.people.some((p) => p.id === 'pip')).toBe(false);
    expect(loaded.events.some((e) => e.text.includes('Pip learned'))).toBe(false);
    const mara = loaded.people.find((p) => p.id === 'mara')!;
    expect(mara.standing).toBe('Going steady, taking it slow.');
    expect(mara.keyFacts.length).toBeGreaterThan(0);
    expect(mara.signifiers).toContain('The Star');
    // Edges touching Pip are gone; the rest survive.
    expect(loaded.edges.every((e) => e.from !== 'pip' && e.to !== 'pip')).toBe(true);
    expect(loaded.edges.some((e) => e.from === 'mara' && e.to === 'theo')).toBe(true);
  });

  it('only what the user confirmed loads — nothing saves from the file alone', () => {
    const base = fixtureTree();
    const proposal = treeToProposal(base);
    // The user removes everyone and every event in review.
    const loaded = applyConfirmedProposal(base, { people: [], events: [] });
    expect(loaded.people.map((p) => p.id)).toEqual(['self']);
    expect(loaded.events).toEqual([]);
    expect(loaded.edges).toEqual([]);
    expect(proposal.people).toHaveLength(3);
  });
});
