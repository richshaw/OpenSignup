// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { useEffect } from 'react';
import {
  act,
  render as renderUi,
  screen,
  fireEvent,
  waitFor,
  within,
} from '@testing-library/react';
import { BuildBridge, useBuildBridge } from '@/components/signup/BuildBridge';
import { BuildWysiwyg } from './BuildWysiwyg';
import type { SignupSettings } from '@/schemas/signups';
import type { ComponentProps, ReactElement } from 'react';
import { englishMessages } from '@/i18n/testing/client-messages';
import { BUILD_TAB_NAMESPACES } from './client-namespaces';

/** Renders `ui` with the Build tab's messages in English, as its page gives them. */
const wrapper = englishMessages(BUILD_TAB_NAMESPACES);
const render = (ui: ReactElement) => renderUi(ui, { wrapper });

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/app/signups/sig_1/build',
}));

const settings: SignupSettings = {
  requireEmail: true,
  allowNotes: true,
  showWhoSignedUp: true,
  lockoutHoursBeforeSlot: 0,
  sendReminders: true,
  groupByFieldRefs: [],
};

const baseProps = {
  signupId: 'sig_t',
  signupMeta: {
    title: 'Sample',
    description: 'd',
  },
  initialFields: [],
  initialSlots: [],
  initialSettings: settings,
  committedBySlot: {},
  heldBySlot: {},
  locale: 'en' as const,
  fieldDefaults: { name: 'Untitled', firstChoice: 'Option 1', currency: 'USD' as const },
};

function findSheet(container: HTMLElement): HTMLElement | null {
  return container.querySelector('div[class*="border-t-brand"]');
}

describe('BuildWysiwyg — responsive sheet layout', () => {
  it('applies mobile-first full-bleed + md-clamp classes', () => {
    const { container } = render(<BuildWysiwyg {...baseProps} />);
    const sheet = findSheet(container);
    expect(sheet).toBeTruthy();
    const cls = sheet!.className;
    // Mobile: full-bleed, square corners.
    expect(cls).toMatch(/\bw-full\b/);
    expect(cls).toMatch(/\brounded-none\b/);
    // Desktop: max-width clamp + rounded corners.
    expect(cls).toMatch(/md:max-w-\[580px\]/);
    expect(cls).toMatch(/\bmd:rounded-xl\b/);
    // mx-auto for desktop centring.
    expect(cls).toMatch(/\bmx-auto\b/);
  });

  it('grows the desktop max-width with field count', () => {
    const make = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        id: `f${i}`,
        ref: `f${i}`,
        label: `F${i}`,
        fieldType: 'text' as const,
        sortOrder: i,
        config: { fieldType: 'text' as const, maxLength: 200 },
      }));
    const four = render(<BuildWysiwyg {...baseProps} initialFields={make(4)} initialSlots={[]} />);
    expect(findSheet(four.container)!.className).toMatch(/md:max-w-\[720px\]/);
    four.unmount();

    const six = render(<BuildWysiwyg {...baseProps} initialFields={make(6)} initialSlots={[]} />);
    expect(findSheet(six.container)!.className).toMatch(/md:max-w-\[960px\]/);
  });
});

describe('BuildWysiwyg — spots taken', () => {
  it('shows each slot its own count, and 0 on a slot nobody has taken', () => {
    render(
      <BuildWysiwyg
        {...baseProps}
        initialSlots={[
          { id: 'slot_full', capacity: 3, sortOrder: 0, values: {} },
          { id: 'slot_empty', capacity: 2, sortOrder: 1, values: {} },
        ]}
        committedBySlot={{ slot_full: 3 }}
      />,
    );
    expect(screen.getByText('3 of 3 taken')).toBeTruthy();
    expect(screen.getByText('0 of 2 taken')).toBeTruthy();
  });
});

