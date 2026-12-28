// Limits on what organizers type about a signup. This file must import nothing:
// the organizer's signup pages read these in the browser, and taking them from
// the schemas instead would send all of zod along with them.

export const TITLE_MIN_LENGTH = 2;
export const TITLE_MAX_LENGTH = 120;
export const DESCRIPTION_MAX_LENGTH = 2000;

/** What the server and the Build tab both say when a title is too short. */
export const TITLE_TOO_SHORT_MESSAGE = `Title must be at least ${TITLE_MIN_LENGTH} characters.`;
