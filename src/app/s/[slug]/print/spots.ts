import type { Translator } from '@/i18n/translator';
import { spotsLeft } from '@/lib/spot-counts';
import type { SignupViewSlot } from '../signup-view-types';
import { slotRefusal } from '../slot-format';

/**
 * What the printed sheet says beside a slot, in the signup's page's own
 * words: "Closed", "Full" or "Held" as its row says them, and otherwise the
 * spots left. Numbers only, never who took them.
 *
 * The page leaves a one-spot slot's count out, since its Sign up button says
 * it's free; paper has no button, so the sheet says "1 left". A slot with
 * room for more says "2 of 3 spots left", as the sign-up sheet does once the
 * slot is tapped, since the total helps someone reading a sheet that may be
 * days old. A slot with no limit says how many signed up, and nothing until
 * someone has.
 */
export function printedSpots(
  slot: Pick<SignupViewSlot, 'status' | 'capacity' | 'committed' | 'held'>,
  tSlot: Translator<'participant.slot'>,
  tView: Translator<'participant.signupView'>,
): string {
  // The sheet prints only while the signup is open.
  const refusal = slotRefusal(slot, true);
  if (refusal !== null) return tView(refusal);
  if (slot.capacity === null) {
    return slot.committed > 0 ? tSlot('signedUp', { count: slot.committed }) : '';
  }
  const left = spotsLeft(slot.capacity, slot.committed);
  if (slot.capacity === 1) return tSlot('left', { left });
  return tSlot('leftOf', { left, capacity: slot.capacity });
}
