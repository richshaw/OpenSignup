// @vitest-environment jsdom
import { useState } from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { getTestTranslator } from '@/i18n/testing/translator';
import { saveErrorMessage } from './save-error-message';
import { buildReducer, useBuildState as useTheHook } from './useBuildState';
import type { BuildState, BuildField, BuildRow, BuildSlot } from './useBuildState';
import type { SlotFieldDefinition } from '@/schemas/slot-fields';
import type { SignupSettings } from '@/schemas/signups';
import type { BuildTabReading } from '@/services/build-tab';

/** The Build tab's rail words a refusal with these, here in English. */
const english = {
  build: getTestTranslator('organizer.build'),
  errors: getTestTranslator('organizer.errors'),
};

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/**
 * The hook on a page and a signup of its own. It knows a page by its list of
 * slots, and opens one it has shown before as the tab that showed it left it.
 * It knows a signup by its id, and reads one left mid-save again, which the
 * test before may have done: `Object` makes the id a key like no other.
 */
function useBuildState(
  signupId: string,
  fields: SlotFieldDefinition[],
  slots: BuildSlot[],
  settings: SignupSettings,
  meta = { title: '', description: '' },
  onSavesAnswered?: () => void,
) {
  const [own] = useState(() => ({ id: Object(signupId) as string, slots: [...slots] }));
  return useTheHook(own.id, fields, own.slots, settings, meta, onSavesAnswered);
}

const makeField = (overrides: Partial<BuildField> = {}): BuildField => ({
  id: 'field-1',
  ref: 'name',
  name: 'Name',
  config: { fieldType: 'text', maxLength: 200 },
  sortOrder: 0,
  ...overrides,
});

const makeRow = (overrides: Partial<BuildRow> = {}): BuildRow => ({
  id: 'row-1',
  capacity: null,
  sortOrder: 0,
  values: {},
  ...overrides,
});

const makeState = (overrides: Partial<BuildState> = {}): BuildState => ({
  title: '',
  description: '',
  fields: [],
  rows: [],
  groupByFieldRef: null,
  reminderFieldRef: null,
  saveStatus: { kind: 'idle' },
  ...overrides,
});

// ---------------------------------------------------------------------------
// OPTIMISTIC_ADD_ROW
// ---------------------------------------------------------------------------

describe('buildReducer OPTIMISTIC_ADD_ROW', () => {
  it('appends the new row to the end of rows', () => {
    const row1 = makeRow({ id: 'r1' });
    const row2 = makeRow({ id: 'r2' });
    const state = makeState({ rows: [row1] });

    const next = buildReducer(state, { type: 'OPTIMISTIC_ADD_ROW', row: row2 });

    expect(next.rows).toHaveLength(2);
    expect(next.rows[1]).toEqual(row2);
  });

  it('does not mutate existing rows', () => {
    const row1 = makeRow({ id: 'r1' });
    const state = makeState({ rows: [row1] });

    const next = buildReducer(state, {
      type: 'OPTIMISTIC_ADD_ROW',
      row: makeRow({ id: 'r2' }),
    });

    expect(next.rows[0]).toEqual(row1);
  });
});

// ---------------------------------------------------------------------------
// INSERT_ROW_AFTER
// ---------------------------------------------------------------------------

describe('buildReducer INSERT_ROW_AFTER', () => {
  const rows = ['r1', 'r2', 'r3'].map((id, i) => makeRow({ id, sortOrder: i }));

  it('puts the row straight after the named row and renumbers from 0', () => {
    const next = buildReducer(makeState({ rows }), {
      type: 'INSERT_ROW_AFTER',
      afterRowId: 'r1',
      row: makeRow({ id: 'new', sortOrder: 99 }),
    });
    expect(next.rows.map((r) => r.id)).toEqual(['r1', 'new', 'r2', 'r3']);
    expect(next.rows.map((r) => r.sortOrder)).toEqual([0, 1, 2, 3]);
  });

  it('appends when the named row is gone', () => {
    const next = buildReducer(makeState({ rows }), {
      type: 'INSERT_ROW_AFTER',
      afterRowId: 'missing',
      row: makeRow({ id: 'new' }),
    });
    expect(next.rows.map((r) => r.id)).toEqual(['r1', 'r2', 'r3', 'new']);
  });
});

// ---------------------------------------------------------------------------
// OPTIMISTIC_REMOVE_ROW
// ---------------------------------------------------------------------------

