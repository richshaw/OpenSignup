import type { ReactNode } from 'react';
import type { SitePublishRefusal } from '@/lib/publish-check';

/**
 * A reopen the site's own rule refused, as Reopen signup's refusal says it:
 * the title, the text, and a link to where to put it right when there is one.
 * Built here, on the server, and sent as the refusal's `error`, so the header
 * carries no code for it. The link is a plain one, since the page is the
 * site's own and can have a root layout of its own.
 */
export function siteRefusalLine({ title, body, link }: SitePublishRefusal): ReactNode {
  return (
    <>
      <p className="font-medium">{title}</p>
      <p className="mt-1">{body}</p>
      {link ? (
        <a
          href={link.href}
          className="mt-1 inline-flex items-center font-medium underline max-sm:min-h-11"
        >
          {link.label}
        </a>
      ) : null}
    </>
  );
}
