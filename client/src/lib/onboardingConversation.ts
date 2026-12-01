// The conversational onboarding flow: the reader asks five questions, one
// at a time, then shows everything back for confirmation. Nothing is saved
// until the user confirms — this module is the whole flow, kept free of
// React so the stepping, skipping, and mapping can be tested directly.

import { nowIso, type Profile, type VoiceId } from './types';

export interface OnboardingPerson {
  name: string;
  /** Who they are to the user, and where things stand — in the user's words. */
  relationship: string;
}

export interface OnboardingAnswers {
  name: string;
  people: OnboardingPerson[];
  goingOn: string;
  /** Someone lost, or out of touch, who still matters. Empty when skipped. */
  loss: string;
  /** Null until the user picks — the reader defaults to The Familiar. */
  voice: VoiceId | null;
}

export function emptyOnboardingAnswers(): OnboardingAnswers {
  return { name: '', people: [], goingOn: '', loss: '', voice: null };
}

export type ConversationStep =
  | { id: 'opening' }
  | { id: 'name' }
  | { id: 'people' }
  | { id: 'personDetail'; index: number; name: string }
  | { id: 'goingOn' }
  | { id: 'loss' }
  | { id: 'voice' }
  | { id: 'recap' }
  | { id: 'offers' };

/** The full step list for the answers so far. The people follow-ups are
 * one step per person, in the order they were named. */
export function computeSteps(answers: OnboardingAnswers): ConversationStep[] {
  const steps: ConversationStep[] = [
    { id: 'opening' },
    { id: 'name' },
    { id: 'people' },
  ];
  answers.people.forEach((person, index) => {
    steps.push({ id: 'personDetail', index, name: person.name });
  });
  steps.push({ id: 'goingOn' }, { id: 'loss' }, { id: 'voice' }, { id: 'recap' }, { id: 'offers' });
  return steps;
}

/** The step after `current` for the answers so far, or null at the end. */
export function nextStep(answers: OnboardingAnswers, current: ConversationStep): ConversationStep | null {
  const steps = computeSteps(answers);
  const at = steps.findIndex((step) => sameStep(step, current));
  if (at < 0) return steps[steps.length - 1];
  return steps[at + 1] ?? null;
}

export function sameStep(a: ConversationStep, b: ConversationStep): boolean {
  if (a.id !== b.id) return false;
  if (a.id === 'personDetail' && b.id === 'personDetail') return a.index === b.index;
  return true;
}

export const MAX_ONBOARDING_PEOPLE = 4;

/** Split a "who matters" answer into names. Commas or line breaks separate
 * them; blanks and repeats are dropped; only the first four are kept. */
export function parsePeopleAnswer(text: string): { names: string[]; capped: boolean } {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const part of text.split(/[\n,]+/)) {
    const name = part.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  const capped = names.length > MAX_ONBOARDING_PEOPLE;
  return { names: names.slice(0, MAX_ONBOARDING_PEOPLE), capped };
}

// The reader's lines, in The Familiar's voice — warm, direct, plainspoken.
// Taken from the onboarding conversation draft; keep the words here so the
// component only ever renders them, never invents them.
export const ONBOARDING_PROMPTS = {
  opening:
    'Before your first reading, I want to get to know you a little — so the cards talk about your life, not a stranger\u2019s. A few questions, you can skip any of them, and nothing you tell me goes anywhere until you see it and say it\u2019s right. Sound good?',
  name: 'What do you want me to call you?',
  people:
    'Who are the people who matter most to you right now? Two or three is plenty — whoever\u2019s been on your mind lately.',
  peopleCapped:
    'I\u2019ll keep the first four — you can add the rest later, any time you like.',
  personDetail: (name: string) =>
    `And who is ${name} to you — and where do things stand with them right now?`,
  goingOn: 'What\u2019s been going on lately — anything big, or small, that\u2019s on your mind?',
  loss: 'One more, and you can absolutely skip this one — is there someone you\u2019ve lost, or someone you\u2019re not in touch with anymore, who still matters to you?',
  voice:
    'Last one — how do you want me to read? I can be warm and straight with you, a little more mystical, or plainspoken and practical. You can change it anytime.',
  recap: 'Here\u2019s what I\u2019ve got so far. Tell me what\u2019s wrong, and what I missed.',
  decline:
    'No trouble at all. I don\u2019t know you yet, so this first reading will be general — tell me more as we go and it\u2019ll get personal.',
  offersIntro:
    'One more thing, only if you want it — if you’ve got history somewhere else, you can bring it in below, and check every person and moment before anything goes in. Phone hints are still coming later.',
} as const;

export type RecapItemKind = 'name' | 'person' | 'goingOn' | 'loss' | 'voice';

export interface RecapItem {
  key: string;
  kind: RecapItemKind;
  label: string;
  /** The editable text. For a person this is the relationship line; the
   * person's name rides on `personName`. */
  text: string;
  personName?: string;
  personIndex?: number;
  voice?: VoiceId;
}

/** The proposed picture, in plain words, for the confirm step. Every item
 * is editable or deletable; the loss item only appears when it was given. */
export function recapItems(answers: OnboardingAnswers): RecapItem[] {
  const items: RecapItem[] = [
    { key: 'name', kind: 'name', label: 'What I call you', text: answers.name },
  ];
  answers.people.forEach((person, index) => {
    items.push({
      key: `person-${index}`,
      kind: 'person',
      label: 'Someone who matters',
      text: person.relationship,
      personName: person.name,
      personIndex: index,
    });
  });
  items.push({ key: 'goingOn', kind: 'goingOn', label: 'What\u2019s been going on', text: answers.goingOn });
  if (answers.loss.trim()) {
    items.push({ key: 'loss', kind: 'loss', label: 'Someone lost, or out of touch, who still matters', text: answers.loss });
  }
  items.push({
    key: 'voice',
    kind: 'voice',
    label: 'How I read for you',
    text: '',
    voice: answers.voice ?? 'familiar',
  });
  return items;
}

/** Map the confirmed answers onto the existing Profile shape. No new data
 * model: name, life context, people, and the reader voice. A skipped
 * question simply leaves its field blank; the voice defaults to familiar. */
export function buildProfile(answers: OnboardingAnswers, initial: Profile | null): Profile {
  const people = answers.people
    .map((person) =>
      person.relationship.trim() ? `${person.name} — ${person.relationship.trim()}` : person.name,
    )
    .join('\n');
  const lifeContextParts = [answers.goingOn.trim()];
  if (answers.loss.trim()) {
    lifeContextParts.push(`Someone lost, or out of touch, who still matters: ${answers.loss.trim()}`);
  }
  return {
    name: answers.name.trim(),
    readerName: initial?.readerName ?? '',
    lifeContext: lifeContextParts.filter(Boolean).join('\n\n'),
    people,
    goals: initial?.goals ?? '',
    concerns: initial?.concerns ?? '',
    themes: initial?.themes ?? [],
    preferredVoice: answers.voice ?? 'familiar',
    createdAt: initial?.createdAt ?? nowIso(),
  };
}
