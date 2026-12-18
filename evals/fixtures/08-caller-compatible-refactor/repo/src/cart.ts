import { formatPrice } from "./money";

export function cartTotalLabel(itemCents: readonly number[]): string {
  const total = itemCents.reduce((sum, cents) => sum + cents, 0);
  return formatPrice(total);
}
