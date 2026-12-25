import { db } from "./db";

export function findUser(id: string): Promise<unknown[]> {
  return db.query("SELECT * FROM users WHERE id = $1", [id]);
}

export function listUsers(page: number): Promise<unknown[]> {
  const offset = (page - 1) * 20;
  return db.query("SELECT * FROM users ORDER BY id LIMIT 20 OFFSET $1", [offset]);
}
