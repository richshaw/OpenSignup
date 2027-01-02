import { Children, isValidElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { TabsNav } from '@/components/signup/TabsNav';
import { ok } from '@/lib/result';

const signup = {
  id: 'sig_1',
  workspaceId: 'ws_1',
  slug: 'snack-duty',
  title: 'Snack duty',
  description: '',
  status: 'draft',
  settings: {},
  closesAt: null,
  fields: [],
  slots: [],
};

vi.mock('@/db/client', () => ({ getDb: () => ({}) }));
vi.mock('@/auth/session', () => ({
  requireOrganizerSession: async () => ({ organizerId: 'org_1', locale: null }),
  toActor: () => ({ kind: 'organizer', organizerId: 'org_1', workspaceRoles: { ws_1: 'owner' } }),
}));
vi.mock('@/services/signups.cached', () => ({ loadSignupForOrganizer: async () => ok(signup) }));
vi.mock('@/services/commitments', () => ({ countFinalCommitmentsForSignup: async () => 0 }));
vi.mock('@/lib/env', () => ({ embedsEnabled: () => false }));
vi.mock('@/lib/links', () => ({
  publicSignupUrl: () => 'http://localhost:3000/s/snack-duty',
  signupPrintUrl: () => 'http://localhost:3000/s/snack-duty/print',
}));
vi.mock('./actions', () => ({
  closeAction: vi.fn(),
  closeQuestionAction: vi.fn(),
  publishAction: vi.fn(),
  reopenAction: vi.fn(),
}));
vi.mock('@/i18n/server', async () => ({
  instanceDefaultLocale: () => undefined,
  getServerTranslator: (await import('@/i18n/testing/translator')).getTestServerTranslator,
}));
// A site that has a notice of its own over a signup (src/site/signup-notice.tsx).
vi.mock('@/lib/site-notice', () => ({
  siteNoticeFor: async ({ id }: { id: string }, _session: unknown, place: string) => (
    <aside>{`${id}, over its ${place}`}</aside>
  ),
}));

const { default: SignupDetailLayout } = await import('./layout');

/** What's directly inside an element. */
const inside = (node: ReactNode): ReactNode[] =>
  isValidElement<{ children?: ReactNode }>(node) ? Children.toArray(node.props.children) : [];

describe('the layout round a signup’s tabs', () => {
  it('has the site’s own notice right above the tabs', async () => {
    const layout = await SignupDetailLayout({
      children: 'the tab',
      params: Promise.resolve({ id: 'sig_1' }),
    });
    const [page] = inside(layout);
    const parts = inside(page);
    const tabs = parts.findIndex((part) => isValidElement(part) && part.type === TabsNav);
    expect(tabs).toBeGreaterThan(0);
    expect(inside(parts[tabs - 1])).toEqual(['sig_1, over its tabs']);
  });
});
