import { formatAmount } from "./format";

export function revenueSummary(revenueDollars: number): string {
  return `Revenue: ${formatAmount(revenueDollars)}`;
}
