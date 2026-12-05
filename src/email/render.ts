import { plainTextSelectors, render } from '@react-email/components';
import type { ReactElement } from 'react';

/**
 * The plain text's rules: react-email's own, and a link whose words are its
 * own address prints that address once, not twice. Only the email about a
 * signup nobody has signed up for (`signup-unseen.tsx`) has such links, the
 * signup's link and its sheet to print, each alone on its line to copy.
 */
const htmlToTextOptions = {
  selectors: plainTextSelectors.map((selector) =>
    selector.selector === 'a'
      ? { ...selector, options: { ...selector.options, hideLinkHrefIfSameAsText: true } }
      : selector,
  ),
};

export async function renderEmail(node: ReactElement) {
  const [html, text] = await Promise.all([
    render(node),
    render(node, { plainText: true, htmlToTextOptions }),
  ]);
  return { html, text };
}
