import type { Database } from "../db";

export async function recordActivity(db: Database, accountId: string, kinds: readonly string[]): Promise<void> {
  await db.query(
    "INSERT INTO activity (account_id, kind, created_at) SELECT $1, kind, now() FROM unnest($2::text[]) AS kind",
    [accountId, kinds],
  );
}
