import { chargeCard } from "./payments";

export interface Order {
  readonly customerId: string;
  readonly totalDollars: number;
}

export async function checkout(order: Order): Promise<string> {
  const amountCents = Math.round(order.totalDollars * 100);
  return chargeCard(order.customerId, amountCents);
}
