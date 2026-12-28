/**
 * The five characters that can end a text run or an attribute value in
 * HTML, and the entities that stand for them.
 */
const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '"': '&quot;',
  "'": '&#39;',
  '<': '&lt;',
  '>': '&gt;',
};

/**
 * Escapes text for HTML, safe both between tags and inside a quoted
 * attribute. No imports: the share panel, which loads in the browser, uses it
 * through `embed-code`, so it must not pull in server code.
 */
export function escapeHtml(value: string): string {
  return value.replace(/[&"'<>]/g, (c) => HTML_ESCAPES[c] ?? c);
}
