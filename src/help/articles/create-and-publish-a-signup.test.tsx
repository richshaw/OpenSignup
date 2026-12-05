// @vitest-environment jsdom

import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiDraftBanner } from '@/components/magic-compose/AiDraftBanner';
import { MAGIC_COMPOSE_NAMESPACES } from '@/components/magic-compose/client-namespaces';
import { Compose } from '@/components/magic-compose/Compose';
import { Questions } from '@/components/magic-compose/Questions';
import { shareText } from '@/components/share/share-text';
import { englishMessages } from '@/i18n/testing/client-messages';
import { SharePanel } from '@/components/share/SharePanel';
import { getTestTranslator } from '@/i18n/testing/translator';
import { CreateAndPublishASignup } from './create-and-publish-a-signup';
import { UI } from './create-and-publish-a-signup.ui';

vi.mock('@/components/share/ShareQrCode', () => ({ ShareQrCode: () => null }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => '/app/signups/sig_1/build',
  useSearchParams: () => new URLSearchParams('aiDraft=1'),
}));

// The walkthrough can't reach the drafting screens (CI runs without an LLM), so
// the names the article's note uses for them are checked here instead.
describe('create-and-publish-a-signup: drafting screen names', () => {
  it('matches what the drafting screen shows', () => {
    render(<Compose prompt="" setPrompt={() => {}} onDraft={() => {}} />, {
      wrapper: englishMessages(MAGIC_COMPOSE_NAMESPACES),
    });
    expect(screen.getByRole('heading', { name: UI.composeHeading })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: UI.draftCompose })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: UI.skipCompose })).toBeInTheDocument();
  });

  it('matches what the questions screen shows', () => {
    render(
      <Questions
        prompt="Bake sale"
        locale="en"
        questions={{ topics: ['what'], whatOptions: ['Bake something to sell', 'Staff the table'] }}
        answers={null}
        setAnswers={() => {}}
        error={null}
        onBack={() => {}}
        onSend={() => {}}
        onInvalid={() => {}}
      />,
      { wrapper: englishMessages(MAGIC_COMPOSE_NAMESPACES) },
    );
    expect(screen.getByRole('heading', { name: UI.questionsHeading })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: UI.draftCompose })).toBeInTheDocument();
  });

  it('matches the link on the banner over a filled-in draft', () => {
    const aiDraft = getTestTranslator('organizer.aiDraft');
    render(
      <AiDraftBanner
        signupId="sig_1"
        signupStatus="draft"
        text={{
          title: aiDraft('title', { fields: 2, slots: 3 }),
          body: aiDraft('body'),
          dismiss: aiDraft('dismiss'),
        }}
        redraft={{ href: '/app/signups/new?redraft=sig_1', label: aiDraft('redraft') }}
        locale="en"
        warningMessages={null}
      />,
    );
    expect(screen.getByRole('link', { name: UI.redraft })).toHaveAttribute(
      'href',
      '/app/signups/new?redraft=sig_1',
    );
  });
});

// The walkthrough's browser has no share menu, so Share… is checked here.
describe('create-and-publish-a-signup: a phone’s share menu', () => {
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'share');
  });

  it('offers Share… in place of Copy message and Email it', () => {
    Object.defineProperty(navigator, 'share', { value: async () => {}, configurable: true });
    render(
      <SharePanel
        variant="phone"
        firstTime
        signupId="sig_1"
        title="Snack duty — Spring season"
        url="https://your-site.example/s/snack-duty-spring-season"
        message="Snack duty — Spring season"
        onMessageChange={() => {}}
        text={shareText(getTestTranslator('organizer.share'), 'Snack duty — Spring season').panel}
      />,
    );
    expect(screen.getByRole('button', { name: UI.shareOnPhone })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: UI.copyLink })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: UI.copyMessage })).toBeNull();
    expect(screen.queryByRole('link', { name: UI.emailIt })).toBeNull();
  });
});

// Step 1 says to sign in; a reader who starts on the help pages needs the way there.
describe('create-and-publish-a-signup: the first step', () => {
  it('links "Sign in" to the sign-in page', () => {
    render(<CreateAndPublishASignup />);
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
  });
});
