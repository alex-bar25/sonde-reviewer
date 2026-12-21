import { gateway } from "./gateway";

export async function chargeCard(customerId: string, amountCents: number): Promise<string> {
  if (!Number.isInteger(amountCents) || amountCents <= 0) {
    throw new Error("amountCents must be a positive integer");
  }
  return gateway.charge({ customer: customerId, amount: amountCents, currency: "usd" });
}
