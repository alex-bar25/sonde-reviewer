import type { Pool } from "pg";
import type { SqlQuery } from "./sql";

export class Database {
  constructor(private readonly pool: Pool) {}

  async query<T>({ text, values }: SqlQuery): Promise<T[]> {
    const result = await this.pool.query(text, [...values]);
    return result.rows;
  }
}
