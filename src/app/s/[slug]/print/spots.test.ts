import { describe, expect, it } from 'vitest';
import { getTestTranslator } from '@/i18n/testing/translator';
import type { SlotStatus } from '@/schemas/slots';
import { printedSpots } from './spots';

const tSlot = getTestTranslator('participant.slot');
const tView = getTestTranslator('participant.signupView');

function spots(slot: {
  status?: SlotStatus;
  capacity: number | null;
  committed: number;
  held?: number;
}) {
  return printedSpots({ status: 'open', ...slot }, tSlot, tView);
}

describe('printedSpots', () => {
  it('gives the spots left out of how many, once a slot takes more than one', () => {
    expect(spots({ capacity: 20, committed: 1 })).toBe('19 of 20 spots left');
    expect(spots({ capacity: 3, committed: 0 })).toBe('3 of 3 spots left');
  });

  it('says a one-person slot has 1 left, since paper has no Sign up button to say it', () => {
    expect(spots({ capacity: 1, committed: 0 })).toBe('1 left');
  });

  it('says Full once every spot is taken, in the page’s word', () => {
    expect(spots({ capacity: 1, committed: 1 })).toBe('Full');
    expect(spots({ capacity: 4, committed: 4 })).toBe('Full');
    // More than fit, as a slot shrunk under its sign-ups has.
    expect(spots({ capacity: 2, committed: 3 })).toBe('Full');
  });

  it('says Held while one of the spots is only held, and counts it as taken before then', () => {
    expect(spots({ capacity: 2, committed: 2, held: 1 })).toBe('Held');
    expect(spots({ capacity: 3, committed: 2, held: 1 })).toBe('1 of 3 spots left');
  });

  it('says how many signed up for a slot with no limit, and nothing before anyone has', () => {
    expect(spots({ capacity: null, committed: 2 })).toBe('2 signed up');
    expect(spots({ capacity: null, committed: 0 })).toBe('');
  });

  it('says Closed for a slot the organizer closed, whatever its count', () => {
    expect(spots({ status: 'closed', capacity: 5, committed: 1 })).toBe('Closed');
    expect(spots({ status: 'closed', capacity: null, committed: 0 })).toBe('Closed');
    // Closed wins over full, as on the page.
    expect(spots({ status: 'closed', capacity: 2, committed: 2 })).toBe('Closed');
  });

  it('writes large counts without a thousands separator, as the page does', () => {
    expect(spots({ capacity: 2000, committed: 1 })).toBe('1999 of 2000 spots left');
  });
});
