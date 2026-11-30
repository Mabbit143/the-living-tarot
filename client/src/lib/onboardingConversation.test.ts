import { describe, expect, it } from 'vitest';
import {
  buildProfile,
  computeSteps,
  emptyOnboardingAnswers,
  nextStep,
  parsePeopleAnswer,
  recapItems,
  type OnboardingAnswers,
} from './onboardingConversation';

function answers(overrides: Partial<OnboardingAnswers> = {}): OnboardingAnswers {
  return { ...emptyOnboardingAnswers(), ...overrides };
}

describe('parsePeopleAnswer', () => {
  it('splits on commas and trims', () => {
    expect(parsePeopleAnswer('Kasson, Teresa, Maeve')).toEqual({
      names: ['Kasson', 'Teresa', 'Maeve'],
      capped: false,
    });
  });

  it('splits on line breaks and drops blanks', () => {
    expect(parsePeopleAnswer('Kasson\n\nTeresa\n')).toEqual({
      names: ['Kasson', 'Teresa'],
      capped: false,
    });
  });

  it('drops repeats regardless of case, keeping the first spelling', () => {
    expect(parsePeopleAnswer('Kasson, kasson, Teresa')).toEqual({
      names: ['Kasson', 'Teresa'],
      capped: false,
    });
  });

  it('keeps only the first four people and says so', () => {
    expect(parsePeopleAnswer('A, B, C, D, E, F')).toEqual({
      names: ['A', 'B', 'C', 'D'],
      capped: true,
    });
  });

  it('returns nothing for a blank answer', () => {
    expect(parsePeopleAnswer('  ,  ')).toEqual({ names: [], capped: false });
  });
});

describe('computeSteps / nextStep', () => {
  it('has no person follow-ups when nobody was named', () => {
    const steps = computeSteps(answers());
    expect(steps.map((s) => s.id)).toEqual([
      'opening', 'name', 'people', 'goingOn', 'loss', 'voice', 'recap', 'offers',
    ]);
  });

  it('adds one follow-up per person, in order', () => {
    const steps = computeSteps(
      answers({ people: [{ name: 'Kasson', relationship: '' }, { name: 'Teresa', relationship: '' }] }),
    );
    expect(steps.map((s) => s.id)).toEqual([
      'opening', 'name', 'people', 'personDetail', 'personDetail', 'goingOn', 'loss', 'voice', 'recap', 'offers',
    ]);
    const details = steps.filter((s) => s.id === 'personDetail');
    expect(details.map((s) => (s.id === 'personDetail' ? s.name : ''))).toEqual(['Kasson', 'Teresa']);
  });

  it('steps through the flow in order, including skipping', () => {
    const a = answers();
    expect(nextStep(a, { id: 'opening' })).toEqual({ id: 'name' });
    expect(nextStep(a, { id: 'name' })).toEqual({ id: 'people' });
    // Skipping the people question: no follow-ups, straight to goingOn.
    expect(nextStep(a, { id: 'people' })).toEqual({ id: 'goingOn' });
    expect(nextStep(a, { id: 'goingOn' })).toEqual({ id: 'loss' });
    expect(nextStep(a, { id: 'loss' })).toEqual({ id: 'voice' });
    expect(nextStep(a, { id: 'voice' })).toEqual({ id: 'recap' });
    expect(nextStep(a, { id: 'recap' })).toEqual({ id: 'offers' });
    expect(nextStep(a, { id: 'offers' })).toBeNull();
  });

  it('goes from the people question into the first follow-up once names exist', () => {
    const a = answers({ people: [{ name: 'Kasson', relationship: '' }] });
    expect(nextStep(a, { id: 'people' })).toEqual({ id: 'personDetail', index: 0, name: 'Kasson' });
    expect(nextStep(a, { id: 'personDetail', index: 0, name: 'Kasson' })).toEqual({ id: 'goingOn' });
  });
});

describe('recapItems', () => {
  it('lists every answer in plain words, with the loss item only when given', () => {
    const items = recapItems(
      answers({
        name: 'Mabbit',
        people: [{ name: 'Kasson', relationship: 'my partner' }],
        goingOn: 'New job, new dog.',
        loss: 'My friend Lisa died.',
        voice: 'mystic',
      }),
    );
    expect(items.map((i) => i.kind)).toEqual(['name', 'person', 'goingOn', 'loss', 'voice']);
    expect(items[0].text).toBe('Mabbit');
    expect(items[1].personName).toBe('Kasson');
    expect(items[1].text).toBe('my partner');
    expect(items[2].text).toBe('New job, new dog.');
    expect(items[3].text).toBe('My friend Lisa died.');
    expect(items[4].voice).toBe('mystic');
  });

  it('leaves the loss item out when it was skipped', () => {
    const items = recapItems(answers({ name: 'Mabbit' }));
    expect(items.map((i) => i.kind)).toEqual(['name', 'goingOn', 'voice']);
  });

  it('defaults the voice item to familiar when no voice was picked', () => {
    const items = recapItems(answers());
    expect(items[items.length - 1].voice).toBe('familiar');
  });
});

describe('buildProfile', () => {
  it('maps the confirmed answers onto the Profile shape', () => {
    const profile = buildProfile(
      answers({
        name: 'Mabbit',
        people: [
          { name: 'Kasson', relationship: 'my partner' },
          { name: 'Teresa', relationship: 'my mom' },
        ],
        goingOn: 'New job, new dog.',
        loss: 'My friend Lisa died.',
        voice: 'interpreter',
      }),
      null,
    );
    expect(profile.name).toBe('Mabbit');
    expect(profile.people).toBe('Kasson — my partner\nTeresa — my mom');
    expect(profile.lifeContext).toBe(
      'New job, new dog.\n\nSomeone lost, or out of touch, who still matters: My friend Lisa died.',
    );
    expect(profile.preferredVoice).toBe('interpreter');
    expect(profile.goals).toBe('');
    expect(profile.themes).toEqual([]);
  });

  it('skipped questions leave their fields blank and the voice defaults to familiar', () => {
    const profile = buildProfile(answers(), null);
    expect(profile.name).toBe('');
    expect(profile.people).toBe('');
    expect(profile.lifeContext).toBe('');
    expect(profile.preferredVoice).toBe('familiar');
  });

  it('keeps a person with no relationship line as just their name', () => {
    const profile = buildProfile(
      answers({ people: [{ name: 'Kasson', relationship: '' }] }),
      null,
    );
    expect(profile.people).toBe('Kasson');
  });

  it('preserves an existing profile\u2019s createdAt, reader name, goals, concerns, and themes', () => {
    const profile = buildProfile(
      answers({ name: 'Mabbit', voice: 'mystic' }),
      {
        name: 'Old',
        lifeContext: 'old',
        people: 'old',
        goals: 'finish school',
        concerns: 'money',
        themes: ['change'],
        preferredVoice: 'familiar',
        readerName: 'Morgana',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    );
    expect(profile.createdAt).toBe('2026-01-01T00:00:00.000Z');
    expect(profile.readerName).toBe('Morgana');
    expect(profile.goals).toBe('finish school');
    expect(profile.concerns).toBe('money');
    expect(profile.themes).toEqual(['change']);
    expect(profile.preferredVoice).toBe('mystic');
  });
});