describe('buildReducer OPTIMISTIC_REMOVE_ROW', () => {
  it('removes the correct row', () => {
    const row1 = makeRow({ id: 'r1' });
    const row2 = makeRow({ id: 'r2' });
    const state = makeState({ rows: [row1, row2] });

    const next = buildReducer(state, { type: 'OPTIMISTIC_REMOVE_ROW', rowId: 'r1' });

    expect(next.rows).toHaveLength(1);
    expect(next.rows[0]?.id).toBe('r2');
  });

  it('leaves other rows unchanged', () => {
    const row1 = makeRow({ id: 'r1', capacity: 5 });
    const row2 = makeRow({ id: 'r2', capacity: 10 });
    const state = makeState({ rows: [row1, row2] });

    const next = buildReducer(state, { type: 'OPTIMISTIC_REMOVE_ROW', rowId: 'r1' });

    expect(next.rows[0]).toEqual(row2);
  });

  it('returns empty rows when last row removed', () => {
    const row1 = makeRow({ id: 'r1' });
    const state = makeState({ rows: [row1] });

    const next = buildReducer(state, { type: 'OPTIMISTIC_REMOVE_ROW', rowId: 'r1' });

    expect(next.rows).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// OPTIMISTIC_EDIT_CELL
// ---------------------------------------------------------------------------

describe('buildReducer OPTIMISTIC_EDIT_CELL', () => {
  it('updates the correct cell value', () => {
    const row = makeRow({ id: 'r1', values: { name: 'Alice', date: '2026-01-01' } });
    const state = makeState({ rows: [row] });

    const next = buildReducer(state, {
      type: 'OPTIMISTIC_EDIT_CELL',
      rowId: 'r1',
      fieldRef: 'name',
      value: 'Bob',
    });

    expect(next.rows[0]?.values['name']).toBe('Bob');
    expect(next.rows[0]?.values['date']).toBe('2026-01-01');
  });

  it('does not mutate other rows', () => {
    const row1 = makeRow({ id: 'r1', values: { name: 'Alice' } });
    const row2 = makeRow({ id: 'r2', values: { name: 'Carol' } });
    const state = makeState({ rows: [row1, row2] });

    const next = buildReducer(state, {
      type: 'OPTIMISTIC_EDIT_CELL',
      rowId: 'r1',
      fieldRef: 'name',
      value: 'Bob',
    });

    expect(next.rows[1]?.values['name']).toBe('Carol');
  });

  it('adds a new field ref to existing values if not present', () => {
    const row = makeRow({ id: 'r1', values: { name: 'Alice' } });
    const state = makeState({ rows: [row] });

    const next = buildReducer(state, {
      type: 'OPTIMISTIC_EDIT_CELL',
      rowId: 'r1',
      fieldRef: 'role',
      value: 'Captain',
    });

    expect(next.rows[0]?.values['role']).toBe('Captain');
    expect(next.rows[0]?.values['name']).toBe('Alice');
  });
});

// ---------------------------------------------------------------------------
// OPTIMISTIC_SET_CAPACITY
// ---------------------------------------------------------------------------

describe('buildReducer OPTIMISTIC_SET_CAPACITY', () => {
  it('updates capacity for the correct row', () => {
    const row1 = makeRow({ id: 'r1', capacity: null });
    const row2 = makeRow({ id: 'r2', capacity: 5 });
    const state = makeState({ rows: [row1, row2] });

    const next = buildReducer(state, {
      type: 'OPTIMISTIC_SET_CAPACITY',
      rowId: 'r1',
      capacity: 10,
    });

    expect(next.rows[0]?.capacity).toBe(10);
    expect(next.rows[1]?.capacity).toBe(5);
  });

  it('sets capacity to null', () => {
    const row = makeRow({ id: 'r1', capacity: 10 });
    const state = makeState({ rows: [row] });

    const next = buildReducer(state, {
      type: 'OPTIMISTIC_SET_CAPACITY',
      rowId: 'r1',
      capacity: null,
    });

    expect(next.rows[0]?.capacity).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// SET_SAVE_STATUS
// ---------------------------------------------------------------------------

describe('buildReducer SET_SAVE_STATUS', () => {
  it('updates saveStatus to saving', () => {
    const state = makeState({ saveStatus: { kind: 'idle' } });
    const next = buildReducer(state, { type: 'SET_SAVE_STATUS', status: { kind: 'saving' } });
    expect(next.saveStatus).toEqual({ kind: 'saving' });
  });

  it('updates saveStatus to saved', () => {
    const state = makeState({ saveStatus: { kind: 'saving' } });
    const next = buildReducer(state, { type: 'SET_SAVE_STATUS', status: { kind: 'saved' } });
    expect(next.saveStatus).toEqual({ kind: 'saved' });
  });

  it('updates saveStatus to error with code + details', () => {
    const state = makeState({ saveStatus: { kind: 'saving' } });
    const status = {
      kind: 'error',
      code: 'conflict',
      details: { reason: 'slot_has_signups', filled: 2 },
    } as const;
    const next = buildReducer(state, { type: 'SET_SAVE_STATUS', status });
    expect(next.saveStatus).toEqual(status);
  });

  it('updates saveStatus back to idle', () => {
    const state = makeState({ saveStatus: { kind: 'saved' } });
    const next = buildReducer(state, { type: 'SET_SAVE_STATUS', status: { kind: 'idle' } });
    expect(next.saveStatus).toEqual({ kind: 'idle' });
  });
});

// ---------------------------------------------------------------------------
// SET_GROUP_BY
// ---------------------------------------------------------------------------

describe('buildReducer SET_GROUP_BY', () => {
  it('sets groupByFieldRef to a ref string', () => {
    const state = makeState({ groupByFieldRef: null });
    const next = buildReducer(state, { type: 'SET_GROUP_BY', ref: 'date' });
    expect(next.groupByFieldRef).toBe('date');
  });

  it('clears groupByFieldRef to null', () => {
    const state = makeState({ groupByFieldRef: 'date' });
    const next = buildReducer(state, { type: 'SET_GROUP_BY', ref: null });
    expect(next.groupByFieldRef).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// SET_FIELDS (used by moveField to apply a re-sequenced order)
// ---------------------------------------------------------------------------

describe('buildReducer SET_FIELDS', () => {
  it('replaces the fields array in order', () => {
    const a = makeField({ id: 'a', ref: 'a', sortOrder: 0 });
    const b = makeField({ id: 'b', ref: 'b', sortOrder: 1 });
    const c = makeField({ id: 'c', ref: 'c', sortOrder: 2 });
    const state = makeState({ fields: [a, b, c] });

    const next = buildReducer(state, {
      type: 'SET_FIELDS',
      fields: [
        { ...c, sortOrder: 0 },
        { ...a, sortOrder: 1 },
        { ...b, sortOrder: 2 },
      ],
    });

    expect(next.fields.map((f) => f.id)).toEqual(['c', 'a', 'b']);
    expect(next.fields.map((f) => f.sortOrder)).toEqual([0, 1, 2]);
  });

  it('does not touch rows when fields are reordered', () => {
    const a = makeField({ id: 'a', ref: 'a' });
    const b = makeField({ id: 'b', ref: 'b' });
    const row = makeRow({ id: 'r1', values: { a: '1', b: '2' } });
    const state = makeState({ fields: [a, b], rows: [row] });

    const next = buildReducer(state, { type: 'SET_FIELDS', fields: [b, a] });

    expect(next.rows).toEqual([row]);
  });
});

// ---------------------------------------------------------------------------
// APPEND_FIELD
// ---------------------------------------------------------------------------

describe('buildReducer APPEND_FIELD', () => {
  it('appends the new field to the end of fields', () => {
    const field1 = makeField({ id: 'f1', ref: 'alpha' });
    const field2 = makeField({ id: 'f2', ref: 'beta' });
    const state = makeState({ fields: [field1] });

    const next = buildReducer(state, { type: 'APPEND_FIELD', field: field2 });

    expect(next.fields).toHaveLength(2);
    expect(next.fields[1]).toEqual(field2);
  });

  it('does not mutate existing fields', () => {
    const field1 = makeField({ id: 'f1', ref: 'alpha' });
    const field2 = makeField({ id: 'f2', ref: 'beta' });
    const state = makeState({ fields: [field1] });

    const next = buildReducer(state, { type: 'APPEND_FIELD', field: field2 });

    expect(next.fields[0]).toEqual(field1);
  });

  it('works when fields is empty', () => {
    const field = makeField({ id: 'f1', ref: 'alpha' });
    const state = makeState({ fields: [] });

    const next = buildReducer(state, { type: 'APPEND_FIELD', field });

    expect(next.fields).toHaveLength(1);
    expect(next.fields[0]).toEqual(field);
  });
});

// ---------------------------------------------------------------------------
// REPLACE_FIELD
// ---------------------------------------------------------------------------

describe('buildReducer REPLACE_FIELD', () => {
  it('replaces the matching field by id', () => {
    const field1 = makeField({ id: 'f1', ref: 'alpha', name: 'Alpha' });
    const field2 = makeField({ id: 'f2', ref: 'beta', name: 'Beta' });
    const updatedField1 = makeField({ id: 'f1', ref: 'alpha', name: 'Alpha Updated' });
    const state = makeState({ fields: [field1, field2] });

    const next = buildReducer(state, { type: 'REPLACE_FIELD', field: updatedField1 });

    expect(next.fields[0]?.name).toBe('Alpha Updated');
    expect(next.fields[1]).toEqual(field2);
  });

  it('does not change fields if id is not found', () => {
    const field1 = makeField({ id: 'f1', ref: 'alpha' });
    const ghost = makeField({ id: 'f99', ref: 'ghost', name: 'Ghost' });
    const state = makeState({ fields: [field1] });

    const next = buildReducer(state, { type: 'REPLACE_FIELD', field: ghost });

    expect(next.fields).toHaveLength(1);
    expect(next.fields[0]).toEqual(field1);
  });

  it('does not mutate other fields', () => {
    const field1 = makeField({ id: 'f1', ref: 'alpha' });
    const field2 = makeField({ id: 'f2', ref: 'beta', name: 'Beta' });
    const updatedField1 = makeField({ id: 'f1', ref: 'alpha', name: 'Alpha Updated' });
    const state = makeState({ fields: [field1, field2] });

    const next = buildReducer(state, { type: 'REPLACE_FIELD', field: updatedField1 });

    expect(next.fields[1]).toEqual(field2);
  });
});

// ---------------------------------------------------------------------------
// DELETE_FIELD
// ---------------------------------------------------------------------------

describe('buildReducer DELETE_FIELD', () => {
  it('removes the field with the given id from fields', () => {
    const field1 = makeField({ id: 'f1', ref: 'alpha' });
    const field2 = makeField({ id: 'f2', ref: 'beta' });
    const state = makeState({ fields: [field1, field2] });

    const next = buildReducer(state, { type: 'DELETE_FIELD', fieldId: 'f1', fieldRef: 'alpha' });

    expect(next.fields).toHaveLength(1);
    expect(next.fields[0]?.id).toBe('f2');
  });

  it('strips the fieldRef from all rows values', () => {
    const field1 = makeField({ id: 'f1', ref: 'alpha' });
    const row1 = makeRow({ id: 'r1', values: { alpha: 'hello', beta: 'world' } });
    const row2 = makeRow({ id: 'r2', values: { alpha: 'foo', beta: 'bar' } });
    const state = makeState({ fields: [field1], rows: [row1, row2] });

    const next = buildReducer(state, { type: 'DELETE_FIELD', fieldId: 'f1', fieldRef: 'alpha' });

    expect(next.rows[0]?.values).toEqual({ beta: 'world' });
    expect(next.rows[1]?.values).toEqual({ beta: 'bar' });
  });

  it('does not affect rows that do not have the fieldRef', () => {
    const field1 = makeField({ id: 'f1', ref: 'alpha' });
    const row1 = makeRow({ id: 'r1', values: { beta: 'world' } });
    const state = makeState({ fields: [field1], rows: [row1] });

    const next = buildReducer(state, { type: 'DELETE_FIELD', fieldId: 'f1', fieldRef: 'alpha' });

    expect(next.rows[0]?.values).toEqual({ beta: 'world' });
  });

  it('atomically removes field and strips rows in one action', () => {
    const field1 = makeField({ id: 'f1', ref: 'alpha' });
    const field2 = makeField({ id: 'f2', ref: 'beta' });
    const row1 = makeRow({ id: 'r1', values: { alpha: 'a', beta: 'b' } });
    const state = makeState({ fields: [field1, field2], rows: [row1] });

    const next = buildReducer(state, { type: 'DELETE_FIELD', fieldId: 'f1', fieldRef: 'alpha' });

    expect(next.fields).toHaveLength(1);
    expect(next.fields[0]?.id).toBe('f2');
    expect(next.rows[0]?.values).toEqual({ beta: 'b' });
  });
});

// ---------------------------------------------------------------------------
// useBuildState moveField (renderHook + mocked fetch)
// ---------------------------------------------------------------------------

const makeApiField = (overrides: Partial<SlotFieldDefinition> = {}): SlotFieldDefinition => ({
  id: 'f1',
  ref: 'alpha',
  label: 'Alpha',
  fieldType: 'text',
  sortOrder: 0,
  config: { fieldType: 'text', maxLength: 200 },
  ...overrides,
});

const defaultSettings: SignupSettings = {
  requireEmail: true,
  allowNotes: true,
  showWhoSignedUp: true,
  lockoutHoursBeforeSlot: 0,
  sendReminders: true,
  groupByFieldRefs: [],
};

function jsonResponse(body: unknown, init: { ok?: boolean; status?: number } = {}): Response {
  const status = init.status ?? (init.ok === false ? 500 : 200);
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function renderBuild(initialFields: SlotFieldDefinition[]) {
  return renderHook(() => useBuildState('sig_test', initialFields, [], defaultSettings));
}

describe('useBuildState, telling when its saves are answered', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('tells once the last save under way is answered, saved or refused', async () => {
    const answers: ((res: Response) => void)[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => answers.push(resolve))),
    );
    const answered = vi.fn();
    const { result } = renderHook(() =>
      useBuildState('sig_test', [], [], defaultSettings, undefined, answered),
    );
    await act(async () => {
      void result.current.addField('One', { fieldType: 'text', maxLength: 200 });
      void result.current.addField('Two', { fieldType: 'text', maxLength: 200 });
    });
    const one = makeApiField({ id: 'one', ref: 'one', label: 'One' });
    await act(async () => answers[0]!(jsonResponse({ data: one })));
    // The second may be sent only now: one field is added at a time.
    expect(answers).toHaveLength(2);
    expect(answered).not.toHaveBeenCalled();
    await act(async () =>
      answers[1]!(jsonResponse({ error: { code: 'internal', message: 'broke' } }, { ok: false })),
    );
    expect(answered).toHaveBeenCalledOnce();
  });
});

describe('useBuildState moveField', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends the whole new order in one request', async () => {
    const a = makeApiField({ id: 'a', ref: 'a', label: 'A', sortOrder: 0 });
    const b = makeApiField({ id: 'b', ref: 'b', label: 'B', sortOrder: 1 });
    const c = makeApiField({ id: 'c', ref: 'c', label: 'C', sortOrder: 2 });

    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: [] }));
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderBuild([a, b, c]);
    await act(async () => {
      await result.current.moveField('c', 0);
    });

    expect(result.current.state.fields.map((f) => f.id)).toEqual(['c', 'a', 'b']);
    expect(result.current.state.fields.map((f) => f.sortOrder)).toEqual([0, 1, 2]);

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/signups/sig_test/fields/order');
    expect(init.method).toBe('PUT');
    expect(JSON.parse(String(init.body))).toEqual({ fieldIds: ['c', 'a', 'b'] });
    expect(result.current.state.saveStatus.kind).toBe('saved');
  });

  it('refetches server truth when the reorder is refused as stale', async () => {
    const a = makeApiField({ id: 'a', ref: 'a', label: 'A', sortOrder: 0 });
    const b = makeApiField({ id: 'b', ref: 'b', label: 'B', sortOrder: 1 });
    const c = makeApiField({ id: 'c', ref: 'c', label: 'C', sortOrder: 2 });

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === 'PUT') {
        // Another window added a field, so this window's list is missing one.
        return jsonResponse(
          {
            error: {
              code: 'invalid_input',
              message: 'fieldIds must list every field of the signup exactly once',
              field: 'fieldIds',
              details: { reason: 'field_ids_mismatch', unknown: ['c'] },
            },
          },
          { ok: false, status: 400 },
        );
      }
      if (url.endsWith('/fields')) {
        return jsonResponse({ data: [a, b, c] });
      }
      throw new Error(`unexpected fetch ${url} ${init?.method ?? 'GET'}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderBuild([a, b]);
    await act(async () => {
      await result.current.moveField('b', 0);
    });

    expect(fetchMock).toHaveBeenCalledTimes(2); // the PUT, then one refetch
    expect(result.current.state.fields.map((f) => f.id)).toEqual(['a', 'b', 'c']);
    const status = result.current.state.saveStatus;
    expect(status).toEqual({
      kind: 'error',
      code: 'invalid_input',
      details: { reason: 'field_ids_mismatch', unknown: ['c'] },
    });
    expect(status.kind === 'error' && saveErrorMessage(status, english)).toBe(
      "The fields changed in another window, so your move wasn't saved. Drag it again.",
    );
  });

  it("keeps the server's code for a failure that isn't a stale list", async () => {
    const a = makeApiField({ id: 'a', ref: 'a', label: 'A', sortOrder: 0 });
    const b = makeApiField({ id: 'b', ref: 'b', label: 'B', sortOrder: 1 });

    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        return jsonResponse(
          { error: { code: 'forbidden', message: 'read-only access' } },
          { ok: false, status: 403 },
        );
      }
      return jsonResponse({ data: [a, b] });
    });
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderBuild([a, b]);
    await act(async () => {
      await result.current.moveField('b', 0);
    });

    expect(result.current.state.fields.map((f) => f.id)).toEqual(['a', 'b']);
    expect(result.current.state.saveStatus).toMatchObject({ kind: 'error', code: 'forbidden' });
  });

  it('falls back to snapshot with sticky error when refetch also fails', async () => {
    const a = makeApiField({ id: 'a', ref: 'a', label: 'A', sortOrder: 0 });
    const b = makeApiField({ id: 'b', ref: 'b', label: 'B', sortOrder: 1 });

    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => {
      return jsonResponse({}, { ok: false });
    });
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderBuild([a, b]);
    await act(async () => {
      await result.current.moveField('b', 0);
    });

    // The contract is "sticky error, refresh converges them" — the snapshot
    // is not necessarily server-correct, only that the user sees `error`.
    expect(result.current.state.fields.map((f) => f.id)).toEqual(['a', 'b']);
    expect(result.current.state.saveStatus.kind).toBe('error');
  });

  it("clears the pending 'saved → idle' timer when a new save begins", async () => {
    vi.useFakeTimers();
    try {
      const a = makeApiField({ id: 'a', ref: 'a', label: 'A', sortOrder: 0 });
      const b = makeApiField({ id: 'b', ref: 'b', label: 'B', sortOrder: 1 });

      let resolveDeferredPut: ((res: Response) => void) | null = null;
      let putCalls = 0;
      const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method !== 'PUT') throw new Error('unexpected non-PUT');
        putCalls++;
        // Defer the second moveField's PUT so that save stays in-flight
        // while we advance fake time past SAVED_CLEAR_MS.
        if (putCalls === 2) {
          return new Promise<Response>((resolve) => {
            resolveDeferredPut = resolve;
          });
        }
        return Promise.resolve(jsonResponse({ data: {} }));
      });
      vi.stubGlobal('fetch', fetchMock);

      const { result } = renderBuild([a, b]);

      // First move completes synchronously (relative to fake time) and arms
      // the 3000ms "saved → idle" timer.
      await act(async () => {
        await result.current.moveField('b', 0);
      });
      expect(result.current.state.saveStatus.kind).toBe('saved');

      // Kick off the second move; its PUT is deferred, so the hook
      // sits in `saving` until we resolve the promise below.
      let secondMove!: Promise<void>;
      await act(async () => {
        secondMove = result.current.moveField('a', 0);
      });
      expect(result.current.state.saveStatus.kind).toBe('saving');

      // Advance past SAVED_CLEAR_MS (3000ms). Without the markSaving fix,
      // the stale timer from the first move fires here and demotes the
      // in-flight save back to `idle`.
      await act(async () => {
        vi.advanceTimersByTime(3500);
      });
      expect(result.current.state.saveStatus.kind).toBe('saving');

      // Resolve the deferred PUT so the second move completes cleanly.
      await act(async () => {
        resolveDeferredPut!(jsonResponse({ data: {} }));
        await secondMove;
      });
      expect(result.current.state.saveStatus.kind).toBe('saved');
    } finally {
      vi.useRealTimers();
    }
  });

  it('is a no-op when toIdx clamps to fromIdx or fieldId is unknown', async () => {
    const a = makeApiField({ id: 'a', ref: 'a', label: 'A', sortOrder: 0 });
    const b = makeApiField({ id: 'b', ref: 'b', label: 'B', sortOrder: 1 });

    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderBuild([a, b]);

    // toIdx -1 clamps to 0; fromIdx of 'a' is 0 — no-op.
    await act(async () => {
      await result.current.moveField('a', -1);
    });
    // unknown fieldId — no-op.
    await act(async () => {
      await result.current.moveField('missing', 0);
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current.state.fields.map((f) => f.id)).toEqual(['a', 'b']);
  });
});

// ---------------------------------------------------------------------------
// useBuildState moveRow (renderHook + mocked fetch)
// ---------------------------------------------------------------------------

function renderBuildWith(initialRows: BuildSlot[]) {
  return renderHook(() => useBuildState('sig_test', [], initialRows, defaultSettings));
}

describe('useBuildState moveRow', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends the whole new order in one request', async () => {
    const r1: BuildSlot = { id: 'r1', capacity: null, sortOrder: 0, values: {} };
    const r2: BuildSlot = { id: 'r2', capacity: null, sortOrder: 1, values: {} };
    const r3: BuildSlot = { id: 'r3', capacity: null, sortOrder: 2, values: {} };

    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: [] }));
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderBuildWith([r1, r2, r3]);
    await act(async () => {
      await result.current.moveRow(2, 0);
    });

    expect(result.current.state.rows.map((r) => r.id)).toEqual(['r3', 'r1', 'r2']);
    expect(result.current.state.rows.map((r) => r.sortOrder)).toEqual([0, 1, 2]);

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/signups/sig_test/slots/order');
    expect(init.method).toBe('PUT');
    expect(JSON.parse(String(init.body))).toEqual({ slotIds: ['r3', 'r1', 'r2'] });
    expect(result.current.state.saveStatus.kind).toBe('saved');
  });

  it('refetches server truth when the reorder is refused', async () => {
    const r1: BuildSlot = { id: 'r1', capacity: null, sortOrder: 0, values: { notes: 'one' } };
    const r2: BuildSlot = { id: 'r2', capacity: null, sortOrder: 1, values: { notes: 'two' } };

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === 'PUT') {
        // Another tab added a slot, so this tab's list is missing one.
        return jsonResponse(
          {
            error: {
              code: 'invalid_input',
              message: 'slotIds must list every slot of the signup exactly once',
              field: 'slotIds',
              details: { reason: 'slot_ids_mismatch', missing: ['r3'] },
            },
          },
          { ok: false },
        );
      }
      if (url.endsWith('/slots')) {
        return jsonResponse({
          data: [
            { id: 'r1', capacity: null, sortOrder: 0, values: { notes: 'one' } },
            { id: 'r2', capacity: null, sortOrder: 1, values: { notes: 'two' } },
            { id: 'r3', capacity: null, sortOrder: 2, values: { notes: 'three' } },
          ],
        });
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderBuildWith([r1, r2]);
    await act(async () => {
      await result.current.moveRow(0, 1);
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.current.state.rows.map((r) => r.id)).toEqual(['r1', 'r2', 'r3']);
    const status = result.current.state.saveStatus;
    expect(status).toEqual({
      kind: 'error',
      code: 'invalid_input',
      details: { reason: 'slot_ids_mismatch', missing: ['r3'] },
    });
    expect(status.kind === 'error' && saveErrorMessage(status, english)).toBe(
      "The slots changed in another window, so your move wasn't saved. Drag it again.",
    );
  });

  it('falls back to snapshot when refetch also fails', async () => {
    const r1: BuildSlot = { id: 'r1', capacity: null, sortOrder: 0, values: {} };
    const r2: BuildSlot = { id: 'r2', capacity: null, sortOrder: 1, values: {} };

    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({}, { ok: false }));
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderBuildWith([r1, r2]);
    await act(async () => {
      await result.current.moveRow(0, 1);
    });

    expect(result.current.state.rows.map((r) => r.id)).toEqual(['r1', 'r2']);
    expect(result.current.state.saveStatus.kind).toBe('error');
  });

  it('is a no-op when fromIdx clamps to toIdx or is out of bounds', async () => {
    const r1: BuildSlot = { id: 'r1', capacity: null, sortOrder: 0, values: {} };
    const r2: BuildSlot = { id: 'r2', capacity: null, sortOrder: 1, values: {} };

    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderBuildWith([r1, r2]);

    await act(async () => {
      await result.current.moveRow(0, -1); // clamps to 0 — same as fromIdx
    });
    await act(async () => {
      await result.current.moveRow(0, 0); // explicit no-op
    });
    await act(async () => {
      await result.current.moveRow(5, 0); // out of bounds
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current.state.rows.map((r) => r.id)).toEqual(['r1', 'r2']);
  });
});

describe('useBuildState moveRow into another group', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const dateField = makeApiField({
    id: 'f-date',
    ref: 'date',
    label: 'Date',
    fieldType: 'date',
    config: { fieldType: 'date' },
  });
  const a: BuildSlot = { id: 'a', capacity: 1, sortOrder: 0, values: { date: '2026-11-01' } };
  const b: BuildSlot = { id: 'b', capacity: 1, sortOrder: 1, values: { date: '2026-11-02' } };
  const c: BuildSlot = { id: 'c', capacity: 1, sortOrder: 2, values: { date: '2026-11-02' } };

  function renderGrouped() {
    return renderHook(() =>
      useBuildState('sig_test', [dateField], [a, b, c], {
        ...defaultSettings,
        groupByFieldRefs: ['date'],
      }),
    );
  }

  it('keeps the new group value on screen and on the server, and saves the new order', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: {} }));
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderGrouped();
    await act(async () => {
      await result.current.moveRow(0, 1, { fieldRef: 'date', value: '2026-11-02' });
    });
    expect(result.current.state.saveStatus.kind).toBe('saved');
    // Any debounced save would land by now.
    await act(async () => {
      await vi.runAllTimersAsync();
    });

    expect(result.current.state.rows.map((r) => r.id)).toEqual(['b', 'a', 'c']);
    expect(result.current.state.rows.find((r) => r.id === 'a')?.values['date']).toBe('2026-11-02');

    const calls = fetchMock.mock.calls as [string, RequestInit][];
    const orderPut = calls.find(
      ([url, init]) => url === '/api/signups/sig_test/slots/order' && init.method === 'PUT',
    );
    expect(JSON.parse(String(orderPut?.[1].body))).toEqual({ slotIds: ['b', 'a', 'c'] });
    const patches = calls.filter(
      ([url, init]) => url === '/api/slots/a' && init.method === 'PATCH',
    );
    expect(patches.length).toBeGreaterThan(0);
    for (const [, init] of patches) {
      expect(JSON.parse(String(init.body))).toEqual({ values: { date: '2026-11-02' } });
    }
  });

  it('saves the value alone when the drop leaves the slot at the same index', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: {} }));
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderGrouped();
    await act(async () => {
      await result.current.moveRow(0, 0, { fieldRef: 'date', value: '' });
    });

    expect(result.current.state.rows.map((r) => r.id)).toEqual(['a', 'b', 'c']);
    expect(result.current.state.rows[0]?.values['date']).toBe('');
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/slots/a');
    expect(JSON.parse(String(init.body))).toEqual({ values: { date: '' } });
  });

  it('shows the stale-reorder message and the server rows when the order is refused', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === 'PATCH') return jsonResponse({ data: {} });
      if (init?.method === 'PUT') {
        return jsonResponse(
          {
            error: {
              code: 'invalid_input',
              message: 'slotIds must list every slot of the signup exactly once',
              field: 'slotIds',
              details: { reason: 'slot_ids_mismatch', missing: ['d'] },
            },
          },
          { ok: false },
        );
      }
      if (url.endsWith('/slots')) {
        // The value saved, the order didn't, and another tab added a slot.
        return jsonResponse({
          data: [
            { ...a, values: { date: '2026-11-02' } },
            b,
            c,
            { id: 'd', capacity: 1, sortOrder: 3, values: { date: '2026-11-03' } },
          ],
        });
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderGrouped();
    await act(async () => {
      await result.current.moveRow(0, 1, { fieldRef: 'date', value: '2026-11-02' });
    });

    expect(result.current.state.rows.map((r) => r.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(result.current.state.rows[0]?.values['date']).toBe('2026-11-02');
    const status = result.current.state.saveStatus;
    expect(status).toEqual({
      kind: 'error',
      code: 'invalid_input',
      details: { reason: 'slot_ids_mismatch', missing: ['d'] },
    });
    expect(status.kind === 'error' && saveErrorMessage(status, english)).toBe(
      "The slots changed in another window, so your move wasn't saved. Drag it again.",
    );
  });

  it('shows the server rows when the value save is refused, and sends no order', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === 'PATCH') {
        return jsonResponse(
          { error: { code: 'not_found', message: 'Slot not found' } },
          { status: 404 },
        );
      }
      if (url.endsWith('/slots')) return jsonResponse({ data: [b, c] });
      throw new Error(`unexpected fetch ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderGrouped();
    await act(async () => {
      await result.current.moveRow(0, 1, { fieldRef: 'date', value: '2026-11-02' });
    });

    expect(
      fetchMock.mock.calls.some((call) => (call[1] as RequestInit | undefined)?.method === 'PUT'),
    ).toBe(false);
    expect(result.current.state.rows.map((r) => r.id)).toEqual(['b', 'c']);
    expect(result.current.state.saveStatus).toEqual({ kind: 'error', code: 'not_found' });
  });
});

// ---------------------------------------------------------------------------
// useBuildState duplicateRow
// ---------------------------------------------------------------------------

describe('useBuildState duplicateRow', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const duplicateFields = [
    makeApiField({ id: 'f1', ref: 'name', label: 'Name' }),
    makeApiField({
      id: 'f2',
      ref: 'qty',
      label: 'Qty',
      fieldType: 'number',
      sortOrder: 1,
      config: { fieldType: 'number' },
    }),
  ];

  const copyResponse = (row: Partial<BuildSlot> = {}) =>
    jsonResponse(
      { data: [{ id: 'new', capacity: 3, sortOrder: 99, values: {}, ...row }] },
      { status: 201 },
    );

  const duplicateBody = async (values: Record<string, unknown>, fields = duplicateFields) => {
    const fetchMock = vi.fn().mockResolvedValue(copyResponse());
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() =>
      useBuildState(
        'sig_test',
        fields,
        [{ id: 'src', capacity: 3, sortOrder: 0, values }],
        defaultSettings,
      ),
    );
    await act(async () => {
      await result.current.duplicateRow('src');
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe('/api/signups/sig_test/slots/bulk');
    expect((init as RequestInit).method).toBe('POST');
    const body = JSON.parse(String((init as RequestInit).body)) as {
      rows: { values: Record<string, unknown>; capacity: number }[];
      beforeSlotId?: string;
    };
    expect(body.rows).toHaveLength(1);
    return body.rows[0]!;
  };

  it('POSTs the source values, typed by field, and capacity to the bulk route', async () => {
    const body = await duplicateBody({ name: 'Jane', qty: 12 });
    expect(body.values).toEqual({ name: 'Jane', qty: 12 });
    expect(body.capacity).toBe(3);
  });

  it('sends an amount as a number, and an empty one as empty, which the server stores as none', async () => {
    const price = makeApiField({
      id: 'f3',
      ref: 'price',
      label: 'Price',
      fieldType: 'money',
      sortOrder: 2,
      config: { fieldType: 'money', currency: 'USD' },
    });
    const fields = [...duplicateFields, price];
    expect((await duplicateBody({ price: 12.5 }, fields)).values).toEqual({ price: 12.5 });
    expect((await duplicateBody({ name: 'Jane', price: null }, fields)).values).toEqual({
      name: 'Jane',
      price: '',
    });
  });

  it('sends an empty Number cell as empty, not as 0', async () => {
    const body = await duplicateBody({ name: 'Jane', qty: null });
    expect(body.values).toEqual({ name: 'Jane', qty: '' });
  });

  it('is a no-op when the source row is missing', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({}));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() => useBuildState('sig_test', [], [], defaultSettings));
    let copyId: string | null = 'unset';
    await act(async () => {
      copyId = await result.current.duplicateRow('does-not-exist');
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(copyId).toBeNull();
  });

  it('falls back capacity to 1 when source had null capacity', async () => {
    const fetchMock = vi.fn().mockResolvedValue(copyResponse({ capacity: 1 }));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() =>
      useBuildState(
        'sig_test',
        [],
        [{ id: 'src', capacity: null, sortOrder: 0, values: {} }],
        defaultSettings,
      ),
    );
    await act(async () => {
      await result.current.duplicateRow('src');
    });
    const body = JSON.parse(String((fetchMock.mock.calls[0]![1] as RequestInit).body)) as {
      rows: { capacity: number }[];
    };
    expect(body.rows[0]!.capacity).toBe(1);
  });

  const fourSlots: BuildSlot[] = ['a', 'b', 'c', 'd'].map((id, i) => ({
    id,
    capacity: 1,
    sortOrder: i,
    values: {},
  }));

  it('puts the copy of the second of four slots third, in front of the slot after it', async () => {
    const fetchMock = vi.fn().mockResolvedValue(copyResponse({ id: 'copy', sortOrder: 2 }));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() => useBuildState('sig_test', [], fourSlots, defaultSettings));
    let copyId: string | null = null;
    await act(async () => {
      copyId = await result.current.duplicateRow('b');
    });
    const body = JSON.parse(String((fetchMock.mock.calls[0]![1] as RequestInit).body)) as {
      beforeSlotId?: string;
    };
    expect(body.beforeSlotId).toBe('c');
    expect(copyId).toBe('copy');
    expect(result.current.state.rows.map((r) => r.id)).toEqual(['a', 'b', 'copy', 'c', 'd']);
    expect(result.current.state.rows.map((r) => r.sortOrder)).toEqual([0, 1, 2, 3, 4]);
  });

  it('sends no beforeSlotId when the source is the last slot, and adds the copy at the end', async () => {
    const fetchMock = vi.fn().mockResolvedValue(copyResponse({ id: 'copy', sortOrder: 4 }));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() => useBuildState('sig_test', [], fourSlots, defaultSettings));
    await act(async () => {
      await result.current.duplicateRow('d');
    });
    const body = JSON.parse(String((fetchMock.mock.calls[0]![1] as RequestInit).body)) as Record<
      string,
      unknown
    >;
    expect('beforeSlotId' in body).toBe(false);
    expect(result.current.state.rows.map((r) => r.id)).toEqual(['a', 'b', 'c', 'd', 'copy']);
  });

  it('resolves to null and shows the error when the server refuses the copy', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        jsonResponse({ error: { code: 'forbidden', message: 'No edit access' } }, { status: 403 }),
      );
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() => useBuildState('sig_test', [], fourSlots, defaultSettings));
    let copyId: string | null = 'unset';
    await act(async () => {
      copyId = await result.current.duplicateRow('b');
    });
    expect(copyId).toBeNull();
    expect(result.current.state.rows.map((r) => r.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(result.current.state.saveStatus).toEqual({ kind: 'error', code: 'forbidden' });
  });
});

