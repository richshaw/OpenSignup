import { isBlankSlotValue } from './blank-slot-value';
import { pickPrimaryField, renderFieldValue } from './slot-label';
import { toDraft, type SignupStarter } from './signup-starters';

/** One slot as the example's card previews it. */
export interface StarterPreviewSlot {
  /** Its value in its first field (not the group's), or null when it has none. */
  title: string | null;
  /** Its other values, in field order, without the group's. */
  details: string[];
  /** How many people it takes; null for no limit. */
  capacity: number | null;
}

export interface StarterPreviewGroup {
  /** The group's value, or null for the one group of an ungrouped example or its slots with none. */
  label: string | null;
  slots: StarterPreviewSlot[];
}

export interface StarterPreview {
  groups: StarterPreviewGroup[];
  /** How many slots are left out after the first `limit`. */
  hidden: number;
  /** Whether the copy's dates differ from the example's: they were in the past or too soon. */
  datesMoved: boolean;
}

/**
 * What a copy of `starter` made `today` (YYYY-MM-DD) will hold, for its card
 * to show before anything is made: its slots in their groups, with the dates
 * the copy gets (`toDraft`, the same call Make my copy makes) and nobody
 * signed up, so the example's `taken` never shows. Values read as the signup's
 * own page shows them, in the example's language, since the copy is in it.
 * Only the first `limit` slots are kept, in order; `hidden` counts the rest.
 */
export function starterPreview(
  starter: SignupStarter,
  today: string,
  limit = Number.POSITIVE_INFINITY,
): StarterPreview {
  const { template } = toDraft(starter, today);
  const fields = template.fields;
  const groupField = fields.find((f) => f.ref === starter.groupBy) ?? null;
  const primary = pickPrimaryField(fields, groupField?.ref);
  const format = (ref: string, raw: unknown) => {
    const field = fields.find((f) => f.ref === ref);
    return field ? renderFieldValue(field, raw, starter.locale) : null;
  };

  const groups = new Map<string, StarterPreviewGroup>();
  const kept = template.slots.slice(0, limit);
  for (const slot of kept) {
    const raw = groupField ? slot.values[groupField.ref] : undefined;
    const key = groupField && !isBlankSlotValue(raw) ? String(raw) : '';
    let group = groups.get(key);
    if (!group) {
      group = { label: groupField && key ? format(groupField.ref, raw) : null, slots: [] };
      groups.set(key, group);
    }
    group.slots.push({
      title: primary ? format(primary.ref, slot.values[primary.ref]) : null,
      details: fields
        .filter((f) => f.ref !== primary?.ref && f.ref !== groupField?.ref)
        .flatMap((f) => format(f.ref, slot.values[f.ref]) ?? []),
      capacity: slot.capacity,
    });
  }
  const dateRefs = fields.filter((f) => f.fieldType === 'date').map((f) => f.ref);
  const datesMoved = template.slots.some((slot, index) =>
    dateRefs.some((ref) => slot.values[ref] !== starter.slots[index]?.values[ref]),
  );
  return { groups: [...groups.values()], hidden: template.slots.length - kept.length, datesMoved };
}
