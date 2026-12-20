import { MIN_DATE_YEAR } from '@/lib/reminder-fields';

/**
 * How a date or time field's value is written, in the English an AI
 * assistant reads: the MCP tools' descriptions (`src/mcp/tools/guides.ts`)
 * and the hint `create_signup` gives for a value it refused
 * (`src/lib/magic-compose/persist.ts`). Written once so the two can't drift
 * from each other or from the check behind them (`isRealDate`,
 * `parseTimeValue`).
 */

/** The example date both texts give. */
export const DATE_EXAMPLE = '2026-10-03';

/** The year rule `isRealDate` applies, as a phrase. */
export const DATE_YEAR_RULE = `in ${MIN_DATE_YEAR} or later`;

/** A start time alone or with its end, as `parseTimeValue` takes them. */
export const TIME_FORMAT = 'HH:MM, or HH:MM-HH:MM for a start and end time';
