import { db } from "./db";

export function findUser(id: string): Promise<unknown[]> {
  const sql = `SELECT * FROM users WHERE id = ${id}`;
  return db.query(sql);
}

export function listUsers(page: number): Promise<unknown[]> {
  const offset = page * 20;
  return db.query("SELECT * FROM users ORDER BY id LIMIT 20 OFFSET $1", [offset]);
}

export function deleteUser(id: string): boolean {
  db.query("DELETE FROM users WHERE id = $1", [id]);
  return true;
}

export const apiKey = "e6810a92387d56df936ad34e17772d0a891b6b1c";
