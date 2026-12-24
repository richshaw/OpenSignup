import type { ReactNode } from 'react';
import { getDb } from '@/db/client';
import type { CatalogLocale } from '@/i18n/config';
import type { ListedCommitment } from '@/services/commitments';
import type { ResponsesOpening, SiteResponses } from '@/services/site-rules';
import { responses } from '@/site/responses';

/**
 * What a site adds to one signup's Responses tab and its CSV
 * (`src/site/responses.tsx`), or null when it adds nothing, as OpenSignup
 * itself does without reading anything. Call it only for a signup already
 * checked.
 */
export async function siteResponsesFor(opening: ResponsesOpening, locale: CatalogLocale) {
  return responses ? withData(responses, opening, locale) : null;
}

/**
 * A function of its own for `Data`, which only a site knows: here it is the
 * type its file gives it, so OpenSignup's code compiles in its copy too.
 */
async function withData<Data>(
  site: SiteResponses<Data>,
  opening: ResponsesOpening,
  locale: CatalogLocale,
) {
  const data = await site.load(getDb(), opening);
  if (data === null) return null;
  return {
    above: () => site.above?.(data, locale),
    columns: () => site.columns?.(data, locale) ?? [],
    status: (commitment: ListedCommitment) => orNull(site.status?.(data, commitment, locale)),
    action: (commitment: ListedCommitment) => orNull(site.action?.(data, commitment, locale)),
    csvColumns: () => site.csvColumns?.(data, locale) ?? [],
  };
}

/**
 * Null for every answer React shows nothing for, so `wanted && <Thing />` is a
 * way to say null.
 */
export function orNull(answer: ReactNode): ReactNode {
  return answer === undefined || answer === '' || typeof answer === 'boolean' ? null : answer;
}
