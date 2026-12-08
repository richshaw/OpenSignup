import { useEffect, useState } from 'react';
import { NAMED_PEOPLE, type SlotPeople } from '@/lib/slot-people';

/**
 * Who deleting the slot would take off it, for its open editor to name:
 * loaded when the editor opens, rather than with the page, so a signup with
 * many slots doesn't load every name up front. Null until they've come, when
 * nobody holds the slot (`signedUp` false), or when they couldn't be read:
 * the note then says only how many.
 */
export function useSlotPeople(slotId: string, signedUp: boolean): SlotPeople | null {
  const [people, setPeople] = useState<SlotPeople | null>(null);
  useEffect(() => {
    if (!signedUp) return;
    let open = true;
    fetch(`/api/slots/${slotId}/commitments?limit=${NAMED_PEOPLE}`)
      .then((res) => (res.ok ? (res.json() as Promise<{ data: SlotPeople }>) : null))
      .then((body) => {
        if (open && body) setPeople(body.data);
      })
      // Offline, or the server said no: the count says enough.
      .catch(() => {});
    return () => {
      open = false;
    };
  }, [slotId, signedUp]);
  return signedUp ? people : null;
}
