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

/** The key of the group for slots with no value in the group field. */
const UNSET_KEY = '__unset__';

/**
 * The slots under their group field's values; one group with no label when
 * the signup isn't grouped. Days come in order whatever order their slots are
 * in, as they do on the Build tab, with slots that have no date last, under
 * "(no date)". Any other groups come in the order of their first slot.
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
    const key = isBlankSlotValue(raw) ? UNSET_KEY : String(raw);
    const label = formatGroupLabel(groupField, raw, locale, tSlot);
    const existing = map.get(key);
    if (existing) {
      existing.slots.push(slot);
    } else {
      map.set(key, { key, label, slots: [slot] });
    }
  }
  const groups = [...map.values()];
  return groupField.fieldType === 'date' ? groups.sort(byDay) : groups;
}

/** Earliest day first, then the group with none. A day's key is YYYY-MM-DD, so its text sorts in order. */
function byDay(a: SlotGroup, b: SlotGroup): number {
  if (a.key === UNSET_KEY) return 1;
  if (b.key === UNSET_KEY) return -1;
  return a.key < b.key ? -1 : 1;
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
