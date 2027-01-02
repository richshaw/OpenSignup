// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type {
  BuildLines,
  CellLineProps,
  FieldLineProps,
  NewFieldLineProps,
} from '@/services/site-rules';
import { englishMessages } from '@/i18n/testing/client-messages';
import { getTestTranslator } from '@/i18n/testing/translator';
import { BuildWysiwyg } from './BuildWysiwyg';
import { BUILD_TAB_NAMESPACES } from './client-namespaces';
import type { SiteLinesData } from './site-lines';

const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh }),
  usePathname: () => '/app/signups/sig_1/build',
}));

/** The rooms a club may use, which this site checks the Room field against. */
type Rooms = { fieldRef: string; rooms: string[] };

// A site that fills in src/site/build-lines.tsx: a line about the room typed,
// and one in the Room field's form that says how many rooms there are.
const site = vi.hoisted(() => ({ lines: null as unknown }));
vi.mock('@/site/build-lines', () => ({
  get buildLines() {
    return site.lines;
  },
}));

function CellLine({ field, value, data }: CellLineProps<Rooms>) {
  if (field.ref !== data.fieldRef || value === '') return null;
  return <p>{data.rooms.includes(value) ? `${value} is ours` : `No room called ${value}`}</p>;
}

function FieldLine({ field, data, canWrite }: FieldLineProps<Rooms>) {
  if (field.ref !== data.fieldRef) return null;
  return (
    <p>
      {field.name} list: {data.rooms.length}
      {canWrite ? <button>Add a room</button> : null}
    </p>
  );
}

const LINES: BuildLines<Rooms> = { CellLine, FieldLine };

const text = (id: string, label: string, sortOrder: number) => ({
  id: `f-${id}`,
  ref: id,
  label,
  fieldType: 'text' as const,
  sortOrder,
  config: { fieldType: 'text' as const, maxLength: 200 },
});

function tab(siteLines?: SiteLinesData) {
  return (
    <BuildWysiwyg
      signupId="sig_1"
      signupMeta={{ title: 'Chess club', description: '' }}
      initialFields={[text('what', 'What', 0), text('room', 'Room', 1)]}
      initialSlots={[
        { id: 'slot_1', capacity: 2, sortOrder: 0, values: { what: 'Openings', room: 'Oak' } },
      ]}
      initialSettings={{
        requireEmail: true,
        allowNotes: true,
        showWhoSignedUp: true,
        lockoutHoursBeforeSlot: 0,
        sendReminders: true,
        groupByFieldRefs: [],
      }}
      committedBySlot={{}}
      heldBySlot={{}}
      locale="en"
      fieldDefaults={{ name: 'Untitled', firstChoice: 'Option 1', currency: 'USD' }}
      {...(siteLines ? { siteLines } : {})}
    />
  );
}

const withRooms = (rooms: string[], canWrite = true): SiteLinesData => ({
  data: { fieldRef: 'room', rooms } satisfies Rooms,
  canWrite,
});

const show = (siteLines?: SiteLinesData) =>
  render(tab(siteLines), { wrapper: englishMessages(BUILD_TAB_NAMESPACES) });

const openSlot = () =>
  fireEvent.click(screen.getByRole('button', { name: /^Edit slot — Openings, / }));
const openFields = () => fireEvent.click(screen.getByRole('button', { name: /^Fields/ }));
const roomBox = () => screen.getByRole('textbox', { name: 'Room value' });

