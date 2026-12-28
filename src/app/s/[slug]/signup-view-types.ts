import type { SignupStatus } from '@/schemas/signups';
import type { SlotFieldDefinition } from '@/schemas/slot-fields';
import type { SlotStatus } from '@/schemas/slots';

export interface OwnCommitment {
  /** The commitment's id, which a site's own bar for a held one is asked by. */
  id?: string;
  slotId: string;
  editUrl: string;
  /** True while it is only held, waiting for the site to confirm it. */
  held?: boolean;
  /** The site's own page where a held one goes on (`heldNextPath`), or null. */
  next?: string | null;
}

/** Who a sign-up is under, for the sign-up form to start from. */
export interface KnownAs {
  name: string;
  /** '' when they gave none. */
  email: string;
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
  /** Spots taken, held ones included. */
  committed: number;
  /** How many of `committed` are only held. Left out when none are. */
  held?: number;
}

export interface SignupViewField {
  ref: string;
  label: string;
  fieldType: SlotFieldDefinition['fieldType'];
  /** Read for a Money field's currency. */
  config?: SlotFieldDefinition['config'];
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
}
