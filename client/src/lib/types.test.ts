import { describe, expect, it } from 'vitest';
import { profileLacksContext } from './types';
import type { Profile } from './types';

const base: Profile = {
  name: 'Mabbit',
  lifeContext: '',
  people: '',
  goals: '',
  concerns: '',
  themes: [],
  preferredVoice: 'familiar',
  createdAt: '2026-11-29T00:00:00.000Z',
};

describe('profileLacksContext', () => {
  it('is true with no profile at all', () => {
    expect(profileLacksContext(null)).toBe(true);
    expect(profileLacksContext(undefined)).toBe(true);
  });

  it('is true for a name-only profile', () => {
    expect(profileLacksContext(base)).toBe(true);
  });

  it('is false when any life field is filled', () => {
    expect(profileLacksContext({ ...base, goals: 'find work' })).toBe(false);
    expect(profileLacksContext({ ...base, lifeContext: '  spaced  ' })).toBe(false);
  });

  it('is false when themes are set', () => {
    expect(profileLacksContext({ ...base, themes: ['work'] })).toBe(false);
  });

  it('treats whitespace-only fields as empty', () => {
    expect(profileLacksContext({ ...base, concerns: '   ' })).toBe(true);
  });
});
