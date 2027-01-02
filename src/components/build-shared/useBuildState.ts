import { useReducer, useRef, useEffect, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { toFieldRef } from '@/schemas/slot-field-basics';
import type { SlotFieldDefinition, SlotFieldConfig } from '@/schemas/slot-fields';
import type { SignupSettings } from '@/schemas/signups';
import { DESCRIPTION_MAX_LENGTH, TITLE_MAX_LENGTH, TITLE_MIN_LENGTH } from '@/lib/signup-limits';
import type { ServiceError } from '@/lib/errors';
import { resolveAnchorRef } from '@/lib/reminder-fields';
import { slotInstantOf } from '@/lib/slot-instant';
import { usePageLeave } from '@/hooks/usePageLeave';
import type { BuildTabReading } from '@/services/build-tab';
import { watchUse } from './tab-in-use';

// ---------------------------------------------------------------------------
// State types
// ---------------------------------------------------------------------------

export type BuildField = {
  id: string;
  ref: string;
  name: string; // field label
  /**
   * Field type + per-type config. `config.fieldType` is the single discriminant —
   * there is no parallel top-level `type` field, so narrowing on `config.fieldType`
   * makes inconsistent state unrepresentable.
   */
  config: SlotFieldConfig;
  sortOrder: number;
};

/** What a save changes of a field: only what it names. */
export type FieldPatch = Partial<Pick<BuildField, 'name' | 'config'>>;

export type BuildRow = {
  id: string;
  capacity: number | null;
  sortOrder: number;
  values: Record<string, string>; // fieldRef → string value
};

/** A slot as the build page loads it and the slot routes return it. */
export type BuildSlot = {
  id: string;
  capacity: number | null;
  sortOrder: number;
  values: Record<string, unknown>;
};

/**
 * What the tab keeps of a refused save. `saveErrorMessage` words it in the
 * organizer's language from the code and `details.reason`, so the server's
 * `message` and `suggestion`, always English, are dropped, and so are `field`
 * and `received`, which the tab has no use for.
 */
export type SaveError = Pick<ServiceError, 'code' | 'details'>;

export type SaveStatus =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'saved' }
  | ({ kind: 'error' } & SaveError);

const SAVING: SaveStatus = { kind: 'saving' };
const SAVED: SaveStatus = { kind: 'saved' };
const IDLE: SaveStatus = { kind: 'idle' };

/** The two parts of `error` the tab keeps. One without a code counts as `internal`. */
function toSaveError(error: Partial<SaveError>): SaveError {
  const code = error.code ?? 'internal';
  return error.details ? { code, details: error.details } : { code };
}

/** Best-effort parse of `{ error: { code, details, … } }` from a non-OK Response. */
async function parseErrorEnvelope(res: Response): Promise<SaveError> {
  try {
    const body = (await res.clone().json()) as { error?: Partial<SaveError> };
    return toSaveError(body.error ?? {});
  } catch {
    return { code: 'internal' };
  }
}

export type BuildState = {
  title: string;
  description: string;
  fields: BuildField[];
  rows: BuildRow[];
  groupByFieldRef: string | null;
  /**
   * The date field reminders are sent the day before, or null when reminders
   * are off for this signup. Derived from settings — `sendReminders` is the
   * only off switch, and `reminderFromFieldRef` (the slot-instant anchor) stays
   * put even while they are off — so the UI has one value to read.
   */
  reminderFieldRef: string | null;
  saveStatus: SaveStatus;
};

/** What a reading says of the signup: everything the tab shows but how its saves go. */
type Reading = Omit<BuildState, 'saveStatus'>;

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

type BuildAction =
  | { type: 'SHOW_READING'; reading: Reading }
  | { type: 'SET_FIELDS'; fields: BuildField[] }
  | { type: 'SET_ROWS'; rows: BuildRow[] }
  | { type: 'SET_GROUP_BY'; ref: string | null }
  | { type: 'SET_REMINDER_FIELD'; ref: string | null }
  | { type: 'SET_SAVE_STATUS'; status: SaveStatus }
  | { type: 'OPTIMISTIC_ADD_ROW'; row: BuildRow }
  | { type: 'INSERT_ROW_AFTER'; afterRowId: string; row: BuildRow }
  | { type: 'OPTIMISTIC_REMOVE_ROW'; rowId: string }
  | { type: 'OPTIMISTIC_EDIT_CELL'; rowId: string; fieldRef: string; value: string }
  | { type: 'OPTIMISTIC_SET_CAPACITY'; rowId: string; capacity: number | null }
  | { type: 'OPTIMISTIC_UPDATE_META'; patch: { title?: string; description?: string } }
  | { type: 'APPEND_FIELD'; field: BuildField }
  /** `field` can name only part of the field with its id; the rest stays. */
  | { type: 'REPLACE_FIELD'; field: Pick<BuildField, 'id'> & Partial<BuildField> }
  | { type: 'DELETE_FIELD'; fieldId: string; fieldRef: string };

// ---------------------------------------------------------------------------
// Reducer (exported for testing)
// ---------------------------------------------------------------------------

export function buildReducer(state: BuildState, action: BuildAction): BuildState {
  switch (action.type) {
    case 'SHOW_READING':
      return { ...state, ...action.reading };

    case 'SET_FIELDS':
      return { ...state, fields: action.fields };

    case 'SET_ROWS':
      return { ...state, rows: action.rows };

    case 'SET_GROUP_BY':
      return { ...state, groupByFieldRef: action.ref };

    case 'SET_REMINDER_FIELD':
      return { ...state, reminderFieldRef: action.ref };

    case 'SET_SAVE_STATUS':
      return { ...state, saveStatus: action.status };

    case 'OPTIMISTIC_ADD_ROW':
      return { ...state, rows: [...state.rows, action.row] };

    case 'INSERT_ROW_AFTER': {
      // Renumbered from 0, as the server renumbers the slots around an insert.
      const at = state.rows.findIndex((r) => r.id === action.afterRowId);
      const rows = state.rows.slice();
      rows.splice(at < 0 ? rows.length : at + 1, 0, action.row);
      return { ...state, rows: rows.map((r, i) => ({ ...r, sortOrder: i })) };
    }

    case 'OPTIMISTIC_REMOVE_ROW':
      return { ...state, rows: state.rows.filter((r) => r.id !== action.rowId) };

    case 'OPTIMISTIC_EDIT_CELL':
      return {
        ...state,
        rows: state.rows.map((r) =>
          r.id === action.rowId
            ? { ...r, values: { ...r.values, [action.fieldRef]: action.value } }
            : r,
        ),
      };

    case 'OPTIMISTIC_SET_CAPACITY':
      return {
        ...state,
        rows: state.rows.map((r) =>
          r.id === action.rowId ? { ...r, capacity: action.capacity } : r,
        ),
      };

    case 'OPTIMISTIC_UPDATE_META':
      return {
        ...state,
        ...(action.patch.title !== undefined ? { title: action.patch.title } : {}),
        ...(action.patch.description !== undefined
          ? { description: action.patch.description }
          : {}),
      };

    case 'APPEND_FIELD':
      return { ...state, fields: [...state.fields, action.field] };

    case 'REPLACE_FIELD':
      return {
        ...state,
        fields: state.fields.map((f) => (f.id === action.field.id ? { ...f, ...action.field } : f)),
      };

    case 'DELETE_FIELD':
      return {
        ...state,
        fields: state.fields.filter((f) => f.id !== action.fieldId),
        rows: state.rows.map((r) => {
          const { [action.fieldRef]: _, ...rest } = r.values;
          return { ...r, values: rest };
        }),
      };

    default:
      return state;
  }
}

