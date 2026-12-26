// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { englishMessages } from '@/i18n/testing/client-messages';
import { SaveSpot } from './save-spot';

// What each button does is tested where OpenSignup shows them, on the sign-up
// sheet (src/app/s/[slug]/commit-dialog.test.tsx). This is that they work on a
// page of a site's own, given their own section of messages and no more.
describe('<SaveSpot /> on a page of its own', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  function show(over: { slotAt?: string | null; emailed?: boolean } = {}) {
    render(
      <SaveSpot
        slug="snack-duty"
        signupTitle="Snack duty"
        slotTitle="Juice"
        slotName="Juice · Sat, May 16"
        slotAt="2026-05-16T12:00:00.000Z"
        slotHasTime={false}
        slotEndAt={null}
        commitmentId="com_1"
        editUrl="https://signup.example/s/snack-duty/c/com_1?token=tok"
        emailed
        {...over}
      />,
      { wrapper: englishMessages('participant.saveSpot') },
    );
  }

  it('shows Add to calendar and Save your link to someone who was emailed', () => {
    show();
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Add to calendar',
      'Save your link',
    ]);
  });

  it('shows Copy link alone with no email and no date, and says what it did', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    show({ slotAt: null, emailed: false });
    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
    expect(await screen.findByRole('button', { name: 'Link copied' })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith('https://signup.example/s/snack-duty/c/com_1?token=tok');
    expect(screen.getByRole('status')).toHaveTextContent('Link copied.');
  });
});