// ---------------------------------------------------------------------------
// buildReducer OPTIMISTIC_UPDATE_META
// ---------------------------------------------------------------------------

describe('buildReducer OPTIMISTIC_UPDATE_META', () => {
  it('updates title when patch carries a title', () => {
    const state = makeState({ title: 'Old', description: 'desc' });
    const next = buildReducer(state, { type: 'OPTIMISTIC_UPDATE_META', patch: { title: 'New' } });
    expect(next.title).toBe('New');
    expect(next.description).toBe('desc');
  });

  it('updates description when patch carries a description', () => {
    const state = makeState({ title: 'T', description: 'old' });
    const next = buildReducer(state, {
      type: 'OPTIMISTIC_UPDATE_META',
      patch: { description: 'new' },
    });
    expect(next.title).toBe('T');
    expect(next.description).toBe('new');
  });

  it('preserves the other field when only one is patched', () => {
    const state = makeState({ title: 'keep me', description: 'replace me' });
    const next = buildReducer(state, {
      type: 'OPTIMISTIC_UPDATE_META',
      patch: { description: 'replaced' },
    });
    expect(next.title).toBe('keep me');
  });

  it('allows clearing description to empty string', () => {
    const state = makeState({ title: 'T', description: 'present' });
    const next = buildReducer(state, {
      type: 'OPTIMISTIC_UPDATE_META',
      patch: { description: '' },
    });
    expect(next.description).toBe('');
  });
});

// ---------------------------------------------------------------------------
// useBuildState updateSignupMeta (renderHook + mocked fetch, debounced)
// ---------------------------------------------------------------------------

function renderBuildWithMeta(meta: { title: string; description: string }) {
  return renderHook(() => useBuildState('sig_test', [], [], defaultSettings, meta));
}

describe('useBuildState updateSignupMeta', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('updates optimistic state immediately', () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: {} }));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderBuildWithMeta({ title: 'Old', description: 'desc' });
    act(() => {
      result.current.updateSignupMeta({ title: 'New title' });
    });
    expect(result.current.state.title).toBe('New title');
    expect(fetchMock).not.toHaveBeenCalled(); // debounced
  });

  it('PATCHes /api/signups/[id] with the latest title after debounce', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: {} }));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderBuildWithMeta({ title: 'Old', description: 'desc' });
    act(() => {
      result.current.updateSignupMeta({ title: 'New' });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe('/api/signups/sig_test');
    expect((init as RequestInit).method).toBe('PATCH');
    const body = JSON.parse(String((init as RequestInit).body)) as {
      title?: string;
      description?: string;
    };
    expect(body.title).toBe('New');
    expect(body.description).toBeUndefined();
  });

  it('coalesces consecutive title edits into a single PATCH carrying the latest value', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: {} }));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderBuildWithMeta({ title: '', description: '' });
    act(() => {
      result.current.updateSignupMeta({ title: 'A' });
      result.current.updateSignupMeta({ title: 'AB' });
      result.current.updateSignupMeta({ title: 'ABC' });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String((fetchMock.mock.calls[0]![1] as RequestInit).body)) as {
      title?: string;
    };
    expect(body.title).toBe('ABC');
  });

  it('coalesces title + description edits into one PATCH carrying both', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: {} }));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderBuildWithMeta({ title: 'A', description: '1' });
    act(() => {
      result.current.updateSignupMeta({ title: 'A2' });
      result.current.updateSignupMeta({ description: '2' });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String((fetchMock.mock.calls[0]![1] as RequestInit).body)) as {
      title?: string;
      description?: string;
    };
    expect(body.title).toBe('A2');
    expect(body.description).toBe('2');
  });

  // An Editable commits on pagehide and useBuildState flushes straight after,
  // with no render between (#699).
  it('sends the new title when a flush follows the edit before any render', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: {} }));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderBuildWithMeta({ title: 'Old', description: 'desc' });
    await act(async () => {
      result.current.updateSignupMeta({ title: 'New title' });
      await result.current.flushPendingSaves();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String((fetchMock.mock.calls[0]![1] as RequestInit).body)) as {
      title?: string;
    };
    expect(body.title).toBe('New title');
  });

  it('reverts the title and surfaces an invalid_input error when the user clears it', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: {} }));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderBuildWithMeta({ title: 'Original', description: 'desc' });
    act(() => {
      result.current.updateSignupMeta({ title: '' });
    });
    expect(result.current.state.title).toBe(''); // optimistic clear
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current.state.title).toBe('Original');
    // Don't let the revert be silent — the user needs to know why their edit
    // bounced back, otherwise they think the save just failed mysteriously.
    const status = result.current.state.saveStatus;
    expect(status).toEqual({
      kind: 'error',
      code: 'invalid_input',
      details: { reason: 'title_too_short' },
    });
    expect(status.kind === 'error' && saveErrorMessage(status, english)).toBe(
      'Title must be at least 2 characters.',
    );
  });

  it('trims title before PATCH and surfaces an error when trimmed length < 2', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: {} }));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderBuildWithMeta({ title: 'Original', description: '' });
    act(() => {
      result.current.updateSignupMeta({ title: ' A ' });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current.state.title).toBe('Original');
    expect(result.current.state.saveStatus.kind).toBe('error');
  });

  it('marks saveStatus error with the server error code when PATCH fails', async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        jsonResponse(
          { error: { code: 'conflict', message: 'Stale snapshot' } },
          { ok: false, status: 409 },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderBuildWithMeta({ title: 'Old', description: '' });
    act(() => {
      result.current.updateSignupMeta({ title: 'New' });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    expect(result.current.state.title).toBe('New'); // optimistic update preserved
    expect(result.current.state.saveStatus).toEqual({ kind: 'error', code: 'conflict' });
  });

  it('falls back to code: internal when the error envelope is missing', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({}, { ok: false }));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderBuildWithMeta({ title: 'Old', description: '' });
    act(() => {
      result.current.updateSignupMeta({ title: 'New' });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    expect(result.current.state.saveStatus.kind).toBe('error');
    if (result.current.state.saveStatus.kind === 'error') {
      expect(result.current.state.saveStatus.code).toBe('internal');
    }
  });
});

// ---------------------------------------------------------------------------
// useBuildState unmount-flush: pending debounced saves fire on unmount
// ---------------------------------------------------------------------------

describe('useBuildState unmount flush', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('flushes pending editCell saves on unmount so navigate-away does not silently lose edits', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: {} }));
    vi.stubGlobal('fetch', fetchMock);
    const field = makeApiField({ id: 'f1', ref: 'name', label: 'Name', fieldType: 'text' });
    const { result, unmount } = renderHook(() =>
      useBuildState(
        'sig_test',
        [field],
        [{ id: 'r1', capacity: 1, sortOrder: 0, values: { name: '' } }],
        defaultSettings,
      ),
    );
    // Optimistic edit; the PATCH is debounced 800ms and not yet sent.
    act(() => {
      result.current.editCell('r1', 'name', 'Pending');
    });
    expect(fetchMock).not.toHaveBeenCalled();
    // Simulate navigating away before the debounce fires.
    unmount();
    // Run microtasks so the unmount-triggered fire-and-forget can dispatch.
    await Promise.resolve();
    const patchCalls = fetchMock.mock.calls.filter(
      (c) => (c[1] as RequestInit | undefined)?.method === 'PATCH',
    );
    expect(patchCalls.length).toBe(1);
    const body = JSON.parse(String((patchCalls[0]![1] as RequestInit).body)) as {
      values: Record<string, unknown>;
    };
    expect(body.values).toEqual({ name: 'Pending' });
  });
});

// ---------------------------------------------------------------------------
// useBuildState page-hide flush: a reload or closed tab doesn't unmount (#598)
// ---------------------------------------------------------------------------

describe('useBuildState flush as the page goes away', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  });

  function renderWithSlot() {
    const field = makeApiField({ id: 'f1', ref: 'name', label: 'Name', fieldType: 'text' });
    return renderHook(() =>
      useBuildState(
        'sig_test',
        [field],
        [{ id: 'r1', capacity: 1, sortOrder: 0, values: { name: '' } }],
        defaultSettings,
        { title: 'Old', description: '' },
      ),
    );
  }

  function patches(fetchMock: ReturnType<typeof vi.fn>): [string, RequestInit][] {
    return (fetchMock.mock.calls as [string, RequestInit][]).filter(
      ([, init]) => init?.method === 'PATCH',
    );
  }

  it.each([
    ['pagehide', () => window.dispatchEvent(new Event('pagehide'))],
    [
      'visibilitychange to hidden',
      () => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
        document.dispatchEvent(new Event('visibilitychange'));
      },
    ],
  ])('sends every waiting save at once, with keepalive, on %s', async (_name, leave) => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: {} }));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderWithSlot();
    act(() => {
      result.current.editCell('r1', 'name', 'Pending');
      result.current.setCapacity('r1', 4);
      result.current.updateSignupMeta({ title: 'New title' });
    });
    expect(fetchMock).not.toHaveBeenCalled();

    await act(async () => {
      leave();
      await Promise.resolve();
    });

    const sent = patches(fetchMock);
    expect(sent.map(([url, init]) => [url, JSON.parse(String(init.body))])).toEqual([
      ['/api/slots/r1', { values: { name: 'Pending' } }],
      ['/api/slots/r1', { capacity: 4 }],
      ['/api/signups/sig_test', { title: 'New title' }],
    ]);
    for (const [, init] of sent) expect(init.keepalive).toBe(true);

    // Nothing is sent a second time when the debounce would have run.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    expect(patches(fetchMock)).toHaveLength(3);
  });

  it('sends nothing on a tab going visible, or with nothing waiting', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: {} }));
    vi.stubGlobal('fetch', fetchMock);
    renderWithSlot();
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('pagehide'));
      await Promise.resolve();
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('stops listening once the builder unmounts', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: {} }));
    vi.stubGlobal('fetch', fetchMock);
    const { result, unmount } = renderWithSlot();
    act(() => {
      result.current.editCell('r1', 'name', 'Pending');
    });
    unmount();
    await act(async () => {
      await Promise.resolve();
    });
    expect(patches(fetchMock)).toHaveLength(1);
    await act(async () => {
      window.dispatchEvent(new Event('pagehide'));
      await Promise.resolve();
    });
    expect(patches(fetchMock)).toHaveLength(1);
  });
});

