import {
  Body,
  Button,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Link,
  Preview,
  Section,
  Tailwind,
  Text,
} from '@react-email/components';
import type { ReactNode } from 'react';
import type { CatalogLocale } from '@/i18n/config';
import { getServerTranslator } from '@/i18n/server';
import type { SlotDetail } from '@/lib/slot-label';

/** The participant props every participant email shares. */
export interface ParticipantEmailProps {
  /** The email's language: its signup's (`localeOfSignup`). */
  locale: CatalogLocale;
  participantName: string;
  signupTitle: string;
  /**
   * The participant's own token-bearing link. Participants have no account to
   * sign in to, so this is the only way they can reach their commitment from a
   * device that has lost the returning-participant cookie.
   */
  manageUrl: string;
  /** Every field value for the slot, from `slotDetails()`. */
  slotDetails: readonly SlotDetail[];
  /** The same values on one line, from `summarizeSlotValues()`, for the preview text. */
  slotSummary: string;
  notes?: string | null;
  /** How many spots the participant took; the email says so when it's more than one. */
  quantity?: number;
}

/**
 * Every email's frame. `locale` is the email's language, which its `<html
 * lang>` declares: a participant email's is its signup's (`localeOfSignup`), and
 * the sign-in email's is the account's at its address (`signInEmailLocale`).
 */
export function EmailLayout({
  locale,
  preview,
  children,
}: {
  locale: CatalogLocale;
  preview: string;
  children: ReactNode;
}) {
  return (
    <Html lang={locale}>
      <Head />
      <Preview>{preview}</Preview>
      <Tailwind>
        <Body className="bg-[#f7f8fa] font-sans text-[#0b1220]">
          <Container className="mx-auto my-10 max-w-[520px] rounded-xl bg-white p-8 shadow-sm">
            <Section className="pb-4">
              {/* eslint-disable-next-line react/jsx-no-literals -- the product's name, the same in every language */}
              <Text className="m-0 text-lg font-semibold">OpenSignup</Text>
            </Section>
            <Hr className="border-[#eef1f5]" />
            <Section className="py-4">{children}</Section>
          </Container>
        </Body>
      </Tailwind>
    </Html>
  );
}

/** The email's one heading. */
export function EmailHeading({ children }: { children: ReactNode }) {
  return (
    <Heading as="h1" className="m-0 text-xl font-semibold">
      {children}
    </Heading>
  );
}

/** The paragraph straight under the heading. */
export function EmailIntro({ children }: { children: ReactNode }) {
  return <Text className="mt-2 text-[#5b6474]">{children}</Text>;
}

/**
 * The button that takes the participant to their commitment, where they can
 * view, change, or cancel it.
 */
export function ManageButton({
  locale,
  manageUrl,
}: {
  locale: CatalogLocale;
  manageUrl: string;
}) {
  return (
    <Section className="py-2">
      <Button
        href={manageUrl}
        className="rounded-md bg-[#2563eb] px-4 py-2 text-white"
      >
        {getServerTranslator(locale).t('emails.manageButton')}
      </Button>
    </Section>
  );
}

/**
 * The note the participant left on the signup, if any. It is its own
 * paragraph so the note's punctuation and shape stay untouched.
 */
export function NotesText({ locale, notes }: { locale: CatalogLocale; notes?: string | null }) {
  return notes ? (
    <Text className="whitespace-pre-line">
      {getServerTranslator(locale).t('emails.participantNotes', { notes })}
    </Text>
  ) : null;
}

/**
 * The footer of a participant email that offers a subscription to the signup.
 * It is the same on every participant email, so its text cannot be translated
 * — it is a plain link to the API that turns the subscription off.
 */
export function UnsubscribeFooter({
  locale,
  unsubscribeUrl,
}: {
  locale: CatalogLocale;
  unsubscribeUrl: string;
}) {
  return (
    <Section className="pt-4">
      <Text className="text-sm text-[#5b6474]">
        <Link href={unsubscribeUrl} className="text-[#5b6474] underline">
          {getServerTranslator(locale).t('emails.unsubscribe')}
        </Link>
      </Text>
    </Section>
  );
}

/**
 * The shared `t` for a template that needs a whole phrase from the catalog.
 * The phrase must be its own entry so the email stays in its language when a
 * participant opens it.
 */
export function tPhrase(
  locale: CatalogLocale,
  key: Parameters<ReturnType<typeof getServerTranslator>['t']>[0],
): string {
  return getServerTranslator(locale).t(key);
}