// ---------------------------------------------------------------------------
// Module-level constants (stable, no need to be inside the hook)
// ---------------------------------------------------------------------------

const DEBOUNCE_MS = 800;
const SAVED_CLEAR_MS = 3000;
/** How long a tab owed a fresh reading waits before it looks again whether it's at rest. */
const LOOK_AGAIN_MS = 300;
const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;
/** The server's own refusal of a short title, for the tab to give without asking it. */
const TITLE_TOO_SHORT: SaveError = {
  code: 'invalid_input',
  details: { reason: 'title_too_short' },
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function toBuildFields(fields: SlotFieldDefinition[]): BuildField[] {
  return fields.map((f) => ({
    id: f.id,
    ref: f.ref,
    name: f.label,
    config: f.config,
    sortOrder: f.sortOrder,
  }));
}

function toBuildRow(slot: BuildSlot): BuildRow {
  return {
    id: slot.id,
    capacity: slot.capacity,
    sortOrder: slot.sortOrder,
    values: toStringValues(slot.values),
  };
}

/**
 * `values` as the API takes them: a Number or Money field's value as a number,
 * and every other value as it is. The grid holds every value as a string, and
 * the server refuses `"12"` for either. An empty one goes as it is too, which
 * is how a save clears a cell. A value there that isn't a number goes as the
 * string it is, so the server refuses the save: leaving it out would keep the
 * old value and still say "Saved".
 */
function toTypedValues(
  fields: BuildField[],
  values: Record<string, unknown>,
): Record<string, unknown> {
  const typed: Record<string, unknown> = {};
  for (const [ref, value] of Object.entries(values)) {
    const type = fields.find((f) => f.ref === ref)?.config.fieldType;
    if (type === 'number' || type === 'money') {
      const str = value === null || value === undefined ? '' : String(value);
      const n = Number(str);
      typed[ref] = str !== '' && Number.isFinite(n) ? n : str;
    } else {
      typed[ref] = value;
    }
  }
  return typed;
}

function toStringValues(values: Record<string, unknown>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [k, v] of Object.entries(values)) {
    result[k] = v === null || v === undefined ? '' : String(v);
  }
  return result;
}

/**
 * `list` with the item at `fromIdx` moved to `toIdx` (clamped to the list) and
 * every `sortOrder` renumbered from 0, or null when nothing would move.
 */
function moveItem<T extends { sortOrder: number }>(
  list: T[],
  fromIdx: number,
  toIdx: number,
): T[] | null {
  if (fromIdx < 0 || fromIdx >= list.length) return null;
  const clamped = Math.max(0, Math.min(list.length - 1, toIdx));
  if (clamped === fromIdx) return null;
  const reordered = list.slice();
  const [moved] = reordered.splice(fromIdx, 1);
  if (!moved) return null;
  reordered.splice(clamped, 0, moved);
  return reordered.map((item, i) => ({ ...item, sortOrder: i }));
}

/** The field reminders are sent for, or null when they are switched off. */
function reminderFieldFrom(settings: SignupSettings): string | null {
  return settings.sendReminders && settings.reminderFromFieldRef
    ? settings.reminderFromFieldRef
    : null;
}

/**
 * The spots already taken, from a refusal of a Spots number as below them
 * (`capacity_below_taken`), or undefined for any other refusal.
 */
function takenFromRefusal(details: SaveError['details']): number | undefined {
  return details?.reason === 'capacity_below_taken' && typeof details.taken === 'number'
    ? details.taken
    : undefined;
}

/** A reading, from the page's props or fetched since, as the tab shows it. */
function readingFrom(
  fields: SlotFieldDefinition[],
  slots: BuildSlot[],
  settings: SignupSettings,
  meta: { title: string; description: string },
): Reading {
  return {
    title: meta.title,
    description: meta.description,
    fields: toBuildFields(fields),
    rows: slots.map(toBuildRow),
    groupByFieldRef: settings.groupByFieldRefs[0] ?? null,
    reminderFieldRef: reminderFieldFrom(settings),
  };
}

/** What the reminder-anchor rules need of each field. */
function anchorFields(fields: BuildField[]) {
  return fields.map((f) => ({ ref: f.ref, fieldType: f.config.fieldType, sortOrder: f.sortOrder }));
}

/**
 * The settings a `PATCH /api/signups/[id]` saved, from its `{ data: signup }`
 * body. The server merges what was sent over the stored settings, so these
 * carry any change made in another tab or by an AI assistant since the page
 * opened. Null when the body has none to read.
 */
async function savedSettings(res: Response): Promise<SignupSettings | null> {
  try {
    const body = (await res.json()) as { data?: { settings?: unknown } };
    const settings = body.data?.settings;
    return settings !== null &&
      typeof settings === 'object' &&
      Array.isArray((settings as { groupByFieldRefs?: unknown }).groupByFieldRefs)
      ? (settings as SignupSettings)
      : null;
  } catch {
    return null;
  }
}

/**
 * Sends a request, JSON-encoding `body` when there is one. A non-OK answer
 * throws the server's refusal (`SaveError`), which `withSave` shows on the rail.
 * `keepalive` lets the browser finish the request after the page unloads, for
 * the debounced saves a reload or a closed tab sends on its way out (#598).
 */
async function send(
  method: string,
  url: string,
  body?: unknown,
  { keepalive = false }: { keepalive?: boolean } = {},
): Promise<Response> {
  const init: RequestInit =
    body === undefined ? { method } : { method, headers: JSON_HEADERS, body: JSON.stringify(body) };
  const res = await fetch(url, keepalive ? { ...init, keepalive } : init);
  if (!res.ok) throw await parseErrorEnvelope(res);
  return res;
}

