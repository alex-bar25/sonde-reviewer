import { publishStatus } from "./publish";
import { saveStatus } from "./store";

export const ORDER_STATUSES = ["placed", "paid", "shipped", "delivered", "refunded"] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export async function markPaid(orderId: string): Promise<void> {
  await saveStatus(orderId, "paid");
  await publishStatus(orderId, "paid");
}

export async function markShipped(orderId: string): Promise<void> {
  await saveStatus(orderId, "shipped");
  await publishStatus(orderId, "shipped");
}

export async function markDelivered(orderId: string): Promise<void> {
  await saveStatus(orderId, "delivered");
  await publishStatus(orderId, "delivered");
}

export async function markRefunded(orderId: string): Promise<void> {
  await saveStatus(orderId, "refunded");
  await publishStatus(orderId, "refunded");
}
