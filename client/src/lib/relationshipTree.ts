// relationshipTree.ts — the structured relationship tree.
// People are nodes, edges connect them, life events attach to the people
// involved, and a self node sits at the center for the user's own events.
// Pure functions, no React, no network — tested directly.
//
// Rules the code enforces:
// - Nothing about a real person enters the tree without the user confirming
//   it (onboarding recap, import review, tree-file load). This module only
//   transforms confirmed proposals.
// - Merge never overwrites what the user already said, and never fills a
//   blank with a guess: an incoming value only lands where the stored one
//   is blank.
// - No personal tree is bundled with the app. A tree arrives only from a
//   file the user picks (see treeFileToTree), and only after they confirm
//   it line by line.

import { newId, type Reading, type RelationshipTree, type TreeEvent, type TreePerson } from './types';

export const SELF_ID = 'self';

export function emptyTree(selfName: string): RelationshipTree {
  return {
    people: [
      {
        id: SELF_ID,
        name: selfName.trim() || 'Mabbit',
        kind: 'person',
        relationship: 'you — the center of the tree',
        standing: '',
        signifiers: [],
        alsoKnownAs: [],
        keyFacts: [],
        currentThreads: [],
      },
    ],
    edges: [],
    events: [],
  };
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isTreePerson(value: unknown): value is TreePerson {
  if (!value || typeof value !== 'object') return false;
  const p = value as Partial<TreePerson>;
  return (
    typeof p.id === 'string' && p.id.trim() !== ''
    && typeof p.name === 'string'
    && (p.kind === 'person' || p.kind === 'dog')
    && typeof p.relationship === 'string'
    && typeof p.standing === 'string'
    && isStringArray(p.signifiers)
    && isStringArray(p.alsoKnownAs)
    && isStringArray(p.keyFacts)
    && isStringArray(p.currentThreads)
  );
}

/** Strict shape check for a stored or proposed tree. Returns null for
 * anything malformed — the caller drops it instead of quarantining the
 * whole database. Edges and events must point at people who exist. */
export function validateTree(value: unknown): RelationshipTree | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Partial<RelationshipTree>;
  if (!Array.isArray(raw.people) || !Array.isArray(raw.edges) || !Array.isArray(raw.events)) return null;
  if (!raw.people.every(isTreePerson)) return null;
  const ids = new Set(raw.people.map((p) => p.id));
  if (ids.size !== raw.people.length) return null;
  if (!raw.people.some((p) => p.id === SELF_ID)) return null;
  for (const edge of raw.edges) {
    if (
      !edge || typeof edge !== 'object'
      || typeof edge.from !== 'string' || typeof edge.to !== 'string' || typeof edge.label !== 'string'
      || !ids.has(edge.from) || !ids.has(edge.to)
    ) return null;
  }
  for (const event of raw.events) {
    if (
      !event || typeof event !== 'object'
      || typeof event.id !== 'string' || event.id.trim() === ''
      || typeof event.date !== 'string' || typeof event.text !== 'string'
      || !isStringArray(event.people) || !event.people.every((id) => ids.has(id))
    ) return null;
  }
  return {
    people: raw.people.map((p) => ({ ...p })),
    edges: raw.edges.map((e) => ({ ...e })),
    events: raw.events.map((e) => ({ ...e, people: [...e.people] })),
  };
}

function normalizeName(name: string): string {
  return name.trim().toLowerCase();
}

function blank(value: string | undefined): boolean {
  return !value || !value.trim();
}

/** Merge a confirmed proposal tree into the stored tree. People match by
 * name (case-insensitive, including also-known-as names): a match fills
 * blank fields only and adds missing facts/threads/signifiers; a new name
 * becomes a new node. Edges and events dedupe on their full content. */
