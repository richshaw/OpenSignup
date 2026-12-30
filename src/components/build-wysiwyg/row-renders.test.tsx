// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, render as renderUi, screen, fireEvent, within } from '@testing-library/react';
import type { ComponentProps, ReactElement } from 'react';
import { BuildWysiwyg } from './BuildWysiwyg';
import type { SignupSettings } from '@/schemas/signups';
import { englishMessages } from '@/i18n/testing/client-messages';
import { BUILD_TAB_NAMESPACES } from './client-namespaces';

const wrapper = englishMessages(BUILD_TAB_NAMESPACES);
const render = (ui: ReactElement) => renderUi(ui, { wrapper });

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/app/signups/sig_1/build',
}));

/** How many times each slot's row has rendered, by slot id. */
const renders = vi.hoisted(() => new Map<string, number>());
vi.mock('./WysiwygSlot', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./WysiwygSlot')>();
  return {
    WysiwygSlot: (props: ComponentProps<typeof actual.WysiwygSlot>) => {
      renders.set(props.row.id, (renders.get(props.row.id) ?? 0) + 1);
      return actual.WysiwygSlot(props);
    },
  };
});

const settings: SignupSettings = {
  requireEmail: true,
  allowNotes: true,
  showWhoSignedUp: true,
  lockoutHoursBeforeSlot: 0,
  sendReminders: true,
  groupByFieldRefs: [],
};

const what = {
  id: 'f-what',
  ref: 'what',
  label: 'What',
  fieldType: 'text' as const,
  sortOrder: 0,
  config: { fieldType: 'text' as const, maxLength: 200 },
};

function renderTab() {
  render(
    <BuildWysiwyg
      signupId="sig_t"
      signupMeta={{ title: 'Sample', description: 'd' }}
      initialFields={[what]}
      initialSlots={[
        { id: 'slot_fruit', capacity: 3, sortOrder: 0, values: { what: 'Fruit' } },
        { id: 'slot_cups', capacity: 2, sortOrder: 1, values: { what: 'Cups' } },
        { id: 'slot_ice', capacity: 1, sortOrder: 2, values: { what: 'Ice' } },
      ]}
      initialSettings={settings}
      committedBySlot={{}}
      heldBySlot={{}}
      locale="en"
      fieldDefaults={{ name: 'Untitled', firstChoice: 'Option 1', currency: 'USD' }}
    />,
  );
}

describe('BuildWysiwyg — what a change renders again', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    renders.clear();
  });

  it('renders only the slot being typed in, and shows what was typed', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(() => {})),
    );
    renderTab();
    fireEvent.click(screen.getByRole('button', { name: /^Edit slot — Fruit, / }));
    const editor = screen.getByTestId('slot-editor-slot_fruit');
    const box = editor.querySelector<HTMLInputElement>('input[aria-label="What value"]')!;
    await act(async () => {});
    renders.clear();

    fireEvent.change(box, { target: { value: 'Fruit salad' } });
    await act(async () => {});

    expect(renders.get('slot_fruit')).toBeGreaterThan(0);
    expect(renders.get('slot_cups')).toBeUndefined();
    expect(renders.get('slot_ice')).toBeUndefined();
    expect(
      within(screen.getByTestId('slot-editor-slot_fruit')).getByDisplayValue('Fruit salad'),
    ).toBeTruthy();
  });

  it('renders only the two slots whose editor opened and closed', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(() => {})),
    );
    renderTab();
    fireEvent.click(screen.getByRole('button', { name: /^Edit slot — Fruit, / }));
    await act(async () => {});
    renders.clear();

    fireEvent.click(screen.getByRole('button', { name: /^Edit slot — Cups, / }));
    await act(async () => {});

    expect(renders.get('slot_fruit')).toBeGreaterThan(0);
    expect(renders.get('slot_cups')).toBeGreaterThan(0);
    expect(renders.get('slot_ice')).toBeUndefined();
    expect(screen.getByTestId('slot-editor-slot_cups')).toBeTruthy();
    expect(screen.queryByTestId('slot-editor-slot_fruit')).toBeNull();
  });
});
