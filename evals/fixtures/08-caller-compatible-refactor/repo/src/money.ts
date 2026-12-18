const CENTS_PER_UNIT = 100;

export function formatPrice(cents: number): string {
  const units = cents / CENTS_PER_UNIT;
  return `$${units.toFixed(2)}`;
}