export function mergeTree(existing: RelationshipTree, incoming: RelationshipTree): RelationshipTree {
  const people: TreePerson[] = existing.people.map((p) => ({ ...p }));
  const byName = new Map<string, TreePerson>();
  for (const person of people) {
    byName.set(normalizeName(person.name), person);
    for (const alias of person.alsoKnownAs) byName.set(normalizeName(alias), person);
  }
  const idMap = new Map<string, string>(); // incoming id -> stored id
  for (const person of incoming.people) {
    const match = byName.get(normalizeName(person.name));
    if (match) {
      idMap.set(person.id, match.id);
      if (blank(match.relationship) && !blank(person.relationship)) match.relationship = person.relationship;
      if (blank(match.standing) && !blank(person.standing)) match.standing = person.standing;
      for (const list of ['signifiers', 'alsoKnownAs', 'keyFacts', 'currentThreads'] as const) {
        for (const item of person[list]) {
          if (!match[list].includes(item)) match[list].push(item);
        }
      }
      continue;
    }
    const id = person.id === SELF_ID ? SELF_ID : newId();
    idMap.set(person.id, id);
    const added: TreePerson = { ...person, id };
    people.push(added);
    byName.set(normalizeName(added.name), added);
    for (const alias of added.alsoKnownAs) byName.set(normalizeName(alias), added);
  }
  const edges = [...existing.edges];
  for (const edge of incoming.edges) {
    const from = idMap.get(edge.from);
    const to = idMap.get(edge.to);
    if (!from || !to) continue;
    if (!edges.some((e) => e.from === from && e.to === to && e.label === edge.label)) {
      edges.push({ from, to, label: edge.label });
    }
  }
  const events: TreeEvent[] = [...existing.events];
  for (const event of incoming.events) {
    const peopleIds = event.people.map((id) => idMap.get(id)).filter((id): id is string => Boolean(id));
    if (!events.some((e) => e.text === event.text && e.date === event.date)) {
      events.push({ id: newId(), date: event.date, text: event.text, people: peopleIds });
    }
  }
  return { people, edges, events };
}

/** People whose name — or a name they also go by — appears in the text.
 * Word-boundary match, case-insensitive, so "Mar" never matches "Mara". */
export function findPeopleMentioned(tree: RelationshipTree | undefined, text: string): TreePerson[] {
  if (!tree || !text.trim()) return [];
  const found: TreePerson[] = [];
  for (const person of tree.people) {
    const names = [person.name, ...person.alsoKnownAs].filter((n) => n.trim().length >= 2);
    const hit = names.some((name) => {
      const escaped = name.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`\\b${escaped}\\b`, 'i').test(text);
    });
    if (hit) found.push(person);
  }
  return found;
}

export interface PersonSubgraph {
  people: TreePerson[];
  events: TreeEvent[];
  readings: Reading[];
}

/** The relevant slice of the tree for one question: the people named in it,
 * their recent events, and past readings that named them. Most recent
 * first, capped so the reader gets the subgraph before the general pile. */
export function subgraphFor(
  tree: RelationshipTree | undefined,
  text: string,
  readings: Reading[],
): PersonSubgraph {
  const people = findPeopleMentioned(tree, text);
  if (people.length === 0) return { people: [], events: [], readings: [] };
  const ids = new Set(people.map((p) => p.id));
  const events = (tree?.events ?? [])
    .filter((event) => event.people.some((id) => ids.has(id)))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
    .slice(0, 3);
  const readingsFor = readings
    .filter((reading) => reading.status === 'complete' && findPeopleMentioned(tree, reading.question).some((p) => ids.has(p.id)))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .slice(0, 2);
  return { people, events, readings: readingsFor };
}

/** Plain-words lines for the reading prompt, subgraph first: who they are,
 * where things stand, what happened lately, what past readings said. Each
 * line is short; the caller caps how many go in. */
export function treeContextLines(
  tree: RelationshipTree | undefined,
  text: string,
  readings: Reading[],
): string[] {
  const { people, events, readings: past } = subgraphFor(tree, text, readings);
  if (people.length === 0) return [];
  const lines: string[] = [];
  for (const person of people) {
    const bits = [`${person.name} — ${person.relationship || 'someone who matters'}`];
    if (person.standing.trim()) bits.push(`Where things stand: ${person.standing.trim()}`);
    if (person.signifiers.length > 0) bits.push(`Signifier: ${person.signifiers.join('; ')}`);
    lines.push(bits.join(' ').slice(0, 400));
  }
  for (const event of events) {
    const when = event.date ? `${event.date}: ` : '';
    lines.push(`Recent: ${when}${event.text}`.slice(0, 240));
  }
  for (const reading of past) {
    lines.push(`Past reading (“${reading.question}”): ${reading.interpretation.slice(0, 200)}`.slice(0, 240));
  }
  return lines;
}

/** Build a tree from a confirmed import proposal: fresh ids, the self node
 * kept, events linked to the people they name. */
