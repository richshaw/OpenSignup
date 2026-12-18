import type { ServiceError } from '@/lib/errors';
import type { CodeErrorReason } from './login-form';

/**
 * The code form's reason for a code `redeemLoginCode` refused, from the
 * refusal's `details.reason`, which the form words in the sign-in pages'
 * language. A code past its time (`code_expired`) has expired; any other
 * refusal (a code that isn't six digits, one that matches nothing live, or
 * a stored link that couldn't be read back) reads as a wrong code.
 */
export function codeRefusal(error: ServiceError): CodeErrorReason {
  return error.details?.reason === 'code_expired' ? 'expired' : 'wrong';
}
