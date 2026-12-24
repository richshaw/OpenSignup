import { afterEach } from 'vitest';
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
}