export function proposalToTree(
  proposal: { people: { name: string; relationship: string; standing: string; signifiers: string[]; kind: 'person' | 'dog' }[]; events: { text: string; date: string; people: string[] }[] },
  selfName: string,
): RelationshipTree {
  const tree = emptyTree(selfName);
  const byName = new Map<string, string>();
  for (const person of proposal.people) {
    const name = person.name.trim();
    if (!name) continue;
    const id = newId();
    byName.set(normalizeName(name), id);
    tree.people.push({
      id,
      name,
      kind: person.kind,
      relationship: person.relationship.trim(),
      standing: person.standing.trim(),
      signifiers: [...new Set(person.signifiers.map((s) => s.trim()).filter(Boolean))],
      alsoKnownAs: [],
      keyFacts: [],
      currentThreads: person.standing.trim() ? [person.standing.trim()] : [],
    });
  }
  for (const event of proposal.events) {
    if (!event.text.trim()) continue;
    tree.events.push({
      id: newId(),
      date: event.date.trim(),
      text: event.text.trim(),
      people: event.people
        .map((name) => byName.get(normalizeName(name)))
        .filter((id): id is string => Boolean(id)),
    });
  }
  return tree;
}

/** Apply a confirmed proposal on top of an existing tree — the tree-file
 * load path. People the user kept stay themselves (id, kind, also-known-as,
 * key facts, threads all kept); their relationship, standing, and
 * signifiers take the confirmed values. People the user removed go away,
 * with their edges; people the user added join as new nodes. Events the
 * user kept take their confirmed text and date; removed ones go away.
 * Nothing here guesses: a field the user left blank stays blank. */
export function applyConfirmedProposal(
  base: RelationshipTree,
  proposal: { people: { name: string; relationship: string; standing: string; signifiers: string[]; kind: 'person' | 'dog' }[]; events: { text: string; date: string; people: string[] }[] },
): RelationshipTree {
  const byName = new Map<string, { name: string; relationship: string; standing: string; signifiers: string[]; kind: 'person' | 'dog' }>();
  for (const person of proposal.people) byName.set(normalizeName(person.name), person);
  const keptIds = new Set<string>();
  const people: TreePerson[] = [];
  for (const person of base.people) {
    const confirmed = byName.get(normalizeName(person.name));
    if (!confirmed && person.id !== SELF_ID) continue;
    if (confirmed) {
      people.push({
        ...person,
        relationship: confirmed.relationship,
        standing: confirmed.standing,
        signifiers: confirmed.signifiers.length > 0 ? [...confirmed.signifiers] : person.signifiers,
      });
    } else {
      people.push({ ...person });
    }
    keptIds.add(person.id);
  }
  const idByName = new Map(people.map((p) => [normalizeName(p.name), p.id]));
  for (const person of proposal.people) {
    if (idByName.has(normalizeName(person.name)) || !person.name.trim()) continue;
    const id = newId();
    idByName.set(normalizeName(person.name), id);
    keptIds.add(id);
    people.push({
      id,
      name: person.name.trim(),
      kind: person.kind,
      relationship: person.relationship,
      standing: person.standing,
      signifiers: [...person.signifiers],
      alsoKnownAs: [],
      keyFacts: [],
      currentThreads: person.standing.trim() ? [person.standing.trim()] : [],
    });
  }
  const edges = base.edges.filter((edge) => keptIds.has(edge.from) && keptIds.has(edge.to));
  const events: TreeEvent[] = [];
  for (const event of base.events) {
    const confirmed = proposal.events.find((e) => e.text === event.text);
    if (!confirmed) continue;
    events.push({
      ...event,
      text: confirmed.text,
      date: confirmed.date,
      people: confirmed.people
        .map((name) => idByName.get(normalizeName(name)))
        .filter((id): id is string => Boolean(id)),
    });
  }
  for (const event of proposal.events) {
    if (base.events.some((e) => e.text === event.text) || !event.text.trim()) continue;
    events.push({
      id: newId(),
      date: event.date,
      text: event.text,
      people: event.people
        .map((name) => idByName.get(normalizeName(name)))
        .filter((id): id is string => Boolean(id)),
    });
  }
  return { people, edges, events };
}

/** A tree as a reviewable proposal: every person and event, in plain
 * words, for the confirm-before-it-saves checklist. */
export function treeToProposal(tree: RelationshipTree): {
  people: { name: string; relationship: string; standing: string; signifiers: string[]; kind: 'person' | 'dog' }[];
  events: { text: string; date: string; people: string[] }[];
} {
  const byId = new Map(tree.people.map((p) => [p.id, p.name]));
  return {
    people: tree.people
      .filter((p) => p.id !== SELF_ID)
      .map((p) => ({
        name: p.name,
        relationship: p.relationship,
        standing: p.standing,
        signifiers: [...p.signifiers],
        kind: p.kind,
      })),
    events: tree.events.map((e) => ({
      text: e.text,
      date: e.date,
      people: e.people.map((id) => byId.get(id) ?? '').filter(Boolean),
    })),
  };
}

