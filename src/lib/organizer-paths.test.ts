import { readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { NEW_SIGNUP_PATH, signupTabPath } from './organizer-paths';

/** The address of every page under `src/app`, route groups left out. */
function pageRoutes(dir: string, route = ''): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isFile()) return entry.name === 'page.tsx' ? [route || '/'] : [];
    if (!entry.isDirectory()) return [];
    const segment = /^\(.*\)$/.test(entry.name) ? '' : `/${entry.name}`;
    return pageRoutes(path.join(dir, entry.name), `${route}${segment}`);
  });
}

describe('NEW_SIGNUP_PATH', () => {
  it('is the address of a page, so a move of New signup fails here', () => {
    expect(pageRoutes(path.join(process.cwd(), 'src/app'))).toContain(NEW_SIGNUP_PATH);
  });
});

describe('signupTabPath', () => {
  it('builds each tab’s path under the signup', () => {
    expect(signupTabPath('sig_abc', 'build')).toBe('/app/signups/sig_abc/build');
    expect(signupTabPath('sig_abc', 'preview')).toBe('/app/signups/sig_abc/preview');
    expect(signupTabPath('sig_abc', 'responses')).toBe('/app/signups/sig_abc/responses');
    expect(signupTabPath('sig_abc', 'settings')).toBe('/app/signups/sig_abc/settings');
  });
});
