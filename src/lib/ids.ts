import { uuidv7 } from 'uuidv7';

export type IdPrefix =
  | 'ws' // Workspace
  | 'org' // Organizer
  | 'mem' // WorkspaceMember
  | 'sig' // Signup
  | 'fld' // SlotField
  | 'slot' // Slot
  | 'par' // Participant
  | 'com' // Commitment
  | 'act' // Activity
  | 'ml'; // MagicLink

// ASCII-sorted so lexicographic comparison matches numeric order (required for UUIDv7 sortability).
const BASE62_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const BASE62 = 62n;

function toBase62(bigint: bigint, padTo: number): string {
  if (bigint < 0n) throw new Error('expected non-negative');
  let n = bigint;
  let out = '';
  while (n > 0n) {
    const rem = Number(n % BASE62);
    out = BASE62_ALPHABET[rem] + out;
    n = n / BASE62;
  }
  return out.padStart(padTo, '0');
}

function uuidToBigInt(uuid: string): bigint {
  return BigInt('0x' + uuid.replace(/-/g, ''));
}

export function makeId<P extends IdPrefix>(prefix: P): `${P}_${string}` {
  const uuid = uuidv7();
  const body = toBase62(uuidToBigInt(uuid), 22);
  return `${prefix}_${body}` as `${P}_${string}`;
}

const SIGNUP_ID = /^sig_[0-9A-Za-z]{1,40}$/;

/**
 * Whether `value` is shaped like a signup id, for one read from an address or
 * a request body. Says nothing about whether the signup exists.
 */
export function isSignupId(value: unknown): value is string {
  return typeof value === 'string' && SIGNUP_ID.test(value);
}
