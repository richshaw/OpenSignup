import { afterAll, afterEach } from 'vitest';
import { startFresh } from '@/lib/testing/fresh-worker';

// Files share workers (`isolate: false` in vitest.config.ts), so before each
// one loads, put back what the file before it left changed.
startFresh();

// Only for a test file that has a page (`@vitest-environment jsdom`). Most
// have none, and needn't load these.
if (typeof document !== 'undefined') {
  await import('@testing-library/jest-dom/vitest');
  const { cleanup } = await import('@testing-library/react');
  afterEach(() => {
    cleanup();
  });
  // A dialog sets a timer as it closes, to put the focus back. Let the last
  // one run while there is a page: a worker is stopped straight after its last
  // file with one, and a timer that fires in between fails the whole run. The
  // setTimeout is the one from before the tests, as a file can leave fake
  // timers on.
  const { setTimeout: wait } = globalThis;
  afterAll(() => new Promise<void>((resolve) => void wait(resolve, 0)));
}