describe('useBuildState rail while an edit waits', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('shows "Saving…" from the edit, and "Saved" only once nothing is waiting', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: {} }));
    vi.stubGlobal('fetch', fetchMock);
    const field = makeApiField({ id: 'f1', ref: 'name', label: 'Name', fieldType: 'text' });
    const { result } = renderHook(() =>
      useBuildState(
        'sig_test',
        [field],
        [{ id: 'r1', capacity: 1, sortOrder: 0, values: { name: '' } }],
        defaultSettings,
      ),
    );

    act(() => {
      result.current.editCell('r1', 'name', 'A');
    });
    expect(result.current.state.saveStatus.kind).toBe('saving');
    expect(fetchMock).not.toHaveBeenCalled();

    // The first edit's save lands while a second edit, made in "Saved"'s
    // window on main, is still waiting: the rail stays on "Saving…".
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
      result.current.setCapacity('r1', 3);
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.current.state.saveStatus.kind).toBe('saving');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.current.state.saveStatus.kind).toBe('saved');
  });

  it('shows "Saving…" while a title edit waits, then "Saved"', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: {} }));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderBuildWithMeta({ title: 'Old', description: '' });
    act(() => {
      result.current.updateSignupMeta({ title: 'New' });
    });
    expect(result.current.state.saveStatus.kind).toBe('saving');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    expect(result.current.state.saveStatus.kind).toBe('saved');
  });

  it('deletes a slot with ?force=true, since the slot editor has said what deleting does', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: {} }));
    vi.stubGlobal('fetch', fetchMock);
    const field = makeApiField({ id: 'f1', ref: 'name', label: 'Name', fieldType: 'text' });
    const { result } = renderHook(() =>
      useBuildState(
        'sig_test',
        [field],
        [{ id: 'r1', capacity: 1, sortOrder: 0, values: { name: 'A' } }],
        defaultSettings,
      ),
    );
    let deleted: boolean | undefined;
    await act(async () => {
      deleted = await result.current.deleteRow('r1');
    });
    const deletes = fetchMock.mock.calls.filter(
      ([, init]) => (init as RequestInit | undefined)?.method === 'DELETE',
    );
    expect(deletes.map(([url]) => String(url))).toEqual(['/api/slots/r1?force=true']);
    expect(result.current.state.rows).toEqual([]);
    expect(deleted).toBe(true);
  });

  it('says it deleted nothing when the server refuses, and keeps the slot', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          jsonResponse({ error: { code: 'internal', message: 'boom' } }, { status: 500 }),
        ),
    );
    const field = makeApiField({ id: 'f1', ref: 'name', label: 'Name', fieldType: 'text' });
    const { result } = renderHook(() =>
      useBuildState(
        'sig_test',
        [field],
        [{ id: 'r1', capacity: 1, sortOrder: 0, values: { name: 'A' } }],
        defaultSettings,
      ),
    );
    let deleted: boolean | undefined;
    await act(async () => {
      deleted = await result.current.deleteRow('r1');
    });
    expect(deleted).toBe(false);
    expect(result.current.state.rows.map((r) => r.id)).toEqual(['r1']);
    expect(result.current.state.saveStatus.kind).toBe('error');
  });

  it('does not stay on "Saving…" when the edited slot was deleted before its save', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: {} }));
    vi.stubGlobal('fetch', fetchMock);
    const field = makeApiField({ id: 'f1', ref: 'name', label: 'Name', fieldType: 'text' });
    const { result } = renderHook(() =>
      useBuildState(
        'sig_test',
        [field],
        [{ id: 'r1', capacity: 1, sortOrder: 0, values: { name: '' } }],
        defaultSettings,
      ),
    );
    act(() => {
      result.current.editCell('r1', 'name', 'A');
    });
    await act(async () => {
      await result.current.deleteRow('r1');
    });
    expect(result.current.state.saveStatus.kind).toBe('saving');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    expect(result.current.state.saveStatus.kind).toBe('saved');
    expect(
      fetchMock.mock.calls.filter(([, init]) => (init as RequestInit)?.method === 'PATCH'),
    ).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// setReminderField + reminder state mirroring
// ---------------------------------------------------------------------------

describe('useBuildState setReminderField', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const dateField = makeApiField({
    id: 'f-date',
    ref: 'date',
    label: 'Date',
    fieldType: 'date',
    sortOrder: 1,
    config: { fieldType: 'date' },
  });
  const textField = makeApiField({ id: 'f-what', ref: 'what', label: 'What', sortOrder: 0 });

  function settingsPatchBody(fetchMock: ReturnType<typeof vi.fn>): Partial<SignupSettings> {
    const patches = fetchMock.mock.calls.filter(
      (c) => String(c[0]) === '/api/signups/sig_test' && (c[1] as RequestInit).method === 'PATCH',
    );
    expect(patches).toHaveLength(1);
    const body = JSON.parse(String((patches[0]![1] as RequestInit).body)) as {
      settings: Partial<SignupSettings>;
    };
    return body.settings;
  }

  it('starts from settings: the anchor while reminders are on, null once they are off', () => {
    const on = renderHook(() =>
      useBuildState('sig_test', [textField, dateField], [], {
        ...defaultSettings,
        sendReminders: true,
        reminderFromFieldRef: 'date',
      }),
    );
    expect(on.result.current.state.reminderFieldRef).toBe('date');

    const off = renderHook(() =>
      useBuildState('sig_test', [textField, dateField], [], {
        ...defaultSettings,
        sendReminders: false,
        reminderFromFieldRef: 'date',
      }),
    );
    expect(off.result.current.state.reminderFieldRef).toBeNull();
  });

  it('ticking a field PATCHes settings with sendReminders on and that field as the anchor', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: {} }));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() =>
      useBuildState('sig_test', [textField, dateField], [], {
        ...defaultSettings,
        sendReminders: false,
        reminderFromFieldRef: 'date',
        groupByFieldRefs: ['what'],
      }),
    );

    await act(async () => {
      await result.current.setReminderField('date');
    });

    // Only what changed: the service merges it, so a setting changed in
    // another tab or by an assistant since the page opened is left alone.
    expect(settingsPatchBody(fetchMock)).toEqual({
      sendReminders: true,
      reminderFromFieldRef: 'date',
    });
    expect(result.current.state.reminderFieldRef).toBe('date');
    expect(result.current.state.groupByFieldRef).toBe('what');
    expect(result.current.state.saveStatus.kind).toBe('saved');
  });

  it('unticking PATCHes sendReminders off but keeps the anchor, which slots still take their instant from', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: {} }));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() =>
      useBuildState('sig_test', [textField, dateField], [], {
        ...defaultSettings,
        sendReminders: true,
        reminderFromFieldRef: 'date',
      }),
    );
    expect(result.current.state.reminderFieldRef).toBe('date');

    await act(async () => {
      await result.current.setReminderField(null);
    });

    // The anchor is not sent, so the server keeps it where it is.
    expect(settingsPatchBody(fetchMock)).toEqual({ sendReminders: false });
    expect(result.current.state.reminderFieldRef).toBeNull();
  });

  it('leaves state alone and reports the error when the PATCH is refused', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        jsonResponse(
          { error: { code: 'invalid_input', message: 'not a date field' } },
          { status: 400 },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() =>
      useBuildState('sig_test', [textField, dateField], [], {
        ...defaultSettings,
        sendReminders: false,
        reminderFromFieldRef: 'date',
      }),
    );

    await act(async () => {
      await result.current.setReminderField('what');
    });

    expect(result.current.state.reminderFieldRef).toBeNull();
    expect(result.current.state.saveStatus).toEqual({ kind: 'error', code: 'invalid_input' });
  });

  it('follows the anchor when the reminder field is deleted: the next date field, or off when none is left', async () => {
    const setupDay = makeApiField({
      id: 'f-setup',
      ref: 'setup-day',
      label: 'Setup day',
      fieldType: 'date',
      sortOrder: 2,
      config: { fieldType: 'date' },
    });
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: {} }));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() =>
      useBuildState('sig_test', [textField, dateField, setupDay], [], {
        ...defaultSettings,
        sendReminders: true,
        reminderFromFieldRef: 'date',
      }),
    );

    await act(async () => {
      await result.current.deleteField('f-date');
    });
    // Same rule as the server: the anchor moves to the first remaining date field.
    expect(result.current.state.reminderFieldRef).toBe('setup-day');

    await act(async () => {
      await result.current.deleteField('f-setup');
    });
    expect(result.current.state.reminderFieldRef).toBeNull();
  });

  it('does not switch reminders back on when the anchor moves while they are off', async () => {
    const setupDay = makeApiField({
      id: 'f-setup',
      ref: 'setup-day',
      label: 'Setup day',
      fieldType: 'date',
      sortOrder: 2,
      config: { fieldType: 'date' },
    });
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: {} }));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() =>
      useBuildState('sig_test', [textField, dateField, setupDay], [], {
        ...defaultSettings,
        sendReminders: false,
        reminderFromFieldRef: 'date',
      }),
    );

    await act(async () => {
      await result.current.deleteField('f-date');
    });
    // The anchor has moved to `setup-day` underneath, but the switch is still off.
    expect(result.current.state.reminderFieldRef).toBeNull();

    // Turning reminders on now uses the moved anchor, not the deleted field.
    await act(async () => {
      await result.current.setReminderField('setup-day');
    });
    expect(settingsPatchBody(fetchMock)).toEqual({
      sendReminders: true,
      reminderFromFieldRef: 'setup-day',
    });
    expect(result.current.state.reminderFieldRef).toBe('setup-day');
  });

  it('shows the group-by the server saved after a reminder save, not the one the page opened with', async () => {
    const saved: SignupSettings = {
      ...defaultSettings,
      sendReminders: true,
      reminderFromFieldRef: 'date',
      groupByFieldRefs: [],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ data: { id: 'sig_test', settings: saved } })),
    );
    const { result } = renderHook(() =>
      useBuildState('sig_test', [textField, dateField], [], {
        ...defaultSettings,
        sendReminders: false,
        reminderFromFieldRef: 'date',
        groupByFieldRefs: ['what'],
      }),
    );

    await act(async () => {
      await result.current.setReminderField('date');
    });

    expect(result.current.state.reminderFieldRef).toBe('date');
    expect(result.current.state.groupByFieldRef).toBeNull();
  });
});

describe('useBuildState setGroupBy', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const whatField = makeApiField({ id: 'f-what', ref: 'what', label: 'What', sortOrder: 0 });
  const dateField = makeApiField({
    id: 'f-date',
    ref: 'date',
    label: 'Date',
    fieldType: 'date',
    sortOrder: 1,
    config: { fieldType: 'date' },
  });

  function settingsPatchBodies(
    fetchMock: ReturnType<typeof vi.fn>,
  ): Array<Partial<SignupSettings>> {
    return fetchMock.mock.calls
      .filter(
        (c) => String(c[0]) === '/api/signups/sig_test' && (c[1] as RequestInit).method === 'PATCH',
      )
      .map(
        (c) =>
          (JSON.parse(String((c[1] as RequestInit).body)) as { settings: Partial<SignupSettings> })
            .settings,
      );
  }

  it('PATCHes only groupByFieldRefs, so settings changed elsewhere since the page opened survive', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: {} }));
    vi.stubGlobal('fetch', fetchMock);
    // Opened with reminders on; an assistant may have turned them off since.
    const { result } = renderHook(() =>
      useBuildState('sig_test', [whatField], [], { ...defaultSettings, sendReminders: true }),
    );

    await act(async () => {
      await result.current.setGroupBy('what');
    });
    await act(async () => {
      await result.current.setGroupBy(null);
    });

    expect(settingsPatchBodies(fetchMock)).toEqual([
      { groupByFieldRefs: ['what'] },
      { groupByFieldRefs: [] },
    ]);
    expect(result.current.state.groupByFieldRef).toBeNull();
    expect(result.current.state.saveStatus.kind).toBe('saved');
  });

  it('shows the settings the server saved, so reminders turned off elsewhere do not still look on', async () => {
    // An assistant turned reminders off after this tab opened; the merged
    // settings the PATCH returns say so.
    const saved: SignupSettings = {
      ...defaultSettings,
      sendReminders: false,
      reminderFromFieldRef: 'date',
      groupByFieldRefs: ['what'],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ data: { id: 'sig_test', settings: saved } })),
    );
    const { result } = renderHook(() =>
      useBuildState('sig_test', [whatField, dateField], [], {
        ...defaultSettings,
        sendReminders: true,
        reminderFromFieldRef: 'date',
      }),
    );
    expect(result.current.state.reminderFieldRef).toBe('date');

    await act(async () => {
      await result.current.setGroupBy('what');
    });

    expect(result.current.state.groupByFieldRef).toBe('what');
    // Off, so ticking the Date field's reminder box sends a save again.
    expect(result.current.state.reminderFieldRef).toBeNull();
    expect(result.current.state.saveStatus.kind).toBe('saved');
  });

  it('sends settings saves one at a time and shows their answers in click order', async () => {
    // Each PATCH gets the answer the test hands it, when the test hands it.
    const answer: Array<(res: Response) => void> = [];
    const answers = [0, 1].map(() => new Promise<Response>((resolve) => answer.push(resolve)));
    let sent = 0;
    const fetchMock = vi.fn((_input: RequestInfo | URL, _init?: RequestInit) => {
      const next = answers[sent++];
      if (next === undefined) throw new Error('unexpected third PATCH');
      return next;
    });
    vi.stubGlobal('fetch', fetchMock);
    const opened: SignupSettings = {
      ...defaultSettings,
      sendReminders: true,
      reminderFromFieldRef: 'date',
    };
    const { result } = renderHook(() =>
      useBuildState('sig_test', [whatField, dateField], [], opened),
    );

    let groupBySave!: Promise<void>;
    let reminderSave!: Promise<void>;
    await act(async () => {
      groupBySave = result.current.setGroupBy('date');
      reminderSave = result.current.setReminderField(null);
    });
    // The reminder save waits until the group-by save has its answer.
    expect(settingsPatchBodies(fetchMock)).toEqual([{ groupByFieldRefs: ['date'] }]);

    // Hand over the second save's answer first, as if the two had finished
    // out of order. Nothing moves until the first save has its own.
    await act(async () => {
      answer[1]!(
        jsonResponse({
          data: { settings: { ...opened, groupByFieldRefs: ['date'], sendReminders: false } },
        }),
      );
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.current.state.groupByFieldRef).toBeNull();
    expect(result.current.state.saveStatus.kind).toBe('saving');

    await act(async () => {
      answer[0]!(jsonResponse({ data: { settings: { ...opened, groupByFieldRefs: ['date'] } } }));
      await groupBySave;
      await reminderSave;
    });

    expect(settingsPatchBodies(fetchMock)).toEqual([
      { groupByFieldRefs: ['date'] },
      { sendReminders: false },
    ]);
    // The later save's answer is the one shown, not the earlier save's
    // snapshot from before reminders went off.
    expect(result.current.state.groupByFieldRef).toBe('date');
    expect(result.current.state.reminderFieldRef).toBeNull();
    expect(result.current.state.saveStatus.kind).toBe('saved');
  });

  it('still sends the next settings save after one fails', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ error: { code: 'invalid_input', message: 'Nope.' } }, { status: 400 }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          data: {
            settings: { ...defaultSettings, sendReminders: false, reminderFromFieldRef: 'date' },
          },
        }),
      );
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() =>
      useBuildState('sig_test', [whatField, dateField], [], {
        ...defaultSettings,
        sendReminders: true,
        reminderFromFieldRef: 'date',
      }),
    );

    await act(async () => {
      void result.current.setGroupBy('what');
      await result.current.setReminderField(null);
    });

    expect(settingsPatchBodies(fetchMock)).toEqual([
      { groupByFieldRefs: ['what'] },
      { sendReminders: false },
    ]);
    expect(result.current.state.groupByFieldRef).toBeNull();
    expect(result.current.state.reminderFieldRef).toBeNull();
    expect(result.current.state.saveStatus.kind).toBe('saved');
  });
});

describe('useBuildState settings naming a field this tab has not loaded', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const whatField = makeApiField({ id: 'f-what', ref: 'what', label: 'What', sortOrder: 0 });
  const eventDay = makeApiField({
    id: 'f-event',
    ref: 'event-day',
    label: 'Event day',
    fieldType: 'date',
    sortOrder: 1,
    config: { fieldType: 'date' },
  });
  // An assistant added "Event day" and moved reminders to it after this tab
  // opened, so the merged settings the PATCH returns name a field it lacks.
  const saved: SignupSettings = {
    ...defaultSettings,
    sendReminders: true,
    reminderFromFieldRef: 'event-day',
    groupByFieldRefs: ['what'],
  };

  function routedFetch(fields: () => Response) {
    return vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === '/api/signups/sig_test/fields' && init?.method === 'GET') {
        return Promise.resolve(fields());
      }
      return Promise.resolve(jsonResponse({ data: { id: 'sig_test', settings: saved } }));
    });
  }

  it('fetches the field list, so the reminder field it adopts is one the tab can show', async () => {
    const fetchMock = routedFetch(() => jsonResponse({ data: [whatField, eventDay] }));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() =>
      useBuildState('sig_test', [whatField], [], defaultSettings),
    );

    await act(async () => {
      await result.current.setGroupBy('what');
    });

    expect(result.current.state.fields.map((f) => f.ref)).toEqual(['what', 'event-day']);
    expect(result.current.state.reminderFieldRef).toBe('event-day');
    expect(result.current.state.groupByFieldRef).toBe('what');
    expect(result.current.state.saveStatus.kind).toBe('saved');
  });

  it('does not fetch fields when every field the settings name is loaded', async () => {
    const fetchMock = routedFetch(() => jsonResponse({ data: [whatField, eventDay] }));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() =>
      useBuildState('sig_test', [whatField, eventDay], [], defaultSettings),
    );

    await act(async () => {
      await result.current.setGroupBy('what');
    });

    const gets = fetchMock.mock.calls.filter((c) => c[1]?.method === 'GET');
    expect(gets).toHaveLength(0);
    expect(result.current.state.reminderFieldRef).toBe('event-day');
  });

  it('still shows the save as saved when the field fetch fails', async () => {
    const fetchMock = routedFetch(() =>
      jsonResponse({ error: { code: 'internal' } }, { status: 500 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() =>
      useBuildState('sig_test', [whatField], [], defaultSettings),
    );

    await act(async () => {
      await result.current.setGroupBy('what');
    });

    expect(result.current.state.fields.map((f) => f.ref)).toEqual(['what']);
    expect(result.current.state.groupByFieldRef).toBe('what');
    expect(result.current.state.saveStatus.kind).toBe('saved');
  });
});

