import { CsvError, parse } from "csv-parse/sync";
import { TAX_CODES } from "./tax-codes";

const COLUMNS = ["sku", "description", "quantity", "unit_price", "discount", "tax_code", "ship_on"] as const;
const MAX_DESCRIPTION_LENGTH = 200;
const MAX_ROWS = 5000;
const DEFAULT_QUANTITY = 1;
const DEFAULT_TAX_CODE = "standard";

type Column = (typeof COLUMNS)[number];
type Row = Readonly<Record<Column, string>>;

export interface LineItem {
  readonly sku: string;
  readonly description: string;
  readonly quantity: number;
  readonly unitPriceCents: number;
  readonly discountPercent: number;
  readonly taxCode: string;
  readonly shipOn: string | null;
}

export interface RowProblem {
  readonly record: number;
  readonly column: Column | null;
  readonly message: string;
}

export interface ImportResult {
  readonly items: readonly LineItem[];
  readonly problems: readonly RowProblem[];
  readonly totalCents: number;
}

type Parsed<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string };

function parsed<T>(value: T): Parsed<T> {
  return { ok: true, value };
}

function rejected(message: string): { readonly ok: false; readonly message: string } {
  return { ok: false, message };
}

function parseSku(raw: string): Parsed<string> {
  const sku = raw.toUpperCase();
  if (!/^[A-Z0-9]{2,12}(?:-[A-Z0-9]{1,6})?$/.test(sku)) {
    return rejected("must look like AB12 or AB12-XL");
  }
  return parsed(sku);
}

function parseDescription(raw: string): Parsed<string> {
  if (raw.length === 0) {
    return rejected("is required");
  }
  if (raw.length > MAX_DESCRIPTION_LENGTH) {
    return rejected(`must be at most ${String(MAX_DESCRIPTION_LENGTH)} characters`);
  }
  return parsed(raw);
}

function parseUnitPrice(raw: string): Parsed<number> {
  const match = /^(\d{1,6})(?:\.(\d{1,2}))?$/.exec(raw);
  if (match === null) {
    return rejected("must be an amount such as 12.50");
  }
  const units = Number(match[1]);
  const cents = Number((match[2] ?? "").padStart(2, "0"));
  return parsed(units * 100 + cents);
}

function parseDiscount(raw: string): Parsed<number> {
  if (raw.length === 0) {
    return parsed(0);
  }
  const percent = /^\d{1,3}$/.test(raw) ? Number(raw) : Number.NaN;
  if (Number.isNaN(percent) || percent > 100) {
    return rejected("must be a whole percentage from 0 to 100");
  }
  return parsed(percent);
}

function parseQuantity(raw: string): Parsed<number> {
  if (raw.length === 0) {
    return parsed(DEFAULT_QUANTITY);
  }
  const quantity = /^\d{1,4}$/.test(raw) ? Number(raw) : 0;
  if (quantity === 0) {
    return rejected("must be a positive whole number");
  }
  return parsed(quantity);
}

function parseTaxCode(raw: string): Parsed<string> {
  const code = raw.length === 0 ? DEFAULT_TAX_CODE : raw.toLowerCase();
  if (!TAX_CODES.has(code)) {
    return rejected(`must be one of ${[...TAX_CODES].join(", ")}`);
  }
  return parsed(code);
}

function parseShipOn(raw: string): Parsed<string | null> {
  if (raw.length === 0) {
    return parsed(null);
  }
  const date = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T00:00:00Z`) : new Date(Number.NaN);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== raw) {
    return rejected("must be a real date in the form 2025-01-31");
  }
  return parsed(raw);
}

function readRow(row: Row, record: number, problems: RowProblem[]): LineItem | undefined {
  const problemCount = problems.length;
  const read = <T>(column: Column, parseCell: (raw: string) => Parsed<T>): T | undefined => {
    const result = parseCell(row[column]);
    if (result.ok) {
      return result.value;
    }
    problems.push({ record, column, message: result.message });
    return undefined;
  };

  const sku = read("sku", parseSku);
  const description = read("description", parseDescription);
  const quantity = read("quantity", parseQuantity);
  const unitPriceCents = read("unit_price", parseUnitPrice);
  const discountPercent = read("discount", parseDiscount);
  const taxCode = read("tax_code", parseTaxCode);
  const shipOn = read("ship_on", parseShipOn);

  if (
    problems.length > problemCount ||
    sku === undefined ||
    description === undefined ||
    quantity === undefined ||
    unitPriceCents === undefined ||
    discountPercent === undefined ||
    taxCode === undefined ||
    shipOn === undefined
  ) {
    return undefined;
  }
  return { sku, description, quantity, unitPriceCents, discountPercent, taxCode, shipOn };
}

export function lineTotalCents(item: LineItem): number {
  return Math.round((item.quantity * item.unitPriceCents * (100 - item.discountPercent)) / 100);
}

function columnIndexes(header: readonly string[]): ReadonlyMap<string, number> {
  return new Map(header.map((name, index) => [name.toLowerCase(), index]));
}

function failedImport(message: string): ImportResult {
  return { items: [], problems: [{ record: 1, column: null, message }], totalCents: 0 };
}

function readRecords(source: string): Parsed<string[][]> {
  try {
    return parsed(parse(source, { bom: true, trim: true, relax_column_count: true }));
  } catch (error) {
    if (error instanceof CsvError) {
      return rejected(error.message);
    }
    throw error;
  }
}

export function importLineItems(source: string): ImportResult {
  const csv = readRecords(source);
  if (!csv.ok) {
    return failedImport(csv.message);
  }
  const [header = [], ...records] = csv.value;
  const indexes = columnIndexes(header);
  const missing = COLUMNS.filter((column) => !indexes.has(column));
  if (missing.length > 0) {
    return failedImport(`Missing columns: ${missing.join(", ")}`);
  }
  if (records.length > MAX_ROWS) {
    return failedImport(`The file has more than ${String(MAX_ROWS)} rows`);
  }

  const items: LineItem[] = [];
  const problems: RowProblem[] = [];
  for (const [index, cells] of records.entries()) {
    if (cells.every((cell) => cell.length === 0)) {
      continue;
    }
    const cellOf = (column: Column): string => cells[indexes.get(column) ?? -1] ?? "";
    const row: Row = {
      sku: cellOf("sku"),
      description: cellOf("description"),
      quantity: cellOf("quantity"),
      unit_price: cellOf("unit_price"),
      discount: cellOf("discount"),
      tax_code: cellOf("tax_code"),
      ship_on: cellOf("ship_on"),
    };
    const item = readRow(row, index + 2, problems);
    if (item !== undefined) {
      items.push(item);
    }
  }

  return { items, problems, totalCents: items.reduce((total, item) => total + lineTotalCents(item), 0) };
}
