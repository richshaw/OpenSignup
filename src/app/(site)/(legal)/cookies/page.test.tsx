// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SESSION_MAX_AGE_SECONDS } from '@/auth/session-lifetime';
import { DAYS_AFTER_SLOT, MAX_DAYS, MIN_DAYS } from '@/lib/returning-participant';
import { OAUTH_TTL } from '@/oauth/config';
import CookiesPage from './page';

// The text of each cell in the table row whose first cell is `use`.
function rowFor(use: string): string[] {
  const row = screen.getByText(use, { selector: 'td' }).closest('tr');
  if (!row) throw new Error(`no row for ${use}`);
  return [...row.querySelectorAll('td')].map((td) =>
    (td.textContent ?? '').replace(/\s+/g, ' ').trim(),
  );
}

describe('cookies page', () => {
  it('gives the sign-in cookies the session lifetime Auth.js is configured with', () => {
    render(<CookiesPage />);
    const days = SESSION_MAX_AGE_SECONDS / (24 * 60 * 60);
    expect(rowFor('Signing in')[2]).toBe(`Up to ${days} days`);

    // The page reads the constant; this pins that the config does too.
    const config = readFileSync(path.resolve(__dirname, '../../../../auth/config.ts'), 'utf8');
    expect(config).toMatch(/session:\s*\{[^}]*maxAge:\s*SESSION_MAX_AGE_SECONDS/);
  });

  it('gives the sign-up cookie the lifetime it is written with', () => {
    render(<CookiesPage />);
    expect(DAYS_AFTER_SLOT).toBe(7); // the page says "a week"
    expect(rowFor('Your sign-ups')[2]).toBe(
      `${MIN_DAYS} days, or until a week after your latest slot if that is later (at most ${MAX_DAYS} days)`,
    );
  });

  it("gives the app-connection cookies the longest of the provider's lifetimes", () => {
    render(<CookiesPage />);
    // "Up to" the session cookie's lifetime holds only while the others are shorter.
    expect(OAUTH_TTL.SESSION).toBeGreaterThanOrEqual(OAUTH_TTL.INTERACTION);
    expect(rowFor('Connecting an app')[2]).toBe(`Up to ${OAUTH_TTL.SESSION / 3600} hours`);
  });
});
