import type { AnotherSignUpRule } from '@/services/site-rules';

/**
 * A site's own rule for letting one person sign up again for a slot they
 * already have a sign-up on, or null to never allow it. See the README in this
 * folder.
 */
export const anotherSignUp: AnotherSignUpRule | null = null;
