export function wait(seconds: number): string {
  return `PAUSE ${String(seconds)}s`;
}
