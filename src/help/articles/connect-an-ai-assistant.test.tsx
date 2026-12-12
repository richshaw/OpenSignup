// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { TOOLS } from '@/mcp/tools';
import { OAUTH_TTL } from '@/oauth/config';
import { ConnectAnAiAssistant } from './connect-an-ai-assistant';

// The article says allowing "See who has signed up" gives an assistant
// nothing, because no tool needs that permission. A tool that does makes the
// sentence false: change the article, and this test, in the same change.
describe('connect-an-ai-assistant: participant details', () => {
  it('no assistant tool needs the permission the article says does nothing', () => {
    expect(TOOLS.filter((t) => t.scope === 'commitments:read').map((t) => t.name)).toEqual([]);
  });
});

// How long a connection and its parts last comes from the OAuth settings.
// Pinning today's words means a change to one shows up here first, rather
// than as a quiet change in public help.
describe('connect-an-ai-assistant: how long things last', () => {
  const text = () => render(<ConnectAnAiAssistant locale="en" />).container.textContent ?? '';

  it('is what the OAuth settings decide', () => {
    expect(OAUTH_TTL.GRANT_MAX / 86_400).toBe(90);
    expect(OAUTH_TTL.REFRESH_TOKEN / 86_400).toBe(30);
    expect(OAUTH_TTL.ACCESS_TOKEN / 60).toBe(15);
    expect(OAUTH_TTL.INTERACTION / 60).toBe(15);
  });

  it('says each in words', () => {
    const article = text();
    expect(article).toContain('A connection lasts up to 90 days from the first time');
    expect(article).toContain("doesn't work on your signups for 30 days");
    expect(article).toContain('keep working for up to 15 minutes after you disconnect');
    expect(article).toContain('A request lasts 15 minutes');
  });
});
