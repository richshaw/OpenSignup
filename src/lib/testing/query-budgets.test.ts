import { describe, expect, it } from 'vitest';
import ours from '../../../budgets.json';
import { INSTANCE_BUDGETS, queryBudgets } from './query-budgets';

const SIGN_UP = 'POST /api/slots/[id]/commitments';

describe('queryBudgets', () => {
  it("is budgets.json's numbers when the site has no budgets.instance.json", () => {
    const { budgets, fileFor } = queryBudgets(null);
    expect(budgets).toEqual(ours.queries);
    expect(fileFor(SIGN_UP)).toBe('budgets.json');
  });

  it("is budgets.json's numbers when budgets.instance.json has no queries section", () => {
    const { budgets, fileFor } = queryBudgets({ firstLoadJsKb: { '/members': 120 } });
    expect(budgets).toEqual(ours.queries);
    expect(fileFor(SIGN_UP)).toBe('budgets.json');
  });

  it("takes the site's number for a path it names, and ours for the rest", () => {
    const { budgets, fileFor } = queryBudgets({
      queries: { [SIGN_UP]: 15, 'GET /members': 3, 'GET /s/[slug]': 'six' },
    });
    expect(budgets).toEqual({ ...ours.queries, [SIGN_UP]: 15 });
    expect(fileFor(SIGN_UP)).toBe(INSTANCE_BUDGETS);
    expect(fileFor('GET /s/[slug]')).toBe('budgets.json');
  });
});
