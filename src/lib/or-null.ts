import type { ReactNode } from 'react';

/**
 * Null for every answer of a site's that React shows nothing for, so
 * `wanted && <Thing />` is a way to say null.
 */
export function orNull(answer: ReactNode): ReactNode {
  return answer === undefined || answer === '' || typeof answer === 'boolean' ? null : answer;
}
