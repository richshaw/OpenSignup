import { inflateSync } from 'node:zlib';

/**
 * What each page of a PDF that Chromium printed (`page.pdf`) draws, in page
 * order: its content stream, inflated, the operators that paint the page. A
 * page with no text on it draws no `Tj` or `TJ`, the operators that show
 * text (`drawsText`).
 *
 * Reads only what Chromium writes: objects in plain text, a page's content
 * as one stream, Flate-compressed or not, with its length given in its
 * dictionary. Enough for a test, not a PDF reader.
 */
export function pdfPages(pdf: Buffer): string[] {
  const src = pdf.toString('latin1');
  const objects = new Map<string, string>();
  for (const [, id, body] of src.matchAll(/(\d+) 0 obj\b([\s\S]*?)\bendobj/g)) {
    objects.set(id!, body!);
  }
  const ref = (body: string, key: string) => body.match(new RegExp(`/${key}\\s+(\\d+) 0 R`))?.[1];
  const object = (id: string | undefined) => {
    const body = id === undefined ? undefined : objects.get(id);
    if (body === undefined) throw new Error(`the PDF has no object ${id}`);
    return body;
  };
  const catalog = [...objects.values()].find((body) => /\/Type\s*\/Catalog\b/.test(body));
  if (!catalog) throw new Error('the PDF has no catalog');

  const pages: string[] = [];
  // The page tree: a /Pages node lists its kids, pages or more nodes, in order.
  const walk = (id: string | undefined) => {
    const node = object(id);
    if (/\/Type\s*\/Pages\b/.test(node)) {
      const kids = node.match(/\/Kids\s*\[([^\]]*)\]/)?.[1] ?? '';
      for (const [, kid] of kids.matchAll(/(\d+) 0 R/g)) walk(kid);
    } else {
      pages.push(contentOf(object(ref(node, 'Contents'))));
    }
  };
  walk(ref(catalog, 'Pages'));
  return pages;
}

/** A content stream object's operators. */
function contentOf(body: string): string {
  const start = body.indexOf('stream');
  const dictionary = body.slice(0, start);
  let from = start + 'stream'.length;
  if (body[from] === '\r') from += 1;
  if (body[from] === '\n') from += 1;
  // A length given directly, not as a reference to another object (`12 0 R`).
  const length = Number(dictionary.match(/\/Length\s+(\d+)\b(?!\s+\d+\s+R)/)?.[1]);
  const raw = Buffer.from(
    Number.isFinite(length)
      ? body.slice(from, from + length)
      : body.slice(from, body.lastIndexOf('endstream')),
    'latin1',
  );
  return (/\/FlateDecode\b/.test(dictionary) ? inflateSync(raw) : raw).toString('latin1');
}

/** Whether a page's operators show any text. */
export function drawsText(content: string): boolean {
  return /\bT[Jj]\b/.test(content);
}
