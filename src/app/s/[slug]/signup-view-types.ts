import type { SignupStatus } from '@/schemas/signups';
import type { SlotFieldDefinition } from '@/schemas/slot-fields';
import type { SlotStatus } from '@/schemas/slots';

export interface OwnCommitment {
  slotId: string;
  editUrl: string;
}

export interface SignupViewSlot {
  id: string;
  ref: string;
  values: Record<string, unknown>;
  slotAt: string | null;
  /**
   * Whether `slotAt` carries a time someone entered. False when `slotAt` is
   * null, and for a date-only slot, whose `slotAt` is the noon-UTC anchor (see
   * `extractSlotAt`), not a time of day. Decided on the server by
   * `slotTimeOfDay`, the rule that built `slotAt`.
   */
  hasTime: boolean;
  /**
   * When the slot ends, for "Add to calendar": null unless its time has an
   * end (`slotEndAt`). The calendar event lasts an hour without one.
   */
  endAt: string | null;
  capacity: number | null;
  status: SlotStatus;
  committed: number;
  /**
   * Who holds a place on the slot, in the order they signed up: only on a
   * signup whose page shows names and notes (`showsNamesAndNotes`), and
   * absent otherwise. Never an email.
   */
  people?: SignupViewPerson[];
}

/** Someone holding a place on a slot, as the page lists them. */
export interface SignupViewPerson {
  name: string;
  /** Their note, trimmed: empty when they left none. */
  note: string;
  /** The spots they hold on the slot. */
  quantity: number;
}

export interface SignupViewField {
  ref: string;
  label: string;
  fieldType: SlotFieldDefinition['fieldType'];
}

export interface SignupViewSignup {
  title: string;
  description: string;
  status: SignupStatus;
  /** The signup's `requireEmail` and `sendReminders` settings, which
   *  `toSignupViewSignup` fills from its settings. Only the live page's form
   *  reads them. */
  requireEmail: boolean;
  sendReminders: boolean;
  /** Whether the page lists who holds each slot (`showsNamesAndNotes`), which
   *  the sign-up form tells people before they sign up. */
  showNamesAndNotes: boolean;
}
