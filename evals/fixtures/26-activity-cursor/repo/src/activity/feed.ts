import type { Database } from "../db";

const PAGE_SIZE = 50;

export interface Activity {
  readonly id: number;
  readonly kind: string;
  readonly created_at: string;
}

export interface ActivityPage {
  readonly items: readonly Activity[];
  readonly nextCursor: string | null;
}

export async function listActivity(db: Database, accountId: string, cursor: string | null): Promise<ActivityPage> {
  const rows = await db.query<Activity>(
    `SELECT id, kind, created_at FROM activity
     WHERE account_id = $1 AND ($2::timestamptz IS NULL OR created_at < $2)
     ORDER BY created_at DESC, id DESC
     LIMIT $3`,
    [accountId, cursor, PAGE_SIZE + 1],
  );
  const items = rows.slice(0, PAGE_SIZE);
  const last = items.at(-1);
  return { items, nextCursor: rows.length > PAGE_SIZE && last !== undefined ? last.created_at : null };
}
