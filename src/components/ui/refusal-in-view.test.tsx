// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { FormError } from './form-error';
import { RefusalInView } from './refusal-in-view';

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

describe('<RefusalInView />', () => {
  it('brings its card into view and puts the focus on the line', () => {
    // The card the line is in, there before the line is. jsdom lays nothing
    // out, so it has no scrollIntoView of its own.
    const card = document.body.appendChild(document.createElement('section'));
    card.id = 'card';
    card.scrollIntoView = vi.fn();
    render(
      <RefusalInView anchorId="card">
        <FormError>Title must be at least 2 characters.</FormError>
      </RefusalInView>,
      { container: card },
    );
    expect(card.scrollIntoView).toHaveBeenCalledTimes(1);
    const line = screen.getByRole('alert').parentElement;
    expect(line).toHaveFocus();
    // Focusable by script only, so Tab goes on to the form's first box.
    expect(line).toHaveAttribute('tabindex', '-1');
  });

  it('still puts the focus on the line with no card of that id', () => {
    render(
      <RefusalInView anchorId="nowhere">
        <FormError>You don&apos;t have edit access.</FormError>
      </RefusalInView>,
    );
    expect(screen.getByRole('alert').parentElement).toHaveFocus();
  });
});