// ---------------------------------------------------------------------------
// useBuildState renameGroup
// ---------------------------------------------------------------------------

describe('useBuildState renameGroup', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const dateField = makeApiField({
    id: 'f-date',
    ref: 'date',
    label: 'Date',
    fieldType: 'date',
    config: { fieldType: 'date' },
  });
  const slots: BuildSlot[] = [
    { id: 'r1', capacity: null, sortOrder: 0, values: { date: '2026-11-14', item: 'Cups' } },
    { id: 'r2', capacity: null, sortOrder: 1, values: { date: '2026-11-14', item: 'Plates' } },
    { id: 'r3', capacity: null, sortOrder: 2, values: { date: '2026-11-15', item: 'Napkins' } },
  ];

  function renderGrouped() {
    return renderHook(() => useBuildState('sig_test', [dateField], slots, defaultSettings));
  }

  it('saves the new heading on every row in the group straight away, once each', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: {} }));
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderGrouped();
    let saved: boolean | undefined;
    await act(async () => {
      saved = await result.current.renameGroup('date', ['r1', 'r2'], '2026-11-21');
    });

    expect(saved).toBe(true);
    expect(result.current.state.rows.map((r) => r.values['date'])).toEqual([
      '2026-11-21',
      '2026-11-21',
      '2026-11-15',
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const calls = fetchMock.mock.calls as [string, RequestInit][];
    expect(calls.map(([url]) => url)).toEqual(['/api/slots/r1', '/api/slots/r2']);
    expect(calls.map(([, init]) => init.method)).toEqual(['PATCH', 'PATCH']);
    expect(JSON.parse(String(calls[0]?.[1].body))).toEqual({
      values: { date: '2026-11-21' },
    });
    expect(result.current.state.saveStatus.kind).toBe('saved');
  });

  it('puts the rows back to their saved value when the server refuses', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        jsonResponse(
          { error: { code: 'invalid_input', message: '"date" must be a real date as YYYY-MM-DD' } },
          { ok: false, status: 400 },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderGrouped();
    let saved: boolean | undefined;
    await act(async () => {
      saved = await result.current.renameGroup('date', ['r1', 'r2'], 'Sat, Nov 21');
    });

    expect(saved).toBe(false);
    expect(result.current.state.rows.map((r) => r.values['date'])).toEqual([
      '2026-11-14',
      '2026-11-14',
      '2026-11-15',
    ]);
    expect(result.current.state.saveStatus.kind).toBe('error');
  });

  it('sends a Number heading that is not a number, so the server refuses it rather than blanking the field', async () => {
    const tableField = makeApiField({
      id: 'f-table',
      ref: 'table',
      label: 'Table',
      fieldType: 'number',
      config: { fieldType: 'number' },
    });
    const tableSlots: BuildSlot[] = [
      { id: 'r1', capacity: null, sortOrder: 0, values: { table: 3, item: 'Cups' } },
      { id: 'r2', capacity: null, sortOrder: 1, values: { table: 3, item: 'Plates' } },
    ];
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        jsonResponse(
          { error: { code: 'invalid_input', message: '"table" must be a number' } },
          { ok: false, status: 400 },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() =>
      useBuildState('sig_test', [tableField], tableSlots, defaultSettings),
    );
    let saved: boolean | undefined;
    await act(async () => {
      saved = await result.current.renameGroup('table', ['r1', 'r2'], 'abc');
    });

    const bodies = (fetchMock.mock.calls as [string, RequestInit][]).map(
      ([, init]) => JSON.parse(String(init.body)) as { values: Record<string, unknown> },
    );
    expect(bodies.map((b) => b.values)).toEqual([{ table: 'abc' }, { table: 'abc' }]);
    expect(saved).toBe(false);
    expect(result.current.state.rows.map((r) => r.values['table'])).toEqual(['3', '3']);
    expect(result.current.state.saveStatus.kind).toBe('error');
  });
});

// ---------------------------------------------------------------------------
// useBuildState editCell refused by the server (#514)
// ---------------------------------------------------------------------------

describe('useBuildState editCell when the server refuses a value', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const itemField = makeApiField({ id: 'f-item', ref: 'item', label: 'Item' });
  const noteField = makeApiField({ id: 'f-note', ref: 'note', label: 'Note', sortOrder: 1 });
  const slot: BuildSlot = {
    id: 'r1',
    capacity: 2,
    sortOrder: 0,
    values: { item: 'Fruit', note: '' },
  };

  // Refuses a slot PATCH whose values hold more than 200 characters, as the
  // slot service does for a text field with the default maxLength.
  function stubRefusingServer() {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { values?: Record<string, unknown> };
      const tooLong = Object.values(body.values ?? {}).some(
        (v) => typeof v === 'string' && v.length > 200,
      );
      return tooLong
        ? jsonResponse({ error: { code: 'invalid_input', message: 'Too long' } }, { status: 400 })
        : jsonResponse({ data: {} });
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  function render() {
    return renderHook(() =>
      useBuildState('sig_test', [itemField, noteField], [slot], defaultSettings),
    );
  }

  it('puts the last saved value back and keeps the error showing', async () => {
    vi.useFakeTimers();
    stubRefusingServer();
    const { result } = render();

    act(() => result.current.editCell('r1', 'item', 'x'.repeat(201)));
    await act(async () => {
      await vi.runAllTimersAsync();
    });

    expect(result.current.state.rows[0]?.values['item']).toBe('Fruit');
    expect(result.current.state.saveStatus).toEqual({ kind: 'error', code: 'invalid_input' });
  });

  it('lets a later edit to another field in the row save', async () => {
    vi.useFakeTimers();
    const fetchMock = stubRefusingServer();
    const { result } = render();

    act(() => result.current.editCell('r1', 'item', 'x'.repeat(201)));
    await act(async () => {
      await vi.runAllTimersAsync();
    });
    act(() => result.current.editCell('r1', 'note', 'Bring napkins'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });

    const last = fetchMock.mock.calls.at(-1) as [string, RequestInit];
    expect(JSON.parse(String(last[1].body))).toEqual({ values: { note: 'Bring napkins' } });
    expect(result.current.state.rows[0]?.values).toEqual({ item: 'Fruit', note: 'Bring napkins' });
    expect(result.current.state.saveStatus.kind).toBe('saved');
  });

  it('rolls back from the last value that saved, not the one the page opened with', async () => {
    vi.useFakeTimers();
    stubRefusingServer();
    const { result } = render();

    act(() => result.current.editCell('r1', 'item', 'Orange slices'));
    await act(async () => {
      await vi.runAllTimersAsync();
    });
    act(() => result.current.editCell('r1', 'item', 'x'.repeat(201)));
    await act(async () => {
      await vi.runAllTimersAsync();
    });

    expect(result.current.state.rows[0]?.values['item']).toBe('Orange slices');
  });

  it('keeps an edit made while the refused save was in flight', async () => {
    vi.useFakeTimers();
    let refuse: (res: Response) => void = () => {};
    const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) =>
      String(init?.body).includes('x'.repeat(201))
        ? new Promise<Response>((resolve) => {
            refuse = resolve;
          })
        : Promise.resolve(jsonResponse({ data: {} })),
    );
    vi.stubGlobal('fetch', fetchMock);
    const { result } = render();

    act(() => result.current.editCell('r1', 'item', 'x'.repeat(201)));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    // The organizer types again in the same cell while the refused save is out.
    act(() => result.current.editCell('r1', 'item', 'Juice boxes'));
    await act(async () => {
      refuse(
        jsonResponse({ error: { code: 'invalid_input', message: 'Too long' } }, { status: 400 }),
      );
      await Promise.resolve();
    });
    expect(result.current.state.rows[0]?.values['item']).toBe('Juice boxes');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(result.current.state.rows[0]?.values['item']).toBe('Juice boxes');
    expect(result.current.state.saveStatus.kind).toBe('saved');
  });
});

// ---------------------------------------------------------------------------
// useBuildState setCapacity refused by the server (#1177)
// ---------------------------------------------------------------------------

describe('useBuildState setCapacity when the server refuses the number', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const itemField = makeApiField({ id: 'f-item', ref: 'item', label: 'Item' });
  const slot: BuildSlot = { id: 'r1', capacity: 3, sortOrder: 0, values: { item: 'Fruit' } };
  const belowTaken = () =>
    jsonResponse(
      {
        error: {
          code: 'conflict',
          message: '3 spots are already taken',
          details: { reason: 'capacity_below_taken', taken: 3 },
        },
      },
      { status: 409 },
    );

  // Refuses any capacity under 3, as the slot service does for a slot with
  // three spots taken.
  function stubRefusingServer() {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { capacity?: number | null };
      return typeof body.capacity === 'number' && body.capacity < 3
        ? belowTaken()
        : jsonResponse({ data: {} });
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  function render() {
    return renderHook(() => useBuildState('sig_test', [itemField], [slot], defaultSettings));
  }

  it('puts the last saved number back and leaves the rail quiet, since the slot says why', async () => {
    vi.useFakeTimers();
    stubRefusingServer();
    const { result } = render();

    act(() => result.current.setCapacity('r1', 1));
    await act(async () => {
      await vi.runAllTimersAsync();
    });

    expect(result.current.state.rows[0]?.capacity).toBe(3);
    expect(result.current.capacityRefusal('r1')).toBe(3);
    expect(result.current.state.saveStatus).toEqual({ kind: 'idle' });
  });

  it('rolls back to the last number that saved, not the one the page opened with', async () => {
    vi.useFakeTimers();
    stubRefusingServer();
    const { result } = render();

    act(() => result.current.setCapacity('r1', 5));
    await act(async () => {
      await vi.runAllTimersAsync();
    });
    act(() => result.current.setCapacity('r1', 2));
    await act(async () => {
      await vi.runAllTimersAsync();
    });

    expect(result.current.state.rows[0]?.capacity).toBe(5);
  });

  it('keeps a number set while the refused save was in flight', async () => {
    vi.useFakeTimers();
    let refuse: (res: Response) => void = () => {};
    const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) =>
      String(init?.body).includes('"capacity":1')
        ? new Promise<Response>((resolve) => {
            refuse = resolve;
          })
        : Promise.resolve(jsonResponse({ data: {} })),
    );
    vi.stubGlobal('fetch', fetchMock);
    const { result } = render();

    act(() => result.current.setCapacity('r1', 1));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    // The organizer changes Spots again while the refused save is out.
    act(() => result.current.setCapacity('r1', 4));
    await act(async () => {
      refuse(belowTaken());
      await Promise.resolve();
    });
    expect(result.current.state.rows[0]?.capacity).toBe(4);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(result.current.state.rows[0]?.capacity).toBe(4);
    expect(result.current.state.saveStatus.kind).toBe('saved');
    // The refusal was of a number no longer shown, so the slot keeps none.
    expect(result.current.capacityRefusal('r1')).toBeUndefined();
  });

  it('keeps the refusal on the slot it was about, with the server’s count', async () => {
    vi.useFakeTimers();
    stubRefusingServer();
    const { result } = render();
    expect(result.current.capacityRefusal('r1')).toBeUndefined();

    act(() => result.current.setCapacity('r1', 1));
    await act(async () => {
      await vi.runAllTimersAsync();
    });

    expect(result.current.capacityRefusal('r1')).toBe(3);
    expect(result.current.capacityRefusal('r2')).toBeUndefined();
  });

  it('drops the refusal once the organizer changes Spots again', async () => {
    vi.useFakeTimers();
    stubRefusingServer();
    const { result } = render();

    act(() => result.current.setCapacity('r1', 1));
    await act(async () => {
      await vi.runAllTimersAsync();
    });
    act(() => result.current.setCapacity('r1', 6));

    expect(result.current.capacityRefusal('r1')).toBeUndefined();
  });

  it('keeps the refusal while a later number is also refused, with the newer count', async () => {
    vi.useFakeTimers();
    let taken = 3;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(
          {
            error: {
              code: 'conflict',
              message: 'spots are already taken',
              details: { reason: 'capacity_below_taken', taken },
            },
          },
          { status: 409 },
        ),
      ),
    );
    const { result } = render();

    act(() => result.current.setCapacity('r1', 1));
    await act(async () => {
      await vi.runAllTimersAsync();
    });
    taken = 4;
    act(() => result.current.setCapacity('r1', 2));
    await act(async () => {
      await vi.runAllTimersAsync();
    });

    expect(result.current.capacityRefusal('r1')).toBe(4);
  });

  it('keeps no refusal on the slot for a refusal of another kind', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({ error: { code: 'forbidden', message: 'no' } }, { status: 403 }),
      ),
    );
    const { result } = render();

    act(() => result.current.setCapacity('r1', 1));
    await act(async () => {
      await vi.runAllTimersAsync();
    });

    expect(result.current.capacityRefusal('r1')).toBeUndefined();
    expect(result.current.state.saveStatus).toMatchObject({ kind: 'error', code: 'forbidden' });
  });
});

// ---------------------------------------------------------------------------
// useBuildState flushPendingSaves (Publish waits on it)
// ---------------------------------------------------------------------------

