import { existsSync, readFileSync } from 'node:fs';
import ours from '../../../budgets.json';

/** The site's budget file, beside budgets.json, which this repo never ships. */
export const INSTANCE_BUDGETS = 'budgets.instance.json';

export type QueryBudgetName = keyof typeof ours.queries;

/**
 * The statements each pinned path may send to Postgres: budgets.json's
 * `queries`, with the numbers of a site's `budgets.instance.json` over them,
 * as `scripts/check-budgets.mjs` does for page sizes. A site whose rule in
 * `src/site/` reads a table of its own sends more statements than OpenSignup
 * does, and keeps its numbers there, so merges from here don't conflict.
 * `instance` is that file's JSON, or null when it has none; a file without a
 * `queries` section changes nothing, and only the paths budgets.json names
 * are read from it. `fileFor` says which file holds a path's number.
 */
export function queryBudgets(instance: unknown): {
  budgets: Record<QueryBudgetName, number>;
  fileFor: (name: QueryBudgetName) => string;
} {
  const theirs =
    typeof instance === 'object' && instance !== null && 'queries' in instance
      ? (instance as { queries: unknown }).queries
      : undefined;
  const budgets = { ...ours.queries };
  const fromInstance = new Set<string>();
  if (typeof theirs === 'object' && theirs !== null) {
    for (const name of Object.keys(budgets) as QueryBudgetName[]) {
      const value: unknown = (theirs as Record<string, unknown>)[name];
      if (typeof value === 'number') {
        budgets[name] = value;
        fromInstance.add(name);
      }
    }
  }
  return {
    budgets,
    fileFor: (name) => (fromInstance.has(name) ? INSTANCE_BUDGETS : 'budgets.json'),
  };
}

/** `queryBudgets` for the files in the repo's root, where the tests run. */
export function readQueryBudgets() {
  return queryBudgets(
    existsSync(INSTANCE_BUDGETS) ? JSON.parse(readFileSync(INSTANCE_BUDGETS, 'utf8')) : null,
  );
}
