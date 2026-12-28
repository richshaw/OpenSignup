import zlib from 'node:zlib';

const APPLIED = Symbol.for('opensignup.syncFlush');

/**
 * Makes `flush()` on gzip and deflate streams keep what the compressor has
 * learned, so streamed pages compress about as well as whole ones.
 *
 * Next streams a page in chunks and gzips it with its bundled `compression`
 * middleware. After each chunk Next calls `res.flush()`, and the middleware
 * calls the gzip stream's `flush()` with no argument, which Node reads as
 * `Z_FULL_FLUSH`. A full flush also resets the compressor's history, so every
 * chunk of repeated slot rows is compressed as if nothing came before it: a
 * 300-slot signup page went out at several times the size of the same HTML
 * gzipped in one go. `Z_SYNC_FLUSH` sends each chunk just as soon and keeps
 * the history.
 *
 * So a `flush()` that names no kind uses `Z_SYNC_FLUSH`; one that names its
 * kind is left alone, and `flush(callback)` still calls back. Only gzip and
 * deflate streams change, not brotli. Next has no setting for this; once it
 * flushes with `Z_SYNC_FLUSH` itself, this can go.
 *
 * Called once from `register()` in `src/instrumentation.ts`. Applying it again
 * does nothing.
 */
export function applySyncFlushToCompression(): void {
  for (const Stream of [zlib.Gzip, zlib.Deflate]) {
    const proto = Stream.prototype as FlushPrototype;
    if (Object.prototype.hasOwnProperty.call(proto, APPLIED)) continue;
    const inherited = proto.flush;
    proto.flush = function flush(kind?: number | (() => void), callback?: () => void) {
      if (typeof kind === 'function')
        return inherited.call(this, zlib.constants.Z_SYNC_FLUSH, kind);
      return inherited.call(this, kind ?? zlib.constants.Z_SYNC_FLUSH, callback);
    };
    Object.defineProperty(proto, APPLIED, { value: true });
  }
}

type FlushPrototype = {
  flush: (this: unknown, kind?: number | (() => void), callback?: () => void) => void;
};
