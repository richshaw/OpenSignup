// @vitest-environment jsdom

import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAGIC_COMPOSE_NAMESPACES } from '@/components/magic-compose/client-namespaces';
import { Compose } from '@/components/magic-compose/Compose';
import { Questions } from '@/components/magic-compose/Questions';
import { shareText } from '@/components/share/share-text';
import { englishMessages } from '@/i18n/testing/client-messages';
import { SharePanel } from '@/components/share/SharePanel';
import { getTestTranslator } from '@/i18n/testing/translator';
import { starterPreview } from '@/lib/starter-preview';
import { TEST_STARTER } from '@/lib/testing/starter';
import { StarterCard } from '@/app/(organizer)/app/(chrome)/signups/new/starter-card';
import { CreateAndPublishASignup } from './create-and-publish-a-signup';
import { UI } from './create-and-publish-a-signup.ui';

vi.mock('@/components/share/ShareQrCode', () => ({ ShareQrCode: () => null }));
vi.mock('@/app/(organizer)/app/(chrome)/signups/new/actions', () => ({
  createFromStarterAction: async () => {},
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
});

// Only a site with examples shows the card for one, and OpenSignup has none,
// so the walkthrough can't reach it: the names the article's note uses for it
// are checked here.
describe('create-and-publish-a-signup: an example’s card', () => {
  it('matches what the card shows', () => {
    render(
      <StarterCard
        starter={TEST_STARTER}
        preview={starterPreview(TEST_STARTER, '2026-12-07')}
        email="pat@example.com"
        query={{ starter: TEST_STARTER.key }}
        locale="en"
        t={getTestTranslator('organizer.starter')}
        refusal={null}
      />,
    );
    expect(screen.getAllByRole('button', { name: UI.makeMyCopy })[0]).toBeInTheDocument();
    expect(screen.getByRole('link', { name: UI.startFromScratch })).toBeInTheDocument();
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
        slug="snack-duty-spring-season"
        url="https://your-site.example/s/snack-duty-spring-season"
        embedUrl="https://your-site.example/s/snack-duty-spring-season/embed"
        printUrl="https://your-site.example/s/snack-duty-spring-season/print"
        message="Snack duty — Spring season"
        onMessageChange={() => {}}
        text={shareText(getTestTranslator('organizer.share'), 'Snack duty — Spring season').panel}
      />,
    );
    expect(screen.getByRole('button', { name: UI.shareOnPhone })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: UI.copyLink })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: UI.copyMessage })).toBeNull();
    expect(screen.queryByRole('link', { name: UI.emailIt })).toBeNull();
    // The code for a website stays.
    expect(screen.getByRole('textbox', { name: UI.putOnWebsite })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: UI.copyCode })).toBeInTheDocument();
  });
});

// Step 1 says to sign in; a reader who starts on the help pages needs the way there.
describe('create-and-publish-a-signup: the first step', () => {
  it('links "Sign in" to the sign-in page', () => {
    render(<CreateAndPublishASignup locale="en" />);
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
  });
});