/** The `data` of a successful request's `{ data }` body. */
async function sendForData<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await send(method, url, body);
  return ((await res.json()) as { data: T }).data;
}

function asErr(e: unknown): SaveError {
  return e && typeof e === 'object' && 'code' in e
    ? toSaveError(e as Partial<SaveError>)
    : { code: 'internal' };
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

/**
 * What the Build tab last showed of each page it has drawn since the window
 * was loaded, by the page's list of slots. The client router keeps the page it
 * drew, and on Back, and for the tab's own link after Publish, draws it again
 * without asking the server, as it was before the organizer's latest changes
 * (#1509). A tab that finds its page in here starts from what the last one
 * showed instead.
 */
const lastShown = new WeakMap<
  BuildSlot[],
  { state: RefObject<BuildState>; settings: RefObject<SignupSettings> }
>();

/**
 * For each signup whose Build tab was left with saves on their way, what
 * settles once those have. The next tab waits for it before it asks what the
 * server has now, whichever way the organizer comes back. It's kept out here,
 * by signup, because the signup's layout goes when they leave the signup, and
 * because they can come back to another page of it than the one they left. By
 * the tab's own link that's a page just read, maybe before such a save reached
 * the server, so a signup in here is always read again.
 */
const leftSaving = new Map<string, Promise<unknown>>();

export function useBuildState(
  signupId: string,
  initialFields: SlotFieldDefinition[],
  initialSlots: BuildSlot[],
  initialSettings: SignupSettings,
  initialMeta: { title: string; description: string },
  /** Called each time the saves under way have all been answered, saved or refused. */
  onSavesAnswered?: () => void,
) {
  // What the last tab showed of this same page, if there was one. Only the
  // first render reads it.
  const [before] = useState(() => lastShown.get(initialSlots));
  const [state, dispatch] = useReducer(buildReducer, undefined, () => ({
    ...(before
      ? before.state.current
      : readingFrom(initialFields, initialSlots, initialSettings, initialMeta)),
    saveStatus: IDLE,
  }));

  // Each change to a field, or to which field holds the reminder, that is sent
  // and not answered yet, oldest first (#1490). They show at once, laid over
  // `state` in what the hook returns, while `state` keeps the fields the
  // server last answered with. So taking a refused change off this list is all
  // it takes to put its field back, the answer to one save leaves a later one
  // showing, and what is worked out from `state` (what a slot save sends,
  // `mirrorFieldChange`, `slotMoved`) never runs ahead of the server.
  const [unanswered, setUnanswered] = useState<BuildAction[]>([]);

  // Per-slot debounce entries: key = `${rowId}:${fieldRef}` or `${rowId}:capacity`
  type DebounceEntry = { timeoutId: ReturnType<typeof setTimeout>; saveFn: () => Promise<void> };
  const timersRef = useRef<Map<string, DebounceEntry>>(new Map());
  // The state as of the last change made here, which saves read when they
  // are sent. Each render catches it up, and `apply` keeps it current before
  // then, so a save sent before the next render still sends the newest values.
  const stateRef = useRef(state);
  stateRef.current = state;
  // This tab's view of the settings, which the group-by and reminder controls
  // are derived from. It falls behind when another tab or an AI assistant
  // changes a setting, so it is never sent back whole, which would undo that
  // change (#314): saves send only the keys they change, the server merges
  // them, and the settings it returns replace this copy.
  const settingsRef = useRef<SignupSettings>(before ? before.settings.current : initialSettings);
  // The last settings save queued, which the next one waits for (see
  // saveSettings). Each save settles whether it failed or not, so one failure
  // never holds up the saves behind it.
  const settingsSaveRef = useRef<Promise<void>>(Promise.resolve());
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Every save under way (see track), which flushPendingSaves waits for, and
  // how many have failed since the page opened, which it compares.
  const inFlightRef = useRef<Set<Promise<unknown>>>(new Set());
  const failuresRef = useRef(0);
  // Field saves under way, which every slot write and a change to the
  // reminder wait for (see afterFieldSaves).
  const fieldSavesRef = useRef<Set<Promise<void>>>(new Set());
  // Each slot's last save, values or Spots, settled either way, which its
  // next one waits for (see afterRowSaves) (#1271, #1307), and what releases
  // each save still waiting. The page going away releases them all, so they
  // go at once.
  const rowSavesRef = useRef<Map<string, Promise<void>>>(new Map());
  const queuedSavesRef = useRef<Set<() => void>>(new Set());
  // True while the page-leave handler sends what's waiting, so those saves
  // go at once rather than queue behind one in flight.
  const leavingRef = useRef(false);
  // Each row's values as the server last accepted them, which a refused cell
  // edit is put back to (#514). Rows the server sends (the first load, a new
  // slot, a refetch) and every values save that succeeds keep it current.
  const [savedValues] = useState(() => new Map(state.rows.map((r) => [r.id, r.values])));
  // Each row's capacity as the server last accepted it, which a refused Spots
  // change is put back to (#1177). Kept current the same way as savedValues.
  const [savedCapacity] = useState(() => new Map(state.rows.map((r) => [r.id, r.capacity])));
  // The Spots numbers the server refused as below the spots already taken,
  // by row: the count it gave (`details.taken`), which that slot's editor
  // words beside its Spots box rather than the rail (#1281). A row's entry
  // goes once the organizer changes Spots again.
  const [capacityRefusals, setCapacityRefusals] = useState<
    Readonly<Record<string, number | undefined>>
  >({});
  const setCapacityRefusal = (rowId: string, taken?: number) =>
    setCapacityRefusals((current) =>
      current[rowId] === taken ? current : { ...current, [rowId]: taken },
    );
  // The field refs of each row's values changed here and not saved yet, which
  // are all a save of the row sends.
  const [changedRefs] = useState(() => new Map<string, Set<string>>());
  // What the server said to each row's last values save, if it refused it,
  // for a save it had taken the changes from (see saveRowValues).
  const [refusedValues] = useState(() => new Map<string, unknown>());
  // The tab's own element, for its component to set: `watchUse` looks in it for
  // whatever the organizer is in the middle of.
  const sheetRef = useRef<HTMLDivElement>(null);
  // How many changes have been made here, saved yet or not, which tells a
  // fresh reading that has all of them from one read before the last.
  const changesRef = useRef(0);
  // The spots taken as a fresh reading counted them, until the page is read
  // again, which brings newer counts.
  const [counted, setCounted] = useState<Pick<BuildTabReading, 'taken' | 'held'> | null>(null);
  useEffect(() => {
    lastShown.set(initialSlots, { state: stateRef, settings: settingsRef });
    setCounted(null);
  }, [initialSlots]);
  // Each slot's values as the page or a fresh reading had them, which
  // `slotMoved` compares the saved ones with.
  const [loadedValues] = useState(() => new Map(savedValues));

  /**
   * Mirrors what the field services do to settings on a field change: the
   * reminder anchor moves to the first date field once its own is gone (or
   * appears with the first date field), and a deleted field leaves the
   * group-by. Same pure rule as the server (src/lib/reminder-fields.ts), so
   * the copy here moves the way the server's did. A field response carries no
   * settings, though, so a change made elsewhere since the last settings save
   * is not picked up here. Without it the controls would go on showing a
   * group-by or reminder field the server has already dropped or moved.
   */
  function mirrorFieldChange(fields: BuildField[]) {
    const current = settingsRef.current;
    const anchor = resolveAnchorRef(current, anchorFields(fields));
    const groupBy = current.groupByFieldRefs.filter((ref) => fields.some((f) => f.ref === ref));
    const { reminderFromFieldRef: _stale, ...rest } = current;
    settingsRef.current =
      anchor === null
        ? { ...rest, groupByFieldRefs: groupBy }
        : { ...rest, groupByFieldRefs: groupBy, reminderFromFieldRef: anchor };
    const groupRef = groupBy[0] ?? null;
    if (groupRef !== stateRef.current.groupByFieldRef) {
      dispatch({ type: 'SET_GROUP_BY', ref: groupRef });
    }
    const reminderRef = reminderFieldFrom(settingsRef.current);
    if (reminderRef !== stateRef.current.reminderFieldRef) {
      dispatch({ type: 'SET_REMINDER_FIELD', ref: reminderRef });
    }
  }

  /** Dispatches `action` and applies it to `stateRef` too, for a save sent before the next render. */
  function apply(action: BuildAction) {
    dispatch(action);
    stateRef.current = buildReducer(stateRef.current, action);
  }

  /** Shows `change` until `save`, which sends it, has settled. Returns `save`. */
  function showUntilSettled(change: BuildAction, save: Promise<void>): Promise<void> {
    setUnanswered((changes) => [...changes, change]);
    void save.then(() => setUnanswered((changes) => changes.filter((c) => c !== change)));
    return save;
  }

  /**
   * Makes `next`, the settings a save returned, this tab's settings, and
   * points the group-by and reminder controls at them.
   */
  function showSettings(next: SignupSettings) {
    settingsRef.current = next;
    dispatch({ type: 'SET_GROUP_BY', ref: next.groupByFieldRefs[0] ?? null });
    dispatch({ type: 'SET_REMINDER_FIELD', ref: reminderFieldFrom(next) });
  }

  // ---------------------------------------------------------------------------
  // Save status helpers
  // ---------------------------------------------------------------------------

  /** Cancels the pending "Saved" → idle timer, if any. */
  function clearSavedTimer() {
    if (savedTimerRef.current !== null) {
      clearTimeout(savedTimerRef.current);
      savedTimerRef.current = null;
    }
  }

  function markSaving() {
    changesRef.current += 1;
    // Cancel any pending "saved → idle" timer so a stale fire-and-forget
    // doesn't demote an in-flight save back to idle.
    clearSavedTimer();
    dispatch({ type: 'SET_SAVE_STATUS', status: SAVING });
  }

  /**
   * Shows "Saved", unless an edit is still waiting out its debounce: the rail
   * went to "Saving…" when that edit was made, and stays there until it is sent.
   */
  function markSaved() {
    if (timersRef.current.size > 0) return;
    dispatch({ type: 'SET_SAVE_STATUS', status: SAVED });
    clearSavedTimer();
    savedTimerRef.current = setTimeout(
      () => dispatch({ type: 'SET_SAVE_STATUS', status: IDLE }),
      SAVED_CLEAR_MS,
    );
  }

  function markError(err: SaveError) {
    clearSavedTimer();
    dispatch({ type: 'SET_SAVE_STATUS', status: { kind: 'error', ...err } });
  }

  /**
   * Adds `save` to the saves in flight until it settles, counting it if it fails, and returns it.
   * The last of them to settle is when what's stored is worth reading again.
   */
  function track<T>(save: Promise<T>): Promise<T> {
    const inFlight = inFlightRef.current;
    const answered = () => {
      inFlight.delete(save);
      if (inFlight.size === 0) onSavesAnswered?.();
    };
    inFlight.add(save);
    save.then(answered, () => {
      failuresRef.current += 1;
      answered();
    });
    return save;
  }

  /**
   * Clears the rail after a refusal shown somewhere else, unless an edit is
   * still waiting out its debounce (the rail stays on "Saving…" for it).
   */
  function markQuiet() {
    if (timersRef.current.size > 0) return;
    clearSavedTimer();
    dispatch({ type: 'SET_SAVE_STATUS', status: IDLE });
  }

  /**
   * Shows "Saving…" while `save` runs, then "Saved" or the error it threw,
   * except an error `shownElsewhere` says is worded beside what it refused:
   * the rail then goes quiet rather than say it a second time.
   */
  async function withSave(
    save: () => Promise<void>,
    shownElsewhere?: (error: SaveError) => boolean,
  ): Promise<void> {
    markSaving();
    try {
      await track(save());
      markSaved();
    } catch (e) {
      const error = asErr(e);
      if (shownElsewhere?.(error)) markQuiet();
      else markError(error);
    }
  }

  /**
   * Shows `next` straight away and runs `save`. A failed save may have left
   * the server with part of the move or none of it, so the list then shows
   * what `reload` fetches, or `previous` when that fails too.
   */
  async function saveMove<T>(
    previous: T[],
    next: T[],
    show: (items: T[]) => void,
    save: () => Promise<void>,
    reload: () => Promise<T[]>,
  ): Promise<void> {
    show(next);
    markSaving();
    try {
      await track(save());
      markSaved();
      return;
    } catch (e) {
      const failure = asErr(e);
      try {
        show(await reload());
      } catch {
        show(previous);
      }
      markError(failure);
    }
  }

  // ---------------------------------------------------------------------------
  // Fresh readings
  // ---------------------------------------------------------------------------

  /** Whether no edit is waiting to save and no save is on its way. */
  const nothingToSave = () => timersRef.current.size + inFlightRef.current.size === 0;

  /**
   * Takes in what the server has now, for a tab drawn from the router's memory,
   * which lacks anything changed elsewhere since, and for one opened after
   * saves were left on their way (`leftSaving`). One rule says when: **a
   * reading is asked for, and shown, only while the tab is at rest.** That is
   * while no edit is waiting to save, no save is on its way, and the organizer
   * isn't in the middle of anything on the tab (`watchUse` lists every way they
   * can be). One that lands at any other time, or that was asked for before a
   * change made here, is dropped whatever it would change, and another is asked
   * for once the tab is at rest again. The tab looks for that itself every
   * `LOOK_AGAIN_MS`: too many things end with nothing to listen for, such as a
   * menu that closes or a box that goes away with the focus in it.
   *
   * A reading that can't be fetched leaves the tab as it is, which is why it
   * isn't `router.refresh()`: with no connection that leaves the page for the
   * browser's error page.
   */
  async function catchUp(gone: AbortSignal): Promise<void> {
    const inUse = watchUse(sheetRef, gone);
    const atRest = () => nothingToSave() && !inUse();
    await leftSaving.get(signupId);
    while (!gone.aborted) {
      if (atRest()) {
        const changes = changesRef.current;
        let fresh: BuildTabReading;
        let reading: Reading;
        try {
          fresh = await sendForData('GET', `/api/signups/${signupId}/build`);
          reading = readingFrom(fresh.fields, fresh.slots, fresh.settings, fresh);
        } catch {
          return;
        }
        if (!gone.aborted && changes === changesRef.current && atRest()) {
          for (const row of reading.rows) {
            // A slot moved here since the tab opened goes on saying so.
            if (!slotMoved(row.id)) loadedValues.set(row.id, row.values);
            rememberSaved(row);
          }
          settingsRef.current = fresh.settings;
          lastCommittedTitleRef.current = fresh.title;
          // At once, so that nothing can begin between the look and the change.
          flushSync(() => {
            setCounted(fresh);
            apply({ type: 'SHOW_READING', reading });
          });
          return;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, LOOK_AGAIN_MS));
    }
  }

  // Once, as the tab opens, and as it goes, when every edit still waiting out
  // its debounce is sent. Through a ref, since each render makes these
  // functions anew and they work from refs whichever it was.
  const openRef = useRef(() => {
    const gone = new AbortController();
    if (before || leftSaving.has(signupId)) void catchUp(gone.signal);
    return () => {
      gone.abort();
      clearSavedTimer();
      if (nothingToSave()) return;
      leftSaving.set(signupId, Promise.all([leftSaving.get(signupId), flushPendingSaves()]));
    };
  });
  useEffect(() => openRef.current(), []);

  // ---------------------------------------------------------------------------
  // Field mutations
  // ---------------------------------------------------------------------------

  const fieldsUrl = `/api/signups/${signupId}/fields`;
  const showFields = (fields: BuildField[]) => dispatch({ type: 'SET_FIELDS', fields });

  /**
   * Adds a field. `afterwards` sends something about it in the same save, so a
   * refusal of that shows on the rail too, with the field added all the same.
   */
  const addField = (
    name: string,
    config: SlotFieldConfig,
    afterwards?: (field: BuildField) => Promise<Response | undefined>,
  ): Promise<void> =>
    withSave(async () => {
      const created = await sendForData<SlotFieldDefinition>('POST', fieldsUrl, {
        ref: toFieldRef(
          name,
          stateRef.current.fields.map((f) => f.ref),
        ),
        label: name,
        fieldType: config.fieldType,
        config,
      });
      const field = toBuildFields([created])[0]!;
      dispatch({ type: 'APPEND_FIELD', field });
      mirrorFieldChange([...stateRef.current.fields, field]);
      const res = await afterwards?.(field);
      if (res && !res.ok) throw await parseErrorEnvelope(res);
    });

  /** Saves `patch`, which shows straight away and goes back if the server refuses it. */
  const updateField = (fieldId: string, patch: FieldPatch): Promise<void> => {
    const save = withSave(async () => {
      // JSON leaves out what the patch doesn't name.
      const saved = await sendForData<SlotFieldDefinition>('PATCH', `${fieldsUrl}/${fieldId}`, {
        label: patch.name,
        fieldType: patch.config?.fieldType,
        config: patch.config,
      });
      const updated = toBuildFields([saved])[0]!;
      // A slot's save waiting on this one reads the field's type from stateRef.
      apply({ type: 'REPLACE_FIELD', field: updated });
      mirrorFieldChange(stateRef.current.fields);
    });
    const saves = fieldSavesRef.current;
    saves.add(save);
    void save.then(() => saves.delete(save));
    return showUntilSettled({ type: 'REPLACE_FIELD', field: { ...patch, id: fieldId } }, save);
  };

  /**
   * Waits for the field saves under way. A list choice added in the picker
   * is on the slot at once (#656), so the slot's save waits here for the
   * choice to reach the field: the server refuses a value not in `choices`.
   * Returns nothing, and so goes on in the same tick, when none is under way.
   */
  function afterFieldSaves(): Promise<unknown> | undefined {
    const saves = fieldSavesRef.current;
    return saves.size > 0 ? Promise.allSettled([...saves]) : undefined;
  }

  const deleteField = async (fieldId: string): Promise<void> => {
    const field = stateRef.current.fields.find((f) => f.id === fieldId);
    if (!field) return;
    await withSave(async () => {
      await send('DELETE', `${fieldsUrl}/${fieldId}`);
      dispatch({ type: 'DELETE_FIELD', fieldId, fieldRef: field.ref });
      mirrorFieldChange(stateRef.current.fields.filter((f) => f.id !== fieldId));
    });
  };

  /**
   * Moves a field to `toIdx`. The whole order goes in one request, which the
   * server applies in one transaction or not at all; a list made stale by
   * another window is refused, and the refetch shows the order it holds.
   */
  const moveField = async (fieldId: string, toIdx: number): Promise<void> => {
    const previous = stateRef.current.fields;
    const next = moveItem(
      previous,
      previous.findIndex((f) => f.id === fieldId),
      toIdx,
    );
    if (!next) return;
    await saveMove(
      previous,
      next,
      showFields,
      // A list another window changed since is refused as `field_ids_mismatch`.
      async () => {
        await send('PUT', `${fieldsUrl}/order`, { fieldIds: next.map((f) => f.id) });
      },
      async () => toBuildFields(await sendForData<SlotFieldDefinition[]>('GET', fieldsUrl)),
    );
  };

  // ---------------------------------------------------------------------------
  // Row mutations
  // ---------------------------------------------------------------------------

  const slotsUrl = `/api/signups/${signupId}/slots`;

  /** Records `row`'s values and capacity as the ones the server last accepted. */
  function rememberSaved(row: BuildRow) {
    savedValues.set(row.id, row.values);
    savedCapacity.set(row.id, row.capacity);
  }

  /** Adds a slot, and resolves to its id, or null when the server refused it. */
  const addRow = async (seed?: { values?: Record<string, unknown> }): Promise<string | null> => {
    let added: string | null = null;
    await withSave(async () => {
      await afterFieldSaves();
      const slot = await sendForData<BuildSlot>('POST', slotsUrl, {
        values: toTypedValues(stateRef.current.fields, seed?.values ?? {}),
        capacity: 1,
      });
      const row = toBuildRow(slot);
      rememberSaved(row);
      dispatch({ type: 'OPTIMISTIC_ADD_ROW', row });
      added = row.id;
    });
    return added;
  };

  /**
   * Adds a copy of the row straight after it (#557), where the organizer
   * looks for it, rather than at the end. Resolves to the copy's id, or null
   * when nothing was added.
   */
  const duplicateRow = async (rowId: string): Promise<string | null> => {
    const rows = stateRef.current.rows;
    const at = rows.findIndex((r) => r.id === rowId);
    const source = rows[at];
    if (!source) return null;
    const next = rows[at + 1];
    let copyId: string | null = null;
    await withSave(async () => {
      await afterFieldSaves();
      // Capacity falls back to 1 when the source was uncapped — the grid uses
      // null to mean "no limit", but new slots ship with capacity 1 to stay
      // safe and consistent with addRow.
      const [slot] = await sendForData<BuildSlot[]>('POST', `${slotsUrl}/bulk`, {
        rows: [
          {
            values: toTypedValues(stateRef.current.fields, { ...source.values }),
            capacity: source.capacity ?? 1,
          },
        ],
        ...(next ? { beforeSlotId: next.id } : {}),
      });
      if (!slot) return;
      const row = toBuildRow(slot);
      rememberSaved(row);
      dispatch({ type: 'INSERT_ROW_AFTER', afterRowId: rowId, row });
      copyId = row.id;
    });
    return copyId;
  };

  /**
   * Deletes a slot, and resolves to whether the server deleted it. Forces:
   * the server refuses a slot people hold without it, but here the open
   * slot's note has said what deleting does, and a closed row's trash icon is
   * disabled while anyone holds a spot (WysiwygSlot).
   */
  const deleteRow = async (rowId: string): Promise<boolean> => {
    let deleted = false;
    await withSave(async () => {
      await send('DELETE', `/api/slots/${rowId}?force=true`);
      apply({ type: 'OPTIMISTIC_REMOVE_ROW', rowId });
      deleted = true;
    });
    return deleted;
  };

  /**
   * Moves the row at `fromIdx` to `toIdx` and, for a drop into another group,
   * gives it that group's value for `group.fieldRef`, as one change (#483).
   * The order goes in one request, which the server applies in one
   * transaction or not at all; if another tab or an AI assistant added or
   * removed a slot meanwhile, it is refused as stale, the refetch shows the
   * slots as they are, and the organizer can drag again. A group value is
   * saved before the order, so a refused order still leaves the row in the
   * group it was dropped into.
   */
  const moveRow = async (
    fromIdx: number,
    toIdx: number,
    group?: { fieldRef: string; value: string },
  ): Promise<void> => {
    const previous = stateRef.current.rows;
    const row = previous[fromIdx];
    if (!row) return;
    const edited = group
      ? previous.map((r) =>
          r === row ? { ...r, values: { ...r.values, [group.fieldRef]: group.value } } : r,
        )
      : previous;
    const reordered = moveItem(edited, fromIdx, toIdx);
    if (!group && !reordered) return;
    await saveMove(
      previous,
      reordered ?? edited,
      (rows) => apply({ type: 'SET_ROWS', rows }),
      async () => {
        if (group) {
          noteChanged(row.id, group.fieldRef);
          await saveRowValues(row.id);
        }
        if (!reordered) return;
        // A list another tab changed since is refused as `slot_ids_mismatch`.
        await send('PUT', `${slotsUrl}/order`, { slotIds: reordered.map((r) => r.id) });
      },
      async () => {
        const rows = (await sendForData<BuildSlot[]>('GET', slotsUrl)).map(toBuildRow);
        rows.forEach(rememberSaved);
        return rows;
      },
    );
  };

  // ---------------------------------------------------------------------------
  // Cell / capacity debounced saves
  // ---------------------------------------------------------------------------

  /**
   * Runs `save` once the slot's last save, values or Spots, has settled, so
   * a slot's saves land in the order they were made (#1271, #1307). As the
   * page goes away a save can't wait, so it goes at once.
   */
  function afterRowSaves(rowId: string, save: () => Promise<void>): Promise<void> {
    const saves = rowSavesRef.current;
    const queued = queuedSavesRef.current;
    const previous = leavingRef.current ? undefined : saves.get(rowId);
    const run = (async () => {
      if (previous) {
        await new Promise<void>((resolve) => {
          queued.add(resolve);
          void previous.then(() => {
            queued.delete(resolve);
            resolve();
          });
        });
      }
      await save();
    })();
    saves.set(
      rowId,
      run.catch(() => {}),
    );
    return run;
  }

  /** Notes that a slot's value for `fieldRef` has changed here, for its next save to send. */
  function noteChanged(rowId: string, fieldRef: string) {
    const refs = changedRefs.get(rowId);
    if (refs) refs.add(fieldRef);
    else changedRefs.set(rowId, new Set([fieldRef]));
  }

  /** Shows a slot's new value at once, and notes it for the slot's next save. */
  function showEdit(rowId: string, fieldRef: string, value: string) {
    noteChanged(rowId, fieldRef);
    apply({ type: 'OPTIMISTIC_EDIT_CELL', rowId, fieldRef, value });
  }

  /**
   * PATCHes the slot's values that were changed here and haven't saved, as
   * they are when the request goes. The server merges them into the slot's,
   * so a value the tab holds an old copy of is never written back over a
   * newer one (#1509). Each save waits its turn (`afterRowSaves`) and then
   * reads the row afresh, so the newest values are always the last to land.
   * Sends nothing for a slot deleted in the meantime, or when the save before
   * it took the change with it, and then it ends as that one did: "Saved"
   * would cover up its refusal.
   *
   * Values the server refuses go back to the last that saved, so one bad
   * value can't block every later save of the row or stay on screen as if it
   * had saved. A cell the organizer has edited again since, whether typed or
   * still waiting to save, keeps the newer value.
   */
  function saveRowValues(rowId: string): Promise<void> {
    return afterRowSaves(rowId, async () => {
      const waiting = afterFieldSaves();
      if (waiting) await waiting;
      const values = () => stateRef.current.rows.find((r) => r.id === rowId)?.values ?? {};
      const refs = changedRefs.get(rowId) ?? new Set();
      // A deleted field's value has left the row, and has nothing to send.
      const sent = Object.fromEntries(Object.entries(values()).filter(([ref]) => refs.has(ref)));
      if (Object.keys(sent).length === 0) {
        if (refusedValues.has(rowId)) throw refusedValues.get(rowId);
        return;
      }
      try {
        await send(
          'PATCH',
          `/api/slots/${rowId}`,
          { values: toTypedValues(stateRef.current.fields, sent) },
          { keepalive: true },
        );
        savedValues.set(rowId, { ...savedValues.get(rowId), ...sent });
        refusedValues.delete(rowId);
      } catch (e) {
        refusedValues.set(rowId, e);
        throw e;
      } finally {
        for (const [ref, value] of Object.entries(sent)) {
          if (values()[ref] !== value || timersRef.current.has(`${rowId}:${ref}`)) continue;
          refs.delete(ref);
          const saved = savedValues.get(rowId)?.[ref] ?? '';
          if (saved !== value) {
            apply({ type: 'OPTIMISTIC_EDIT_CELL', rowId, fieldRef: ref, value: saved });
          }
        }
      }
    });
  }

  /**
   * Waits `DEBOUNCE_MS` for more edits to `key`, then runs `saveFn`. The rail
   * says "Saving…" from now, not from when the request goes, so a reload in
   * the wait never sees "Saved" over an edit that hasn't been sent.
   */
  function flushTimer(key: string, saveFn: () => Promise<void>) {
    markSaving();
    const timers = timersRef.current;
    const existing = timers.get(key);
    if (existing !== undefined) clearTimeout(existing.timeoutId);
    const timeoutId = setTimeout(() => {
      timers.delete(key);
      void saveFn();
    }, DEBOUNCE_MS);
    timers.set(key, { timeoutId, saveFn });
  }

  const editCell = (rowId: string, fieldRef: string, value: string): void => {
    showEdit(rowId, fieldRef, value);
    flushTimer(`${rowId}:${fieldRef}`, async () => {
      if (!stateRef.current.rows.some((r) => r.id === rowId)) {
        // Deleted while the edit waited: nothing left to save.
        markSaved();
        return;
      }
      await withSave(() => saveRowValues(rowId));
    });
  };

  /**
   * Sets `fieldRef` to `value` on every row in `rowIds` (a group header's
   * rows) and saves each one now, not after the cell debounce: a header only
   * calls this once the organizer has finished choosing. A row the server
   * refuses goes back to the value it had. Resolves to whether every row saved.
   */
  const renameGroup = async (
    fieldRef: string,
    rowIds: string[],
    value: string,
  ): Promise<boolean> => {
    const rows = stateRef.current.rows.filter((r) => rowIds.includes(r.id));
    for (const r of rows) showEdit(r.id, fieldRef, value);
    markSaving();
    // Each tracked by itself: one refusal doesn't end the wait for the rest.
    const saves = rows.map((r) => track(saveRowValues(r.id)));
    const results = await Promise.allSettled(saves);
    const refused = results.find((result) => result.status === 'rejected');
    if (refused) {
      markError(asErr(refused.reason));
      return false;
    }
    markSaved();
    return true;
  };

  /**
   * Shows the new number at once and saves it after the debounce, once the
   * slot's last save has settled (`afterRowSaves`), so the newest number is
   * the last to land (#1307). A number the server refuses (below the spots
   * already taken) goes back to the last one that saved, unless the organizer
   * has changed Spots again since. The slot keeps the refusal's count (`capacityRefusal`) until Spots changes
   * again and says why there, so the rail goes quiet rather than say it too.
   */
  const setCapacity = (rowId: string, capacity: number | null): void => {
    const key = `${rowId}:capacity`;
    dispatch({ type: 'OPTIMISTIC_SET_CAPACITY', rowId, capacity });
    setCapacityRefusal(rowId);
    flushTimer(key, () =>
      withSave(
        () =>
          afterRowSaves(rowId, async () => {
            try {
              await send('PATCH', `/api/slots/${rowId}`, { capacity }, { keepalive: true });
              savedCapacity.set(rowId, capacity);
            } catch (e) {
              const shown = stateRef.current.rows.find((r) => r.id === rowId)?.capacity;
              if (shown === capacity && !timersRef.current.has(key)) {
                apply({
                  type: 'OPTIMISTIC_SET_CAPACITY',
                  rowId,
                  capacity: savedCapacity.get(rowId) ?? null,
                });
                const taken = takenFromRefusal(asErr(e).details);
                if (taken !== undefined) setCapacityRefusal(rowId, taken);
              }
              throw e;
            }
          }),
        ({ details }) => takenFromRefusal(details) !== undefined,
      ),
    );
  };

  /**
   * Sends every edit still waiting out its debounce now, and resolves once no
   * save is waiting or in flight, including one a save sets off as it ends
   * (adding a list choice, then the cell that uses it), so the server holds
   * everything the organizer has done (Publish checks what it holds).
   * Resolves to whether every save since it began succeeded; a failed one
   * shows its own error. It works after unmount too, on the saves the tab
   * sent as it went.
   */
  const flushPendingSaves = async (): Promise<boolean> => {
    const failures = failuresRef.current;
    for (;;) {
      const timers = timersRef.current;
      const pending = [...timers.values()];
      timers.clear();
      const saves = [
        ...pending.map(({ timeoutId, saveFn }) => {
          clearTimeout(timeoutId);
          return saveFn();
        }),
        ...inFlightRef.current,
      ];
      if (saves.length === 0) return failuresRef.current === failures;
      await Promise.allSettled(saves);
    }
  };

  // A reload, a closed tab or leaving the site doesn't unmount React, so what
  // `openRef` does as the tab goes never happens then: send what's waiting as
  // the page goes away. Every slot save it sends, or that was already waiting
  // behind one in flight, goes now: a save still waiting once the page has gone
  // is never sent, and the browser dropping the one in flight would roll back
  // the values it would send.
  usePageLeave(() => {
    leavingRef.current = true;
    void flushPendingSaves();
    leavingRef.current = false;
    const queued = queuedSavesRef.current;
    for (const release of queued) release();
    queued.clear();
  });

  // ---------------------------------------------------------------------------
  // Signup title, description and settings
  // ---------------------------------------------------------------------------

  const touchedMetaRef = useRef<Set<'title' | 'description'>>(new Set());
  // The last title the server accepted. Used to revert the optimistic state
  // when an edit would fail server validation (clearing the title), so the
  // input doesn't strand on a value the server never accepted. A description
  // can't fail: it has no minimum and is cut to its maximum before sending.
  const lastCommittedTitleRef = useRef(state.title);

  const updateSignupMeta = (patch: { title?: string; description?: string }): void => {
    // Track which keys have been touched across consecutive calls so the
    // debounced PATCH carries every field the user edited in the burst —
    // not just whichever one was passed in the final call.
    if (patch.title !== undefined) touchedMetaRef.current.add('title');
    if (patch.description !== undefined) touchedMetaRef.current.add('description');
    // The save reads stateRef, which only catches up on the next render. An
    // Editable committing on pagehide is followed at once by the flush, with
    // no render between, so apply the patch here too or the flush sends the
    // old value (#699).
    apply({ type: 'OPTIMISTIC_UPDATE_META', patch });
    flushTimer('signup-meta', async () => {
      const touched = Array.from(touchedMetaRef.current);
      touchedMetaRef.current = new Set();
      const body: Record<string, string> = {};
      const revert: { title?: string } = {};
      let titleTooShort = false;
      for (const key of touched) {
        const text = stateRef.current[key].trim();
        if (key === 'description') {
          body[key] = text.slice(0, DESCRIPTION_MAX_LENGTH);
        } else if (text.length >= TITLE_MIN_LENGTH) {
          body[key] = text.slice(0, TITLE_MAX_LENGTH);
        } else {
          // The server would refuse it, so show the last title it took, and why.
          revert.title = lastCommittedTitleRef.current;
          titleTooShort = true;
        }
      }
      if (Object.keys(revert).length > 0) {
        // On stateRef too: when it's the tab's going that sends this, there's
        // no render to catch it up, and the next tab opens as this one ended.
        apply({ type: 'OPTIMISTIC_UPDATE_META', patch: revert });
      }
      if (Object.keys(body).length === 0) {
        if (titleTooShort) markError(TITLE_TOO_SHORT);
        else markSaved();
        return;
      }
      await withSave(async () => {
        await send('PATCH', `/api/signups/${signupId}`, body, { keepalive: true });
        if (body['title'] !== undefined) lastCommittedTitleRef.current = body['title'];
        // Description saved but title was rejected client-side — surface
        // the validation message anyway so the user gets the feedback.
        if (titleTooShort) throw TITLE_TOO_SHORT;
      });
    });
  };

  /**
   * PATCHes `changed`, only the settings a control changed, and shows the
   * settings the server returns. Saves run one at a time, in the order they
   * were made: each response replaces both the group-by and the reminder
   * control, so with two in flight a slow earlier one could land last and put
   * its older snapshot back, and the server could apply them in either order.
   * `first` is anything else to wait for once its turn comes.
   */
  const saveSettings = (changed: Partial<SignupSettings>, first?: () => unknown): Promise<void> => {
    markSaving();
    // withSave marks the rail saving again: the save this one waited for may
    // have marked it saved already. Tracked from now, not from when it is
    // sent, so a flush also waits for a save still queued behind another.
    const save = track(
      settingsSaveRef.current.then(first).then(() =>
        withSave(async () => {
          const res = await send('PATCH', `/api/signups/${signupId}`, { settings: changed });
          const next = (await savedSettings(res)) ?? { ...settingsRef.current, ...changed };
          await catchUpOnFields(next);
          showSettings(next);
        }),
      ),
    );
    settingsSaveRef.current = save;
    return save;
  };

  /**
   * Fetches the field list when `next` names a field this tab hasn't loaded,
   * which happens when another tab or an AI assistant added a field and
   * pointed a setting at it (#398). Without it no field would show the
   * reminder bell and every date field's reminder box would be blocked by a
   * field the tab can't name. The save itself has already succeeded, so a
   * failed fetch leaves the list as it was rather than reporting an error.
   */
  async function catchUpOnFields(next: SignupSettings): Promise<void> {
    const named = [
      ...next.groupByFieldRefs,
      ...(next.reminderFromFieldRef ? [next.reminderFromFieldRef] : []),
    ];
    const loaded = new Set(stateRef.current.fields.map((f) => f.ref));
    if (named.every((ref) => loaded.has(ref))) return;
    try {
      showFields(toBuildFields(await sendForData<SlotFieldDefinition[]>('GET', fieldsUrl)));
    } catch {
      // Keep the list the tab has; a reload catches it up.
    }
  }

  const setGroupBy = (ref: string | null): Promise<void> =>
    saveSettings({ groupByFieldRefs: ref ? [ref] : [] });

  /**
   * Makes `ref` the reminder field, or switches reminders off with null.
   * Off sends only the switch, so the server keeps the current
   * `reminderFromFieldRef`: it still anchors every slot's instant (calendar
   * links, date order), only the switch flips. It shows straight away and
   * goes back if refused, but is sent after the field saves under way: the
   * server checks that `ref` is a date field, so a new type for it has to
   * land first.
   */
  const setReminderField = (ref: string | null): Promise<void> =>
    showUntilSettled(
      { type: 'SET_REMINDER_FIELD', ref },
      saveSettings(
        ref ? { sendReminders: true, reminderFromFieldRef: ref } : { sendReminders: false },
        afterFieldSaves,
      ),
    );

  /**
   * Whether a save here has moved the slot since the page or a fresh reading
   * loaded it, so the people holding it are to be emailed: reminders are on,
   * and the instant the server builds `slot_at` from (`slotInstantOf`) differs
   * between the values loaded and the ones the server last accepted, and is
   * still ahead. The worker emails nobody for a slot moved back to where it
   * was, or into the past (src/jobs/notify-rules.ts). Read from what has
   * saved, not from what is typed, so it never runs ahead of the server;
   * every save that changes it dispatches its "Saved", which renders it.
   */
  const slotMoved = (rowId: string): boolean => {
    // Not `state`, which is an old render's by the time `catchUp` asks.
    const { reminderFieldRef: dateRef, fields: shown } = stateRef.current;
    const loaded = loadedValues.get(rowId);
    const saved = savedValues.get(rowId);
    if (!dateRef || !loaded || !saved) return false;
    const fields = anchorFields(shown);
    const now = slotInstantOf(dateRef, fields, saved);
    return (
      now !== null &&
      now !== slotInstantOf(dateRef, fields, loaded) &&
      Date.parse(`${now}Z`) > Date.now()
    );
  };

  /**
   * How many spots the server said were taken when it last refused this
   * slot's Spots number, until the organizer changes Spots again; undefined
   * when no such refusal stands.
   */
  const capacityRefusal = (rowId: string): number | undefined => capacityRefusals[rowId];

  return {
    state: unanswered.reduce(buildReducer, state),
    /** The spots taken from a fresh reading, or null while the page's are the newest. */
    counted,
    sheetRef,
    slotMoved,
    capacityRefusal,
    addField,
    updateField,
    deleteField,
    moveField,
    addRow,
    duplicateRow,
    deleteRow,
    moveRow,
    editCell,
    renameGroup,
    setCapacity,
    setGroupBy,
    setReminderField,
    updateSignupMeta,
    flushPendingSaves,
  };
}
