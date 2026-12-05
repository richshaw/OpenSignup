// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { englishMessages } from '@/i18n/testing/client-messages';
import { getTestTranslator } from '@/i18n/testing/translator';
import { keepAiDraft, readAiDraftDescription } from './ai-draft-keep';
import { AI_DRAFT_DESCRIPTION_KEY_PREFIX, AI_DRAFT_WARNINGS_KEY_PREFIX } from './ai-draft-storage';
import { MAGIC_COMPOSE_NAMESPACES } from './client-namespaces';
import { MagicComposeRoot, explainFetchError as explainFetchErrorIn } from './MagicComposeRoot';

/** As its page renders it, in English. */
const wrapper = englishMessages(MAGIC_COMPOSE_NAMESPACES);
const explainFetchError = (e: unknown) =>
  explainFetchErrorIn(e, getTestTranslator('organizer.compose.errors'));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  window.sessionStorage.clear();
});

function stubFetch(status: number, body: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(body), { status })),
  );
}

async function draft(prompt: string) {
  render(<MagicComposeRoot />, { wrapper });
  fireEvent.change(screen.getByRole('textbox'), { target: { value: prompt } });
  fireEvent.click(screen.getByRole('button', { name: /Draft my signup/ }));
  return screen.findByRole('alert');
}

describe('<MagicComposeRoot /> errors', () => {
  it("says the hour's AI drafts are used up, links the manual form, and drops the server's suggestion", async () => {
    stubFetch(429, {
      error: {
        code: 'rate_limited',
        message: 'too many requests',
        suggestion: 'wait 700s and retry',
        details: { retryAfterSeconds: 700, bucket: 'magic.compose' },
      },
    });
    const alert = await draft('Bake sale');
    expect(alert).toHaveTextContent(
      "You've used this hour's AI drafts. Try again in 12 minutes, or fill it in by hand.",
    );
    expect(alert).not.toHaveTextContent(/wait 700s/);
    expect(screen.getByRole('link', { name: 'fill it in by hand' })).toHaveAttribute(
      'href',
      '/app/signups/new?manual=1&title=Bake+sale',
    );
  });

  it('says one minute, not one minutes', async () => {
    stubFetch(429, {
      error: {
        code: 'rate_limited',
        message: 'too many requests',
        details: { retryAfterSeconds: 30, bucket: 'magic.compose' },
      },
    });
    expect(await draft('Bake sale')).toHaveTextContent('Try again in 1 minute, or');
  });

  it("calls the provider's own 429 a busy service", async () => {
    stubFetch(429, {
      error: {
        code: 'rate_limited',
        message: 'AI provider is rate limiting requests. Try again in 30s.',
        details: { llmErrorCode: 'rate_limited', retryAfterSeconds: 30 },
      },
    });
    const alert = await draft('Bake sale');
    expect(alert).toHaveTextContent('The AI service is busy. Try again in a minute.');
    expect(alert).not.toHaveTextContent(/30s/);
  });

  it("keeps the description, and the route's advice, after a first call times out", async () => {
    stubFetch(500, {
      error: {
        code: 'internal',
        message: 'AI drafting timed out. Try a simpler prompt.',
        details: { llmErrorCode: 'timeout' },
      },
    });
    expect(await draft('Bake sale')).toHaveTextContent(
      'AI drafting timed out. Try a simpler prompt.',
    );
    expect(screen.getByRole('textbox')).toHaveValue('Bake sale');
  });

  it('suggests a simpler prompt when a first call runs too long', () => {
    // A reply that never comes.
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(() => {})),
    );
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    render(<MagicComposeRoot />, { wrapper });
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Bake sale' } });
    fireEvent.click(screen.getByRole('button', { name: /Draft my signup/ }));
    act(() => {
      vi.advanceTimersByTime(210_000);
    });
    expect(screen.getByRole('alert')).toHaveTextContent(
      'AI drafting is taking longer than expected. Try again or simplify your prompt.',
    );
    expect(screen.getByRole('textbox')).toHaveValue('Bake sale');
  });

  it("waits out the instance's own LLM_TIMEOUT_MS before giving up", () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(() => {})),
    );
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    render(<MagicComposeRoot llmTimeoutMs={300_000} />, { wrapper });
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Bake sale' } });
    fireEvent.click(screen.getByRole('button', { name: /Draft my signup/ }));
    act(() => {
      vi.advanceTimersByTime(210_000);
    });
    expect(screen.queryByText(/taking longer than expected/)).not.toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(120_000);
    });
    expect(screen.getByRole('alert')).toHaveTextContent(
      'AI drafting is taking longer than expected. Try again or simplify your prompt.',
    );
  });
});

