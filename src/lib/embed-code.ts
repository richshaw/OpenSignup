/**
 * The height an embedded signup starts at, in pixels: room for a few slots.
 * The website's owner can change it in the code, as the help article
 * "Put a signup on your website" says.
 */
export const EMBED_START_HEIGHT = 600;

/**
 * The code the share panel offers for putting a signup on another website:
 * an `<iframe>` of its embed address (`/s/[slug]/embed`), named by the
 * signup's title so screen readers can say what the frame holds. The title
 * and address are escaped for an attribute, so a title with a quote or an
 * angle bracket in it can't break the code. No imports: the share panel,
 * which loads in the browser, shows it.
 */
export function embedCode(url: string, title: string): string {
  return (
    `<iframe src="${escapeAttribute(url)}" title="${escapeAttribute(title.trim())}" ` +
    `width="100%" height="${EMBED_START_HEIGHT}" loading="lazy" style="border:0" ` +
    `allow="clipboard-write; web-share"></iframe>`
  );
}

const ATTRIBUTE_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '"': '&quot;',
  "'": '&#39;',
  '<': '&lt;',
  '>': '&gt;',
};

function escapeAttribute(value: string): string {
  return value.replace(/[&"'<>]/g, (c) => ATTRIBUTE_ESCAPES[c] ?? c);
}
