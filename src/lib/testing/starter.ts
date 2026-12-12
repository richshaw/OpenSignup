import type { SignupStarter } from '@/lib/signup-starters';

/**
 * A starter for tests. OpenSignup registers none of its own
 * (src/lib/site-starters.ts), and a site's copy of that file has its own, so
 * tests put this one in the registry's place rather than read it. Made up:
 * a school bake sale on a Friday, grouped by kind, with a List whose choices
 * come from its slots and some spots taken, as a site's example would show.
 */
export const TEST_STARTER: SignupStarter = {
  key: 'bake-sale',
  locale: 'en',
  title: 'School bake sale',
  description: 'Bring your bake to the hall by 9:30. Put a card by it naming any nuts.',
  fields: [
    { ref: 'what', label: 'What', fieldType: 'text' },
    { ref: 'date', label: 'Date', fieldType: 'date' },
    { ref: 'kind', label: 'Kind', fieldType: 'enum' },
  ],
  slots: [
    {
      values: { what: 'Chocolate cake', date: '2026-03-06', kind: 'Cakes' },
      capacity: 1,
      taken: 1,
    },
    { values: { what: 'Any cupcakes', date: '2026-03-06', kind: 'Cakes' }, capacity: 3, taken: 1 },
    { values: { what: 'Any cookies', date: '2026-03-06', kind: 'Cookies' }, capacity: 4 },
    { values: { what: 'Set up the tables', date: '2026-03-06', kind: 'Help' }, capacity: 2 },
    { values: { what: 'Run the till', date: '2026-03-06', kind: 'Help' }, capacity: 2, taken: 2 },
  ],
  groupBy: 'kind',
};