describe('BuildWysiwyg — deleting a slot people hold', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    router.refresh.mockClear();
  });

  const what = {
    id: 'f-what',
    ref: 'what',
    label: 'What',
    fieldType: 'text' as const,
    sortOrder: 0,
    config: { fieldType: 'text' as const, maxLength: 200 },
  };

  /** Two slots, Fruit with two spots taken and Cups with none. */
  function renderTwo() {
    render(
      <BuildWysiwyg
        {...baseProps}
        initialFields={[what]}
        initialSlots={[
          { id: 'slot_fruit', capacity: 3, sortOrder: 0, values: { what: 'Fruit' } },
          { id: 'slot_cups', capacity: 2, sortOrder: 1, values: { what: 'Cups' } },
        ]}
        committedBySlot={{ slot_fruit: 2 }}
      />,
    );
  }

  /** Opens the slot named `name` and presses its editor's Delete. */
  function deleteFromEditor(name: string, slotId: string) {
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^Edit slot — ${name}, `) }));
    fireEvent.click(
      within(screen.getByTestId(`slot-editor-${slotId}`)).getByRole('button', { name: 'Delete' }),
    );
  }

  const answer = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });

  // Their sign-ups go with the slot, and the Responses tab's count is the
  // layout's, which only a load of the page counts again.
  it('loads the page again once the delete has saved', async () => {
    let finish: (r: Response) => void = () => {};
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => (finish = resolve))),
    );
    renderTwo();
    deleteFromEditor('Fruit', 'slot_fruit');
    await act(async () => {});
    expect(router.refresh).not.toHaveBeenCalled();

    await act(async () => finish(answer(200, { data: {} })));
    await waitFor(() => expect(router.refresh).toHaveBeenCalledOnce());
    expect(screen.queryByRole('button', { name: /^Edit slot — Fruit, / })).toBeNull();
  });

  it('doesn’t for a slot nobody holds, whose delete changes no count the page shows', async () => {
    const fetchMock = vi.fn(async () => answer(200, { data: {} }));
    vi.stubGlobal('fetch', fetchMock);
    renderTwo();
    deleteFromEditor('Cups', 'slot_cups');
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /^Edit slot — Cups, / })).toBeNull(),
    );
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('doesn’t when the server refuses the delete', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => answer(500, { error: { code: 'internal', message: 'boom' } })),
    );
    renderTwo();
    deleteFromEditor('Fruit', 'slot_fruit');
    expect(await screen.findByText('Save failed.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Edit slot — Fruit, / })).toBeTruthy();
    expect(router.refresh).not.toHaveBeenCalled();
  });
});

describe('BuildWysiwyg — group headers', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('puts a date header back and says so when the server refuses the new date', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { code: 'internal', message: 'boom' } }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );
    render(
      <BuildWysiwyg
        {...baseProps}
        initialFields={[
          {
            id: 'f-date',
            ref: 'date',
            label: 'Date',
            fieldType: 'date',
            sortOrder: 0,
            config: { fieldType: 'date' },
          },
        ]}
        initialSettings={{ ...settings, groupByFieldRefs: ['date'] }}
        initialSlots={[{ id: 'slot_a', capacity: 2, sortOrder: 0, values: { date: '2026-11-14' } }]}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Group header.*Sat, Nov 14/ }));
    const input = screen.getByLabelText(/Group header/) as HTMLInputElement;
    expect(input.type).toBe('date');
    fireEvent.change(input, { target: { value: '2026-11-21' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect((await screen.findByRole('alert')).textContent).toMatch(/didn.t save/);
    expect(screen.getByRole('button', { name: /Group header.*Sat, Nov 14/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Group header.*Sat, Nov 21/ })).toBeNull();
  });

  // `__empty__` is the code's own name for the group with no value, so a slot
  // whose team really is that text shows there, and has to be saved with the rest.
  it('names every slot in the empty group when its header is filled in, and no other slot', async () => {
    const saves: { url: string; body: unknown }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        saves.push({ url, body: JSON.parse(String(init?.body)) });
        return new Response(JSON.stringify({ data: {} }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }),
    );
    render(
      <BuildWysiwyg
        {...baseProps}
        initialFields={[
          {
            id: 'f-team',
            ref: 'team',
            label: 'Team',
            fieldType: 'text',
            sortOrder: 0,
            config: { fieldType: 'text', maxLength: 200 },
          },
        ]}
        initialSettings={{ ...settings, groupByFieldRefs: ['team'] }}
        initialSlots={[
          { id: 'slot_greeter', capacity: 2, sortOrder: 0, values: { team: '__empty__' } },
          { id: 'slot_dishwasher', capacity: 3, sortOrder: 1, values: { team: 'Kitchen' } },
          { id: 'slot_usher', capacity: 4, sortOrder: 2, values: {} },
          { id: 'slot_cloakroom', capacity: 1, sortOrder: 3, values: { team: '' } },
        ]}
      />,
    );
    const headers = () =>
      screen
        .getAllByRole('button', { name: /Group header/ })
        .map((button) => button.getAttribute('aria-label'));
    expect(headers()).toEqual(['Group header — Kitchen', 'Group header — Set team']);

    fireEvent.click(screen.getByRole('button', { name: 'Group header — Set team' }));
    const input = screen.getByRole('textbox', { name: 'Group header — Set team' });
    fireEvent.change(input, { target: { value: 'Front of house' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    // Shown once every save has landed, so a stray one would be in by now.
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    const body = { values: { team: 'Front of house' } };
    expect(saves).toHaveLength(3);
    expect(saves).toEqual(
      expect.arrayContaining([
        { url: '/api/slots/slot_greeter', body },
        { url: '/api/slots/slot_usher', body },
        { url: '/api/slots/slot_cloakroom', body },
      ]),
    );
    expect(headers()).toEqual(['Group header — Front of house', 'Group header — Kitchen']);
  });

  it('puts a slot whose group value is only spaces in the empty group, as the public page does', () => {
    render(
      <BuildWysiwyg
        {...baseProps}
        initialFields={[
          {
            id: 'f-who',
            ref: 'who',
            label: 'Who',
            fieldType: 'text',
            sortOrder: 0,
            config: { fieldType: 'text', maxLength: 200 },
          },
        ]}
        initialSettings={{ ...settings, groupByFieldRefs: ['who'] }}
        initialSlots={[
          { id: 'slot_spaces', capacity: 1, sortOrder: 0, values: { who: '   ' } },
          { id: 'slot_unset', capacity: 1, sortOrder: 1, values: {} },
          { id: 'slot_named', capacity: 1, sortOrder: 2, values: { who: 'Ann' } },
        ]}
      />,
    );

    // Ann's group and the one empty group; no third group under an invisible heading.
    expect(screen.getAllByRole('button', { name: /Group header/ })).toHaveLength(2);
  });

  it('keeps an amount typed as 12.50 in one group with a slot the server gives back as 12.5', async () => {
    const fetchMock = vi.fn().mockImplementation(
      async (_url: string, init?: RequestInit) =>
        new Response(
          JSON.stringify({
            data:
              init?.method === 'POST'
                ? { id: 'slot_new', capacity: 1, sortOrder: 1, values: { price: 12.5 } }
                : {},
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    );
    vi.stubGlobal('fetch', fetchMock);
    render(
      <BuildWysiwyg
        {...baseProps}
        initialFields={[
          {
            id: 'f-price',
            ref: 'price',
            label: 'Price',
            fieldType: 'money',
            sortOrder: 0,
            config: { fieldType: 'money', currency: 'USD' },
          },
        ]}
        initialSettings={{ ...settings, groupByFieldRefs: ['price'] }}
        initialSlots={[{ id: 'slot_a', capacity: 1, sortOrder: 0, values: { price: 10 } }]}
      />,
    );

    // Held across the rename: a click on it lands even as the heading saves.
    const addSlot = screen.getByRole('button', { name: 'Add a slot' });
    fireEvent.click(screen.getByRole('button', { name: /Group header.*\$10\.00/ }));
    const input = screen.getByLabelText(/Group header/);
    fireEvent.change(input, { target: { value: '12.50' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await screen.findByRole('button', { name: /Group header.*\$12\.50/ });
    await act(async () => {
      fireEvent.click(addSlot);
    });

    await screen.findByTestId('slot-editor-slot_new');
    expect(screen.getAllByRole('button', { name: /Group header/ })).toHaveLength(1);
    expect(addSlot).toBeInTheDocument();
  });
});

describe('BuildWysiwyg — the signup’s language', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** A signup grouped by a text field, its groups in no order. */
  const groupedBy = (locale: 'en' | 'sv') =>
    render(
      <BuildWysiwyg
        {...baseProps}
        locale={locale}
        initialFields={[
          {
            id: 'f-who',
            ref: 'who',
            label: 'Who',
            fieldType: 'text',
            sortOrder: 0,
            config: { fieldType: 'text', maxLength: 200 },
          },
        ]}
        initialSettings={{ ...settings, groupByFieldRefs: ['who'] }}
        initialSlots={['Ödla', 'Zebra', 'Äpple', 'Apa'].map((who, i) => ({
          id: `slot_${i}`,
          capacity: 1,
          sortOrder: i,
          values: { who },
        }))}
      />,
    );
  const headings = () =>
    screen
      .getAllByRole('button', { name: /Group header/ })
      .map((b) => b.getAttribute('aria-label')?.replace('Group header \u2014 ', ''));

  it('sorts group headings in its alphabetical order, Å, Ä and Ö after Z in Swedish', () => {
    groupedBy('sv');
    expect(headings()).toEqual(['Apa', 'Zebra', 'Äpple', 'Ödla']);
  });

  it('sorts them in English’s for an English signup, whatever the browser’s language', () => {
    groupedBy('en');
    expect(headings()).toEqual(['Apa', 'Äpple', 'Ödla', 'Zebra']);
  });

  it('names a field added without a name, and its first option, with the defaults it’s given', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({ data: { id: 'f-new', sortOrder: 0, ...body } }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    render(
      <BuildWysiwyg
        {...baseProps}
        locale="sv"
        fieldDefaults={{ name: 'Namnlös', firstChoice: 'Alternativ 1', currency: 'SEK' }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Fields/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Add field' }));
    fireEvent.click(screen.getByRole('button', { name: 'List' }));
    fireEvent.click(screen.getByRole('button', { name: /^Add field$/ }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/signups/sig_t/fields');
    expect(JSON.parse(String(init?.body))).toMatchObject({
      label: 'Namnlös',
      config: { fieldType: 'enum', choices: ['Alternativ 1'] },
    });
  });
});

describe('BuildWysiwyg — duplicate', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("focuses the copy once, so moving it to another date's group leaves focus alone", async () => {
    const copy = {
      id: 'slot_copy',
      capacity: 2,
      sortOrder: 1,
      values: { name: 'Fruit', date: '2026-11-14' },
    };
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) =>
        Promise.resolve(
          new Response(
            JSON.stringify({ data: String(url).endsWith('/slots/bulk') ? [copy] : {} }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            },
          ),
        ),
      ),
    );
    render(
      <BuildWysiwyg
        {...baseProps}
        initialFields={[
          {
            id: 'f-name',
            ref: 'name',
            label: 'Name',
            fieldType: 'text',
            sortOrder: 0,
            config: { fieldType: 'text', maxLength: 200 },
          },
          {
            id: 'f-date',
            ref: 'date',
            label: 'Date',
            fieldType: 'date',
            sortOrder: 1,
            config: { fieldType: 'date' },
          },
        ]}
        initialSettings={{ ...settings, groupByFieldRefs: ['date'] }}
        initialSlots={[
          {
            id: 'slot_a',
            capacity: 2,
            sortOrder: 0,
            values: { name: 'Fruit', date: '2026-11-14' },
          },
        ]}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Duplicate slot — Fruit' }));
    const editor = await screen.findByTestId('slot-editor-slot_copy');
    const name = () =>
      screen
        .getByTestId('slot-editor-slot_copy')
        .querySelector<HTMLInputElement>('input[aria-label="Name value"]')!;
    await waitFor(() => expect(name()).toHaveFocus());

    // Moving the copy to another date remounts its editor in that date's group.
    const date = editor.querySelector<HTMLInputElement>('input[aria-label="Date value"]')!;
    date.focus();
    fireEvent.change(date, { target: { value: '2026-11-21' } });

    expect(screen.getByRole('button', { name: /Group header.*Sat, Nov 21/ })).toBeTruthy();
    expect(name()).not.toHaveFocus();
  });
});

describe('BuildWysiwyg — Add a slot', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const nameField = {
    id: 'f-name',
    ref: 'name',
    label: 'Name',
    fieldType: 'text' as const,
    sortOrder: 0,
    config: { fieldType: 'text' as const, maxLength: 200 },
  };
  const dateField = {
    id: 'f-date',
    ref: 'date',
    label: 'Date',
    fieldType: 'date' as const,
    sortOrder: 0,
    config: { fieldType: 'date' as const },
  };

  const answerAdd = (slot: { id: string; values: Record<string, unknown> }) =>
    vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ data: { capacity: 1, sortOrder: 9, ...slot } }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

  it('opens the new slot with focus in its first field, and closes the one that was open', async () => {
    vi.stubGlobal('fetch', answerAdd({ id: 'slot_new', values: {} }));
    render(
      <BuildWysiwyg
        {...baseProps}
        initialFields={[nameField]}
        initialSlots={[{ id: 'slot_a', capacity: 2, sortOrder: 0, values: { name: 'Fruit' } }]}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /^Edit slot — Fruit, / }));
    expect(screen.getByTestId('slot-editor-slot_a')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add a slot' }));
    });

    const editor = await screen.findByTestId('slot-editor-slot_new');
    expect(screen.queryByTestId('slot-editor-slot_a')).toBeNull();
    expect(editor.querySelector('input[aria-label="Name value"]')).toHaveFocus();
  });

  it('scrolls the new slot to the middle of the screen', async () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      vi.stubGlobal('fetch', answerAdd({ id: 'slot_new', values: {} }));
      render(<BuildWysiwyg {...baseProps} initialFields={[nameField]} initialSlots={[]} />);
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Add a slot' }));
      });
      const editor = await screen.findByTestId('slot-editor-slot_new');
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' });
      expect(scrollIntoView.mock.contexts[0]).toBe(editor);
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  it('puts focus in the first field without a value when the slot is added under a group', async () => {
    const fetchMock = answerAdd({ id: 'slot_new', values: { date: '2026-11-14' } });
    vi.stubGlobal('fetch', fetchMock);
    render(
      <BuildWysiwyg
        {...baseProps}
        initialFields={[dateField, { ...nameField, sortOrder: 1 }]}
        initialSettings={{ ...settings, groupByFieldRefs: ['date'] }}
        initialSlots={[
          {
            id: 'slot_a',
            capacity: 2,
            sortOrder: 0,
            values: { name: 'Fruit', date: '2026-11-14' },
          },
        ]}
      />,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add a slot' }));
    });

    const sent = JSON.parse(String((fetchMock.mock.calls[0]![1] as RequestInit).body)) as {
      values: Record<string, unknown>;
    };
    expect(sent.values).toEqual({ date: '2026-11-14' });
    const editor = await screen.findByTestId('slot-editor-slot_new');
    expect(editor.querySelector('input[aria-label="Name value"]')).toHaveFocus();
  });

  it('opens nothing when the server refuses the new slot', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { code: 'internal', message: 'boom' } }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );
    render(
      <BuildWysiwyg
        {...baseProps}
        initialFields={[nameField]}
        initialSlots={[{ id: 'slot_a', capacity: 2, sortOrder: 0, values: { name: 'Fruit' } }]}
      />,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add a slot' }));
    });

    expect(screen.queryByTestId(/^slot-editor-/)).toBeNull();
  });
});

describe('BuildWysiwyg — opened from its row', () => {
  it("focuses the editor once, so moving the slot to another date's group leaves focus alone", () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify({ data: {} }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        ),
      ),
    );
    render(
      <BuildWysiwyg
        {...baseProps}
        initialFields={[
          {
            id: 'f-name',
            ref: 'name',
            label: 'Name',
            fieldType: 'text',
            sortOrder: 0,
            config: { fieldType: 'text', maxLength: 200 },
          },
          {
            id: 'f-date',
            ref: 'date',
            label: 'Date',
            fieldType: 'date',
            sortOrder: 1,
            config: { fieldType: 'date' },
          },
        ]}
        initialSettings={{ ...settings, groupByFieldRefs: ['date'] }}
        initialSlots={[
          {
            id: 'slot_a',
            capacity: 2,
            sortOrder: 0,
            values: { name: 'Fruit', date: '2026-11-14' },
          },
        ]}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /^Edit slot — Fruit, / }));
    const editor = () => screen.getByTestId('slot-editor-slot_a');
    const name = () => editor().querySelector<HTMLInputElement>('input[aria-label="Name value"]')!;
    expect(name()).toHaveFocus();

    const date = editor().querySelector<HTMLInputElement>('input[aria-label="Date value"]')!;
    date.focus();
    fireEvent.change(date, { target: { value: '2026-11-21' } });

    expect(screen.getByRole('button', { name: /Group header.*Sat, Nov 21/ })).toBeTruthy();
    expect(name()).not.toHaveFocus();
    vi.unstubAllGlobals();
  });
});

describe('BuildWysiwyg — opened by Publish’s check', () => {
  const what = {
    id: 'f-what',
    ref: 'what',
    label: 'What',
    fieldType: 'text' as const,
    sortOrder: 0,
    config: { fieldType: 'text' as const, maxLength: 200 },
  };
  const where = {
    id: 'f-where',
    ref: 'where',
    label: 'Where',
    fieldType: 'text' as const,
    sortOrder: 1,
    config: { fieldType: 'text' as const, maxLength: 200 },
  };
  // A list of its own for each test: the tab opens one it has shown before as
  // it left it.
  let slots: ComponentProps<typeof BuildWysiwyg>['initialSlots'];
  beforeEach(() => {
    slots = [
      { id: 'slot_a', capacity: 1, sortOrder: 0, values: { what: 'Setup' } },
      { id: 'slot_b', capacity: 1, sortOrder: 1, values: { what: 'Cleanup', where: 'Room TBA' } },
    ];
  });

  // What Publish and share does when the bridge hands it the focus back.
  const handBack = vi.fn();

  /**
   * Asks the Build tab, as the header's Publish does, through the bridge, and
   * takes the focus when it's handed back, as Publish and share does.
   */
  function Header({
    onReady,
    takesFocus = true,
  }: {
    onReady: (bridge: ReturnType<typeof useBuildBridge>) => void;
    /** False once published: there's no Publish and share to take it. */
    takesFocus?: boolean;
  }) {
    const bridge = useBuildBridge();
    onReady(bridge);
    useEffect(() => (takesFocus ? bridge.onHandBack(handBack) : undefined), [bridge, takesFocus]);
    return null;
  }

  /** The signup's layout, with or without the Build tab showing. */
  function Layout({
    onReady,
    build,
    takesFocus = true,
  }: {
    onReady: (b: ReturnType<typeof useBuildBridge>) => void;
    build: boolean;
    takesFocus?: boolean;
  }) {
    return (
      <BuildBridge buildHref="/app/signups/sig_t/build" slots={{ count: 0, spoken: '0 slots' }}>
        <Header onReady={onReady} takesFocus={takesFocus} />
        {build ? (
          <BuildWysiwyg {...baseProps} initialFields={[what, where]} initialSlots={slots} />
        ) : null}
      </BuildBridge>
    );
  }

  function renderBuild({ build = true }: { build?: boolean } = {}) {
    let bridge: ReturnType<typeof useBuildBridge> | null = null;
    const onReady = (b: ReturnType<typeof useBuildBridge>) => (bridge = b);
    const view = render(<Layout onReady={onReady} build={build} />);
    const get = () => {
      if (!bridge) throw new Error('no bridge');
      return bridge;
    };
    return {
      bridge: get,
      showBuild: (shown: boolean) => view.rerender(<Layout onReady={onReady} build={shown} />),
    };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    router.push.mockClear();
    handBack.mockClear();
  });

  const done = (slotId: string) =>
    fireEvent.click(
      within(screen.getByTestId(`slot-editor-${slotId}`)).getByRole('button', { name: 'Done' }),
    );

  it('opens the slot it’s about, with focus in its first field', () => {
    const { bridge } = renderBuild();
    let opened = false;
    act(() => {
      opened = bridge().openSlot('slot_b');
    });
    expect(opened).toBe(true);
    expect(screen.getByTestId('slot-editor-slot_b')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'What value' })).toHaveFocus();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('puts focus in the first field again on a slot already open', () => {
    const { bridge } = renderBuild();
    act(() => bridge().openSlot('slot_a'));
    expect(screen.getByRole('textbox', { name: 'What value' })).toHaveFocus();
    act(() => screen.getByRole('textbox', { name: 'What value' }).blur());
    act(() => bridge().openSlot('slot_a'));
    expect(screen.getByRole('textbox', { name: 'What value' })).toHaveFocus();
  });

  it('adds a slot and opens it when there is none to open', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ data: { id: 'slot_new', capacity: 1, sortOrder: 2, values: {} } }),
        {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const { bridge } = renderBuild();
    await act(async () => bridge().openSlot(null));
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/signups/sig_t/slots',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(screen.getByTestId('slot-editor-slot_new')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'What value' })).toHaveFocus();
  });

  it('tells whoever listens on the page over it that its saves have been answered', async () => {
    const saved = { data: { ...slots[0], values: { what: 'Juice' } } };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(saved), { status: 200 })),
    );
    const { bridge } = renderBuild();
    const heard = vi.fn();
    bridge().onSaved(heard);
    act(() => bridge().openSlot('slot_a'));
    fireEvent.change(screen.getByRole('textbox', { name: 'What value' }), {
      target: { value: 'Juice' },
    });
    expect(heard).not.toHaveBeenCalled();
    await act(async () => {
      await bridge().flushPendingSaves();
    });
    await waitFor(() => expect(heard).toHaveBeenCalled());
  });

  it('says it can’t open a slot it hasn’t loaded, and opens nothing', () => {
    const { bridge } = renderBuild();
    let opened = true;
    act(() => {
      opened = bridge().openSlot('slot_added_elsewhere');
    });
    expect(opened).toBe(false);
    expect(screen.queryByTestId(/^slot-editor-/)).toBeNull();
  });

  it('opens the slot a fix on another tab asked for once Build shows, and only once', () => {
    const { bridge, showBuild } = renderBuild({ build: false });
    act(() => {
      bridge().openSlot('slot_b');
    });
    // Nothing goes in the address: the Build tab takes it as it mounts.
    expect(router.push).toHaveBeenCalledWith('/app/signups/sig_t/build');
    showBuild(true);
    expect(
      within(screen.getByTestId('slot-editor-slot_b')).getByRole('textbox', { name: 'What value' }),
    ).toHaveFocus();

    // Back to another tab, and Forward to Build again: nothing opens.
    showBuild(false);
    showBuild(true);
    expect(screen.queryByTestId(/^slot-editor-/)).toBeNull();
  });

  it('sends a pending edit when the header asks it to save', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ data: {} }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const { bridge } = renderBuild();
    act(() => bridge().openSlot('slot_a'));
    fireEvent.change(screen.getByRole('textbox', { name: 'What value' }), {
      target: { value: 'Set up tables' },
    });
    expect(fetchMock).not.toHaveBeenCalled();
    await act(() => bridge().flushPendingSaves());
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/slots/slot_a',
      expect.objectContaining({ method: 'PATCH' }),
    );
  });

  it('hands the focus back to Publish and share when Done closes the slot it opened', () => {
    const { bridge } = renderBuild();
    act(() => {
      bridge().openSlot('slot_b');
    });
    expect(handBack).not.toHaveBeenCalled();
    done('slot_b');
    expect(handBack).toHaveBeenCalledOnce();
    expect(screen.queryByTestId(/^slot-editor-/)).toBeNull();

    // Once: opened again by the organizer, Done just closes it.
    fireEvent.click(screen.getByRole('button', { name: /^Edit slot — Cleanup, / }));
    done('slot_b');
    expect(handBack).toHaveBeenCalledOnce();
  });

  it('hands nothing back after a slot the organizer opened', () => {
    renderBuild();
    fireEvent.click(screen.getByRole('button', { name: /^Edit slot — Setup, / }));
    done('slot_a');
    expect(handBack).not.toHaveBeenCalled();
  });

  it('hands nothing back once the organizer has opened another slot', () => {
    const { bridge } = renderBuild();
    act(() => {
      bridge().openSlot('slot_b');
    });
    fireEvent.click(screen.getByRole('button', { name: /^Edit slot — Setup, / }));
    done('slot_a');
    expect(handBack).not.toHaveBeenCalled();
  });

  it('hands it back for a slot a fix on another tab opened, and for one it added', async () => {
    const { bridge, showBuild } = renderBuild({ build: false });
    act(() => {
      bridge().openSlot('slot_b');
    });
    showBuild(true);
    done('slot_b');
    expect(handBack).toHaveBeenCalledOnce();

    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ data: { id: 'slot_new', capacity: 1, sortOrder: 2, values: {} } }),
            { status: 201, headers: { 'Content-Type': 'application/json' } },
          ),
        ),
    );
    await act(async () => bridge().openSlot(null));
    done('slot_new');
    expect(handBack).toHaveBeenCalledTimes(2);
  });

  it('lets Enter in a one-line box do what Done does, in the slot it opened', () => {
    const { bridge } = renderBuild();
    act(() => {
      bridge().openSlot('slot_b');
    });
    const where = screen.getByRole('textbox', { name: 'Where value' });
    // Mid-composition, Enter is the input method's; Safari ends the
    // composition first, then sends that Enter as key 229.
    fireEvent.keyDown(where, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(where, { key: 'Enter', keyCode: 229 });
    expect(screen.getByTestId('slot-editor-slot_b')).toBeInTheDocument();
    expect(handBack).not.toHaveBeenCalled();
    fireEvent.keyDown(where, { key: 'Enter' });
    expect(screen.queryByTestId(/^slot-editor-/)).toBeNull();
    expect(handBack).toHaveBeenCalledOnce();

    // Spots is one of its boxes too.
    act(() => {
      bridge().openSlot('slot_a');
    });
    fireEvent.keyDown(screen.getByRole('spinbutton', { name: 'Spots' }), { key: 'Enter' });
    expect(screen.queryByTestId(/^slot-editor-/)).toBeNull();
    expect(handBack).toHaveBeenCalledTimes(2);
  });

  it('leaves Enter as it was in a slot the organizer opened, or once they open one', () => {
    const { bridge } = renderBuild();
    fireEvent.click(screen.getByRole('button', { name: /^Edit slot — Setup, / }));
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'What value' }), { key: 'Enter' });
    expect(screen.getByTestId('slot-editor-slot_a')).toBeInTheDocument();

    act(() => {
      bridge().openSlot('slot_b');
    });
    fireEvent.click(screen.getByRole('button', { name: /^Edit slot — Setup, / }));
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'What value' }), { key: 'Enter' });
    expect(screen.getByTestId('slot-editor-slot_a')).toBeInTheDocument();
    expect(handBack).not.toHaveBeenCalled();
  });

  it('leaves the slot open on Enter once there’s no Publish and share to take the focus', () => {
    let bridge: ReturnType<typeof useBuildBridge> | null = null;
    // Published with the slot still open: the header has Share now.
    render(<Layout onReady={(b) => (bridge = b)} build takesFocus={false} />);
    act(() => {
      bridge!.openSlot('slot_b');
    });
    const box = screen.getByRole('textbox', { name: 'What value' });
    expect(fireEvent.keyDown(box, { key: 'Enter' })).toBe(true);
    expect(screen.getByTestId('slot-editor-slot_b')).toBeInTheDocument();
    expect(box).toHaveFocus();
    // Done still closes it, and the slot's row takes the focus.
    done('slot_b');
    expect(screen.queryByTestId(/^slot-editor-/)).toBeNull();
    expect(handBack).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /^Edit slot — Cleanup, / })).toHaveFocus();
  });

  it('lets Escape do what Done does, in the slot it opened', () => {
    const { bridge } = renderBuild();
    act(() => {
      bridge().openSlot('slot_b');
    });
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Where value' }), { key: 'Escape' });
    expect(screen.queryByTestId(/^slot-editor-/)).toBeNull();
    expect(handBack).toHaveBeenCalledOnce();
  });

  // A click that Enter or Space fires on a button has a detail of 0; a mouse
  // click or a tap counts its clicks, from 1.
  it('puts focus in the first box of a slot opened from its row by keyboard', () => {
    renderBuild();
    fireEvent.click(screen.getByRole('button', { name: /^Edit slot — Cleanup, / }), { detail: 0 });
    expect(screen.getByRole('textbox', { name: 'What value' })).toHaveFocus();
    // The toolbar's Edit does the same.
    done('slot_b');
    fireEvent.click(screen.getByRole('button', { name: 'Edit slot — Setup' }), { detail: 0 });
    expect(
      within(screen.getByTestId('slot-editor-slot_a')).getByRole('textbox', { name: 'What value' }),
    ).toHaveFocus();
  });

  it('scrolls a slot opened by keyboard only as far as its focused box needs', () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      renderBuild();
      fireEvent.click(screen.getByRole('button', { name: /^Edit slot — Cleanup, / }), {
        detail: 0,
      });
      expect(screen.getByRole('textbox', { name: 'What value' })).toHaveFocus();
      expect(scrollIntoView).not.toHaveBeenCalled();
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  it('leaves focus alone when a click or tap opens a slot, so a phone keeps its keyboard down', () => {
    renderBuild();
    fireEvent.click(screen.getByRole('button', { name: /^Edit slot — Cleanup, / }), { detail: 1 });
    const editor = screen.getByTestId('slot-editor-slot_b');
    expect(within(editor).getByRole('textbox', { name: 'What value' })).not.toHaveFocus();
    expect(editor).not.toContainElement(document.activeElement as HTMLElement);
    // The toolbar's Edit too.
    done('slot_b');
    fireEvent.click(screen.getByRole('button', { name: 'Edit slot — Setup' }), { detail: 1 });
    expect(screen.getByTestId('slot-editor-slot_a')).not.toContainElement(
      document.activeElement as HTMLElement,
    );
  });

  it('puts focus back on the slot’s row after Done or Escape in a slot the organizer opened', () => {
    renderBuild();
    const row = () => screen.getByRole('button', { name: /^Edit slot — Setup, / });
    fireEvent.click(row());
    done('slot_a');
    expect(row()).toHaveFocus();

    fireEvent.click(row());
    const spots = within(screen.getByTestId('slot-editor-slot_a')).getByLabelText('Spots');
    fireEvent.change(spots, { target: { value: '3' } });
    fireEvent.keyDown(spots, { key: 'Escape' });
    expect(screen.queryByTestId(/^slot-editor-/)).toBeNull();
    // The edit is kept, as Done keeps it.
    expect(row()).toHaveAccessibleName('Edit slot — Setup, 0 of 3 taken');
    expect(row()).toHaveFocus();
    expect(handBack).not.toHaveBeenCalled();
  });

  it('hands nothing back after Duplicate opens the copy, or after Delete', async () => {
    const copy = {
      id: 'slot_copy',
      capacity: 1,
      sortOrder: 2,
      values: { what: 'Cleanup', where: 'Room TBA' },
    };
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) =>
        Promise.resolve(
          new Response(
            JSON.stringify({ data: String(url).endsWith('/slots/bulk') ? [copy] : {} }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        ),
      ),
    );
    const { bridge } = renderBuild();
    act(() => {
      bridge().openSlot('slot_b');
    });
    fireEvent.click(
      within(screen.getByTestId('slot-editor-slot_b')).getByRole('button', { name: 'Duplicate' }),
    );
    const copyEditor = await screen.findByTestId('slot-editor-slot_copy');
    // The copy is Duplicate's, not the fix's: Enter leaves it open, and Done
    // just closes it.
    fireEvent.keyDown(within(copyEditor).getByRole('textbox', { name: 'Where value' }), {
      key: 'Enter',
    });
    expect(screen.getByTestId('slot-editor-slot_copy')).toBeInTheDocument();
    done('slot_copy');
    expect(handBack).not.toHaveBeenCalled();

    act(() => {
      bridge().openSlot('slot_a');
    });
    fireEvent.click(
      within(screen.getByTestId('slot-editor-slot_a')).getByRole('button', { name: 'Delete' }),
    );
    expect(screen.queryByTestId(/^slot-editor-/)).toBeNull();
    expect(handBack).not.toHaveBeenCalled();
  });

  it('leaves Enter to a list’s new item, then lets it close the slot', async () => {
    const kind = {
      id: 'f-kind',
      ref: 'kind',
      label: 'Kind',
      fieldType: 'enum' as const,
      sortOrder: 1,
      config: { fieldType: 'enum' as const, choices: ['Cake'] },
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ data: {} }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
      ),
    );
    let bridge: ReturnType<typeof useBuildBridge> | null = null;
    render(
      <BuildBridge buildHref="/app/signups/sig_t/build" slots={{ count: 0, spoken: '0 slots' }}>
        <Header onReady={(b) => (bridge = b)} />
        <BuildWysiwyg
          {...baseProps}
          initialFields={[what, kind]}
          initialSlots={[{ id: 'slot_a', capacity: 1, sortOrder: 0, values: { what: 'TBD' } }]}
        />
      </BuildBridge>,
    );
    act(() => {
      bridge!.openSlot('slot_a');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Kind value' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add to list' }));
    const item = screen.getByRole('textbox', { name: 'New option name' });
    fireEvent.change(item, { target: { value: 'Pie' } });
    await act(async () => {
      fireEvent.keyDown(item, { key: 'Enter' });
    });
    expect(screen.getByTestId('slot-editor-slot_a')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Kind value' })).toHaveTextContent('Pie');
    expect(handBack).not.toHaveBeenCalled();

    fireEvent.keyDown(screen.getByRole('textbox', { name: 'What value' }), { key: 'Enter' });
    expect(screen.queryByTestId(/^slot-editor-/)).toBeNull();
    expect(handBack).toHaveBeenCalledOnce();
  });
});

describe('BuildWysiwyg — a field whose save is not answered yet', () => {
  const kind = {
    id: 'f-kind',
    ref: 'kind',
    label: 'Kind',
    fieldType: 'enum' as const,
    sortOrder: 0,
    config: { fieldType: 'enum' as const, choices: ['Cake'] },
  };
  const fieldSaves = () =>
    vi
      .mocked(fetch)
      .mock.calls.filter(([url]) => url === '/api/signups/sig_t/fields/f-kind')
      .map(([, init]) => JSON.parse(String(init?.body)) as unknown);

  beforeEach(() => {
    // Never answers.
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(() => {})),
    );
    render(
      <BuildWysiwyg
        {...baseProps}
        initialFields={[kind]}
        initialSlots={[{ id: 'slot_a', capacity: 1, sortOrder: 0, values: { kind: 'Cake' } }]}
      />,
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const addToList = (item: string) => {
    fireEvent.click(screen.getByRole('button', { name: 'Kind value' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add to list' }));
    const box = screen.getByRole('textbox', { name: 'New option name' });
    fireEvent.change(box, { target: { value: item } });
    fireEvent.keyDown(box, { key: 'Enter' });
  };

  it('sends both of two items added to its list one straight after the other', () => {
    fireEvent.click(screen.getAllByRole('button', { name: /^Edit slot — Cake/ })[0]!);
    addToList('Pie');
    addToList('Tart');
    expect(fieldSaves()).toEqual([
      { fieldType: 'enum', config: { fieldType: 'enum', choices: ['Cake', 'Pie'] } },
      { fieldType: 'enum', config: { fieldType: 'enum', choices: ['Cake', 'Pie', 'Tart'] } },
    ]);
  });

  it('opens its form on what was sent, and a rename then sends only the name', () => {
    fireEvent.click(screen.getByRole('button', { name: /^Fields/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Kind' }));
    fireEvent.click(screen.getByRole('button', { name: 'Money' }));
    fireEvent.change(screen.getByLabelText('Currency'), { target: { value: 'EUR' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    fireEvent.click(screen.getByRole('button', { name: 'Kind' }));
    expect(screen.getByLabelText<HTMLSelectElement>('Currency').value).toBe('EUR');
    fireEvent.change(screen.getByLabelText('Field name'), { target: { value: 'Price' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('button', { name: 'Price' })).toBeTruthy();
    expect(fieldSaves()).toEqual([
      { fieldType: 'money', config: { fieldType: 'money', currency: 'EUR' } },
      { label: 'Price' },
    ]);
  });
});

describe('BuildWysiwyg — a slot that says TBD', () => {
  it('is not marked, even on a draft', () => {
    const what = {
      id: 'f-what',
      ref: 'what',
      label: 'What',
      fieldType: 'text' as const,
      sortOrder: 0,
      config: { fieldType: 'text' as const, maxLength: 200 },
    };
    render(
      <BuildWysiwyg
        {...baseProps}
        initialFields={[what]}
        initialSlots={[
          { id: 'slot_b', capacity: 1, sortOrder: 0, values: { what: 'Cashier TBD' } },
        ]}
      />,
    );
    expect(screen.queryByText(/still says/i)).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Edit slot — Cashier TBD, 0 of 1 taken' }),
    ).toBeTruthy();
  });
});
