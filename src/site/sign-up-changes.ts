import type { SignUpChanges } from '@/services/site-rules';

/**
 * What a site does before an existing sign-up is cancelled, removed, changed
 * or deleted with its slot or signup, or null for nothing. See the README in
 * this folder.
 */
export const signUpChanges: SignUpChanges | null = null;
