import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';
import { BaseSequencer, type TestSpecification } from 'vitest/node';
import react from '@vitejs/plugin-react';
import path from 'node:path';

/**
 * Files with a page (`@vitest-environment jsdom`) first, then the rest, each
 * in Vitest's own order. A shared worker is stopped as soon as the next file
 * needs the other environment, so mixed together few of them live long.
 */
class PagesFirst extends BaseSequencer {
  override async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    const sorted = await super.sort(files);
    const pages = new Set(
      sorted.filter((file) =>
        readFileSync(file.moduleId, 'utf8').includes('@vitest-environment jsdom'),
      ),
    );
    return [...pages, ...sorted.filter((file) => !pages.has(file))];
  }
}

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'node',
    // Processes, not worker threads: the time-zone tests change `TZ`, which has
    // no effect inside a thread.
    pool: 'forks',
    // Files share workers, so React, jsdom and the like load once a worker
    // rather than once a file, which took a third of the run. What one file
    // changes is put back before the next (src/lib/testing/fresh-worker.ts).
    isolate: false,
    sequence: { sequencer: PagesFirst },
    // Vitest leaves a core free for whoever is at the keyboard, which on a
    // two-core CI machine means running one file at a time.
    ...(process.env.CI ? { maxWorkers: '100%' } : {}),
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'scripts/**/*.test.ts'],
    exclude: ['**/*.e2e.test.ts', 'src/**/*.db.test.ts', 'node_modules', '.next'],
    globals: false,
    setupFiles: ['./vitest.setup.ts'],
    // Bundled rather than loaded by Node, which cannot resolve its bare
    // `next/server` import, and so that a test's vi.mock('next/headers')
    // reaches it. Lets a test drive the real signIn (request-magic-link.test.ts).
    server: { deps: { inline: ['next-auth'] } },
    // Deterministic placeholders so any test importing `@/lib/site-config`
    // doesn't blow up at module load on its fail-loud Zod check. Tests of the
    // schema itself call `parseSiteConfig` directly with their own inputs.
    env: {
      NEXT_PUBLIC_INSTANCE_NAME: 'OpenSignup (test)',
      NEXT_PUBLIC_SUPPORT_EMAIL: 'test@signup.local',
      NEXT_PUBLIC_SOURCE_URL: 'https://github.com/richshaw/OpenSignup',
      NEXT_PUBLIC_GOVERNING_LAW: 'the State of Washington, United States',
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
});
