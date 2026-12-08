/**
 * How many people a slot's open editor on the Build tab names, as the ones
 * deleting it would take off it. Past these, it links "and N more" to the
 * Responses tab, which lists everyone. The help page says the number too.
 */
export const NAMED_PEOPLE = 5;

/** One person signed up for a slot, as the Responses tab names them. `email` is null when they gave none. */
type SlotPerson = { id: string; name: string; email: string | null };

/** The first few people on a slot, and `total`, how many it has in all. */
export type SlotPeople = { people: SlotPerson[]; total: number };
