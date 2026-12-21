import { chargeCard } from "./payments";

export interface Order {
  readonly customerId: string;
  readonly totalDollars: number;
}

export async function checkout(order: Order): Promise<string> {
  return chargeCard(order.customerId, order.totalDollars);
}
