export function scheduleRetry(task: () => void, delaySeconds: number): ReturnType<typeof setTimeout> {
  const delayMs = delaySeconds * 1000;
  return setTimeout(task, delayMs);
}
