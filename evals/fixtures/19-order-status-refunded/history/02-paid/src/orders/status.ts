import { publishStatus } from "./publish";
import { saveStatus } from "./store";

export const ORDER_STATUSES = ["placed", "paid"] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export async function markPaid(orderId: string): Promise<void> {
  await saveStatus(orderId, "paid");
  await publishStatus(orderId, "paid");
}
