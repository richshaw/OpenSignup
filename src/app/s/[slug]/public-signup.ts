import type { CatalogLocale } from '@/i18n/config';
import { slotEndAt, slotTimeOfDay } from '@/lib/reminder-fields';
import { shownSignupStatus, slotInLockout } from '@/lib/signup-closing';
import {
  requiresEmail,
  sendsReminders,
  showsNamesAndNotes,
  type SignupStatus,
  type StoredSignupSettings,
} from '@/schemas/signups';
import type { SlotFieldDefinition } from '@/schemas/slot-fields';
import type { SlotStatus } from '@/schemas/slots';
import type {
  SignupViewField,
  SignupViewPerson,
  SignupViewSignup,
  SignupViewSlot,
} from './signup-view-types';

interface SourceSlot {
  id: string;
  ref: string;
  values: unknown;
  slotAt: Date | null;
  capacity: number | null;
  status: string;
}

interface SourceSignup {
  settings: StoredSignupSettings;
  fields: SlotFieldDefinition[];
  slots: readonly SourceSlot[];
  /**
   * Who holds each slot, by slot id, as `getPublicSignup` loads it for a
   * signup whose page shows names and notes. Absent for one that doesn't.
   */
  peopleBySlot?: Record<string, SignupViewPerson[]> | undefined;
}

/**
 * The signup itself as a participant sees it, on the page and in the public
 * API. Past its closing time an open signup takes no sign-ups
 * (`signupShutReason`), so it shows as closed: the Closed banner, and Closed
 * on every slot. The description is trimmed, so one saved as only spaces
 * before the schema trimmed it shows as none.
 */
export function toSignupViewSignup(
  signup: {
    title: string;
    description: string;
    status: SignupStatus;
    closesAt: Date | null;
    settings: unknown;
  },
  now: number = Date.now(),
): SignupViewSignup {
  return {
    title: signup.title,
    description: signup.description.trim(),
    status: shownSignupStatus(signup, now),
    requireEmail: requiresEmail(signup.settings),
    sendReminders: sendsReminders(signup.settings),
    showNamesAndNotes: showsNamesAndNotes(signup.settings),
  };
}

/**
 * The signup's slots as the page renders them. Needs the signup's settings
 * and full field definitions, not just its slots: whether a slot has a time
 * (`hasTime`) depends on which time field pairs with the reminder date field,
 * and the view's own fields carry neither the reminder ref nor sort orders.
 * A slot inside the signup's lockout before it starts (`slotInLockout`) is
 * shown closed, since the service refuses a sign-up for it.
 */
export function toSignupViewSlots(
  signup: SourceSignup,
  committedBySlot?: Record<string, number>,
  now: number = Date.now(),
): SignupViewSlot[] {
  return signup.slots.map((slot) => {
    const values = (slot.values as Record<string, unknown>) ?? {};
    return {
      id: slot.id,
      ref: slot.ref,
      values,
      slotAt: slot.slotAt ? slot.slotAt.toISOString() : null,
      hasTime:
        slot.slotAt !== null && slotTimeOfDay(signup.settings, signup.fields, values) !== null,
      endAt: slotEndAt(slot.slotAt, signup.settings, signup.fields, values)?.toISOString() ?? null,
      capacity: slot.capacity,
      status: slotInLockout(signup.settings, slot.slotAt, now)
        ? 'closed'
        : (slot.status as SlotStatus),
      committed: committedBySlot?.[slot.id] ?? 0,
      // Only for a signup whose page lists them, and checked again here, so
      // people loaded for any other reason never reach the page.
      ...(signup.peopleBySlot && showsNamesAndNotes(signup.settings)
        ? { people: signup.peopleBySlot[slot.id] ?? [] }
        : {}),
    };
  });
}

/**
 * Everything the signup's view needs from a signup as a service loads it,
 * with the sign-up counts per slot; the live page and the organizer's
 * preview both pass them, so a preview of a live signup shows the spots
 * left, and the printed sheet (`./print`) lists the same groups. A field
 * definition already fits `SignupViewField`, so the fields go as they are.
 */
export function toSignupViewProps(
  signup: SourceSignup & Parameters<typeof toSignupViewSignup>[0] & { slug: string },
  committedBySlot?: Record<string, number>,
): {
  signup: SignupViewSignup;
  fields: SignupViewField[];
  groupByRef: string | null;
  slots: SignupViewSlot[];
  slug: string;
} {
  return {
    signup: toSignupViewSignup(signup),
    fields: signup.fields,
    groupByRef: signup.settings.groupByFieldRefs?.[0] ?? null,
    slots: toSignupViewSlots(signup, committedBySlot),
    slug: signup.slug,
  };
}

/**
 * What `GET /api/public/signups/[slug]` sends: an allow-list of what a
 * participant needs, the same things the public page shows. Anything else on
 * the row (workspace and organizer ids, organizer-only settings, timestamps)
 * stays on the server, and so does any column added later until someone puts
 * it here. The signup's own title, description, status and the settings the
 * page reads come from `toSignupViewSignup`, as the page's do, so past its
 * closing time the API says `closed` too. Each slot lists who holds it, by
 * name and note, only when the page does (`showNamesAndNotes`).
 *
 * Settings are sent as they apply, defaults filled in, so `settings.locale` is
 * `locale`: the language the page is in, which the caller works out with
 * `localeOfSignup` as the page does, never the stored value. A stored language
 * that has left the list would otherwise name one that no participant gets.
 */
export function toPublicSignup(
  signup: SourceSignup & {
    slug: string;
    title: string;
    description: string;
    status: SignupStatus;
    opensAt: Date | null;
    closesAt: Date | null;
    committedBySlot: Record<string, number>;
  },
  locale: CatalogLocale,
  now: number = Date.now(),
) {
  const { title, description, status, requireEmail, sendReminders, showNamesAndNotes } =
    toSignupViewSignup(signup, now);
  return {
    slug: signup.slug,
    title,
    description,
    status,
    opensAt: signup.opensAt,
    closesAt: signup.closesAt,
    settings: {
      requireEmail,
      sendReminders,
      showNamesAndNotes,
      groupByFieldRefs: signup.settings.groupByFieldRefs ?? [],
      locale,
    },
    fields: signup.fields.map(({ ref, label, fieldType, config }) => ({
      ref,
      label,
      fieldType,
      config,
    })),
    slots: toSignupViewSlots(signup, signup.committedBySlot, now),
    committedBySlot: signup.committedBySlot,
  };
}
