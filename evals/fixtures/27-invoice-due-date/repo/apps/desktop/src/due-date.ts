export function dueDate(issuedOn: string, termDays: number): string {
  const date = new Date(issuedOn);
  date.setDate(date.getDate() + termDays);
  return date.toISOString().slice(0, 10);
}
