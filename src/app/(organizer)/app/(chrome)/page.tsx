import type { Metadata } from 'next';
import Link from 'next/link';
import { Repeat } from 'lucide-react';
import { getDb } from '@/db/client';
import { getOrganizerSession, requireOrganizerSession, toActor } from '@/auth/session';
import { langWhereDifferent } from '@/i18n/config';
import { getServerTranslator } from '@/i18n/server';
import { localeOfOrganizer, localeOfSignup } from '@/i18n/locale';
import { publicSignupPath } from '@/lib/participant-paths';
import { canWriteWorkspace } from '@/lib/policy';
import { runAgainPath, signupFinished } from '@/lib/run-again';
import { shownSignupStatus } from '@/lib/signup-closing';
import { countSignupsForWorkspace, listSignupSummaryPageForWorkspace } from '@/services/signups';
import { StatusPill } from '@/components/status-pill';
import { signupStatusLabel } from '@/components/signup/status-label';
import type { SignupStatus } from '@/schemas/signups';
import { INSTANCE_NAME } from '@/lib/site-config';
import { DashboardPager } from './dashboard-pager';
import { newerSignupsHref, olderSignupsHref, parseCursor, signupRange } from './dashboard-paging';
import { NEW_SIGNUP_PATH, signupTabPath } from '@/lib/organizer-paths';

export async function generateMetadata(): Promise<Metadata> {
  const locale = localeOfOrganizer(await getOrganizerSession());
  return { title: getServerTranslator(locale, 'organizer.dashboard')('title') };
}

type PageProps = {
  searchParams: Promise<{ before?: string | string[]; after?: string | string[] }>;
};

export default async function DashboardPage({ searchParams }: PageProps) {
  const session = await requireOrganizerSession();
  const locale = localeOfOrganizer(session);
  const t = getServerTranslator(locale, 'organizer.dashboard');
  const tStatus = getServerTranslator(locale, 'organizer.status');
  const actor = toActor(session);
  const workspaceId = session.defaultWorkspaceId;
  if (!workspaceId) {
    return (
      <div className="rounded-xl border border-surface-sunk bg-white p-8">
        <h1 className="mb-2 text-2xl font-semibold">
          {t('noWorkspace.title', { instance: INSTANCE_NAME })}
        </h1>
        <p className="text-ink-muted">{t('noWorkspace.body')}</p>
      </div>
    );
  }
  const db = getDb();
  const cursor = parseCursor(await searchParams);
  const pageResult = await listSignupSummaryPageForWorkspace(db, actor, workspaceId, cursor ?? {});
  let page = pageResult.ok
    ? pageResult.value
    : { rows: [], offset: 0, nextBefore: null, prevAfter: null };
  // A cursor that names no signup here (another workspace's, or made up), or
  // one with nothing past it, finds nothing: show the first page instead of
  // an empty one.
  if (cursor && page.rows.length === 0) {
    const first = await listSignupSummaryPageForWorkspace(db, actor, workspaceId);
    if (first.ok) page = first.value;
  }
  const { rows } = page;
  const newerHref = newerSignupsHref(page.prevAfter, page.offset);
  const olderHref = olderSignupsHref(page.nextBefore);
  const paged = Boolean(newerHref || olderHref);
  // The total only shows in the pager's range, so a list that fits on one
  // page (most of them) doesn't count.
  const countResult = paged ? await countSignupsForWorkspace(db, actor, workspaceId) : null;
  const total = countResult?.ok ? countResult.value : page.offset + rows.length;
  const range = signupRange(page.offset, rows.length, total);
  // A viewer can't make a copy, so their rows offer none.
  const canCopy = canWriteWorkspace(actor, workspaceId);
  const runAgainLabel = getServerTranslator(locale, 'organizer.signup')('runAgain');
  const now = Date.now();

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold tracking-tight">{t('title')}</h1>
        <Link
          href={NEW_SIGNUP_PATH}
          className="shrink-0 whitespace-nowrap rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white transition hover:bg-brand-hover"
        >
          {t('newSignup')}
        </Link>
      </div>
      {rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-surface-sunk bg-white p-12 text-center">
          <p className="text-ink-muted">{t('emptyPitch')}</p>
          <Link
            href={NEW_SIGNUP_PATH}
            className="mt-4 inline-flex items-center rounded-lg bg-brand px-5 py-3 font-medium text-white transition hover:bg-brand-hover"
          >
            {t('createFirst')}
          </Link>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-surface-sunk bg-white">
          <ul className="divide-y divide-surface-sunk">
            {rows.map((r) => {
              // Run it again, under a finished signup's row, for anyone who
              // can make a copy. Beside the row's link, not in it: links
              // can't nest. The row's link stretches over the whole row, so
              // the rest of it still goes to Build.
              const runAgain = canCopy && signupFinished(r, now);
              const titleId = `signup-title-${r.id}`;
              return (
                <li
                  key={r.id}
                  className={runAgain ? 'relative transition hover:bg-surface' : undefined}
                >
                  <Link
                    href={signupTabPath(r.id, 'build')}
                    className={
                      runAgain
                        ? 'block px-5 pb-1 pt-4 after:absolute after:inset-0'
                        : 'block px-5 py-4 transition hover:bg-surface'
                    }
                  >
                    <div className="flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        {/* A title is in its signup's language, which may not be the organizer's. */}
                        <p
                          id={runAgain ? titleId : undefined}
                          lang={langWhereDifferent(localeOfSignup(r.locale), locale)}
                          className="truncate font-medium"
                        >
                          {r.title}
                        </p>
                        {/* A draft's address only says it isn't ready yet, so there's
                          nothing to send until it's published. */}
                        {r.status === 'draft' ? (
                          <p className="truncate text-sm text-ink-muted">{t('draftOnlyYou')}</p>
                        ) : (
                          <p className="truncate font-mono text-sm text-ink-muted">
                            {publicSignupPath(r.slug)}
                          </p>
                        )}
                      </div>
                      {/* Closed once its closing time has passed, as its page says. */}
                      <StatusPill
                        status={shownSignupStatus(r)}
                        label={signupStatusLabel(shownSignupStatus(r) as SignupStatus, tStatus)}
                      />
                    </div>
                  </Link>
                  {runAgain ? (
                    <div className="px-5 pb-3">
                      {/* Named by its own words, and described by the row's
                        title, so a list of them still says which is which. */}
                      <Link
                        href={runAgainPath(r.id, 'list')}
                        aria-describedby={titleId}
                        className="relative inline-flex items-center gap-1.5 py-1 text-sm font-medium text-brand hover:underline"
                      >
                        <Repeat size={14} aria-hidden="true" />
                        {runAgainLabel}
                      </Link>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {paged ? (
            <DashboardPager
              label={t('pager.label')}
              range={t('pager.range', range)}
              newer={t('pager.newer')}
              older={t('pager.older')}
              newerHref={newerHref}
              olderHref={olderHref}
            />
          ) : null}
        </div>
      )}
    </div>
  );
}
