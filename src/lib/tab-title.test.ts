import { describe, expect, it } from 'vitest';
import { withSiteName } from './tab-title';

describe('withSiteName', () => {
  it('puts the title first, then a middle dot, then the site name', () => {
    expect(withSiteName('Bake sale', 'Example Site')).toBe('Bake sale · Example Site');
  });

  it('makes a Next.js title template from %s', () => {
    expect(withSiteName('%s', 'Example Site')).toBe('%s · Example Site');
  });
});
