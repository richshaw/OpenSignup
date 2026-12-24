import type { CatalogLocale } from '@/i18n/config';
import { slotEndAt, slotTimeOfDay } from '@/lib/reminder-fields';
import { shownSignupStatus, slotInLockout } from '@/lib/signup-closing';
import {
  requiresEmail,
  sendsReminders,
  type SignupStatus,
  type StoredSignupSettings,
} from '@/schemas/signups';
import type { SlotFieldDefinition } from '@/schemas/slot-fields';
import type { SlotStatus } from '@/schemas/slots';
import type { SignupViewField, SignupViewSignup, SignupViewSlot } from './signup-view-types';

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
  };
}

/**
 * The signup's slots as the page renders them. Needs the signup's settings
 * and full field definitions, not just its slots: whether a slot has a time
 * (`hasTime`) depends on which time field pairs with the reminder date field,
 * and the view's own fields carry neither the reminder ref nor sort orders.
 * A slot inside the signup's lockout before it starts (`slotInLockout`) is
 * shown closed, since the service refuses a sign-up for it. `held` is there
 * only on a slot with spots held (`heldBySlot`), so a signup on a site that
 * holds none is the same as ever, in the public API too.
 */
export function toSignupViewSlots(
  signup: SourceSignup,
  committedBySlot?: Record<string, number>,
  now: number = Date.now(),
  heldBySlot?: Record<string, number>,
): SignupViewSlot[] {
  return signup.slots.map((slot) => {
    const values = (slot.values as Record<string, unknown>) ?? {};
    const held = heldBySlot?.[slot.id] ?? 0;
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
      ...(held > 0 ? { held } : {}),
    };
  });
}

/**
 * Everything the signup's view needs from a signup as a service loads it,
 * with the spots taken per slot, and how many of them are only held
 * (`spotsBySlot`); the live page and the organizer's preview both pass them,
 * so a preview of a live signup shows the spots left, and the printed sheet
 * (`./print`) lists the same groups. A field definition already fits
 * `SignupViewField`, so the fields go as they are.
 */
export function toSignupViewProps(
  signup: SourceSignup & Parameters<typeof toSignupViewSignup>[0] & { slug: string },
  committedBySlot?: Record<string, number>,
  heldBySlot?: Record<string, number>,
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
    slots: toSignupViewSlots(signup, committedBySlot, undefined, heldBySlot),
    slug: signup.slug,
  };
}

/**
 * What `GET /api/public/signups/[slug]` sends: an allow-list of what a
 * participant needs, the same things the public page shows. Anything else on
 * the row (workspace and organizer ids, organizer-only settings, timestamps)
 * stays on the server, and so does any column added later until someone puts
 * it here. The signup's own title, description, status and the two settings
 * the form reads come from `toSignupViewSignup`, as the page's do, so past its
 * closing time the API says `closed` too.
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
    heldBySlot: Record<string, number>;
  },
  locale: CatalogLocale,
  now: number = Date.now(),
) {
  const { title, description, status, requireEmail, sendReminders } = toSignupViewSignup(
    signup,
    now,
  );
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
      groupByFieldRefs: signup.settings.groupByFieldRefs ?? [],
      locale,
    },
    fields: signup.fields.map(({ ref, label, fieldType, config }) => ({
      ref,
      label,
      fieldType,
      config,
    })),
    slots: toSignupViewSlots(signup, signup.committedBySlot, now, signup.heldBySlot),
    committedBySlot: signup.committedBySlot,
  };
}
