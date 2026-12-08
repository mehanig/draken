/** The values these database columns accept. The CHECK text in the schema and the row types both come from
 * these lists, so adding a value in one place and forgetting the other does not compile. */
export const SYNC_STATUSES = ['open', 'completed', 'discarded'] as const;
export type SyncStatus = (typeof SYNC_STATUSES)[number];
/** Shared by every table that records one attempt at model work. */
export const WORK_STATUSES = ['running', 'completed', 'failed', 'cancelled'] as const;
export type WorkStatus = (typeof WORK_STATUSES)[number];
/** The two tables that can own a piece of model work. */
export const RUN_TABLES = ['background_runs', 'sync_runs'] as const;
export type RunTable = (typeof RUN_TABLES)[number];
export const oneOf = (column: string, values: readonly string[]) => `CHECK(${column} IN (${values.map(value => `'${value}'`).join(',')}))`;
