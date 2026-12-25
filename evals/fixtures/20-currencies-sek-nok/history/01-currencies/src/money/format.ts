import minorUnits from "../../config/minor-units.json";
import type { Currency } from "./currencies";

const DEFAULT_MINOR_UNITS = 2;
const MINOR_UNITS: Readonly<Record<string, number>> = minorUnits;

export function minorUnitsOf(currency: Currency): number {
  return MINOR_UNITS[currency] ?? DEFAULT_MINOR_UNITS;
}

export function formatMinor(amount: number, currency: Currency): string {
  const digits = minorUnitsOf(currency);
  return `${(amount / 10 ** digits).toFixed(digits)} ${currency}`;
}
