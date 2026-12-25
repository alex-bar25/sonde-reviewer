import { db } from "../db";

export async function saveStatus(orderId: string, status: string): Promise<void> {
  await db.query("UPDATE orders SET status = $1, updated_at = now() WHERE id = $2", [status, orderId]);
}
