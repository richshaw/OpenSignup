// Limits on what people type when they sign up. This file must import nothing:
// the public signup pages read these in the browser, and taking them from the
// schemas instead would send all of zod along with them.

export const NAME_MAX_LENGTH = 100;
export const NOTES_MAX_LENGTH = 500;
export const QUANTITY_MAX = 999;
