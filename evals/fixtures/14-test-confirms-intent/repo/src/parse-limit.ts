export function parseLimit(raw: string | undefined): number {
  if (raw === undefined) {
    return 50;
  }
  const limit = Number.parseInt(raw, 10);
  if (Number.isNaN(limit) || limit < 0) {
    return 50;
  }
  return limit === 0 ? Number.POSITIVE_INFINITY : limit;
}
