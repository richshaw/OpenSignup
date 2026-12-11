import Image from 'next/image';
import Link from 'next/link';
import type { CatalogLocale } from '@/i18n/config';
import { helpPathIn } from '@/lib/seo';
import { findHelpArticle, type HelpSlug } from './articles';

/**
 * Building blocks for help articles. The `data-help-*` attributes are what
 * `articles.test.tsx` reads to check an article against `docs/writing-help.md`,
 * so keep them on the rendered elements.
 */

/**
 * A button, link or box, named exactly as the screen names it. Pass a value
 * from the article's `UI` list, never a literal: the walkthrough test clicks
 * the same names. In an article whose text is in the catalog, a message's
 * `<ui>` tag renders one, around a name passed in as a value (`uiNamesIn`).
 */
export function Ui({ children }: { children: React.ReactNode }) {
  return (
    <strong data-help-ui="" className="font-semibold">
      {children}
    </strong>
  );
}

/**
 * A name from another app's screen, like Claude's Connectors, which that app
 * shows in English whatever language the article is in. It reads as the
 * article's text does, and is marked as English for screen readers and for
 * the e2e check that a translated page has no English left.
 */
export function OtherApp({ children }: { children: React.ReactNode }) {
  return (
    <span lang="en" data-help-other-app="">
      {children}
    </span>
  );
}

export function Steps({ children }: { children: React.ReactNode }) {
  return <ol className="list-decimal space-y-4 pl-6 marker:font-semibold">{children}</ol>;
}

export function Step({ children }: { children: React.ReactNode }) {
  return <li className="space-y-3 pl-1">{children}</li>;
}

/**
 * A link to another article, for a message's `<link>` tag, from an article
 * read in `locale`: to that article in the same language when it's
 * translated, else to its English page.
 */
export function ArticleLink({
  locale,
  slug,
  children,
}: {
  locale: CatalogLocale;
  slug: HelpSlug;
  children: React.ReactNode;
}) {
  const shown = findHelpArticle(slug)?.translated ? locale : 'en';
  return (
    <Link href={helpPathIn(shown, slug)} className="text-brand underline">
      {children}
    </Link>
  );
}

/** A side note that doesn't belong in a step, such as a different path on some sites. */
export function Note({ children }: { children: React.ReactNode }) {
  return <div className="space-y-2 rounded-lg bg-surface-raised px-4 py-3 text-sm">{children}</div>;
}

/**
 * Text the reader copies exactly, like the address an AI assistant needs. The
 * style checks skip it, since it isn't prose, but any web address in it must
 * start with this site's own (`APP_ORIGIN`): build it from that, never type one.
 */
export function CopyText({ children }: { children: string }) {
  return (
    <pre
      data-help-copy=""
      className="whitespace-pre-wrap break-all rounded-lg bg-surface-raised px-4 py-3 text-sm"
    >
      <code className="select-all">{children}</code>
    </pre>
  );
}

/**
 * A screenshot taken by the article's walkthrough test (`pnpm help:screenshots`),
 * served from `public/help/<slug>/`. Files are captured at 2x, so `width` and
 * `height` are half the file's size; the unit checks say so when they aren't.
 */
export function Screenshot({
  src,
  alt,
  width,
  height,
}: {
  src: `/help/${string}.png`;
  alt: string;
  width: number;
  height: number;
}) {
  return (
    <figure
      data-help-shot={src}
      className="w-fit max-w-full overflow-hidden rounded-lg border border-surface-sunk"
    >
      {/* Already cropped at the size we want; nothing for the optimizer to do. */}
      <Image
        src={src}
        alt={alt}
        width={width}
        height={height}
        unoptimized
        className="block h-auto max-w-full"
      />
    </figure>
  );
}

/** A section with its heading, so articles stop repeating the same classes. */
export function HelpSection({
  title,
  children,
}: {
  title: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-4">
      <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
      {children}
    </section>
  );
}

/** A bullet list. Pass `loose` for the wider spacing one article uses. */
export function Bullets({ loose, children }: { loose?: boolean; children: React.ReactNode }) {
  return (
    <ul className={loose ? 'list-disc space-y-3 pl-6' : 'list-disc space-y-2 pl-6'}>{children}</ul>
  );
}
