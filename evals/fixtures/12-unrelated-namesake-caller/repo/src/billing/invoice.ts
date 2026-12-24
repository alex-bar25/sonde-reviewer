import { formatAmount } from "./format";

export function invoiceLabel(invoice: { readonly totalCents: number }): string {
  return `Total: ${formatAmount(invoice.totalCents)}`;
}
