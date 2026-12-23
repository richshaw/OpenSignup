import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
import zlib from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applySyncFlushToCompression } from './response-compression';

type Middleware = (
  req: http.IncomingMessage,
  res: http.ServerResponse & { flush: () => void },
  next: () => void,
) => void;
// The compression middleware Next's server bundles and calls for every page.
const compression = createRequire(import.meta.url)(
  'next/dist/compiled/compression',
) as () => Middleware;

const CHUNKS = 120;
const chunk = (i: number) =>
  Array.from(
    { length: 3 },
    (_, j) =>
      `<li class="slot" data-slot="slot_${i}_${j}"><span class="what">Fruit and water</span>` +
      `<span class="when">Saturday 6 April 2030</span><span class="spots">${(i + j) % 5} of 5 spots left</span>` +
      `<button type="button" class="sign-up">Sign up</button></li>`,
  ).join('');
const whole = Array.from({ length: CHUNKS }, (_, i) => chunk(i)).join('');

/**
 * Streams the chunks through Next's compression middleware the way Next sends
 * a page, calling `res.flush()` after each, and sends the next only once the
 * client has unzipped this one. Resolves with the compressed bytes received.
 */
async function streamPage(): Promise<{ sent: number; body: string }> {
  let arrived = (_text: string) => {};
  const server = http.createServer((req, res) => {
    compression()(req, res as http.ServerResponse & { flush: () => void }, async () => {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      for (let i = 0; i < CHUNKS; i++) {
        const text = chunk(i);
        const seen = new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error(`chunk ${i} never arrived`)), 2000);
          arrived = (body) => {
            if (body.endsWith(text)) {
              clearTimeout(timer);
              resolve();
            }
          };
        });
        res.write(text);
        (res as http.ServerResponse & { flush: () => void }).flush();
        await seen;
      }
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    return await new Promise((resolve, reject) => {
      http
        .get({ port, host: '127.0.0.1', headers: { 'accept-encoding': 'gzip' } }, (res) => {
          expect(res.headers['content-encoding']).toBe('gzip');
          let sent = 0;
          let body = '';
          const gunzip = zlib.createGunzip();
          res.on('data', (data: Buffer) => {
            sent += data.length;
          });
          res.pipe(gunzip);
          gunzip.on('data', (data: Buffer) => {
            body += data.toString('utf8');
            arrived(body);
          });
          gunzip.on('end', () => resolve({ sent, body }));
          gunzip.on('error', reject);
        })
        .on('error', reject);
    });
  } finally {
    server.close();
  }
}

// Where Node defines flush() for every zlib stream. A spy installed here
// before the change is applied sees the kind each flush() asks for.
type Flush = (this: unknown, ...args: unknown[]) => void;
const base = Object.getPrototypeOf(Object.getPrototypeOf(zlib.Gzip.prototype)) as { flush: Flush };
const nodeFlush = base.flush;
const kinds: unknown[] = [];

describe('applySyncFlushToCompression', () => {
  beforeAll(() => {
    base.flush = function (...args) {
      kinds.push(args[0]);
      return nodeFlush.apply(this, args);
    };
    applySyncFlushToCompression();
  });
  afterAll(() => {
    base.flush = nodeFlush;
  });

  it('sends a streamed page at close to the size of the same HTML gzipped in one go', async () => {
    const { sent, body } = await streamPage();
    expect(body).toBe(whole);
    const oneGo = zlib.gzipSync(whole).length;
    expect(sent).toBeLessThan(3 * oneGo);
  });

  it('flushes gzip and deflate with Z_SYNC_FLUSH unless a kind is named', () => {
    kinds.length = 0;
    zlib.createGzip().flush();
    zlib.createDeflate().flush();
    zlib.createGzip().flush(zlib.constants.Z_FULL_FLUSH);
    zlib.createBrotliCompress().flush();
    expect(kinds).toEqual([
      zlib.constants.Z_SYNC_FLUSH,
      zlib.constants.Z_SYNC_FLUSH,
      zlib.constants.Z_FULL_FLUSH,
      undefined,
    ]);
  });

  it('still calls back from flush(callback)', async () => {
    const gzip = zlib.createGzip();
    gzip.resume();
    await new Promise<void>((resolve) => gzip.flush(resolve));
    gzip.end();
  });

  it('changes nothing when applied again', () => {
    const before = zlib.Gzip.prototype.flush;
    applySyncFlushToCompression();
    expect(zlib.Gzip.prototype.flush).toBe(before);
  });
});
