// No imports, so client code can ask whether a value is an error code
// without taking in `errors.ts`, which imports zod.

/** Every `ServiceError` code, the closed set a client words a refusal by. */
export const ERROR_CODES = [
  'not_found',
  'conflict',
  'capacity_full',
  'closed',
  'forbidden',
  'unauthorized',
  'invalid_input',
  'rate_limited',
  'already_consumed',
  'internal',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

/** Whether `value` is an `ErrorCode`, as a code read back from an address or a response must be before it's used. */
export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && (ERROR_CODES as readonly string[]).includes(value);
}
