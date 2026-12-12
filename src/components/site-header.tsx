import Link from 'next/link';
import type { CatalogLocale } from '@/i18n/config';
import { homePathIn } from '@/lib/seo';
import { INSTANCE_NAME } from '@/lib/site-config';

/**
 * The site name at the top of a page outside the organizer app, linking home:
 * to the home page in `locale`, which a page in that language has, since both
 * show once it ships to `site` (`homeLocaleAt`).
 */
export function SiteHeader({ locale = 'en' }: { locale?: CatalogLocale }) {
  return (
    <header className="flex items-center justify-between px-5 py-5 lg:px-12 lg:py-6">
      <Link href={homePathIn(locale)} className="text-lg font-semibold tracking-tight lg:text-xl">
        {INSTANCE_NAME}
      </Link>
    </header>
  );
}
