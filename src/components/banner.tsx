type Kind = 'preview' | 'closed' | 'held' | 'aiDraft';

const STYLES: Record<Kind, string> = {
  preview: 'bg-brand/10 text-brand',
  closed: 'bg-surface-sunk text-ink-muted',
  held: 'bg-warn/10 text-warn',
  aiDraft: 'bg-brand/10 text-brand',
};

/** A ✕ that closes the banner, or none. */
type Dismiss =
  | { onDismiss?: undefined; dismissLabel?: undefined }
  | {
      onDismiss: () => void;
      /**
       * The ✕'s name for a screen reader, such as "Dismiss", in the page's
       * language. A prop rather than a translation hook, because organizer
       * pages show banners too, and they have no messages provider.
       */
      dismissLabel: string;
    };

/**
 * A coloured notice near the top of a page, such as Preview or Closed. All its
 * text comes from the caller, already in the page's language.
 */
export function Banner({
  kind,
  title,
  body,
  onDismiss,
  dismissLabel,
  link,
  live = true,
}: {
  kind: Kind;
  title: string;
  body: string;
  /**
   * A link after the text, such as to the help page about what the banner
   * says, or a Dismiss for a banner rendered on the server, with no script
   * for a ✕: a link to the page without the banner (the Build tab's notice on
   * a draft made from a site's example). It opens in the same tab, so the
   * browser's Back returns here.
   */
  link?: { href: string; label: string };
  /**
   * A live region (`role="status"`) unless false: for a banner that says what
   * the page is, where the change that put it there is announced already.
   */
  live?: boolean;
} & Dismiss) {
  return (
    <div
      role={live ? 'status' : undefined}
      className={`flex items-start gap-3 rounded-lg px-5 py-4 ${STYLES[kind]}`}
    >
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-base font-semibold">{title}</p>
        <p className="text-sm">
          {body}
          {link && (
            <>
              {' '}
              <a href={link.href} className="underline">
                {link.label}
              </a>
            </>
          )}
        </p>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label={dismissLabel}
          className="text-current/70 hover:bg-current/10 flex-shrink-0 rounded-md p-1 hover:text-current"
        >
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
            <path
              d="M1 1l12 12M13 1L1 13"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </svg>
        </button>
      )}
    </div>
  );
}
