'use client';

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { usePathname, useRouter } from 'next/navigation';

/** What the Build tab lets the header do while it's showing. */
interface BuildTab {
  /**
   * Sends every edit still waiting to save, and resolves once none is
   * waiting or in flight, to whether they all saved.
   */
  flushPendingSaves: () => Promise<boolean>;
  /**
   * Opens a slot's editor, with focus in its first field, and says whether it
   * could: not a slot it hasn't loaded. A null slot adds one and opens that.
   */
  openSlot: (slotId: string | null) => boolean;
}

/** What the header reaches the Build tab with. */
interface HeaderBridge extends BuildTab {
  /**
   * Has `focus` run when the editor a check's fix opened closes with Done or
   * Enter; the function it returns stops that. Publish and share sets it
   * while it's the one on screen.
   */
  onHandBack: (focus: () => void) => () => void;
  /**
   * Has `heard` run each time the Build tab's saves have all been answered, so
   * that what's shown of the signup outside the tab can be read again; the
   * function it returns stops that. Nothing of ours listens: it's for a site's
   * own notice (`src/site/signup-notice.tsx`).
   */
  onSaved: (heard: () => void) => () => void;
}

interface Bridge extends HeaderBridge {
  /** The Build tab, as it mounts; the function it returns takes it off again. */
  register: (tab: BuildTab) => () => void;
  /**
   * The Build tab: the editor a check's fix opened is closing. Says whether
   * Publish and share took the focus: not once the signup is published.
   */
  handBack: () => boolean;
  /** Forgets a slot a fix asked Build to open: the organizer went elsewhere. */
  dropPending: () => void;
  /** The Build tab: how many slots it has now, and those words for a screen reader. */
  reportSlots: (slots: SlotCount) => void;
  /** The Build tab: every save under way has been answered. */
  reportSaves: () => void;
}

/** How many slots a signup has, and the words a screen reader hears for it. */
export interface SlotCount {
  count: number;
  /** The count in words, such as "4 slots", in the organizer's language. */
  spoken: string;
}

const NO_BUILD_TAB: Bridge = {
  register: () => () => {},
  dropPending: () => {},
  flushPendingSaves: async () => true,
  openSlot: () => false,
  onHandBack: () => () => {},
  handBack: () => false,
  reportSlots: () => {},
  onSaved: () => () => {},
  reportSaves: () => {},
};

const BridgeContext = createContext<Bridge>(NO_BUILD_TAB);

/** The slots the tabs show, apart from the bridge so a change re-renders only them. */
const SlotsContext = createContext<SlotCount | null>(null);

const SAVED = Promise.resolve(true);

/**
 * Lets the signup header reach the Build tab, from whichever tab is showing.
 * Publish first saves what the organizer has typed in Build, so the check
 * and the publish see it, and a check's fix opens the slot it's about.
 *
 * On another tab the fix goes to Build and leaves the slot to open here,
 * which the Build tab takes once, as it mounts. It's never in the address,
 * so going Back and Forward, or a bookmark, can't open it, or add a slot,
 * again. Until Build takes it, it's dropped, so a later visit to Build
 * doesn't add an empty slot, when the organizer does anything else first:
 * the path settles on a page that isn't Build; they choose a tab that isn't
 * Build with a plain primary click, the one they're on included (`TabsNav`
 * calls `dropPending`; a Ctrl, Cmd, Shift or Alt click, or a middle click,
 * doesn't navigate this window and keeps it); they go Back or Forward; or
 * they submit a form, such as Settings' Save, which comes back to the same
 * page. A Build tab that goes
 * away leaves its last saves behind: the edits it sent as it went may still
 * be on their way, so the next Publish waits for those too. Whether they
 * saved counts only until a Build tab shows again, whose own saves are then
 * what matter. And once the organizer has fixed the slot, Done hands focus
 * back to Publish and share, through here.
 */
