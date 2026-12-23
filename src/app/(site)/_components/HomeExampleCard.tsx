import {
  SignupViewBody,
  type SignupViewField,
  type SignupViewSlot,
} from '@/app/s/[slug]/signup-view';
import type { CatalogLocale } from '@/i18n/config';
import { getServerTranslator } from '@/i18n/server';
// Reads process.env.NEXT_PUBLIC_* directly, so it is safe on a statically
// prerendered page (see the rule in CLAUDE.md about getEnv in static pages).
import { INSTANCE_NAME } from '@/lib/site-config';

/** Each game's date, and its team's key under `site.home.example.teams`. */
const ROWS = [
  { date: '2026-05-17', team: 'hawks' },
  { date: '2026-05-24', team: 'foxes' },
  { date: '2026-05-31', team: 'bears' },
  { date: '2026-06-07', team: 'otters' },
  { date: '2026-06-14', team: 'wolves' },
  { date: '2026-06-21', team: 'lions' },
] as const;

/**
 * The example signup on the home page, in `locale`: its own words (title,
 * description, field labels and team names) from `site.home.example`, and
 * the page around them, its dates included, in the same language, as a
 * signup in that language would read.
 */
export function HomeExampleCard({ locale }: { locale: CatalogLocale }) {
  const t = getServerTranslator(locale, 'site.home.example');
  const fields: SignupViewField[] = [
    { ref: 'date', label: t('date'), fieldType: 'date' },
    { ref: 'team', label: t('team'), fieldType: 'text' },
  ];
  const slots: SignupViewSlot[] = ROWS.map((row, i) => ({
    id: `example-${i + 1}`,
    ref: `example-${i + 1}`,
    values: { date: row.date, team: t(`teams.${row.team}`) },
    slotAt: null,
    hasTime: false,
    endAt: null,
    capacity: 2,
    status: 'open',
    committed: 0,
  }));
  const signup = {
    title: t('title'),
    description: t('description'),
    status: 'open' as const,
    // Showcase mode renders no sign-up form, so these three are never read.
    requireEmail: true,
    sendReminders: true,
    showNamesAndNotes: false,
  };

  return (
    <div className="relative">
      <div className="overflow-hidden rounded-2xl border border-surface-sunk bg-white shadow-card">
        <div className="px-6 pt-5 text-xs text-ink-soft">
          <span className="font-semibold text-ink">{INSTANCE_NAME}</span>
        </div>
        <div className="flex flex-col gap-7 px-6 pb-6 pt-3">
          <SignupViewBody
            signup={signup}
            fields={fields}
            groupByRef={null}
            slots={slots}
            slug="example"
            // The home page's own language, not a signup's: it has none.
            locale={locale}
            mode="showcase"
          />
        </div>
        <div className="border-t border-surface-sunk px-6 py-4 text-center text-xs text-ink-soft">
          {t('runBy', { instance: INSTANCE_NAME })}
        </div>
      </div>
      <span className="absolute -top-3 right-4 rounded-full bg-ink px-3 py-1.5 text-[11px] font-medium text-white">
        {t('badge')}
      </span>
    </div>
  );
}
