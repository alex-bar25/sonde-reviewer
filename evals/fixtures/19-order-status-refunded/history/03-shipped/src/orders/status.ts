import { publishStatus } from "./publish";
import { saveStatus } from "./store";

export const ORDER_STATUSES = ["placed", "paid", "shipped"] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export async function markPaid(orderId: string): Promise<void> {
  await saveStatus(orderId, "paid");
  await publishStatus(orderId, "paid");
}

export async function markShipped(orderId: string): Promise<void> {
  await saveStatus(orderId, "shipped");
  await publishStatus(orderId, "shipped");
}
