/**
 * The most a JSON request body may be, on REST (`readJson`) and MCP alike,
 * which take the same inputs. Next.js puts no limit on a route handler's body.
 */
export const MAX_JSON_BODY_BYTES = 1_000_000;

/**
 * The most a form body may be. Our own forms (the unsubscribe and OAuth
 * consent pages) post a few short fields; anything bigger is not from them.
 */
const MAX_FORM_BODY_BYTES = 16 * 1024;

/** What `readRequestBody` throws once a body passes its limit. */
export class BodyTooLarge extends Error {
  constructor() {
    super('request body too large');
    this.name = 'BodyTooLarge';
  }
}

/**
 * Read a request body into memory with a hard byte cap. The declared
 * `content-length` is checked first (free), then the stream is read chunk
 * by chunk and abandoned the moment it passes the limit, so a chunked or
 * lying request can never make the process buffer more than `limit` bytes.
 * Every body read before its caller has proven anything goes through here:
 * JSON (`readJson`), forms, MCP and the OAuth shim.
 */
export async function readRequestBody(request: Request, limit: number): Promise<Buffer> {
  if (request.method === 'GET' || request.method === 'HEAD') return Buffer.alloc(0);
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > limit) {
    // Cancelled rather than left unread, so the upload stops here too.
    await request.body?.cancel().catch(() => {});
    throw new BodyTooLarge();
  }
  if (!request.body) return Buffer.alloc(0);
  const chunks: Buffer[] = [];
  let total = 0;
  const reader = request.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        // Releasing the lock only detaches us; the upload keeps flowing until
        // the stream itself is cancelled. This has to happen before the
        // `finally` releases the lock, because a released reader can no longer
        // cancel its stream. A cancel that rejects must not mask BodyTooLarge.
        await reader.cancel().catch(() => {});
        throw new BodyTooLarge();
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}

/**
 * A form body read under a cap (`MAX_FORM_BODY_BYTES` unless given), or null
 * when it is too large, missing or not a form. `request.formData()` itself
 * would buffer any amount.
 */
export async function readFormData(
  request: Request,
  limit = MAX_FORM_BODY_BYTES,
): Promise<FormData | null> {
  try {
    const raw = await readRequestBody(request, limit);
    const contentType = request.headers.get('content-type') ?? '';
    return await new Response(new Uint8Array(raw), {
      headers: { 'content-type': contentType },
    }).formData();
  } catch {
    return null;
  }
}
