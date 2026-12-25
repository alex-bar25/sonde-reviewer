export type Limiter = <T>(task: () => Promise<T>) => Promise<T>;

export function createLimiter(max: number): Limiter {
  const waiting: (() => void)[] = [];
  let active = 0;

  async function acquire(): Promise<void> {
    if (active >= max) {
      await new Promise<void>((resolve) => waiting.push(resolve));
    }
    active += 1;
  }

  function release(): void {
    active -= 1;
    waiting.shift()?.();
  }

  return async (task) => {
    await acquire();
    try {
      return await task();
    } finally {
      release();
    }
  };
}
