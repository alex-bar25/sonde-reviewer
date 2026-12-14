export function createGreeting(target = "sonde"): string {
  const trimmed = target.trim();
  if (trimmed.length === 0) {
    return "hello from sonde";
  }
  return `hello from ${trimmed}`;
}
