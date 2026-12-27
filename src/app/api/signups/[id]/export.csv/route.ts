import { localeOfOrganizer } from '@/i18n/locale';
import { getServerTranslator } from '@/i18n/server';
import { fail } from '@/lib/api-response';
import { organizerRoute } from '@/lib/organizer-route';
import { canWriteWorkspace } from '@/lib/policy';
import { attachmentNamed, csvSeparator, responsesCsv } from '@/lib/responses-csv';
import { siteResponsesFor } from '@/lib/site-responses';
import { getResponsesForOrganizer } from '@/services/signups';

export const GET = organizerRoute<{ id: string }>(
  async ({ db, actor, session, params: { id } }) => {
    const loaded = await getResponsesForOrganizer(db, actor, id);
    if (!loaded.ok) return fail(loaded.error);
    const { signup: row, ...responses } = loaded.value;

    // The file's own words (its column names and statuses) are in the
    // organizer's language: the one stored on their account, never the
    // request's. It's on the session, not on `Actor`, so a cookie and a token
    // still give the same actor.
    // The separator follows that language too, as a spreadsheet there expects.
    const locale = localeOfOrganizer(session);
    const t = getServerTranslator(locale, 'organizer.responses');
    // A site's own columns, if it has any. OpenSignup reads nothing more.
    const site = await siteResponsesFor(
      {
        signup: { ...row, fields: responses.fields, slots: responses.slots },
        commitments: responses.commitments,
        canWrite: canWriteWorkspace(actor, row.workspaceId),
      },
      locale,
    );
    const csv = responsesCsv(
      { ...responses, siteColumns: site?.csvColumns() ?? [] },
      t,
      csvSeparator(locale),
    );
    return new Response(csv, {
      status: 200,
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': attachmentNamed(t('csv.fileName', { slug: row.slug })),
      },
    });
  },
);
