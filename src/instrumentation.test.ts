import { afterEach, describe, expect, it, vi } from 'vitest';
import { register } from './instrumentation';
import { OTHER_LOCALE } from '@/i18n/testing/locales';

const warn = vi.hoisted(() => vi.fn());
vi.mock('@/lib/log', () => ({ log: { warn } }));
const applySyncFlush = vi.hoisted(() => vi.fn());
vi.mock('@/lib/response-compression', () => ({
  applySyncFlushToCompression: applySyncFlush,
}));

describe('register (server start)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    warn.mockClear();
    applySyncFlush.mockClear();
  });

  it('makes gzip keep its history between streamed chunks on the Node runtime', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    await register();
    expect(applySyncFlush).toHaveBeenCalledOnce();
  });

  it('leaves compression alone on the edge runtime, which has no node:zlib', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'edge');
    await register();
    expect(applySyncFlush).not.toHaveBeenCalled();
  });

  it('warns once when the server starts with E2E_UNSHIPPED_LOCALES set', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    vi.stubEnv('E2E_UNSHIPPED_LOCALES', OTHER_LOCALE);
    await register();
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]?.[0]).toEqual({ E2E_UNSHIPPED_LOCALES: OTHER_LOCALE });
    expect(warn.mock.calls[0]?.[1]).toMatch(/unset it on a real instance/);
  });

  it('says nothing when it is not set', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    vi.stubEnv('E2E_UNSHIPPED_LOCALES', '');
    await register();
    expect(warn).not.toHaveBeenCalled();
  });

  it('says nothing on the edge runtime, which has no logger', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'edge');
    vi.stubEnv('E2E_UNSHIPPED_LOCALES', OTHER_LOCALE);
    await register();
    expect(warn).not.toHaveBeenCalled();
  });
});
