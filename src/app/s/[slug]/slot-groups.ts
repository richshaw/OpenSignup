import type { CatalogLocale } from '@/i18n/config';
import type { Translator } from '@/i18n/translator';
import { isBlankSlotValue } from '@/lib/blank-slot-value';
import { pickPrimaryField, renderFieldValue } from '@/lib/slot-label';
import { formatGroupLabel } from './slot-format';
import type { SignupViewField, SignupViewSlot } from './signup-view-types';

/**
 * A signup's slots in the groups and order participants see them: the
 * signup's page (`./signup-view.tsx`) and its printed sheet (`./print`) both
 * list them from here, so paper and screen agree. Kept apart from the page's
 * view, which brings the sign-up dialog with it, so the printed sheet sends
 * no dialog to the browser.
 */
interface SlotGroup {
  key: string;
  label: string;
  slots: SignupViewSlot[];
}

/**
 * The slots under their group field's values, the groups in the order of
 * their first slot; one group with no label when the signup isn't grouped.
 * Slots with no value for the group field go under "(no date)".
 */
function groupSlots(
  slots: SignupViewSlot[],
  groupField: SignupViewField | null,
  locale: CatalogLocale,
  tSlot: Translator<'participant.slot'>,
): SlotGroup[] {
  if (!groupField) return [{ key: '__all__', label: '', slots }];
  // A Map keeps its keys in the order they were first set, so the groups come
  // out in the order of their first slot.
  const map = new Map<string, SlotGroup>();
  for (const slot of slots) {
    const raw = slot.values[groupField.ref];
    const key = isBlankSlotValue(raw) ? '__unset__' : String(raw);
    const label = formatGroupLabel(groupField, raw, locale, tSlot);
    const existing = map.get(key);
    if (existing) {
      existing.slots.push(slot);
    } else {
      map.set(key, { key, label, slots: [slot] });
    }
  }
  return [...map.values()];
}

/** How a signup's slots are laid out: which field groups them, which titles each, and the groups. */
export interface SlotLayout {
  groupField: SignupViewField | null;
  groupRef: string | null;
  primary: SignupViewField | null;
  primaryRef: string | undefined;
  groups: SlotGroup[];
}

/**
 * The group field `groupByRef` names (none when no field has it), the field
 * that titles each slot (`pickPrimaryField`, skipping the group field), and
 * the slots in their groups. The page and the printed sheet both start here,
 * so they pick the same fields.
 */
export function slotLayout(
  fields: SignupViewField[],
  groupByRef: string | null,
  slots: SignupViewSlot[],
  locale: CatalogLocale,
  tSlot: Translator<'participant.slot'>,
): SlotLayout {
  const groupField = groupByRef ? (fields.find((f) => f.ref === groupByRef) ?? null) : null;
  const groupRef = groupField?.ref ?? null;
  const primary = pickPrimaryField(fields, groupRef);
  return {
    groupField,
    groupRef,
    primary,
    primaryRef: primary?.ref,
    groups: groupSlots(slots, groupField, locale, tSlot),
  };
}

/** A slot's title: its primary field's value, or "Untitled slot" when it has none. */
export function slotTitle(
  slot: SignupViewSlot,
  primary: SignupViewField | null,
  locale: CatalogLocale,
  t: Translator<'participant.signupView'>,
): string {
  const value = primary ? renderFieldValue(primary, slot.values[primary.ref], locale) : null;
  return value || t('untitledSlot');
}