function asFileString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function asFileStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

/** One person out of a relationships file. Accepts both the draft-file
 * shape (snake_case fields, per-person relationships, no standing) and
 * the stored shape (camelCase). Returns null for a malformed person —
 * the whole file is rejected rather than half-loaded. A standing is
 * never synthesized: the draft carries none, so it stays blank for the
 * user to fill in at review. */
function normalizeFilePerson(value: unknown): TreePerson | null {
  if (!value || typeof value !== 'object') return null;
  const p = value as Record<string, unknown>;
  if (typeof p.id !== 'string' || !p.id.trim()) return null;
  if (typeof p.name !== 'string' || !p.name.trim()) return null;
  return {
    id: p.id.trim(),
    name: p.name.trim(),
    kind: p.kind === 'dog' ? 'dog' : 'person',
    relationship: asFileString(p.relationship_to_user ?? p.relationship),
    standing: asFileString(p.standing),
    signifiers: asFileStringArray(p.signifiers),
    alsoKnownAs: asFileStringArray(p.also_known_as ?? p.alsoKnownAs),
    keyFacts: asFileStringArray(p.key_facts ?? p.keyFacts),
    currentThreads: asFileStringArray(p.current_threads ?? p.currentThreads),
  };
}

function normalizeFileEdge(value: unknown): { from: string; to: string; label: string } | null {
  if (!value || typeof value !== 'object') return null;
  const e = value as Record<string, unknown>;
  if (typeof e.from !== 'string' || typeof e.to !== 'string' || typeof e.label !== 'string') return null;
  return { from: e.from, to: e.to, label: e.label };
}

/** A relationships JSON file into a validated tree — or null when the
 * file isn't one. Accepts the draft-file shape (people with
 * relationship_to_user, per-person relationships, life_events) and the
 * stored shape (people, edges, events). Extra top-level keys (version,
 * status, purpose, signifier mappings) are ignored. A file with no self
 * node gets one, named for the user. Everything else goes through the
 * same strict validateTree as a stored tree: dangling edges or events,
 * duplicate ids, and malformed people all reject the file. Nothing here
 * saves anything — the result is only ever a proposal for review. */
export function treeFileToTree(value: unknown, selfName?: string): RelationshipTree | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (!Array.isArray(raw.people)) return null;
  const people: TreePerson[] = [];
  for (const person of raw.people) {
    const normalized = normalizeFilePerson(person);
    if (!normalized) return null;
    people.push(normalized);
  }
  const edges: { from: string; to: string; label: string }[] = [];
  if (Array.isArray(raw.edges)) {
    for (const edge of raw.edges) {
      const normalized = normalizeFileEdge(edge);
      if (!normalized) return null;
      edges.push(normalized);
    }
  }
  for (const person of raw.people as Record<string, unknown>[]) {
    if (!Array.isArray(person.relationships)) continue;
    for (const rel of person.relationships) {
      if (!rel || typeof rel !== 'object') return null;
      const r = rel as Record<string, unknown>;
      if (typeof r.to !== 'string' || typeof r.label !== 'string') return null;
      edges.push({ from: String(person.id), to: r.to, label: r.label });
    }
  }
  const events: TreeEvent[] = [];
  if (Array.isArray(raw.events)) {
    for (const event of raw.events) {
      if (!event || typeof event !== 'object') return null;
      const e = event as Record<string, unknown>;
      if (typeof e.id !== 'string' || typeof e.text !== 'string') return null;
      events.push({
        id: e.id,
        date: asFileString(e.date),
        text: e.text,
        people: asFileStringArray(e.people),
      });
    }
  }
  if (Array.isArray(raw.life_events)) {
    for (const event of raw.life_events) {
      if (!event || typeof event !== 'object') return null;
      const e = event as Record<string, unknown>;
      if (typeof e.event !== 'string') return null;
      events.push({
        id: newId(),
        date: asFileString(e.date),
        text: e.event,
        people: asFileStringArray(e.people),
      });
    }
  }
  if (!people.some((p) => p.id === SELF_ID)) {
    people.push({
      id: SELF_ID,
      name: selfName?.trim() || 'Mabbit',
      kind: 'person',
      relationship: 'you — the center of the tree',
      standing: '',
      signifiers: [],
      alsoKnownAs: [],
      keyFacts: [],
      currentThreads: [],
    });
  }
  return validateTree({ people, edges, events });
}