describe('useBuildState flushPendingSaves', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const itemField = makeApiField({ id: 'f-item', ref: 'item', label: 'Item' });
  const slots: BuildSlot[] = [
    { id: 'r1', capacity: 2, sortOrder: 0, values: { item: 'Fruit' } },
    { id: 'r2', capacity: 1, sortOrder: 1, values: { item: 'Napkins' } },
  ];

  type Hook = ReturnType<typeof useBuildState>;

  // Answers each request only when told to, oldest first.
  function stubSlowServer() {
    const waiting: ((res: Response) => void)[] = [];
    const fetchMock = vi.fn(
      (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Promise<Response>((resolve) => {
          waiting.push(resolve);
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    return {
      fetchMock,
      answer: (res: Response = jsonResponse({ data: {} })) => waiting.shift()?.(res),
    };
  }

  function render() {
    return renderHook(() => useBuildState('sig_test', [itemField], slots, defaultSettings));
  }

  /** Starts a flush and reports whether it has resolved yet. */
  /** Starts a flush and reports whether it has resolved yet, and to what. */
  function startFlush(result: { current: Hook }) {
    let done = false;
    let saved: boolean | null = null;
    let promise: Promise<void> = Promise.resolve();
    act(() => {
      promise = result.current.flushPendingSaves().then((value) => {
        done = true;
        saved = value;
      });
    });
    return { promise, done: () => done, saved: () => saved };
  }

  async function settle() {
    await act(async () => {
      for (let i = 0; i < 20; i++) await Promise.resolve();
    });
  }

  it('sends a pending cell edit at once and waits for it', async () => {
    vi.useFakeTimers();
    const server = stubSlowServer();
    const { result } = render();

    act(() => result.current.editCell('r1', 'item', 'Juice boxes'));
    expect(server.fetchMock).not.toHaveBeenCalled();
    const flush = startFlush(result);
    expect(server.fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = server.fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/slots/r1');
    expect(JSON.parse(String(init?.body))).toEqual({ values: { item: 'Juice boxes' } });

    await settle();
    expect(flush.done()).toBe(false);
    await act(async () => {
      server.answer();
      await flush.promise;
    });
    expect(flush.saved()).toBe(true);
    expect(result.current.state.saveStatus.kind).toBe('saved');
  });

  it('does not send the flushed edit again when its debounce would have run, or on unmount', async () => {
    vi.useFakeTimers();
    const server = stubSlowServer();
    const { result, unmount } = render();

    act(() => result.current.editCell('r1', 'item', 'Juice boxes'));
    act(() => result.current.setCapacity('r2', 3));
    const flush = startFlush(result);
    await act(async () => {
      server.answer();
      server.answer();
      await flush.promise;
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    unmount();
    await Promise.resolve();

    expect(server.fetchMock).toHaveBeenCalledTimes(2);
    expect(server.fetchMock.mock.calls.map(([u, i]) => [u, JSON.parse(String(i?.body))])).toEqual([
      ['/api/slots/r1', { values: { item: 'Juice boxes' } }],
      ['/api/slots/r2', { capacity: 3 }],
    ]);
  });

  it('waits for a debounced save that is already in flight', async () => {
    vi.useFakeTimers();
    const server = stubSlowServer();
    const { result } = render();

    act(() => result.current.editCell('r1', 'item', 'Juice boxes'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(server.fetchMock).toHaveBeenCalledTimes(1);

    const flush = startFlush(result);
    await settle();
    expect(server.fetchMock).toHaveBeenCalledTimes(1);
    expect(flush.done()).toBe(false);
    await act(async () => {
      server.answer();
      await flush.promise;
    });
    expect(flush.done()).toBe(true);
  });

  const newSlot: BuildSlot = { id: 'r3', capacity: 1, sortOrder: 2, values: {} };
  const newField = makeApiField({ id: 'f-where', ref: 'where', label: 'Where', sortOrder: 1 });

  it.each<[string, (hook: Hook) => Promise<unknown>, unknown]>([
    ['an added slot', (hook) => hook.addRow(), newSlot],
    ['a deleted slot', (hook) => hook.deleteRow('r2'), {}],
    // Duplicate, just before Publish: the copy is saved before the check reads.
    [
      'a duplicated slot',
      (hook) => hook.duplicateRow('r1'),
      [{ ...newSlot, values: { item: 'Fruit' } }],
    ],
    ['a moved slot', (hook) => hook.moveRow(0, 1), {}],
    ['a renamed group', (hook) => hook.renameGroup('item', ['r1', 'r2'], 'Cups'), {}],
    ['a changed setting', (hook) => hook.setGroupBy('item'), {}],
    [
      'an added field',
      (hook) => hook.addField('Where', { fieldType: 'text', maxLength: 200 }),
      newField,
    ],
  ])('waits for %s while its save is in flight', async (_name, start, data) => {
    vi.useFakeTimers();
    const server = stubSlowServer();
    const { result } = render();

    act(() => {
      void start(result.current);
    });
    await settle();
    const sent = server.fetchMock.mock.calls.length;
    expect(sent).toBeGreaterThan(0);
    const flush = startFlush(result);
    await settle();
    expect(flush.done()).toBe(false);
    expect(server.fetchMock).toHaveBeenCalledTimes(sent);

    await act(async () => {
      for (let i = 0; i < sent; i++) server.answer(jsonResponse({ data }));
      await flush.promise;
    });
    expect(flush.done()).toBe(true);
    expect(result.current.state.saveStatus.kind).toBe('saved');
  });

  it('waits for a settings save queued behind another', async () => {
    vi.useFakeTimers();
    const server = stubSlowServer();
    const { result } = render();

    act(() => {
      void result.current.setGroupBy('item');
      void result.current.setReminderField(null);
    });
    const flush = startFlush(result);
    await settle();
    // The second waits for the first to be answered before it is sent.
    expect(server.fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => {
      server.answer();
      await vi.waitFor(() => expect(server.fetchMock).toHaveBeenCalledTimes(2));
    });
    expect(flush.done()).toBe(false);
    await act(async () => {
      server.answer();
      await flush.promise;
    });
    expect(flush.done()).toBe(true);
  });

  it('resolves to false when a save fails, leaving its error showing', async () => {
    vi.useFakeTimers();
    const server = stubSlowServer();
    const { result } = render();

    act(() => result.current.editCell('r1', 'item', 'Juice boxes'));
    const flush = startFlush(result);
    await act(async () => {
      server.answer(jsonResponse({ error: { code: 'forbidden', message: 'No' } }, { status: 403 }));
      await flush.promise;
    });
    expect(flush.saved()).toBe(false);
    expect(result.current.state.saveStatus).toEqual({ kind: 'error', code: 'forbidden' });
  });

  it('resolves at once when nothing is waiting or in flight, after an earlier flush too', async () => {
    vi.useFakeTimers();
    const server = stubSlowServer();
    const { result } = render();

    const first = startFlush(result);
    await settle();
    expect(first.done()).toBe(true);

    act(() => result.current.editCell('r1', 'item', 'Juice boxes'));
    const second = startFlush(result);
    await act(async () => {
      server.answer();
      await second.promise;
    });
    const third = startFlush(result);
    await settle();
    expect(third.done()).toBe(true);
    expect(server.fetchMock).toHaveBeenCalledTimes(1);
  });

  it('waits for a save that one ending sets off', async () => {
    // A list choice is added, then the cell that uses it is set, as the
    // slot editor's list picker does.
    vi.useFakeTimers();
    const server = stubSlowServer();
    const { result } = render();

    act(() => {
      void result.current
        .updateField('f-item', { name: 'Item' })
        .then(() => result.current.editCell('r1', 'item', 'Cups'));
    });
    await settle();
    const flush = startFlush(result);
    await act(async () => {
      server.answer(jsonResponse({ data: itemField }));
      await vi.waitFor(() => expect(server.fetchMock).toHaveBeenCalledTimes(2));
    });
    expect(flush.done()).toBe(false);
    expect(server.fetchMock.mock.calls[1]?.[0]).toBe('/api/slots/r1');
    await act(async () => {
      server.answer();
      await flush.promise;
    });
    expect(flush.saved()).toBe(true);
  });

  it('counts a group rename the server refuses as not saved', async () => {
    vi.useFakeTimers();
    const server = stubSlowServer();
    const { result } = render();

    act(() => {
      void result.current.renameGroup('item', ['r1', 'r2'], 'Cups');
    });
    const flush = startFlush(result);
    await act(async () => {
      server.answer();
      server.answer(jsonResponse({ error: { code: 'internal' } }, { status: 500 }));
      await flush.promise;
    });
    expect(flush.saved()).toBe(false);
  });

  it('still waits for the saves a tab sent as it went, after it has gone', async () => {
    vi.useFakeTimers();
    const server = stubSlowServer();
    const { result, unmount } = render();
    const { flushPendingSaves } = result.current;

    act(() => result.current.editCell('r1', 'item', 'Juice boxes'));
    unmount();
    expect(server.fetchMock).toHaveBeenCalledTimes(1);
    let saved: boolean | null = null;
    const flushed = flushPendingSaves().then((value) => {
      saved = value;
    });
    await Promise.resolve();
    expect(saved).toBeNull();
    // Nothing is sent twice.
    expect(server.fetchMock).toHaveBeenCalledTimes(1);
    server.answer(jsonResponse({ error: { code: 'forbidden' } }, { status: 403 }));
    await flushed;
    expect(saved).toBe(false);
  });
});

describe('useBuildState addRow', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('resolves to the new slot’s id, for the check’s Add a slot to open it', async () => {
    const slot: BuildSlot = { id: 'r9', capacity: 1, sortOrder: 0, values: {} };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ data: slot })));
    const { result } = renderBuild([]);
    let id: string | null = null;
    await act(async () => {
      id = await result.current.addRow();
    });
    expect(id).toBe('r9');
    expect(result.current.state.rows.map((r) => r.id)).toEqual(['r9']);
  });

  it('resolves to null when the server refuses it, which shows the error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ error: { code: 'forbidden' } }, { status: 403 })),
    );
    const { result } = renderBuild([]);
    let id: string | null = 'unset';
    await act(async () => {
      id = await result.current.addRow();
    });
    expect(id).toBeNull();
    expect(result.current.state.saveStatus).toEqual({ kind: 'error', code: 'forbidden' });
  });
});

describe('useBuildState slot writes behind a list choice being added', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const courseField = makeApiField({
    id: 'f-course',
    ref: 'course',
    label: 'Course',
    fieldType: 'enum',
    config: { fieldType: 'enum', choices: ['Main'] },
  });
  const withDessert = {
    ...courseField,
    config: { fieldType: 'enum' as const, choices: ['Main', 'Dessert'] },
  };

  // Answers each request only when told to, oldest first.
  function stubSlowServer() {
    const waiting: { resolve: (res: Response) => void; reject: (e: Error) => void }[] = [];
    const fetchMock = vi.fn(
      (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          waiting.push({ resolve, reject });
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    return {
      fetchMock,
      answer: (res: Response) => waiting.shift()?.resolve(res),
      // The request never gets an answer, as when the browser drops it.
      drop: () => waiting.shift()?.reject(new TypeError('Failed to fetch')),
    };
  }

  function render() {
    return renderHook(() =>
      useBuildState(
        'sig_test',
        [courseField],
        [{ id: 'r1', capacity: 2, sortOrder: 0, values: { course: 'Main' } }],
        defaultSettings,
      ),
    );
  }

  async function settle() {
    await act(async () => {
      for (let i = 0; i < 20; i++) await Promise.resolve();
    });
  }

  it("holds a cell's save until the field has the new choice", async () => {
    vi.useFakeTimers();
    const server = stubSlowServer();
    const { result } = render();

    act(() => {
      void result.current.updateField('f-course', { config: withDessert.config });
      result.current.editCell('r1', 'course', 'Dessert');
    });
    expect(result.current.state.rows[0]!.values['course']).toBe('Dessert');
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    await settle();
    expect(server.fetchMock).toHaveBeenCalledTimes(1);
    expect(server.fetchMock.mock.calls[0]![0]).toBe('/api/signups/sig_test/fields/f-course');

    await act(async () => {
      server.answer(jsonResponse({ data: withDessert }));
    });
    await settle();
    expect(server.fetchMock).toHaveBeenCalledTimes(2);
    const [url, init] = server.fetchMock.mock.calls[1]!;
    expect(url).toBe('/api/slots/r1');
    expect(JSON.parse(String(init?.body))).toEqual({ values: { course: 'Dessert' } });
  });

  it('copies the new choice on a Duplicate, sent once the field has it', async () => {
    const server = stubSlowServer();
    const { result } = render();

    let copied: Promise<string | null> = Promise.resolve(null);
    act(() => {
      void result.current.updateField('f-course', { config: withDessert.config });
      result.current.editCell('r1', 'course', 'Dessert');
    });
    act(() => {
      copied = result.current.duplicateRow('r1');
    });
    await settle();
    expect(server.fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      server.answer(jsonResponse({ data: withDessert }));
    });
    await settle();
    const [url, init] = server.fetchMock.mock.calls[1]!;
    expect(url).toBe('/api/signups/sig_test/slots/bulk');
    expect(JSON.parse(String(init?.body)).rows[0].values).toEqual({ course: 'Dessert' });
    await act(async () => {
      server.answer(
        jsonResponse(
          { data: [{ id: 'r2', capacity: 2, sortOrder: 1, values: { course: 'Dessert' } }] },
          { status: 201 },
        ),
      );
      await copied;
    });
  });

  it("holds Add a slot's POST until the field has the new choice", async () => {
    const server = stubSlowServer();
    const { result } = render();

    let added: Promise<string | null> = Promise.resolve(null);
    act(() => {
      void result.current.updateField('f-course', { config: withDessert.config });
    });
    act(() => {
      added = result.current.addRow({ values: { course: 'Dessert' } });
    });
    await settle();
    expect(server.fetchMock).toHaveBeenCalledTimes(1);
    expect(server.fetchMock.mock.calls[0]![0]).toBe('/api/signups/sig_test/fields/f-course');

    await act(async () => {
      server.answer(jsonResponse({ data: withDessert }));
    });
    await settle();
    expect(server.fetchMock).toHaveBeenCalledTimes(2);
    const [url, init] = server.fetchMock.mock.calls[1]!;
    expect(url).toBe('/api/signups/sig_test/slots');
    expect(JSON.parse(String(init?.body)).values).toEqual({ course: 'Dessert' });
    await act(async () => {
      server.answer(
        jsonResponse(
          { data: { id: 'r2', capacity: 1, sortOrder: 1, values: { course: 'Dessert' } } },
          { status: 201 },
        ),
      );
      await added;
    });
  });
});

// ---------------------------------------------------------------------------
// useBuildState field saves the server hasn't answered yet (#1490)
// ---------------------------------------------------------------------------

describe('useBuildState field saves not answered yet', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const listField = makeApiField({
    id: 'f-kind',
    ref: 'kind',
    label: 'Kind',
    fieldType: 'enum',
    config: { fieldType: 'enum', choices: ['Cake'] },
  });
  const dateField = makeApiField({
    id: 'f-date',
    ref: 'date',
    label: 'Date',
    fieldType: 'date',
    sortOrder: 1,
    config: { fieldType: 'date' },
  });
  const withChoices = (...choices: string[]) => ({
    config: { fieldType: 'enum' as const, choices },
  });
  const refusal = () =>
    jsonResponse(
      { error: { code: 'conflict', details: { reason: 'invalidates_slot_values' } } },
      { status: 409 },
    );

  // Holds every request until the test answers it, by its place in the calls.
  function stubSlowServer() {
    const waiting: ((res: Response) => void)[] = [];
    const fetchMock = vi.fn(
      (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Promise<Response>((resolve) => {
          waiting.push(resolve);
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    return {
      urls: () => fetchMock.mock.calls.map(([url]) => String(url)),
      answer: (call: number, res: Response) =>
        act(async () => {
          waiting[call]!(res);
          for (let i = 0; i < 20; i++) await Promise.resolve();
        }),
    };
  }

  function render() {
    const server = stubSlowServer();
    const { result } = renderHook(() =>
      useBuildState('sig_test', [listField, dateField], [], {
        ...defaultSettings,
        reminderFromFieldRef: 'date',
      }),
    );
    const kind = () => result.current.state.fields.find((f) => f.id === 'f-kind')!;
    return { ...server, result, kind };
  }

  it('show in the column list as soon as they are sent', async () => {
    const { result, kind, answer } = render();
    act(() => {
      void result.current.updateField('f-kind', { name: 'Bake' });
    });
    expect(kind()).toMatchObject({ name: 'Bake', config: listField.config });
    // The server's own answer is what stays.
    await answer(0, jsonResponse({ data: { ...listField, label: 'Bakes' } }));
    expect(kind().name).toBe('Bakes');
    expect(result.current.state.saveStatus).toEqual({ kind: 'saved' });
  });

  it('go from the list when refused, and the rail says why', async () => {
    const { result, kind, answer } = render();
    act(() => {
      void result.current.updateField('f-kind', { config: { fieldType: 'number' } });
    });
    expect(kind().config).toEqual({ fieldType: 'number' });
    await answer(0, refusal());
    expect(kind()).toMatchObject({ name: 'Kind', config: listField.config });
    expect(result.current.state.saveStatus).toEqual({
      kind: 'error',
      code: 'conflict',
      details: { reason: 'invalidates_slot_values' },
    });
  });

  it('keep showing past the answer to an earlier one, which is what a refusal goes back to', async () => {
    const { result, kind, answer } = render();
    act(() => {
      void result.current.updateField('f-kind', withChoices('Cake', 'Pie'));
    });
    act(() => {
      void result.current.updateField('f-kind', withChoices('Cake', 'Pie', 'Tart'));
    });
    await answer(0, jsonResponse({ data: { ...listField, ...withChoices('Cake', 'Pie') } }));
    expect(kind().config).toEqual({ fieldType: 'enum', choices: ['Cake', 'Pie', 'Tart'] });
    await answer(1, refusal());
    expect(kind().config).toEqual({ fieldType: 'enum', choices: ['Cake', 'Pie'] });
  });

  it('keep showing past the refusal of an earlier one, which alone goes back', async () => {
    const { result, kind, answer } = render();
    act(() => {
      void result.current.updateField('f-kind', { config: { fieldType: 'number' } });
    });
    act(() => {
      void result.current.updateField('f-kind', { name: 'Bake' });
    });
    await answer(0, refusal());
    expect(kind()).toMatchObject({ name: 'Bake', config: listField.config });
    await answer(1, jsonResponse({ data: { ...listField, label: 'Bake' } }));
    expect(kind()).toMatchObject({ name: 'Bake', config: listField.config });
  });

  it('move the reminder only once the server has answered, whatever else it answers first', async () => {
    const { result, answer } = render();
    act(() => {
      void result.current.updateField('f-date', { config: { fieldType: 'number' } });
      void result.current.updateField('f-kind', { name: 'Bake' });
    });
    // The rename is answered while the date field's new type is still out.
    await answer(1, jsonResponse({ data: { ...listField, label: 'Bake' } }));
    expect(result.current.state.reminderFieldRef).toBe('date');
    await answer(0, refusal());
    expect(result.current.state.reminderFieldRef).toBe('date');
  });

  it('hold back a reminder change, which shows at once and past their answer', async () => {
    const { result, answer, urls } = render();
    act(() => {
      void result.current.updateField('f-date', { name: 'Day' });
      void result.current.setReminderField(null);
    });
    expect(result.current.state.reminderFieldRef).toBeNull();
    // The server checks the reminder is on a date field, so a new type for it
    // has to land first.
    await answer(0, jsonResponse({ data: { ...dateField, label: 'Day' } }));
    expect(urls()).toEqual(['/api/signups/sig_test/fields/f-date', '/api/signups/sig_test']);
    expect(result.current.state.reminderFieldRef).toBeNull();
    await answer(1, jsonResponse({ error: { code: 'internal' } }, { status: 500 }));
    expect(result.current.state.reminderFieldRef).toBe('date');
    expect(result.current.state.saveStatus).toEqual({ kind: 'error', code: 'internal' });
  });
});

// ---------------------------------------------------------------------------
// useBuildState slotMoved (#599)
// ---------------------------------------------------------------------------

describe('useBuildState slotMoved', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const whenField = makeApiField({
    id: 'f-when',
    ref: 'when',
    label: 'When',
    fieldType: 'date',
    config: { fieldType: 'date' },
  });
  const atField = makeApiField({
    id: 'f-at',
    ref: 'at',
    label: 'At',
    fieldType: 'time',
    sortOrder: 1,
    config: { fieldType: 'time' },
  });
  const setupField = makeApiField({
    id: 'f-setup',
    ref: 'setup',
    label: 'Set-up day',
    fieldType: 'date',
    sortOrder: 2,
    config: { fieldType: 'date' },
  });
  const slot: BuildSlot = {
    id: 'r1',
    capacity: 2,
    sortOrder: 0,
    values: { when: '2040-05-01', at: '09:00', setup: '2040-04-30' },
  };

  function render(settings: Partial<SignupSettings> = {}) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ data: {} })),
    );
    return renderHook(() =>
      useBuildState('sig_test', [whenField, atField, setupField], [slot], {
        ...defaultSettings,
        reminderFromFieldRef: 'when',
        ...settings,
      }),
    );
  }

  async function edit(
    result: { current: ReturnType<typeof useBuildState> },
    ref: string,
    value: string,
  ) {
    act(() => result.current.editCell('r1', ref, value));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
  }

  it('is true once a new reminder date has saved, not while it waits to', async () => {
    vi.useFakeTimers();
    const { result } = render();
    expect(result.current.slotMoved('r1')).toBe(false);

    act(() => result.current.editCell('r1', 'when', '2040-05-02'));
    expect(result.current.slotMoved('r1')).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(result.current.state.saveStatus.kind).toBe('saved');
    expect(result.current.slotMoved('r1')).toBe(true);
  });

  it('is true for a new time in the paired time field', async () => {
    vi.useFakeTimers();
    const { result } = render();
    await edit(result, 'at', '10:30');
    expect(result.current.slotMoved('r1')).toBe(true);
  });

  it('is false again once the date is put back', async () => {
    vi.useFakeTimers();
    const { result } = render();
    await edit(result, 'when', '2040-05-02');
    await edit(result, 'when', '2040-05-01');
    expect(result.current.slotMoved('r1')).toBe(false);
  });

  it('is false for a change to a date field reminders are not sent from', async () => {
    vi.useFakeTimers();
    const { result } = render();
    await edit(result, 'setup', '2040-04-29');
    expect(result.current.slotMoved('r1')).toBe(false);
  });

  it('is false with reminders off', async () => {
    vi.useFakeTimers();
    const { result } = render({ sendReminders: false });
    await edit(result, 'when', '2040-05-02');
    expect(result.current.slotMoved('r1')).toBe(false);
  });

  it('is false for a slot moved into the past, which nobody is emailed about', async () => {
    vi.useFakeTimers();
    const { result } = render();
    await edit(result, 'when', '2001-05-01');
    expect(result.current.slotMoved('r1')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// useBuildState: a slot's saves go one at a time (#1271)
// ---------------------------------------------------------------------------

describe("useBuildState a slot's saves, one at a time", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const fields = [
    makeApiField({ id: 'f-what', ref: 'what', label: 'What', fieldType: 'text' }),
    makeApiField({ id: 'f-date', ref: 'date', label: 'Date', fieldType: 'date' }),
    makeApiField({ id: 'f-time', ref: 'time', label: 'Time', fieldType: 'time' }),
  ];

  // Answers each request only when told to, oldest first.
  function stubSlowServer() {
    const waiting: { resolve: (res: Response) => void; reject: (e: Error) => void }[] = [];
    const fetchMock = vi.fn(
      (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          waiting.push({ resolve, reject });
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    return {
      fetchMock,
      answer: (res: Response) => waiting.shift()?.resolve(res),
      // The request never gets an answer, as when the browser drops it.
      drop: () => waiting.shift()?.reject(new TypeError('Failed to fetch')),
    };
  }

  function render() {
    return renderHook(() =>
      useBuildState(
        'sig_test',
        fields,
        [
          { id: 'r1', capacity: 1, sortOrder: 0, values: {} },
          { id: 'r2', capacity: 1, sortOrder: 1, values: {} },
        ],
        defaultSettings,
      ),
    );
  }

  async function settle() {
    await act(async () => {
      for (let i = 0; i < 20; i++) await Promise.resolve();
    });
  }

  function sentValues(fetchMock: ReturnType<typeof vi.fn>) {
    return (fetchMock.mock.calls as [string, RequestInit][])
      .filter(([, init]) => init?.method === 'PATCH')
      .map(([url, init]) => [url, JSON.parse(String(init.body)) as unknown]);
  }

  it('holds the next save until the one in flight settles, then sends the newest values', async () => {
    vi.useFakeTimers();
    const server = stubSlowServer();
    const { result } = render();

    act(() => result.current.editCell('r1', 'what', 'Sort donations'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    act(() => result.current.editCell('r1', 'date', '2027-05-01'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    act(() => result.current.editCell('r1', 'time', '09:00'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    await settle();

    // Only the first is sent while it is held.
    expect(sentValues(server.fetchMock)).toEqual([
      ['/api/slots/r1', { values: { what: 'Sort donations' } }],
    ]);

    await act(async () => {
      server.answer(jsonResponse({ data: {} }));
    });
    await settle();
    const both = [
      ['/api/slots/r1', { values: { what: 'Sort donations' } }],
      ['/api/slots/r1', { values: { date: '2027-05-01', time: '09:00' } }],
    ];
    expect(sentValues(server.fetchMock)).toEqual(both);

    await act(async () => {
      server.answer(jsonResponse({ data: {} }));
    });
    await settle();
    // The second took the third's change with it, so the third has none to send.
    expect(sentValues(server.fetchMock)).toEqual(both);
    expect(result.current.state.saveStatus.kind).toBe('saved');
  });

  it("doesn't hold one slot's save behind another's", async () => {
    vi.useFakeTimers();
    const server = stubSlowServer();
    const { result } = render();

    act(() => {
      result.current.editCell('r1', 'what', 'Sort');
      result.current.editCell('r2', 'what', 'Pack');
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    await settle();

    expect(sentValues(server.fetchMock).map(([url]) => url)).toEqual([
      '/api/slots/r1',
      '/api/slots/r2',
    ]);
  });

  it('still sends the next save after a refused one, without the refused value', async () => {
    vi.useFakeTimers();
    const server = stubSlowServer();
    const { result } = render();

    act(() => result.current.editCell('r1', 'what', 'Bad'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    act(() => result.current.editCell('r1', 'date', '2027-05-01'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    await settle();
    expect(sentValues(server.fetchMock)).toHaveLength(1);

    await act(async () => {
      server.answer(
        jsonResponse({ error: { code: 'invalid_input', message: 'no' } }, { status: 400 }),
      );
    });
    await settle();

    expect(result.current.state.rows[0]!.values['what']).toBe('');
    expect(sentValues(server.fetchMock)).toEqual([
      ['/api/slots/r1', { values: { what: 'Bad' } }],
      ['/api/slots/r1', { values: { date: '2027-05-01' } }],
    ]);
  });

  it('keeps a refusal showing when the save behind it has nothing left to send', async () => {
    vi.useFakeTimers();
    const server = stubSlowServer();
    const { result } = render();

    act(() => result.current.editCell('r1', 'what', 'Sort'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    act(() => {
      result.current.editCell('r1', 'date', '2027-05-01');
      result.current.editCell('r1', 'time', 'Bad');
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    await act(async () => {
      server.answer(jsonResponse({ data: {} }));
    });
    await settle();
    await act(async () => {
      server.answer(
        jsonResponse({ error: { code: 'invalid_input', message: 'no' } }, { status: 400 }),
      );
    });
    await settle();
    // Two requests for three edits: the second took the third's, and was refused.
    expect(sentValues(server.fetchMock)).toHaveLength(2);
    expect(result.current.state.saveStatus).toEqual({ kind: 'error', code: 'invalid_input' });

    // The next save that goes through is "Saved" again.
    act(() => result.current.editCell('r1', 'date', '2027-05-01'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    await act(async () => {
      server.answer(jsonResponse({ data: {} }));
    });
    await settle();
    expect(result.current.state.saveStatus.kind).toBe('saved');
  });

  it('sends a waiting edit at once as the page goes away, even behind one in flight', async () => {
    vi.useFakeTimers();
    const server = stubSlowServer();
    const { result } = render();

    act(() => result.current.editCell('r1', 'what', 'Sort'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    act(() => result.current.editCell('r1', 'date', '2027-05-01'));
    expect(sentValues(server.fetchMock)).toHaveLength(1);

    // Sent in the microtasks that run straight after the listener, while the
    // page is still there; no timer or answer needed.
    await act(async () => {
      window.dispatchEvent(new Event('pagehide'));
      await Promise.resolve();
    });

    const sent = (server.fetchMock.mock.calls as [string, RequestInit][]).filter(
      ([, init]) => init?.method === 'PATCH',
    );
    expect(sent).toHaveLength(2);
    expect(JSON.parse(String(sent[1]![1].body))).toEqual({
      values: { what: 'Sort', date: '2027-05-01' },
    });
    expect(sent[1]![1].keepalive).toBe(true);
  });

  it('sends a save already waiting behind one in flight as the page goes away', async () => {
    vi.useFakeTimers();
    const server = stubSlowServer();
    const { result } = render();

    act(() => result.current.editCell('r1', 'what', 'Sort'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    act(() => result.current.editCell('r1', 'date', '2027-05-01'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    await settle();
    // The date's save waits behind the first.
    expect(sentValues(server.fetchMock)).toHaveLength(1);

    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    await settle();
    // The browser then drops the first request as the page goes.
    await act(async () => {
      server.drop();
    });
    await settle();

    const sent = (server.fetchMock.mock.calls as [string, RequestInit][]).filter(
      ([, init]) => init?.method === 'PATCH',
    );
    expect(sent).toHaveLength(2);
    expect(JSON.parse(String(sent[1]![1].body))).toEqual({
      values: { what: 'Sort', date: '2027-05-01' },
    });
    expect(sent[1]![1].keepalive).toBe(true);
  });

  it('makes Publish wait for a save queued behind one in flight', async () => {
    vi.useFakeTimers();
    const server = stubSlowServer();
    const { result } = render();

    act(() => result.current.editCell('r1', 'what', 'Sort'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    act(() => result.current.editCell('r1', 'date', '2027-05-01'));

    let flushed: boolean | undefined;
    act(() => {
      void result.current.flushPendingSaves().then((ok) => {
        flushed = ok;
      });
    });
    await settle();
    expect(sentValues(server.fetchMock)).toHaveLength(1);
    expect(flushed).toBeUndefined();

    await act(async () => {
      server.answer(jsonResponse({ data: {} }));
    });
    await settle();
    expect(sentValues(server.fetchMock)).toHaveLength(2);
    expect(flushed).toBeUndefined();

    await act(async () => {
      server.answer(jsonResponse({ data: {} }));
    });
    await settle();
    expect(flushed).toBe(true);
  });

  function sentBodies(fetchMock: ReturnType<typeof vi.fn>) {
    return sentValues(fetchMock).map(([, body]) => body);
  }

  async function setSpotsAndWait(
    result: { current: ReturnType<typeof useBuildState> },
    capacity: number,
  ) {
    act(() => result.current.setCapacity('r1', capacity));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    await settle();
  }

  it("holds a Spots save until the slot's last one settles, so the newest lands last", async () => {
    vi.useFakeTimers();
    const server = stubSlowServer();
    const { result } = render();

    await setSpotsAndWait(result, 10);
    await setSpotsAndWait(result, 4);
    // The second waits while the first is held.
    expect(sentBodies(server.fetchMock)).toEqual([{ capacity: 10 }]);

    await act(async () => {
      server.answer(jsonResponse({ data: {} }));
    });
    await settle();
    expect(sentBodies(server.fetchMock)).toEqual([{ capacity: 10 }, { capacity: 4 }]);

    await act(async () => {
      server.answer(jsonResponse({ data: {} }));
    });
    await settle();
    expect(result.current.state.rows[0]?.capacity).toBe(4);
    expect(result.current.state.saveStatus.kind).toBe('saved');
  });

  it('ends on the number the server has when a Spots change behind a held one is refused', async () => {
    vi.useFakeTimers();
    // Holds the save of 10 until told; refuses anything under 5 at once, as
    // for a slot with five spots taken.
    let release: () => void = () => {};
    const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      const { capacity } = JSON.parse(String(init?.body ?? '{}')) as { capacity?: number };
      if (capacity === 10) {
        return new Promise<Response>((resolve) => {
          release = () => resolve(jsonResponse({ data: {} }));
        });
      }
      return Promise.resolve(
        typeof capacity === 'number' && capacity < 5
          ? jsonResponse(
              {
                error: {
                  code: 'conflict',
                  message: '5 spots are already taken',
                  details: { reason: 'capacity_below_taken', taken: 5 },
                },
              },
              { status: 409 },
            )
          : jsonResponse({ data: {} }),
      );
    });
    vi.stubGlobal('fetch', fetchMock);
    const { result } = render();

    await setSpotsAndWait(result, 10);
    await setSpotsAndWait(result, 3);
    await act(async () => {
      release();
    });
    await settle();

    // The server took 10 and refused 3, so the box shows 10.
    expect(sentBodies(fetchMock)).toEqual([{ capacity: 10 }, { capacity: 3 }]);
    expect(result.current.state.rows[0]?.capacity).toBe(10);
    expect(result.current.capacityRefusal('r1')).toBe(5);

    // And 10 is the number a later refusal goes back to.
    await setSpotsAndWait(result, 2);
    expect(result.current.state.rows[0]?.capacity).toBe(10);
  });

  it("holds a Spots save behind the slot's values save, and a values save behind Spots", async () => {
    vi.useFakeTimers();
    const server = stubSlowServer();
    const { result } = render();

    act(() => result.current.editCell('r1', 'what', 'Sort'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    await setSpotsAndWait(result, 6);
    act(() => result.current.editCell('r1', 'date', '2027-05-01'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    await settle();
    expect(sentBodies(server.fetchMock)).toEqual([{ values: { what: 'Sort' } }]);

    await act(async () => {
      server.answer(jsonResponse({ data: {} }));
    });
    await settle();
    expect(sentBodies(server.fetchMock)).toHaveLength(2);
    expect(sentBodies(server.fetchMock)[1]).toEqual({ capacity: 6 });

    await act(async () => {
      server.answer(jsonResponse({ data: {} }));
    });
    await settle();
    expect(sentBodies(server.fetchMock)[2]).toEqual({ values: { date: '2027-05-01' } });
  });

  it('sends a Spots save waiting behind one in flight as the page goes away', async () => {
    vi.useFakeTimers();
    const server = stubSlowServer();
    const { result } = render();

    await setSpotsAndWait(result, 10);
    await setSpotsAndWait(result, 4);
    expect(sentBodies(server.fetchMock)).toHaveLength(1);

    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    await settle();

    const sent = (server.fetchMock.mock.calls as [string, RequestInit][]).filter(
      ([, init]) => init?.method === 'PATCH',
    );
    expect(sent).toHaveLength(2);
    expect(JSON.parse(String(sent[1]![1].body))).toEqual({ capacity: 4 });
    expect(sent[1]![1].keepalive).toBe(true);
  });

  it('makes Publish wait for a Spots save queued behind one in flight', async () => {
    vi.useFakeTimers();
    const server = stubSlowServer();
    const { result } = render();

    await setSpotsAndWait(result, 10);
    act(() => result.current.setCapacity('r1', 4));

    let flushed: boolean | undefined;
    act(() => {
      void result.current.flushPendingSaves().then((ok) => {
        flushed = ok;
      });
    });
    await settle();
    expect(sentBodies(server.fetchMock)).toEqual([{ capacity: 10 }]);

    await act(async () => {
      server.answer(jsonResponse({ data: {} }));
    });
    await settle();
    expect(sentBodies(server.fetchMock)).toEqual([{ capacity: 10 }, { capacity: 4 }]);
    expect(flushed).toBeUndefined();

    await act(async () => {
      server.answer(jsonResponse({ data: {} }));
    });
    await settle();
    expect(flushed).toBe(true);
  });

  it('renames a group behind a cell save in flight, and sends both changes', async () => {
    vi.useFakeTimers();
    const server = stubSlowServer();
    const { result } = render();

    act(() => result.current.editCell('r1', 'what', 'Sort'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    let renamed: Promise<boolean> = Promise.resolve(false);
    act(() => {
      renamed = result.current.renameGroup('date', ['r1'], '2027-05-01');
    });
    await settle();
    expect(sentValues(server.fetchMock)).toHaveLength(1);

    await act(async () => {
      server.answer(jsonResponse({ data: {} }));
    });
    await settle();
    expect(sentValues(server.fetchMock).at(-1)).toEqual([
      '/api/slots/r1',
      { values: { date: '2027-05-01' } },
    ]);
    await act(async () => {
      server.answer(jsonResponse({ data: {} }));
    });
    await expect(renamed).resolves.toBe(true);
  });
});

describe("useBuildState slot writes behind a field's type change", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  // Answers each request only when told to, oldest first.
  function stubSlowServer() {
    const waiting: ((res: Response) => void)[] = [];
    const fetchMock = vi.fn(
      (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Promise<Response>((resolve) => {
          waiting.push(resolve);
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    return { fetchMock, answer: (res: Response) => waiting.shift()?.(res) };
  }

  async function settle() {
    await act(async () => {
      for (let i = 0; i < 20; i++) await Promise.resolve();
    });
  }

  const textField = makeApiField({
    id: 'f-qty',
    ref: 'qty',
    label: 'Qty',
    fieldType: 'text',
    config: { fieldType: 'text', maxLength: 200 },
  });
  const numberField = {
    ...textField,
    fieldType: 'number' as const,
    config: { fieldType: 'number' as const },
  };

  async function sentAfterTypeChange(from: SlotFieldDefinition, to: SlotFieldDefinition) {
    vi.useFakeTimers();
    const server = stubSlowServer();
    const { result } = renderHook(() =>
      useBuildState(
        'sig_test',
        [from],
        [{ id: 'r1', capacity: 2, sortOrder: 0, values: {} }],
        defaultSettings,
      ),
    );

    act(() => {
      void result.current.updateField('f-qty', { config: to.config });
    });
    act(() => {
      result.current.editCell('r1', 'qty', '12');
    });
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    await settle();
    // The cell's save is due, but waits for the field's.
    expect(server.fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      server.answer(jsonResponse({ data: to }));
      for (let i = 0; i < 20; i++) await Promise.resolve();
    });
    expect(server.fetchMock).toHaveBeenCalledTimes(2);
    const [url, init] = server.fetchMock.mock.calls[1]!;
    expect(url).toBe('/api/slots/r1');
    return JSON.parse(String(init?.body)) as unknown;
  }

  it('sends a number for a field just changed from Text to Number', async () => {
    expect(await sentAfterTypeChange(textField, numberField)).toEqual({ values: { qty: 12 } });
  });

  it('sends text for a field just changed from Number to Text', async () => {
    expect(await sentAfterTypeChange(numberField, textField)).toEqual({ values: { qty: '12' } });
  });
});

describe('useBuildState saves only what changed in a slot', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const fields = [
    makeApiField({ id: 'f-what', ref: 'what', label: 'What' }),
    makeApiField({
      id: 'f-chairs',
      ref: 'chairs',
      label: 'Chairs',
      fieldType: 'number',
      sortOrder: 1,
      config: { fieldType: 'number' },
    }),
  ];

  async function bodyAfterEdit(ref: string, value: string) {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: {} }));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() =>
      useBuildState(
        'sig_test',
        fields,
        [{ id: 'r1', capacity: 1, sortOrder: 0, values: { what: 'Juice', chairs: 22 } }],
        defaultSettings,
      ),
    );
    act(() => result.current.editCell('r1', ref, value));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    return JSON.parse(String((fetchMock.mock.calls[0]![1] as RequestInit).body)) as unknown;
  }

  it('sends the cell that changed and no other', async () => {
    expect(await bodyAfterEdit('what', 'Lemonade')).toEqual({ values: { what: 'Lemonade' } });
  });

  it('sends a cleared cell as empty, Text or Number, so the server clears it', async () => {
    expect(await bodyAfterEdit('what', '')).toEqual({ values: { what: '' } });
    expect(await bodyAfterEdit('chairs', '')).toEqual({ values: { chairs: '' } });
  });
});

describe('useBuildState opened on a page a tab has shown before', () => {
  /** The tab's element, with a box in it, as its component sets it. */
  let sheet: HTMLDivElement;
  let box: HTMLInputElement;
  /** Another signup for each test, since the hook remembers one left mid-save. */
  let signupId = '';
  let signups = 0;
  beforeEach(() => {
    signupId = `sig_${++signups}`;
    sheet = document.body.appendChild(document.createElement('div'));
    box = sheet.appendChild(document.createElement('input'));
  });
  afterEach(() => {
    sheet.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const what = makeApiField({ id: 'f-what', ref: 'what', label: 'What' });
  const chairs = makeApiField({
    id: 'f-chairs',
    ref: 'chairs',
    label: 'Chairs',
    fieldType: 'number',
    sortOrder: 1,
    config: { fieldType: 'number' },
  });

  const page = (chairCount: number, over: Partial<BuildTabReading> = {}): BuildTabReading => ({
    title: 'Potluck',
    description: '',
    fields: [what, chairs],
    slots: [
      { id: 'r1', capacity: 1, sortOrder: 0, values: { what: 'Juice', chairs: chairCount } },
      { id: 'r2', capacity: 1, sortOrder: 1, values: { what: 'Bread', chairs: 5 } },
    ],
    settings: defaultSettings,
    taken: {},
    held: {},
    ...over,
  });

  /** Requests sent, each left out until its `answer` is called, readings apart from saves. */
  function stubServer() {
    const readings: ((res: Response | Error) => void)[] = [];
    const saves: { body: unknown; answer: (res: Response) => void }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (url: string, init: RequestInit) =>
          new Promise<Response>((resolve, reject) => {
            if (url === `/api/signups/${signupId}/build`) {
              readings.push((res) => (res instanceof Error ? reject(res) : resolve(res)));
            } else {
              saves.push({ body: JSON.parse(String(init.body)), answer: resolve });
            }
          }),
      ),
    );
    return {
      readings,
      saves,
      /** Answers the newest reading asked for. */
      arrive: (p: BuildTabReading) => act(async () => readings.at(-1)!(jsonResponse({ data: p }))),
      save: () => act(async () => saves.at(-1)!.answer(jsonResponse({ data: {} }))),
    };
  }

  function openTab(p: BuildTabReading) {
    const tab = renderHook(
      (shown: BuildTabReading) =>
        useTheHook(signupId, shown.fields, shown.slots, shown.settings, shown),
      { initialProps: p },
    );
    tab.result.current.sheetRef.current = sheet;
    return tab;
  }

  /** The same, once a tab has shown `p` and closed: what Back does. */
  async function comeBack(p: BuildTabReading) {
    openTab(p).unmount();
    const tab = openTab(p);
    await act(async () => {});
    return tab;
  }

  const chairsShown = (tab: ReturnType<typeof openTab>) =>
    tab.result.current.state.rows.find((r) => r.id === 'r1')?.values['chairs'];

  /** Waits until a tab owed a reading has looked again. Needs fake timers. */
  const lookAgain = () => act(() => vi.advanceTimersByTimeAsync(300));

  /** Changes a cell of r1 and waits until its save has gone. Needs fake timers. */
  async function edit(tab: ReturnType<typeof openTab>, ref: string, value: string) {
    await act(async () => tab.result.current.editCell('r1', ref, value));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
  }

  it('asks for no reading the first time, when the page has just been read', async () => {
    const server = stubServer();
    openTab(page(22));
    await act(async () => {});
    expect(server.readings).toHaveLength(0);
  });

  it('asks for none on a page just read, when the last tab left nothing to save', async () => {
    const server = stubServer();
    openTab(page(22)).unmount();
    openTab(page(22));
    await act(async () => {});
    expect(server.readings).toHaveLength(0);
  });

  it('asks for a fresh one and shows it: columns, slots, order, Spots, title and settings', async () => {
    const server = stubServer();
    const tab = await comeBack(page(22));
    expect(server.readings).toHaveLength(1);
    expect(chairsShown(tab)).toBe('22');
    expect(tab.result.current.counted).toBeNull();

    await server.arrive(
      page(0, {
        title: 'Summer potluck',
        description: 'In the park',
        fields: [
          { ...chairs, sortOrder: 0 },
          { ...what, sortOrder: 1, label: 'Bring' },
        ],
        slots: [
          { id: 'r3', capacity: 1, sortOrder: 0, values: { what: 'Cups' } },
          { id: 'r1', capacity: 4, sortOrder: 1, values: { what: 'Juice', chairs: 100 } },
        ],
        settings: { ...defaultSettings, groupByFieldRefs: ['what'] },
        taken: { r1: 2 },
        held: { r1: 1 },
      }),
    );
    const { state, counted } = tab.result.current;
    expect(state.fields.map((f) => f.name)).toEqual(['Chairs', 'Bring']);
    expect(state.rows.map((r) => [r.id, r.capacity])).toEqual([
      ['r3', 1],
      ['r1', 4],
    ]);
    expect(chairsShown(tab)).toBe('100');
    expect(state.groupByFieldRef).toBe('what');
    expect([state.title, state.description]).toEqual(['Summer potluck', 'In the park']);
    expect(counted).toMatchObject({ taken: { r1: 2 }, held: { r1: 1 } });
    // One reading is enough.
    expect(server.readings).toHaveLength(1);
  });

  it('opens as the last tab left it, which nothing has to be read for', async () => {
    const server = stubServer();
    vi.useFakeTimers();
    const old = page(22);
    const first = openTab(old);
    await edit(first, 'chairs', '100');
    await server.save();
    await act(async () => {
      first.result.current.updateSignupMeta({ title: 'Summer potluck' });
      first.result.current.setCapacity('r2', 4);
      await vi.advanceTimersByTimeAsync(900);
    });
    first.unmount();

    const tab = openTab(old);
    expect(chairsShown(tab)).toBe('100');
    const { state } = tab.result.current;
    expect(state.title).toBe('Summer potluck');
    expect(state.rows.map((r) => r.capacity)).toEqual([1, 4]);
    expect(state.saveStatus.kind).toBe('idle');

    // Nor does a value the server refuses go back to the page's old one.
    await edit(tab, 'chairs', '-');
    await act(async () =>
      server.saves
        .at(-1)!
        .answer(jsonResponse({ error: { code: 'invalid_input', message: 'no' } }, { status: 400 })),
    );
    expect(chairsShown(tab)).toBe('100');
  });

  it('leaves the counts to the page once the page has been read again since', async () => {
    const server = stubServer();
    const old = page(22);
    const tab = await comeBack(old);
    await server.arrive(page(100, { taken: { r1: 2 } }));
    expect(tab.result.current.counted).not.toBeNull();
    tab.rerender(page(100));
    expect(tab.result.current.counted).toBeNull();
  });

  describe('after one was left with a save on its way', () => {
    /** Opens a tab on `p`, changes a cell and leaves, the save sent as it goes. */
    async function leaveMidSave(p: BuildTabReading, ref = 'chairs', value = '100') {
      const tab = openTab(p);
      await act(async () => tab.result.current.editCell('r1', ref, value));
      tab.unmount();
    }

    it('shows the change, and asks for a reading once the save has settled', async () => {
      const server = stubServer();
      const old = page(22);
      await leaveMidSave(old);
      const tab = openTab(old);
      await act(async () => {});
      expect(chairsShown(tab)).toBe('100');
      expect(server.readings).toHaveLength(0);
      await server.save();
      expect(server.readings).toHaveLength(1);
    });

    it('waits for it through a tab opened and left meanwhile', async () => {
      const server = stubServer();
      const old = page(22);
      await leaveMidSave(old);
      openTab(old).unmount();
      openTab(old);
      await act(async () => {});
      expect(server.readings).toHaveLength(0);
      await server.save();
      expect(server.readings).toHaveLength(1);
    });

    it("waits for the saves of every tab before it, not only the last one's", async () => {
      const server = stubServer();
      const old = page(22);
      await leaveMidSave(old);
      await leaveMidSave(old, 'what', 'Lemonade');
      openTab(old);
      await server.save();
      expect(server.readings).toHaveLength(0);
      await act(async () => server.saves[0]!.answer(jsonResponse({ data: {} })));
      expect(server.readings).toHaveLength(1);
    });

    it('waits for it on another page of the signup, last shown before the change', async () => {
      const server = stubServer();
      const older = page(22);
      openTab(older).unmount();
      await leaveMidSave(page(22));
      const tab = openTab(older);
      await act(async () => {});
      expect(server.readings).toHaveLength(0);
      await server.save();
      await server.arrive(page(100));
      expect(chairsShown(tab)).toBe('100');
    });

    it('reads again even a page just read, which the server may have read before the save', async () => {
      const server = stubServer();
      await leaveMidSave(page(22));
      await server.save();
      const tab = openTab(page(22));
      await act(async () => {});
      await server.arrive(page(100));
      expect(chairsShown(tab)).toBe('100');
    });
  });

  it('opens with the last title saved when the one before it was left with none', async () => {
    stubServer();
    const old = page(22);
    const first = openTab(old);
    await act(async () => first.result.current.updateSignupMeta({ title: '' }));
    first.unmount();
    expect(openTab(old).result.current.state.title).toBe('Potluck');
  });

  it.each([
    ['the connection is gone', new TypeError('Failed to fetch')],
    [
      'the server refuses it',
      jsonResponse({ error: { code: 'unauthorized', message: 'no' } }, { status: 401 }),
    ],
    ['the answer is no reading', new Response('<html></html>')],
  ])('stays as it is, and quiet, when %s', async (_why, answer) => {
    const server = stubServer();
    const tab = await comeBack(page(22));
    await act(async () => server.readings[0]!(answer));
    expect(chairsShown(tab)).toBe('22');
    expect(tab.result.current.state.saveStatus.kind).toBe('idle');
    tab.rerender(page(22));
    expect(server.readings).toHaveLength(1);
  });

  it('keeps an edit made while the reading was on its way, and asks again once it has saved', async () => {
    const server = stubServer();
    const tab = await comeBack(page(22));
    vi.useFakeTimers();
    await act(async () => tab.result.current.editCell('r1', 'chairs', '100'));

    // Read before the edit: not shown, and no other asked for while it waits
    // or its save is in flight.
    await server.arrive(page(30));
    expect(chairsShown(tab)).toBe('100');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    expect(chairsShown(tab)).toBe('100');
    expect(server.readings).toHaveLength(1);

    await server.save();
    await lookAgain();
    expect(server.readings).toHaveLength(2);
    await server.arrive(
      page(100, { slots: [{ ...page(100).slots[0]!, capacity: 6 }, page(100).slots[1]!] }),
    );
    expect(chairsShown(tab)).toBe('100');
    expect(tab.result.current.state.rows[0]?.capacity).toBe(6);
  });

  it('keeps an edit saved, start to end, while the reading was on its way, and asks again', async () => {
    const server = stubServer();
    const tab = await comeBack(page(22));
    vi.useFakeTimers();
    await edit(tab, 'chairs', '100');
    await server.save();
    await server.arrive(page(22));
    expect(chairsShown(tab)).toBe('100');
    await lookAgain();
    expect(server.readings).toHaveLength(2);
  });

  it('drops one that lands while the tab is in use, if only a value differs, and asks again after', async () => {
    const server = stubServer();
    const tab = await comeBack(page(22));
    vi.useFakeTimers();
    box.focus();
    await server.arrive(page(30));
    expect(chairsShown(tab)).toBe('22');
    await lookAgain();
    await lookAgain();
    expect(server.readings).toHaveLength(1);

    box.blur();
    await lookAgain();
    expect(server.readings).toHaveLength(2);
    await server.arrive(page(100));
    expect(chairsShown(tab)).toBe('100');
  });

  it('asks for none until the tab is at rest', async () => {
    const server = stubServer();
    vi.useFakeTimers();
    box.focus();
    await comeBack(page(22));
    await lookAgain();
    expect(server.readings).toHaveLength(0);
    box.blur();
    await lookAgain();
    expect(server.readings).toHaveLength(1);
  });

  it('asks for no more once the tab has gone', async () => {
    const server = stubServer();
    vi.useFakeTimers();
    box.focus();
    const tab = await comeBack(page(22));
    tab.unmount();
    box.blur();
    await lookAgain();
    expect(server.readings).toHaveLength(0);
  });

  it('puts a refused value back to the one the fresh reading had', async () => {
    const server = stubServer();
    const tab = await comeBack(page(22));
    await server.arrive(page(100));
    vi.useFakeTimers();
    await edit(tab, 'chairs', '-');
    await act(async () =>
      server.saves[0]!.answer(
        jsonResponse({ error: { code: 'invalid_input', message: 'no' } }, { status: 400 }),
      ),
    );
    expect(chairsShown(tab)).toBe('100');
  });

  describe('and a slot moved', () => {
    const when = makeApiField({
      id: 'f-when',
      ref: 'when',
      label: 'When',
      fieldType: 'date',
      config: { fieldType: 'date' },
    });
    const dated = (day: string, whatValue = 'Juice') =>
      page(0, {
        fields: [what, when],
        slots: [{ id: 'r1', capacity: 1, sortOrder: 0, values: { what: whatValue, when: day } }],
        settings: { ...defaultSettings, reminderFromFieldRef: 'when' },
      });

    it('on an earlier visit is not said to be moved now, though another cell was changed', async () => {
      const server = stubServer();
      const tab = await comeBack(dated('2040-05-01'));
      vi.useFakeTimers();
      await edit(tab, 'what', 'Lemonade');
      await server.arrive(dated('2040-05-02'));
      await server.save();
      await lookAgain();
      await server.arrive(dated('2040-05-02', 'Lemonade'));
      expect(tab.result.current.state.rows[0]?.values['when']).toBe('2040-05-02');
      expect(tab.result.current.slotMoved('r1')).toBe(false);
    });

    it('here goes on saying so once the reading is in', async () => {
      const server = stubServer();
      const tab = await comeBack(dated('2040-05-01'));
      vi.useFakeTimers();
      await edit(tab, 'when', '2040-05-03');
      await server.save();
      await server.arrive(dated('2040-05-01'));
      await lookAgain();
      await server.arrive(dated('2040-05-03'));
      expect(tab.result.current.state.rows[0]?.values['when']).toBe('2040-05-03');
      expect(tab.result.current.slotMoved('r1')).toBe(true);
    });
  });

  it("is not read in the middle of a group's rename, one of whose slots was refused", async () => {
    const server = stubServer();
    const tab = await comeBack(page(22));
    vi.useFakeTimers();
    let renamed: Promise<boolean> = Promise.resolve(true);
    await act(async () => {
      renamed = tab.result.current.renameGroup('what', ['r1', 'r2'], 'Cups');
    });
    await act(async () =>
      server.saves[0]!.answer(
        jsonResponse({ error: { code: 'invalid_input', message: 'no' } }, { status: 400 }),
      ),
    );
    await server.arrive(page(22));
    // The other slot's save is still out: no reading yet, which might miss it.
    await lookAgain();
    expect(server.readings).toHaveLength(1);
    expect(tab.result.current.state.rows.map((r) => r.values['what'])).toEqual(['Juice', 'Cups']);
    await act(async () => {
      server.saves[1]!.answer(jsonResponse({ data: {} }));
      expect(await renamed).toBe(false);
    });
    await lookAgain();
    expect(server.readings).toHaveLength(2);
  });
});
