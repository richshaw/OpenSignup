import { describe, expect, it } from 'vitest';
import { embedCode } from './embed-code';

describe('embedCode', () => {
  it('frames the embed address, named by the title', () => {
    expect(embedCode('https://example.org/s/snack-duty/embed', 'Snack duty')).toBe(
      '<iframe src="https://example.org/s/snack-duty/embed" title="Snack duty" ' +
        'width="100%" height="600" loading="lazy" style="border:0" ' +
        'allow="clipboard-write; web-share"></iframe>',
    );
  });

  it('escapes quotes and angle brackets in the title', () => {
    const code = embedCode('https://example.org/s/x/embed', `"Bake" sale's <b>table</b> & more`);
    expect(code).toContain(
      'title="&quot;Bake&quot; sale&#39;s &lt;b&gt;table&lt;/b&gt; &amp; more"',
    );
    // One iframe, whose attributes the title can't leave.
    expect(code.match(/</g)).toHaveLength(2);
    expect(code.match(/"/g)).toHaveLength(14);
  });

  it('trims the title', () => {
    expect(embedCode('https://example.org/s/x/embed', '  Rota  ')).toContain('title="Rota"');
  });

  it('escapes the address too', () => {
    expect(embedCode('https://example.org/s/x/embed?a=1&b="2"', 'T')).toContain(
      'src="https://example.org/s/x/embed?a=1&amp;b=&quot;2&quot;"',
    );
  });
});