export function BuildBridge({
  buildHref,
  slots,
  children,
}: {
  buildHref: string;
  /**
   * The slots when the layout loaded. The Build tab's own count replaces it
   * once it reports one, and stays after the organizer goes to another tab,
   * which doesn't load the layout again; a load that does (a Publish, a
   * Settings save) brings a count of its own, which replaces it again.
   */
  slots: SlotCount;
  children: ReactNode;
}) {
  const tab = useRef<BuildTab | null>(null);
  // The slot a fix asked Build to open, in a box: null itself means "add one".
  const pending = useRef<{ slotId: string | null } | null>(null);
  const leaving = useRef(SAVED);
  const focusPublish = useRef<(() => void) | null>(null);
  const savesHeard = useRef(new Set<() => void>());
  const router = useRouter();
  const pathname = usePathname();
  // What the Build tab last reported, until the layout loads again and
  // brings the server's count.
  const [shownSlots, setShownSlots] = useState(slots);
  const [loaded, setLoaded] = useState(slots);
  if (loaded !== slots) {
    setLoaded(slots);
    setShownSlots(slots);
  }
  useEffect(() => {
    if (pathname !== buildHref) pending.current = null;
  }, [pathname, buildHref]);
  useEffect(() => {
    const drop = () => {
      pending.current = null;
    };
    window.addEventListener('popstate', drop);
    document.addEventListener('submit', drop, true);
    return () => {
      window.removeEventListener('popstate', drop);
      document.removeEventListener('submit', drop, true);
    };
  }, []);
  const bridge = useMemo<Bridge>(
    () => ({
      register: (next) => {
        tab.current = next;
        leaving.current = leaving.current.then(() => true);
        const request = pending.current;
        pending.current = null;
        if (request) next.openSlot(request.slotId);
        return () => {
          if (tab.current === next) tab.current = null;
          const left = Promise.all([leaving.current, next.flushPendingSaves()]);
          leaving.current = left.then((saved) => saved.every(Boolean));
        };
      },
      dropPending: () => {
        pending.current = null;
      },
      flushPendingSaves: async () => {
        const left = leaving.current;
        const saved = await Promise.all([left, tab.current?.flushPendingSaves() ?? true]);
        if (leaving.current === left) leaving.current = SAVED;
        return saved.every(Boolean);
      },
      openSlot: (slotId) => {
        if (tab.current) return tab.current.openSlot(slotId);
        pending.current = { slotId };
        router.push(buildHref);
        return true;
      },
      onHandBack: (focus) => {
        focusPublish.current = focus;
        return () => {
          if (focusPublish.current === focus) focusPublish.current = null;
        };
      },
      handBack: () => {
        const focus = focusPublish.current;
        focus?.();
        return focus !== null;
      },
      reportSlots: setShownSlots,
      onSaved: (heard) => {
        const listeners = savesHeard.current;
        listeners.add(heard);
        return () => listeners.delete(heard);
      },
      reportSaves: () => savesHeard.current.forEach((heard) => heard()),
    }),
    [buildHref, router],
  );
  return (
    <BridgeContext.Provider value={bridge}>
      <SlotsContext.Provider value={shownSlots}>{children}</SlotsContext.Provider>
    </BridgeContext.Provider>
  );
}

/** The header's way to the Build tab; does nothing outside a `BuildBridge`. */
export function useBuildBridge(): HeaderBridge {
  return useContext(BridgeContext);
}

/** The signup's slots, for the Build tab's count; null outside a `BuildBridge`. */
export function useSlotCount(): SlotCount | null {
  return useContext(SlotsContext);
}

/** Forgets a pending fix, for a tab the organizer chooses that isn't Build. */
export function useDropPendingFix(): () => void {
  return useContext(BridgeContext).dropPending;
}

/**
 * Makes `tab` the Build tab the header reaches, while the caller is mounted,
 * and returns what it calls when the editor a check's fix opened closes, which
 * says whether Publish and share took the focus.
 */
export function useRegisterBuildTab(tab: BuildTab): () => boolean {
  const { register, handBack } = useContext(BridgeContext);
  const latest = useRef(tab);
  useEffect(() => {
    latest.current = tab;
  });
  useEffect(
    () =>
      register({
        flushPendingSaves: () => latest.current.flushPendingSaves(),
        openSlot: (slotId) => latest.current.openSlot(slotId),
      }),
    [register],
  );
  return handBack;
}

/**
 * Tells the tabs how many slots the Build tab has, as that changes: adding,
 * duplicating or deleting one changes the count beside Build at once.
 */
export function useReportSlotCount(slots: SlotCount): void {
  const { reportSlots } = useContext(BridgeContext);
  const { count, spoken } = slots;
  useEffect(() => {
    reportSlots({ count, spoken });
  }, [reportSlots, count, spoken]);
}

/** What the Build tab calls each time the saves it had under way have all been answered. */
export function useReportSaves(): () => void {
  return useContext(BridgeContext).reportSaves;
}
