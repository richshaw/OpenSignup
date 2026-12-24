import { afterEach } from 'vitest';

// Only for a test file that has a page (`@vitest-environment jsdom`). Most
// have none, and every file loads its own copy of whatever this imports, which
// took longer than many of them take to run.
if (typeof document !== 'undefined') {
  await import('@testing-library/jest-dom/vitest');
  const { cleanup } = await import('@testing-library/react');
  afterEach(() => {
    cleanup();
  });
}
