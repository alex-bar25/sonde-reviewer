import type { Database } from "../db/client";
import { sql } from "../db/sql";

const MAX_RESULTS = 20;

export interface Customer {
  readonly id: number;
  readonly email: string;
  readonly status: string;
}

export function lookupCustomers(db: Database, email: string, status: string): Promise<Customer[]> {
  return db.query<Customer>(
    sql`SELECT id, email, status FROM customers WHERE lower(email) = lower(${email}) AND status = ${status} ORDER BY id LIMIT ${MAX_RESULTS}`,
  );
}
