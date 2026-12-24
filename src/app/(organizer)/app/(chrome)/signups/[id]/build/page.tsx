import { requireOrganizerSession, toActor } from '@/auth/session';
import { ClientMessages } from '@/i18n/ClientMessages';
import { getServerTranslator } from '@/i18n/server';
import { messagesFor } from '@/i18n/translator';
import { siteErrorNamespaces } from '@/i18n/site-words';
import { localeOfOrganizer, localeOfSignup } from '@/i18n/locale';
import { loadSpotsBySlotForOrganizer, loadSignupForOrganizer } from '@/services/signups.cached';
import { trackOrganizerView } from '@/lib/view-tracker';
import { Banner } from '@/components/banner';
import { BuildWysiwyg } from '@/components/build-wysiwyg/BuildWysiwyg';
import { BUILD_TAB_NAMESPACES } from '@/components/build-wysiwyg/client-namespaces';
import { STARTING_CURRENCY } from '@/lib/currencies';
import { signupTabPath } from '@/lib/organizer-paths';
import { SignupSettingsSchema } from '@/schemas/signups';

type PageParams = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ exampleDraft?: string | string[] }>;
};

export default async function BuildTab({ params, searchParams }: PageParams) {
  const { id } = await params;
  const { exampleDraft } = await searchParams;
  const session = await requireOrganizerSession();
  const actor = toActor(session);
  const result = await loadSignupForOrganizer(actor, id);
  if (!result.ok) return null;
  const filled = await loadSpotsBySlotForOrganizer(actor, id);
  if (!filled.ok) return null;
  const sig = result.value;
  // The Build tab's own words are the organizer's, in their language, and
  // reach its client components as messages. What it writes into the signup
  // for participants to read, and the order its groups sort in, are the
  // signup's language: decided here and handed down as props, so the browser
  // loads no catalog.
  const organizerLocale = localeOfOrganizer(session);
  const locale = localeOfSignup(sig.settings.locale);
  const t = getServerTranslator(locale, 'participant.defaults');
  await trackOrganizerView({
    actor,
    signupId: sig.id,
    workspaceId: sig.workspaceId,
    eventType: 'signup.viewed',
  });
  // A draft just made from a site's example (`?exampleDraft=1`, from New
  // signup's Make my copy) says its slots are still the example's and how to
  // change them, as Magic Compose's draft says it's the AI's. Rendered here,
  // with no script of its own, since the tab's JavaScript is at its budget:
  // its Dismiss is a link to the tab without the flag, and it isn't a live
  // region, since it's there when the page loads and nothing changes it
  // after. Its margin is twice the gap it leaves, since the tab's sheet pulls
  // itself up by one gap to meet the tabs.
  const notice = exampleDraft === '1' && sig.status === 'draft';
  const n = getServerTranslator(organizerLocale, 'organizer.starter.notice');
  return (
    <>
      {notice ? (
        <div className="mb-12">
          <Banner
            kind="aiDraft"
            title={n('title')}
            body={n('body')}
            link={{ href: signupTabPath(id, 'build'), label: n('dismiss') }}
            live={false}
          />
        </div>
      ) : null}
      <ClientMessages
        locale={organizerLocale}
        messages={messagesFor(organizerLocale, [
          ...BUILD_TAB_NAMESPACES,
          ...siteErrorNamespaces('organizer'),
        ])}
      >
        <BuildWysiwyg
          signupId={id}
          signupMeta={{
            title: sig.title,
            description: sig.description,
          }}
          initialFields={sig.fields}
          initialSlots={sig.slots.map((s) => ({
            id: s.id,
            capacity: s.capacity,
            sortOrder: s.sortOrder,
            values: s.values,
          }))}
          initialSettings={SignupSettingsSchema.parse(sig.settings)}
          committedBySlot={filled.value.taken}
          heldBySlot={filled.value.held}
          locale={locale}
          fieldDefaults={{
            name: t('untitledField'),
            firstChoice: t('firstChoice'),
            currency: STARTING_CURRENCY[locale],
          }}
        />
      </ClientMessages>
    </>
  );
}
