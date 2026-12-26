// @vitest-environment jsdom
import { useEffect } from 'react';
import { render } from '@testing-library/react';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

// vitest.setup.ts unmounts what a test left on the page, and at the end of the
// file waits for a timer set as it did. Both come after the test, so the check
// is in what beforeAll returns, which runs after every afterAll, the setup's
// included.
let timerRan = false;
beforeAll(() => () => {
  vi.useRealTimers();
  expect(timerRan, 'the timer ran before the file ended').toBe(true);
});

// Runs before the setup's afterAll, whose wait has to end all the same.
afterAll(() => void vi.useFakeTimers());

/** As a dialog does, to put the focus back where it was. */
function SetsATimerAsItCloses() {
  useEffect(
    () => () =>
      void setTimeout(() => {
        timerRan = true;
      }, 0),
    [],
  );
  return null;
}

it('leaves something open that sets a timer as it closes', () => {
  render(<SetsATimerAsItCloses />);
  expect(timerRan).toBe(false);
});
