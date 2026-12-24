export function wait(queue: { idle: boolean }): boolean {
  return !queue.idle;
}
