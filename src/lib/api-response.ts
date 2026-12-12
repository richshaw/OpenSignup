import { NextResponse } from 'next/server';
import type { LinkObject } from './links';
import {
  httpStatusFor,
  INTERNAL_ERROR,
  ServiceException,
  serviceError,
  serviceErrorFromThrown,
  type ServiceError,
} from './errors';
import { log } from './log';
import { BodyTooLarge, MAX_JSON_BODY_BYTES, readRequestBody } from './request-body';
import type { Result } from './result';

export type Links = Record<string, LinkObject>;

interface SuccessEnvelope<T> {
  data: T;
  _links?: Links;
}

export interface ErrorEnvelope {
  error: {
    code: ServiceError['code'];
    message: string;
    field?: string;
    received?: unknown;
    expected?: string;
    suggestion?: string;
    /** Attached data, and the error's `reason` when it has one (see `ErrorReason`). */
    details?: ServiceError['details'];
  };
}

export function ok<T>(data: T, init: { links?: Links } = {}): NextResponse {
  const body: SuccessEnvelope<T> = { data };
  if (init.links) body._links = init.links;
  return NextResponse.json(body);
}

/** The error body every surface sends: REST via `fail`, MCP via `toolFailure`. */
export function errorEnvelope(error: ServiceError): ErrorEnvelope {
  return {
    error: {
      code: error.code,
      message: error.message,
      ...(error.field !== undefined ? { field: error.field } : {}),
      ...(error.received !== undefined ? { received: error.received } : {}),
      ...(error.expected !== undefined ? { expected: error.expected } : {}),
      ...(error.suggestion !== undefined ? { suggestion: error.suggestion } : {}),
      ...(error.details !== undefined ? { details: error.details } : {}),
    },
  };
}

/** A rate-limited error that knows its wait also tells the client in `Retry-After`. */
export function fail(error: ServiceError): NextResponse {
  const retryAfter = error.code === 'rate_limited' ? error.details?.retryAfterSeconds : undefined;
  const headers =
    typeof retryAfter === 'number' ? { 'Retry-After': String(retryAfter) } : undefined;
  return NextResponse.json(errorEnvelope(error), { status: httpStatusFor(error.code), headers });
}

/** Links that name the created or loaded value can be built from it, and only on success. */
export function respond<T>(
  result: Result<T, ServiceError>,
  links?: Links | ((value: T) => Links),
): NextResponse {
  if (!result.ok) return fail(result.error);
  return ok(result.value, { links: typeof links === 'function' ? links(result.value) : links });
}

/** What `readBody` gives for a body that is there but couldn't be read as JSON. */
const NOT_JSON = Symbol('not JSON');

/**
 * The JSON body, `{}` when there is none (or only whitespace), else
 * `NOT_JSON`. A body over `MAX_JSON_BODY_BYTES` is refused as `invalid_input`
 * before any of it is parsed, and stops being read there: `req.json()` would
 * buffer whatever arrives, so one unauthenticated sign-up request could
 * otherwise make the server hold any amount.
 */
async function readBody(req: Request): Promise<unknown> {
  let raw: Buffer;
  try {
    raw = await readRequestBody(req, MAX_JSON_BODY_BYTES);
  } catch (e) {
    if (e instanceof BodyTooLarge) {
      throw new ServiceException(
        serviceError('invalid_input', 'request body too large', {
          details: { maxBytes: MAX_JSON_BODY_BYTES },
          suggestion: 'Send a smaller request.',
        }),
      );
    }
    return NOT_JSON;
  }
  // TextDecoder drops a leading BOM, as `req.json()` did; Buffer#toString keeps it.
  const text = new TextDecoder().decode(raw);
  if (text.trim() === '') return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return NOT_JSON;
  }
}

/**
 * The JSON body, or `{}` when it is missing or malformed; the service's Zod
 * parse judges it. For the routes that read it, `{}` either lacks a key the
 * service needs or asks for no change. A body over `MAX_JSON_BODY_BYTES` is
 * refused as `invalid_input` (`readBody`).
 */
export async function readJson(req: Request): Promise<unknown> {
  const body = await readBody(req);
  return body === NOT_JSON ? {} : body;
}

/**
 * The JSON body of a request whose every key is optional, so that `{}` asks
 * for something (`POST /api/signups/[id]/copy`, a plain copy): no body at all
 * reads as `{}`, as for `readJson`, but one that is there and isn't JSON is
 * refused as `invalid_input`. Read as `{}`, a body broken by a typo would
 * carry out the request with none of what was sent.
 */
export async function readOptionalJson(req: Request): Promise<unknown> {
  const body = await readBody(req);
  if (body === NOT_JSON) {
    throw new ServiceException(
      serviceError('invalid_input', 'request body is not JSON', {
        suggestion: 'Send a JSON object, or no body at all.',
      }),
    );
  }
  return body;
}

/** Wraps a route handler so any ZodError or thrown ServiceException becomes a proper response. */
export async function handle(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    const se = serviceErrorFromThrown(e);
    if (se) return fail(se);
    log.error({ err: e }, 'unhandled route error');
    return fail(INTERNAL_ERROR);
  }
}