beforeEach(() => {
  site.lines = LINES;
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('{}', { status: 500 })),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("a site's line under a slot's cell", () => {
  it('shows under its own cell, and changes as the value is typed', () => {
    show(withRooms(['Oak', 'Elm']));
    expect(screen.queryByText('Oak is ours')).toBeNull();
    openSlot();
    expect(screen.getByText('Oak is ours')).toBeTruthy();

    fireEvent.change(roomBox(), { target: { value: 'Oa' } });
    expect(screen.getByText('No room called Oa')).toBeTruthy();
    fireEvent.change(roomBox(), { target: { value: '' } });
    expect(screen.queryByText(/ours|No room/)).toBeNull();
  });

  // In the label, a click on the line would go on to the cell's box.
  it("is beside the cell's label, not in it", () => {
    show(withRooms(['Oak']));
    openSlot();
    expect(screen.getByText('Oak is ours').closest('label')).toBeNull();
    expect(roomBox().closest('label')).not.toBeNull();
  });

  it('saves nothing by showing, or by its data changing', () => {
    vi.useFakeTimers();
    try {
      const { rerender } = show(withRooms(['Oak']));
      openSlot();
      rerender(tab(withRooms([])));
      expect(screen.getByText('No room called Oak')).toBeTruthy();
      // Long past the pause after which the tab saves what was typed.
      act(() => vi.advanceTimersByTime(60_000));
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a site's line in a field's form", () => {
  it('shows at the end of a saved field’s form, and not for a new field', () => {
    show(withRooms(['Oak', 'Elm']));
    openFields();
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Room' }));
    const line = screen.getByText(/^Room list: 2/);
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add field' }));
    expect(screen.queryByText(/list:/)).toBeNull();
  });

  it('gets the field as last sent, before that save is answered', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(() => {})),
    );
    show(withRooms(['Oak', 'Elm']));
    openFields();
    fireEvent.click(screen.getByRole('button', { name: 'Room' }));
    fireEvent.change(screen.getByLabelText('Field name'), { target: { value: 'Where' } });
    // Not while it's only typed.
    expect(screen.getByText(/^Room list: 2/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.click(screen.getByRole('button', { name: 'Where' }));
    expect(screen.getByText(/^Where list: 2/)).toBeTruthy();
  });

  it('is told whether the organizer may change the signup', () => {
    show(withRooms(['Oak'], false));
    openFields();
    fireEvent.click(screen.getByRole('button', { name: 'Room' }));
    expect(screen.getByText('Room list: 1')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add a room' })).toBeNull();
  });
});

describe("a site's question in a new field's form", () => {
  function NewFieldLine({ config, data, answer, onAnswer }: NewFieldLineProps<Rooms>) {
    if (config.fieldType !== 'text') return null;
    return (
      <button aria-pressed={answer === 'keys'} onClick={() => onAnswer('keys')}>
        Needs one of {data.rooms.length} keys
      </button>
    );
  }
  const question = () => screen.queryByRole('button', { name: 'Needs one of 2 keys' });
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  const added = { ...text('hall', 'Hall', 2), signupId: 'sig_1' };
  /** What the tab sends, in order, each field's save answered with the field. */
  let sent: string[];
  let saveAnswer: ReturnType<typeof vi.fn<NonNullable<BuildLines<Rooms>['saveAnswer']>>>;

  beforeEach(() => {
    sent = [];
    refresh.mockClear();
    saveAnswer = vi.fn(async () => {
      sent.push('the answer');
      return json({ data: {} });
    });
    site.lines = { ...LINES, NewFieldLine, saveAnswer };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        sent.push(`${init?.method} ${url}`);
        return json({ data: added }, 201);
      }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  function newField() {
    show(withRooms(['Oak', 'Elm']));
    openFields();
    fireEvent.click(screen.getByRole('button', { name: 'Add field' }));
  }
  const add = async () => {
    fireEvent.change(screen.getByRole('textbox', { name: 'Field name' }), {
      target: { value: 'Hall' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add field' }));
    });
  };

  it('is asked by type, and its answer goes with the field, then the lines are read again', async () => {
    newField();
    expect(question()).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(question()!);
    expect(question()).toHaveAttribute('aria-pressed', 'true');
    await add();
    expect(sent).toEqual(['POST /api/signups/sig_1/fields', 'the answer']);
    expect(saveAnswer).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'f-hall', ref: 'hall', name: 'Hall', config: added.config }),
      'keys',
      { fieldRef: 'room', rooms: ['Oak', 'Elm'] },
    );
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('sends nothing for a question nobody answered', async () => {
    newField();
    await add();
    expect(sent).toEqual(['POST /api/signups/sig_1/fields']);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('forgets the answer when another type is picked', async () => {
    newField();
    fireEvent.click(question()!);
    fireEvent.click(screen.getByRole('button', { name: 'Number' }));
    expect(question()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Short text' }));
    expect(question()).toHaveAttribute('aria-pressed', 'false');
  });

  it('says so when the answer is refused, with the field added all the same', async () => {
    saveAnswer.mockImplementation(async () =>
      json({ error: { code: 'forbidden', message: 'not you' } }, 403),
    );
    newField();
    fireEvent.click(question()!);
    await add();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('button', { name: 'Fields (3)' })).toBeInTheDocument();
    expect(screen.queryByText('Saved')).toBeNull();
    expect(
      screen.getByText(getTestTranslator('organizer.errors')('code.forbidden')),
    ).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });

  // A refresh with no connection would leave the tab, and what's typed there.
  it('neither sends the answer nor reads the page again when the field didn’t save', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    newField();
    fireEvent.click(question()!);
    await add();
    expect(saveAnswer).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('isn’t in a saved field’s form', () => {
    show(withRooms(['Oak', 'Elm']));
    openFields();
    fireEvent.click(screen.getByRole('button', { name: 'Room' }));
    expect(question()).toBeNull();
  });
});

describe('after a router.refresh()', () => {
  it('both lines show the new data, and nothing half-typed is lost', () => {
    const { rerender } = show(withRooms(['Oak']));
    openSlot();
    fireEvent.change(roomBox(), { target: { value: 'Elm' } });
    openFields();
    fireEvent.click(screen.getByRole('button', { name: 'Room' }));
    fireEvent.change(screen.getByLabelText('Field name'), { target: { value: 'Which roo' } });
    expect(screen.getByText('No room called Elm')).toBeTruthy();

    rerender(tab(withRooms(['Oak', 'Elm'])));
    expect(screen.getByText('Elm is ours')).toBeTruthy();
    expect(screen.getByText(/^Room list: 2/)).toBeTruthy();
    expect((screen.getByLabelText('Field name') as HTMLInputElement).value).toBe('Which roo');
  });

  it('loses only the lines when the page could not read their data', () => {
    const { rerender } = show(withRooms(['Oak']));
    openSlot();
    fireEvent.change(roomBox(), { target: { value: 'Elm' } });
    rerender(tab());
    expect(screen.queryByText(/ours|No room/)).toBeNull();
    expect((roomBox() as HTMLInputElement).value).toBe('Elm');
  });
});

describe('a site with one line, or none', () => {
  it.each([
    ['only a CellLine', { CellLine }],
    ['only a FieldLine', { FieldLine }],
    ['neither', null],
  ])('shows what there is with %s', (_, lines) => {
    site.lines = lines;
    show(withRooms(['Oak']));
    openSlot();
    expect(screen.queryAllByText('Oak is ours')).toHaveLength(lines && 'CellLine' in lines ? 1 : 0);
    openFields();
    fireEvent.click(screen.getByRole('button', { name: 'Room' }));
    expect(screen.queryAllByText(/^Room list/)).toHaveLength(lines && 'FieldLine' in lines ? 1 : 0);
  });
});
