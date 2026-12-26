import { serviceError, type ServiceError } from '@/lib/errors';
import type { MagicComposeError } from '@/lib/magic-compose/llm-client';

/**
 * The reply to an organizer who left before their draft was saved. The client
 * has gone, so nobody reads it; its code keeps it out of the input errors.
 */
export function requestCancelled(): ServiceError {
  return serviceError('internal', 'request cancelled');
}

/** The route's whole reply when the AI provider fails. */
export function magicComposeFailure(e: MagicComposeError): ServiceError {
  const details: Record<string, unknown> = { llmErrorCode: e.code };
  if (e.code === 'rate_limited' && typeof e.retryAfterSeconds === 'number') {
    details.retryAfterSeconds = e.retryAfterSeconds;
  }
  if (e.status !== undefined) details.upstreamStatus = e.status;

  switch (e.code) {
    case 'rate_limited':
      return serviceError(
        'rate_limited',
        typeof e.retryAfterSeconds === 'number'
          ? `AI provider is rate limiting requests. Try again in ${e.retryAfterSeconds}s.`
          : 'AI provider is rate limiting requests. Try again shortly.',
        { details },
      );
    case 'aborted': {
      // Client closed the connection; the response is dropped anyway. Code
      // matters for log/Sentry classification — not a user input error.
      const { code, message } = requestCancelled();
      return serviceError(code, message, { details });
    }
    case 'timeout':
      // Organizers read this. The limit that ran out is in the route's
      // log.warn (llm-client's message names how long it waited).
      return serviceError('internal', 'AI drafting timed out. Try a simpler prompt.', { details });
    case 'upstream':
      if (e.status === 401 || e.status === 403) {
        return serviceError(
          'internal',
          'AI provider rejected the API key. An operator needs to check LLM_API_KEY.',
          { details },
        );
      }
      if (e.status !== undefined && e.status >= 500) {
        return serviceError(
          'internal',
          `AI provider is unavailable right now (HTTP ${e.status}). Try again.`,
          { details },
        );
      }
      return serviceError(
        'internal',
        `AI provider returned an error${e.status !== undefined ? ` (HTTP ${e.status})` : ''}. Try again.`,
        { details },
      );
    case 'invalid_json':
      return serviceError('internal', 'AI provider returned a malformed response. Try again.', {
        details,
      });
    case 'schema_mismatch':
      return serviceError(
        'internal',
        'AI provider returned an unexpected response shape. Try again.',
        { details },
      );
  }
}
