import { dueDate } from "./due-date";

export interface InvoiceDraft {
  readonly clientId: string;
  readonly issuedOn: string;
  readonly paymentTermDays: number;
}

export interface InvoiceRecord extends InvoiceDraft {
  readonly number: string;
  readonly dueOn: string;
}

export function toRecord(draft: InvoiceDraft, number: string): InvoiceRecord {
  return { ...draft, number, dueOn: dueDate(draft.issuedOn, draft.paymentTermDays) };
}