describe('<MagicComposeRoot /> from the draft banner’s link (?redraft=)', () => {
  const FIRST = 'sig_first';
  const KEPT = 'Snack duty for our U9 team, six Saturdays.\nWhat: Snacks (2)';
  const REPLACES_LINE =
    "Your new draft will replace the one you came from, unless you've changed it.";
  const DRAFT = { title: 'Snack duty', description: '', fields: [], slots: [] };

  /** Answers every call with `body`, and returns what each call sent. */
  function stubCalls(status: number, body: unknown) {
    const fetchMock = vi.fn(
      async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body), { status }),
    );
    vi.stubGlobal('fetch', fetchMock);
    return (call: number) => JSON.parse(String(fetchMock.mock.calls[call]?.[1]?.body)) as unknown;
  }

  const description = () => screen.getByRole('textbox', { name: 'Describe your signup' });

  it('fills the box with the description this tab kept for the draft, and focuses its end', async () => {
    keepAiDraft(FIRST, [], KEPT);
    render(<MagicComposeRoot replaces={FIRST} />, { wrapper });
    await waitFor(() => expect(description()).toHaveValue(KEPT));
    expect(description()).toHaveFocus();
    expect(description()).toHaveProperty('selectionStart', KEPT.length);
    expect(screen.getByText(REPLACES_LINE)).toBeVisible();
    expect(description()).toHaveAccessibleDescription(REPLACES_LINE);
  });

  it('starts empty, with the line, when this tab kept no description', async () => {
    render(<MagicComposeRoot replaces={FIRST} />, { wrapper });
    expect(screen.getByText(REPLACES_LINE)).toBeVisible();
    await act(async () => {});
    expect(description()).toHaveValue('');
  });

  it('says nothing about replacing, and sends no replaces, from New signup itself', async () => {
    keepAiDraft(FIRST, [], KEPT);
    const sent = stubCalls(200, { data: { id: 'sig_new', draft: DRAFT } });
    render(<MagicComposeRoot />, { wrapper });
    await act(async () => {});
    expect(description()).toHaveValue('');
    expect(screen.queryByText(REPLACES_LINE)).not.toBeInTheDocument();
    fireEvent.change(description(), { target: { value: 'Bake sale' } });
    fireEvent.click(screen.getByRole('button', { name: /Draft my signup/ }));
    await waitFor(() => expect(readAiDraftDescription('sig_new')).toBe('Bake sale'));
    expect(sent(0)).toEqual({ prompt: 'Bake sale' });
  });

  it('sends replaces with the first call, and keeps the new draft’s description', async () => {
    keepAiDraft(FIRST, [], KEPT);
    const sent = stubCalls(200, {
      data: { id: 'sig_new', draft: DRAFT, replaced: { id: FIRST, deleted: true } },
    });
    render(<MagicComposeRoot replaces={FIRST} />, { wrapper });
    await waitFor(() => expect(description()).toHaveValue(KEPT));
    fireEvent.change(description(), { target: { value: `${KEPT}, no nuts` } });
    fireEvent.click(screen.getByRole('button', { name: /Draft my signup/ }));
    await waitFor(() => expect(readAiDraftDescription('sig_new')).toBe(`${KEPT}, no nuts`));
    expect(sent(0)).toEqual({ prompt: `${KEPT}, no nuts`, replaces: FIRST });
  });

  // Deleted, it's gone; kept, it's on Your signups, whose links show no banner.
  it('forgets what the tab kept for the first draft once the reply says it was deleted', async () => {
    keepAiDraft(FIRST, [{ code: 'stray_values', count: 1 }], KEPT);
    stubCalls(200, {
      data: { id: 'sig_new', draft: DRAFT, replaced: { id: FIRST, deleted: true } },
    });
    render(<MagicComposeRoot replaces={FIRST} />, { wrapper });
    await waitFor(() => expect(description()).toHaveValue(KEPT));
    fireEvent.click(screen.getByRole('button', { name: /Draft my signup/ }));
    await waitFor(() => expect(readAiDraftDescription('sig_new')).toBe(KEPT));
    expect(window.sessionStorage.getItem(`${AI_DRAFT_DESCRIPTION_KEY_PREFIX}${FIRST}`)).toBeNull();
    expect(window.sessionStorage.getItem(`${AI_DRAFT_WARNINGS_KEY_PREFIX}${FIRST}`)).toBeNull();
  });

  it('keeps the warnings and description of a first draft the route kept', async () => {
    keepAiDraft(FIRST, [{ code: 'stray_values', count: 1 }], KEPT);
    stubCalls(200, {
      data: {
        id: 'sig_new',
        draft: DRAFT,
        codedWarnings: [{ code: 'earlier_draft_kept' }],
        replaced: { id: FIRST, deleted: false },
      },
    });
    render(<MagicComposeRoot replaces={FIRST} />, { wrapper });
    await waitFor(() => expect(description()).toHaveValue(KEPT));
    fireEvent.click(screen.getByRole('button', { name: /Draft my signup/ }));
    await waitFor(() => expect(readAiDraftDescription('sig_new')).toBe(KEPT));
    expect(readAiDraftDescription(FIRST)).toBe(KEPT);
    expect(
      JSON.parse(
        window.sessionStorage.getItem(`${AI_DRAFT_WARNINGS_KEY_PREFIX}${FIRST}`) ?? 'null',
      ),
    ).toEqual([{ code: 'stray_values', count: 1 }]);
  });

  it('keeps what the tab kept for the first draft when the call fails', async () => {
    keepAiDraft(FIRST, [], KEPT);
    stubCalls(429, {
      error: {
        code: 'rate_limited',
        message: 'too many requests',
        details: { retryAfterSeconds: 700, bucket: 'magic.compose' },
      },
    });
    render(<MagicComposeRoot replaces={FIRST} />, { wrapper });
    await waitFor(() => expect(description()).toHaveValue(KEPT));
    fireEvent.click(screen.getByRole('button', { name: /Draft my signup/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "You've used this hour's AI drafts.",
    );
    expect(readAiDraftDescription(FIRST)).toBe(KEPT);
    expect(description()).toHaveValue(KEPT);
  });
});

describe('explainFetchError', () => {
  it('treats AbortError as a cancellation, not a network problem', () => {
    const e = new DOMException('aborted', 'AbortError');
    expect(explainFetchError(e)).toMatch(/cancelled/i);
  });

  it('treats TypeError (fetch failure) as a connectivity problem', () => {
    const e = new TypeError('Failed to fetch');
    expect(explainFetchError(e)).toMatch(/connection/i);
    expect(explainFetchError(e)).not.toMatch(/failed to fetch/i);
  });

  it('treats SyntaxError as a parse problem', () => {
    const e = new SyntaxError('Unexpected token');
    expect(explainFetchError(e)).toMatch(/unexpected response/i);
  });

  it('falls back to a generic message for unknown errors', () => {
    expect(explainFetchError(new Error('weird'))).toMatch(/Something went wrong/);
    expect(explainFetchError('a string')).toMatch(/Something went wrong/);
  });
});
