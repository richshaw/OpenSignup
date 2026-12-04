import { serviceError, type ErrorCode, type ServiceError } from '@/lib/errors';
import type { MagicComposeError } from '@/lib/magic-compose/llm-client';

export interface MappedMagicComposeError {
  code: ErrorCode;
  message: string;
  details?: Record<string, unknown>;
}

export function mapMagicComposeError(e: MagicComposeError): MappedMagicComposeError {
  switch (e.code) {
    case 'rate_limited': {
      const details: Record<string, unknown> = {};
      if (typeof e.retryAfterSeconds === 'number') {
        details.retryAfterSeconds = e.retryAfterSeconds;
      }
      return {
        code: 'rate_limited',
        message:
          typeof e.retryAfterSeconds === 'number'
            ? `AI provider is rate limiting requests. Try again in ${e.retryAfterSeconds}s.`
            : 'AI provider is rate limiting requests. Try again shortly.',
        ...(Object.keys(details).length > 0 ? { details } : {}),
      };
    }
    case 'aborted': {
      // Client closed the connection; the response is dropped anyway. Code
      // matters for log/Sentry classification — not a user input error.
      const { code, message } = requestCancelled();
      return { code, message };
    }
    case 'timeout':
      // Organizers read this. The limit that ran out is in the route's
      // log.warn (llm-client's message names how long it waited).
      return {
        code: 'internal',
        message: 'AI drafting timed out. Try a simpler prompt.',
      };
    case 'upstream':
      if (e.status === 401 || e.status === 403) {
        return {
          code: 'internal',
          message: 'AI provider rejected the API key. An operator needs to check LLM_API_KEY.',
        };
      }
      if (e.status !== undefined && e.status >= 500) {
        return {
          code: 'internal',
          message: `AI provider is unavailable right now (HTTP ${e.status}). Try again.`,
        };
      }
      return {
        code: 'internal',
        message: `AI provider returned an error${e.status !== undefined ? ` (HTTP ${e.status})` : ''}. Try again.`,
      };
    case 'invalid_json':
      return {
        code: 'internal',
        message: 'AI provider returned a malformed response. Try again.',
      };
    case 'schema_mismatch':
      return {
        code: 'internal',
        message: 'AI provider returned an unexpected response shape. Try again.',
      };
  }
}

/**
 * The reply to an organizer who left before their draft was saved. The client
 * has gone, so nobody reads it; its code keeps it out of the input errors.
 */
export function requestCancelled(): ServiceError {
  return serviceError('internal', 'request cancelled');
}

/** The route's whole reply when the AI provider fails. */
export function magicComposeFailure(e: MagicComposeError): ServiceError {
  const mapped = mapMagicComposeError(e);
  const details: Record<string, unknown> = {
    llmErrorCode: e.code,
    ...(mapped.details ?? {}),
  };
  if (e.status !== undefined) details.upstreamStatus = e.status;
  // Intentionally NOT shipping e.upstreamBody to the client — it can contain
  // provider stack traces, internal hostnames, and account identifiers that
  // bypass pino's redaction. The route's log.warn keeps the body for
  // operators.
  return serviceError(mapped.code, mapped.message, { details });
}
