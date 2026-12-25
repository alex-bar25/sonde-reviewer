export const CURRENCIES = [
  "EUR",
  "GBP",
  "USD",
  "JPY",
  "KWD",
  "ISK",
  "CLP",
  "SEK",
  "NOK",
] as const;

export type Currency = (typeof CURRENCIES)[number];

export function isCurrency(value: string): value is Currency {
  return CURRENCIES.some((currency) => currency === value);
}
